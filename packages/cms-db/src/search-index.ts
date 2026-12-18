import { sql, type RawBuilder } from 'kysely';
import {
  MARK_CLOSE,
  MARK_OPEN,
  markedExcerpt,
  searchWords,
  type SearchDocument,
  type SearchHit,
  type SearchIndex,
  type SearchQuery,
  type SearchResults,
} from '@velocity-astro/cms-core';
import { whole, type Db } from './dialect.js';
import { excerpt } from './excerpt.js';

/**
 * Search kept in the same database as the content: nothing else to run or pay for, and a publish
 * changes only the rows of the pages it touched. SQLite (and libSQL, and D1) search with FTS5;
 * Postgres with its own full-text search. Both match every word in any order and case, ignore
 * accents, take the last word as a beginning, and put a match in a title before one in a body.
 */
export class SqlSearchIndex implements SearchIndex {
  readonly #index: SearchIndex;

  constructor(db: Db) {
    this.#index = db.dialect === 'postgres' ? new PostgresSearchIndex(db) : new Fts5SearchIndex(db);
  }

  put(documents: readonly SearchDocument[]): Promise<void> {
    return this.#index.put(documents);
  }

  remove(ids: readonly string[]): Promise<void> {
    return this.#index.remove(ids);
  }

  count(): Promise<number> {
    return this.#index.count();
  }

  search(query: SearchQuery): Promise<SearchResults> {
    return this.#index.search(query);
  }
}

/** SQLite's FTS5: the table is made by migration 0001 (`unicode61 remove_diacritics 2`). */
export class Fts5SearchIndex implements SearchIndex {
  constructor(private readonly db: Db) {}

  async put(documents: readonly SearchDocument[]): Promise<void> {
    if (documents.length === 0) return;
    await this.db.kysely.transaction().execute(async (tx) => {
      for (const document of documents) {
        await sql`DELETE FROM search_documents WHERE id = ${document.id}`.execute(tx);
        await sql`INSERT INTO search_documents (id, locale, url, title, body)
              VALUES (${document.id}, ${document.locale}, ${document.url}, ${document.title}, ${document.body})`.execute(tx);
      }
    });
  }

  async remove(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db.kysely.transaction().execute(async (tx) => {
      for (const id of ids) await sql`DELETE FROM search_documents WHERE id = ${id}`.execute(tx);
    });
  }

  async count(): Promise<number> {
    const { rows } = await sql<{ total: number }>`SELECT count(*) AS total FROM search_documents`.execute(this.db.kysely);
    return whole(rows[0]?.total ?? 0);
  }

  async search(query: SearchQuery): Promise<SearchResults> {
    const match = toMatch(query.text);
    if (match === null) return { total: 0, hits: [] };
    const where: RawBuilder<unknown> =
      query.locale === undefined ? sql`search_documents MATCH ${match}` : sql`search_documents MATCH ${match} AND locale = ${query.locale}`;

    const counted = await sql<{ total: number }>`SELECT count(*) AS total FROM search_documents WHERE ${where}`.execute(this.db.kysely);
    // bm25 weights follow the column order: id, locale, url, title, body. Lower is better.
    const found = await sql<{ id: string; url: string; title: string; passage: string }>`
      SELECT id, url, title, snippet(search_documents, 4, ${MARK_OPEN}, ${MARK_CLOSE}, '…', 24) AS passage
      FROM search_documents WHERE ${where}
      ORDER BY bm25(search_documents, 0, 0, 0, 10, 1), id
      LIMIT ${query.limit ?? 10}`.execute(this.db.kysely);
    const hits: SearchHit[] = found.rows.map((row) => ({
      id: String(row.id),
      url: String(row.url),
      title: String(row.title),
      excerpt: markedExcerpt(String(row.passage)),
    }));
    return { total: whole(counted.rows[0]?.total ?? 0), hits };
  }
}

/**
 * What a visitor typed, as an FTS5 query: every word quoted, so nothing they type is read as
 * syntax, and the last one open-ended, so results appear while they are still typing.
 */
function toMatch(text: string): string | null {
  const words = searchWords(text);
  if (words.length === 0) return null;
  return words.map((word, index) => (index === words.length - 1 ? `"${word}"*` : `"${word}"`)).join(' ');
}

/**
 * Postgres full-text search. Words are made by `searchWords` before Postgres sees them (lower case,
 * accents removed), and read with the `simple` configuration, which keeps them as they are: no
 * stemming and no language, as FTS5's `unicode61` does, and no extension to install. The title is
 * weighted A and the body D, so a match in a title ranks first.
 */
export class PostgresSearchIndex implements SearchIndex {
  constructor(private readonly db: Db) {}

  async put(documents: readonly SearchDocument[]): Promise<void> {
    if (documents.length === 0) return;
    await this.db.kysely.transaction().execute(async (tx) => {
      for (const document of documents) {
        const title = searchWords(document.title).join(' ');
        const body = searchWords(document.body).join(' ');
        const changes = {
          locale: document.locale,
          url: document.url,
          title: document.title,
          body: document.body,
          words: sql`setweight(to_tsvector('simple', ${title}), 'A') || setweight(to_tsvector('simple', ${body}), 'D')`,
        };
        await tx
          .insertInto('search_documents')
          .values({ id: document.id, ...changes })
          .onConflict((conflict) => conflict.column('id').doUpdateSet(changes))
          .execute();
      }
    });
  }

  async remove(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db.kysely.deleteFrom('search_documents').where('id', 'in', [...ids]).execute();
  }

  async count(): Promise<number> {
    const row = await this.db.kysely.selectFrom('search_documents').select((eb) => eb.fn.countAll<number>().as('total')).executeTakeFirst();
    return whole(row?.total ?? 0);
  }

  async search(query: SearchQuery): Promise<SearchResults> {
    const words = searchWords(query.text);
    if (words.length === 0) return { total: 0, hits: [] };
    // Each word quoted as a lexeme, so nothing typed is read as syntax; the last one a beginning.
    const lexemes = words.map((word, index) => `'${word.replaceAll("'", "''")}'${index === words.length - 1 ? ':*' : ''}`).join(' & ');
    const asked = sql`to_tsquery('simple', ${lexemes})`;
    let found = this.db.kysely.selectFrom('search_documents').where(sql<boolean>`${sql.ref('words')} @@ ${asked}`);
    if (query.locale !== undefined) found = found.where('locale', '=', query.locale);

    const counted = await found.select((eb) => eb.fn.countAll<number>().as('total')).executeTakeFirst();
    const rows = await found
      .select(['id', 'url', 'title', 'body'])
      .orderBy(sql`ts_rank(${sql.ref('words')}, ${asked})`, 'desc')
      .orderBy(sql`${sql.ref('id')} collate "C"`)
      .limit(query.limit ?? 10)
      .execute();
    const hits: SearchHit[] = rows.map((row) => ({ id: row.id, url: row.url, title: row.title, excerpt: markedExcerpt(excerpt(row.body, words)) }));
    return { total: whole(counted?.total ?? 0), hits };
  }
}
