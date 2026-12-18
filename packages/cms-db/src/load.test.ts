import { createClient, type Client, type InValue } from '@libsql/client';
import { afterAll, describe, expect, it } from 'vitest';
import { ConflictError, type ContentTypeDef } from '@velocity-astro/cms-core';
import { d1Client, isKeptOut, loadDatabase, openDatabase, SqliteSchemaRepository, SqliteSearchIndex, type D1Binding, type D1Statement, type Database } from './index.js';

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
afterAll(() => opened.forEach((database) => database.close()));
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
async function seed(): Promise<Client> {
  const raw = createClient({ url: ':memory:' });
  const database = await open(':memory:', raw);
  await new SqliteSchemaRepository(database.db).save(listings);
  await new SqliteSearchIndex(database.db).put([{ id: 'p1', locale: 'en', url: '/about/', title: 'About the lake house', body: 'Two blocks from the water.' }]);
  return raw;
}

describe('loading a starting database', () => {
  it('copies content and the search index into an empty D1 database, with no statement too large', async () => {
    const from = await seed();
    const binding = fakeD1(createClient({ url: ':memory:' }));
    const into = await open('d1:DB', d1Client(binding));
    const report = await loadDatabase({ from, into: into.client });
    expect(report.tables.find((table) => table.name === 'content_types')?.rows).toBe(1);
    expect((await new SqliteSchemaRepository(into.db).getByKey('listings'))?.label['es']).toHaveLength(150_000);
    const found = await new SqliteSearchIndex(into.db).search({ text: 'lake' });
    expect(found.hits.map((hit) => hit.url)).toEqual(['/about/']);
    // The index's own tables are filled by the index, never copied by hand.
    expect(binding.sql.some((sql) => /search_documents_(data|idx|content|docsize|config)/.test(sql))).toBe(false);
  });

  it('copies into an empty libSQL database the same way', async () => {
    const from = await seed();
    const into = await open(':memory:', createClient({ url: ':memory:' }));
    await loadDatabase({ from, into: into.client });
    expect(await new SqliteSchemaRepository(into.db).list()).toHaveLength(1);
  });

  it("leaves out people, sign-in, what visitors sent and the site's own settings, and says so", async () => {
    const from = await seed();
    await from.execute({
      sql: 'INSERT INTO auth_user (id, name, email, email_verified, role, created_at, updated_at) VALUES (?, ?, ?, 1, ?, 0, 0)',
      args: ['u1', 'Template author', 'author@example.com', 'owner'],
    });
    await from.execute({ sql: 'INSERT INTO site_settings (key, value, revision) VALUES (?, ?, 1)', args: ['email', '{}'] });
    const into = await open(':memory:', createClient({ url: ':memory:' }));
    const report = await loadDatabase({ from, into: into.client });
    expect([...report.left].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'auth_user', rows: 1 },
      { name: 'site_settings', rows: 1 },
    ]);
    expect(report.tables.some((table) => isKeptOut(table.name))).toBe(false);
    const people = await into.client.execute('SELECT count(*) AS n FROM auth_user');
    expect(Number(people.rows[0]?.['n'])).toBe(0);
    expect(await new SqliteSchemaRepository(into.db).list()).toHaveLength(1);
  });

  it('refuses a database that already holds content, and changes nothing in it', async () => {
    const from = await seed();
    const into = await open(':memory:', createClient({ url: ':memory:' }));
    await new SqliteSchemaRepository(into.db).save({ ...listings, id: 't2', key: 'pages' });
    await expect(loadDatabase({ from, into: into.client })).rejects.toThrow(ConflictError);
    expect((await new SqliteSchemaRepository(into.db).list()).map((type) => type.key)).toEqual(['pages']);
  });
});
