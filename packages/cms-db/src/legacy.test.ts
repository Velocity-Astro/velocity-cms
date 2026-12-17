import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS } from './migrations.generated.js';
import {
  openDatabase,
  SqlContactRepository,
  SqlDealRepository,
  SqlEntryRepository,
  SqlFormRepository,
  SqlLikeStore,
  SqlMediaRepository,
  SqlPluginStore,
  SqlSchemaRepository,
  SqlSearchIndex,
  SqlSettingsStore,
  SqlSubmissionRepository,
  type Database,
} from './index.js';

// `fixtures/beta-42.sql` is a database made by the last release on Drizzle (0.1.0-beta.42): every
// site that runs today has one like it. Opening it must change nothing and read everything.
const dump = readFileSync(new URL('../fixtures/beta-42.sql', import.meta.url), 'utf8');

const schemaOf = async (client: Client): Promise<string[]> =>
  (await client.execute("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'search_documents_%' ORDER BY name")).rows.map((row) => String(row['sql']).replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')'));

let opened: Database | undefined;
afterEach(async () => {
  await opened?.close();
  opened = undefined;
});

async function legacyFile(): Promise<{ url: string; before: string[]; rows: number }> {
  const url = `file:${join(mkdtempSync(join(tmpdir(), 'cms-db-legacy-')), 'data.db')}`;
  const client = createClient({ url });
  await client.executeMultiple(dump);
  const before = await schemaOf(client);
  const rows = Number((await client.execute('SELECT count(*) AS n FROM __drizzle_migrations')).rows[0]?.['n']);
  client.close();
  return { url, before, rows };
}

describe('a database made before Kysely', () => {
  it('opens with no migration run again and no table, index or column changed', async () => {
    const { url, before, rows } = await legacyFile();
    expect(rows).toBe(MIGRATIONS.length);
    opened = await openDatabase({ url });
    const client = opened.client as Client;
    expect(await schemaOf(client)).toEqual(before);
    expect(Number((await client.execute('SELECT count(*) AS n FROM __drizzle_migrations')).rows[0]?.['n'])).toBe(MIGRATIONS.length);
  });

  it('is the same database a new site gets', async () => {
    const { before } = await legacyFile();
    opened = await openDatabase({ url: ':memory:' });
    expect(await schemaOf(opened.client as Client)).toEqual(before);
  });

  it('reads back everything it holds, and takes new saves', async () => {
    const { url } = await legacyFile();
    opened = await openDatabase({ url });
    const { db } = opened;
    const entries = new SqlEntryRepository(db);
    const entry = await entries.get('e1');
    expect(entry).toMatchObject({ slug: 'hello', revision: 2, data: { f1: 'Hello again' }, published: { slug: 'hello', data: { f1: 'Héllo wörld' }, revision: 1 } });
    expect((await entries.history('e1')).map((revision) => revision.revision)).toEqual([2, 1]);
    expect((await entries.find({ search: 'AGAIN' })).items.map((one) => one.id)).toEqual(['e1']);
    await entries.save({ ...(entry as NonNullable<typeof entry>), revision: 3, data: { f1: 'Third' } }, { expectedRevision: 2, actorId: 'u1' });
    expect((await entries.history('e1')).map((revision) => revision.revision)).toEqual([3, 2, 1]);

    expect((await new SqlSchemaRepository(db).getByKey('posts'))?.likes).toEqual({ showCount: true });
    expect((await new SqlFormRepository(db).getByKey('contact'))?.notify).toEqual(['office@example.com']);
    expect((await new SqlSubmissionRepository(db).get('s1'))?.email).toBe('ana@example.com');
    const contacts = new SqlContactRepository(db);
    expect((await contacts.get('c1'))?.source).toEqual({ formId: 'm1', page: '/contact/' });
    expect((await contacts.notes('c1')).map((note) => note.text)).toEqual(['Called back.']);
    expect((await new SqlDealRepository(db).get('d1'))?.value).toBe(450000);
    expect(await new SqlLikeStore(db).counts('t1', ['e1'])).toEqual({ e1: 1 });
    expect(await new SqlSettingsStore(db).get('mail')).toMatchObject({ value: { from: 'site@example.com' }, revision: 1 });
    expect(await new SqlPluginStore(db).get('seo', 'enabled')).toBe(true);
    expect((await new SqlMediaRepository(db).get('kitchen'))?.size).toBe(123456);
    const found = await new SqlSearchIndex(db).search({ text: 'hello world' });
    expect(found.hits.map((hit) => hit.url)).toEqual(['/blog/hello/']);
  });
});
