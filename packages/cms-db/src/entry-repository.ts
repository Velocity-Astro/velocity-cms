import { sql, type Expression, type ExpressionBuilder, type Selectable, type SqlBool } from 'kysely';
import {
  ConflictError,
  type Entry,
  type EntryData,
  type EntryQuery,
  type EntryRepository,
  type Page,
  type Revision,
  type SaveOptions,
  searchedWords,
} from '@velocity-astro/cms-core';
import { byText, inTransaction, json, lockedFor, parsed, whole, type Db } from './dialect.js';
import type { EntriesTable, Tables } from './schema.js';
import { containing } from './like.js';

type EntryRow = Selectable<EntriesTable>;

const toEntry = (row: EntryRow): Entry => ({
  id: row.id,
  typeId: row.type_id,
  locale: row.locale,
  translationGroup: row.translation_group,
  slug: row.slug,
  status: row.status as Entry['status'],
  data: parsed<EntryData>(row.data),
  revision: whole(row.revision),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  ...(row.deleted_at !== null && { deletedAt: row.deleted_at }),
  ...(row.publish_at !== null && { publishAt: row.publish_at }),
  ...(row.publish_problem !== null && { publishProblem: row.publish_problem }),
  ...(row.published_slug !== null &&
    row.published_data !== null &&
    row.published_revision !== null &&
    row.published_at !== null && {
      published: { slug: row.published_slug, data: parsed<EntryData>(row.published_data), revision: whole(row.published_revision), at: row.published_at },
    }),
});

const toRow = ({ published, ...entry }: Entry) => ({
  id: entry.id,
  type_id: entry.typeId,
  locale: entry.locale,
  translation_group: entry.translationGroup,
  slug: entry.slug,
  status: entry.status,
  data: json(entry.data),
  revision: entry.revision,
  publish_at: entry.publishAt ?? null,
  publish_problem: entry.publishProblem ?? null,
  published_slug: published?.slug ?? null,
  published_data: published ? json(published.data) : null,
  published_revision: published?.revision ?? null,
  published_at: published?.at ?? null,
  created_at: entry.createdAt,
  updated_at: entry.updatedAt,
  deleted_at: entry.deletedAt ?? null,
});

/**
 * Entries whose working version holds the word: in the slug, or in any text of the data however
 * deep, leaving out the ids that tie sections together (`id`, `block`). SQLite walks the JSON with
 * `json_tree`; Postgres walks the same tree with a recursive query over `jsonb`.
 */
const holding = (db: Db, word: string): Expression<SqlBool> => {
  const pattern = containing(word);
  const inData =
    db.dialect === 'postgres'
      ? sql<SqlBool>`exists (
          with recursive part(key, value) as (
            select null::text, "entries"."data"::jsonb
            union all
            select child.key, child.value from part, lateral (
              select field.key, field.value from jsonb_each(case when jsonb_typeof(part.value) = 'object' then part.value else '{}'::jsonb end) as field
              union all
              select null, item.value from jsonb_array_elements(case when jsonb_typeof(part.value) = 'array' then part.value else '[]'::jsonb end) as item
            ) as child
          )
          select 1 from part
          where jsonb_typeof(part.value) = 'string' and coalesce(part.key, '') not in ('id', 'block') and lower(part.value #>> '{}') like ${pattern} escape '\\'
        )`
      : sql<SqlBool>`exists (
          select 1 from json_tree("entries"."data") as part
          where part.type = 'text' and coalesce(part.key, '') not in ('id', 'block') and lower(part.value) like ${pattern} escape '\\'
        )`;
  return sql<SqlBool>`(lower("entries"."slug") like ${pattern} escape '\\' or ${inData})`;
};

export class SqlEntryRepository implements EntryRepository {
  constructor(private readonly db: Db) {}

  async get(id: string): Promise<Entry | null> {
    const row = await this.db.kysely.selectFrom('entries').selectAll().where('id', '=', id).limit(1).executeTakeFirst();
    return row ? toEntry(row) : null;
  }

  async find(query: EntryQuery = {}): Promise<Page<Entry>> {
    const where = (eb: ExpressionBuilder<Tables, 'entries'>) => {
      const filters: Array<Expression<SqlBool>> = [query.trashed === true ? eb('deleted_at', 'is not', null) : eb('deleted_at', 'is', null)];
      if (query.typeId !== undefined) filters.push(eb('type_id', '=', query.typeId));
      if (query.locale !== undefined) filters.push(eb('locale', '=', query.locale));
      if (query.status !== undefined) filters.push(eb('status', '=', query.status));
      if (query.translationGroup !== undefined) filters.push(eb('translation_group', '=', query.translationGroup));
      if (query.dueBy !== undefined) filters.push(eb('publish_at', '<=', query.dueBy));
      if (query.slug !== undefined) filters.push(eb('slug', '=', query.slug));
      if (query.publishedSlug !== undefined) filters.push(eb('published_slug', '=', query.publishedSlug));
      for (const word of searchedWords(query.search)) filters.push(holding(this.db, word));
      return eb.and(filters);
    };

    const rows = await this.db.kysely
      .selectFrom('entries')
      .selectAll()
      .where(where)
      .orderBy(byText(this.db, query.order === 'updated' ? 'updated_at' : 'created_at'), query.order === 'updated' ? 'desc' : 'asc')
      .orderBy(byText(this.db, 'id'), 'asc')
      .limit(query.limit ?? 50)
      .offset(query.offset ?? 0)
      .execute();
    const counted = await this.db.kysely
      .selectFrom('entries')
      .select((eb) => eb.fn.countAll<number>().as('total'))
      .where(where)
      .executeTakeFirst();
    return { items: rows.map(toEntry), total: whole(counted?.total ?? 0) };
  }

  async save(entry: Entry, options: SaveOptions): Promise<Entry> {
    // The revision check, the write and the history row happen together or not at all.
    await inTransaction(
      this.db,
      async (tx) => {
        const stored = await lockedFor(this.db, tx.selectFrom('entries').select('revision').where('id', '=', entry.id).limit(1)).executeTakeFirst();
        if ((stored === undefined ? null : whole(stored.revision)) !== options.expectedRevision) {
          throw new ConflictError(`Entry "${entry.id}" changed since it was read.`);
        }

        // An address belongs to one entry, whether that entry is working under it or showing it to visitors.
        const mine = entry.published ? [entry.slug, entry.published.slug] : [entry.slug];
        const other =
          entry.deletedAt !== undefined
            ? undefined
            : await tx
                .selectFrom('entries')
                .select(['slug', 'published_slug'])
                .where((eb) =>
                  eb.and([
                    eb('deleted_at', 'is', null),
                    eb('type_id', '=', entry.typeId),
                    eb('locale', '=', entry.locale),
                    eb('id', '!=', entry.id),
                    eb.or([eb('slug', 'in', mine), eb('published_slug', 'in', mine)]),
                  ]),
                )
                .limit(1)
                .executeTakeFirst();
        if (other) {
          const taken = mine.includes(other.slug) ? other.slug : other.published_slug;
          throw new ConflictError(`Another entry already uses the slug "${taken}" in ${entry.locale}.`);
        }

        const row = toRow(entry);
        const { id: _id, ...changes } = row;
        await tx.insertInto('entries').values(row).onConflict((conflict) => conflict.column('id').doUpdateSet(changes)).execute();
        await tx
          .insertInto('revisions')
          .values({
            entry_id: entry.id,
            revision: entry.revision,
            status: entry.status,
            data: row.data,
            actor_id: options.actorId,
            created_at: entry.updatedAt,
          })
          .execute();
      },
      `Entry "${entry.id}" changed since it was read.`,
    );
    return entry;
  }

  async history(id: string): Promise<Revision[]> {
    const rows = await this.db.kysely.selectFrom('revisions').selectAll().where('entry_id', '=', id).orderBy('revision', 'desc').execute();
    return rows.map((row) => ({
      entryId: row.entry_id,
      revision: whole(row.revision),
      status: row.status as Revision['status'],
      data: parsed<EntryData>(row.data),
      actorId: row.actor_id,
      createdAt: row.created_at,
    }));
  }

  async remove(id: string): Promise<void> {
    await this.db.kysely.transaction().execute(async (tx) => {
      await tx.deleteFrom('revisions').where('entry_id', '=', id).execute();
      await tx.deleteFrom('entries').where('id', '=', id).execute();
    });
  }
}
