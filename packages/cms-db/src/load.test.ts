import { createClient, type Client, type InValue } from '@libsql/client';
import { afterAll, describe, expect, it } from 'vitest';
import { ConflictError, type ContentTypeDef } from '@velocity-astro/cms-core';
import { sql } from 'kysely';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { d1Client, isKeptOut, loadDatabase, openDatabase, SqlContactRepository, SqlDealRepository, SqlEntryRepository, SqlLikeStore, SqlPluginStore, SqlSchemaRepository, SqlSearchIndex, SqlSettingsStore, type D1Binding, type D1Statement, type Database, type Db } from './index.js';
import { pglite, POSTGRES_URL, realPostgres, type TestDatabase } from './testing.js';

/** D1's rules that matter here: no transaction held open, a batch all or none, and no SQL over 100 KB. */
function fakeD1(client: Client): D1Binding & { sql: string[] } {
  const sent: string[] = [];
  const statement = (sql: string, args: unknown[] = []): D1Statement & { sql: string; args: unknown[] } => {
    if (sql.length > 100_000) throw new Error('D1_ERROR: statement too long: SQLITE_TOOBIG');
    return {
      sql,
      args,
      bind: (...values: unknown[]) => statement(sql, values),
      raw: async () => {
        const result = await client.execute({ sql, args: args as InValue[] });
        return [result.columns, ...result.rows.map((row) => result.columns.map((_, index) => row[index]))];
      },
      run: async () => {
        const result = await client.execute({ sql, args: args as InValue[] });
        return { meta: { changes: result.rowsAffected } };
      },
    };
  };
  return {
    sql: sent,
    prepare: (sql: string) => {
      if (/^\s*(begin|commit|rollback)\b/i.test(sql)) throw new Error('D1_ERROR: a statement may not hold a transaction open.');
      sent.push(sql);
      return statement(sql);
    },
    batch: async (statements: D1Statement[]) => {
      const results = await client.batch((statements as Array<D1Statement & { sql: string; args: unknown[] }>).map((one) => ({ sql: one.sql, args: one.args as InValue[] })), 'write');
      return results.map((result) => ({ results: [], meta: { changes: result.rowsAffected } }));
    },
  };
}

const opened: Database[] = [];
afterAll(() => Promise.all(opened.map((database) => database.close())));
const open = async (url: string, client?: Client): Promise<Database> => {
  const database = await openDatabase({ url, ...(client && { client }) });
  opened.push(database);
  return database;
};

const listings: ContentTypeDef = {
  id: 't1',
  key: 'listings',
  kind: 'collection',
  // A value far longer than D1 takes in one statement, as a long page's sections are.
  label: { en: 'Listings', es: 'x'.repeat(150_000) },
  urlPattern: '/listings/[slug]',
  fields: [{ id: 'f1', key: 'headline', type: 'text', label: { en: 'Headline' }, translated: true, required: true, options: {} }],
};

/** A template's starting database: a content type, and a page in the search index. */
async function seed(): Promise<Db> {
  const database = await open(':memory:', createClient({ url: ':memory:' }));
  await new SqlSchemaRepository(database.db).save(listings);
  await new SqlSearchIndex(database.db).put([{ id: 'p1', locale: 'en', url: '/about/', title: 'About the lake house', body: 'Two blocks from the water.' }]);
  return database.db;
}

describe('loading a starting database', () => {
  it('copies content and the search index into an empty D1 database, with no statement too large', async () => {
    const from = await seed();
    const binding = fakeD1(createClient({ url: ':memory:' }));
    const into = await open('d1:DB', d1Client(binding));
    const report = await loadDatabase({ from, into: into.db });
    expect(report.tables.find((table) => table.name === 'content_types')?.rows).toBe(1);
    expect((await new SqlSchemaRepository(into.db).getByKey('listings'))?.label['es']).toHaveLength(150_000);
    const found = await new SqlSearchIndex(into.db).search({ text: 'lake' });
    expect(found.hits.map((hit) => hit.url)).toEqual(['/about/']);
    // The index's own tables are filled by the index, never copied by hand.
    expect(binding.sql.some((sql) => /search_documents_(data|idx|content|docsize|config)/.test(sql))).toBe(false);
  });

  it('copies into an empty libSQL database the same way', async () => {
    const from = await seed();
    const into = await open(':memory:', createClient({ url: ':memory:' }));
    await loadDatabase({ from, into: into.db });
    expect(await new SqlSchemaRepository(into.db).list()).toHaveLength(1);
  });

  it("leaves out people, sign-in, what visitors sent and the site's own settings, and says so", async () => {
    const from = await seed();
    await sql`INSERT INTO auth_user (id, name, email, email_verified, role, created_at, updated_at) VALUES (${'u1'}, ${'Template author'}, ${'author@example.com'}, 1, ${'owner'}, 0, 0)`.execute(from.kysely);
    await sql`INSERT INTO site_settings (key, value, revision) VALUES (${'email'}, ${'{}'}, 1)`.execute(from.kysely);
    const into = await open(':memory:', createClient({ url: ':memory:' }));
    const report = await loadDatabase({ from, into: into.db });
    expect([...report.left].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'auth_user', rows: 1 },
      { name: 'site_settings', rows: 1 },
    ]);
    expect(report.tables.some((table) => isKeptOut(table.name))).toBe(false);
    const people = await into.db.kysely.selectFrom('auth_user').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst();
    expect(Number(people?.n)).toBe(0);
    expect(await new SqlSchemaRepository(into.db).list()).toHaveLength(1);
  });

  it('copies people and settings too when a whole site moves', async () => {
    const from = await seed();
    await sql`INSERT INTO auth_user (id, name, email, email_verified, role, created_at, updated_at) VALUES (${'u1'}, ${'Owner'}, ${'owner@example.com'}, 1, ${'owner'}, 0, 0)`.execute(from.kysely);
    const into = await open(':memory:', createClient({ url: ':memory:' }));
    const report = await loadDatabase({ from, into: into.db, move: true });
    expect(report.left).toEqual([]);
    expect(report.tables.find((table) => table.name === 'auth_user')?.rows).toBe(1);
  });

  it('refuses a database that already holds content, and changes nothing in it', async () => {
    const from = await seed();
    const into = await open(':memory:', createClient({ url: ':memory:' }));
    await new SqlSchemaRepository(into.db).save({ ...listings, id: 't2', key: 'pages' });
    await expect(loadDatabase({ from, into: into.db })).rejects.toThrow(ConflictError);
    expect((await new SqlSchemaRepository(into.db).list()).map((type) => type.key)).toEqual(['pages']);
  });
});

/** A site's database as the last release on Drizzle made it (see legacy.test.ts). */
async function legacy(): Promise<Db> {
  const url = `file:${join(mkdtempSync(join(tmpdir(), 'cms-db-load-')), 'data.db')}`;
  const client = createClient({ url });
  await client.executeMultiple(readFileSync(new URL('../fixtures/beta-42.sql', import.meta.url), 'utf8'));
  client.close();
  return (await open(url)).db;
}

/** What a site's database holds, read through the repositories, the same on every database. */
async function holdings(db: Db) {
  const entries = new SqlEntryRepository(db);
  return {
    entry: await entries.get('e1'),
    history: (await entries.history('e1')).map((revision) => [revision.revision, revision.data]),
    types: await new SqlSchemaRepository(db).list(),
    contact: await new SqlContactRepository(db).get('c1'),
    notes: await new SqlContactRepository(db).notes('c1'),
    deal: await new SqlDealRepository(db).get('d1'),
    likes: await new SqlLikeStore(db).counts('t1'),
    settings: await new SqlSettingsStore(db).get('mail'),
    plugin: await new SqlPluginStore(db).get('seo', 'enabled'),
    search: (await new SqlSearchIndex(db).search({ text: 'wörld' })).hits.map((hit) => [hit.url, hit.title]),
    people: await db.kysely.selectFrom('auth_user').select(['id', 'email', 'email_verified', 'created_at']).execute(),
  };
}

const flags = (rows: ReadonlyArray<{ email_verified: unknown; created_at: unknown }>) =>
  rows.map((row) => ({ ...row, email_verified: row.email_verified === true || row.email_verified === 1, created_at: Number(row.created_at) }));

const postgresKinds: TestDatabase[] = [pglite(), ...(POSTGRES_URL ? [realPostgres(POSTGRES_URL)] : [])];
for (const postgres of postgresKinds) {
  describe(`moving a site between SQLite and ${postgres.name}`, () => {
    afterAll(() => postgres.close());

    it('copies everything a site holds into Postgres and back, unchanged, and search works on each', async () => {
      const from = await legacy();
      const before = await holdings(from);
      expect(before.search).toEqual([['/blog/hello/', 'Héllo wörld']]);

      const onPostgres = await postgres.fresh();
      const there = await loadDatabase({ from, into: onPostgres, move: true });
      expect(there.tables.find((table) => table.name === 'auth_user')?.rows).toBe(1);
      const held = await holdings(onPostgres);
      expect({ ...held, people: flags(held.people) }).toEqual({ ...before, people: flags(before.people) });

      const back = await open(':memory:', createClient({ url: ':memory:' }));
      await loadDatabase({ from: onPostgres, into: back.db, move: true });
      const returned = await holdings(back.db);
      expect(returned).toEqual(before);
    });

    it('refuses a Postgres database that already holds content', async () => {
      const into = await postgres.fresh();
      await new SqlSchemaRepository(into).save({ ...listings, id: 't2', key: 'pages' });
      await expect(loadDatabase({ from: await seed(), into })).rejects.toThrow(ConflictError);
    });
  });
}
