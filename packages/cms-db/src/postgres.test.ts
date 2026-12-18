import { PGlite } from '@electric-sql/pglite';
import { Kysely, sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, POSTGRES_MIGRATIONS } from './migrations.generated.js';
import { migratePostgres, openDatabase, PgliteDialect, schemaName, type Database, type Db, type PgliteLike } from './index.js';
import { POSTGRES_URL, realPostgres } from './testing.js';

const opened: Database[] = [];
afterAll(() => Promise.all(opened.map((database) => database.close())));
const keep = (database: Database): Database => {
  opened.push(database);
  return database;
};
const onPglite = async (schema?: string): Promise<{ database: Database; pglite: PGlite }> => {
  const pglite = new PGlite();
  const database = keep(await openDatabase({ url: 'postgres://pglite', pglite: pglite as unknown as PgliteLike, ...(schema && { schema }) }));
  return { database, pglite };
};

interface Shape {
  readonly columns: Record<string, Record<string, { readonly nullable: boolean }>>;
  readonly unique: readonly string[];
}

const OWN = new Set(['__drizzle_migrations', 'velocity_cms_migrations']);

async function sqliteShape(db: Db): Promise<Shape> {
  const tables = await sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'search_documents_%'`.execute(db.kysely);
  const columns: Record<string, Record<string, { nullable: boolean }>> = {};
  for (const { name } of tables.rows) {
    if (OWN.has(name)) continue;
    const info = await sql<{ name: string; notnull: number; pk: number }>`SELECT name, "notnull", pk FROM pragma_table_info(${name})`.execute(db.kysely);
    // FTS5 says nothing of NOT NULL; the search table's columns are always given.
    columns[name] = Object.fromEntries(info.rows.map((column) => [column.name, { nullable: name === 'search_documents' ? false : column.notnull === 0 && column.pk === 0 }]));
  }
  const unique = await sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'index' AND sql LIKE 'CREATE UNIQUE%' ORDER BY name`.execute(db.kysely);
  return { columns, unique: unique.rows.map((row) => row.name) };
}

async function postgresShape(db: Db): Promise<Shape> {
  const schema = db.schema ?? 'public';
  const rows = await sql<{ table_name: string; column_name: string; is_nullable: string }>`
    SELECT table_name, column_name, is_nullable FROM information_schema.columns WHERE table_schema = ${schema}`.execute(db.kysely);
  const columns: Record<string, Record<string, { nullable: boolean }>> = {};
  for (const row of rows.rows) {
    if (OWN.has(row.table_name) || (row.table_name === 'search_documents' && row.column_name === 'words')) continue;
    (columns[row.table_name] ??= {})[row.column_name] = { nullable: row.is_nullable === 'YES' };
  }
  const unique = await sql<{ name: string }>`
    SELECT indexname AS name FROM pg_indexes WHERE schemaname = ${schema} AND indexdef LIKE 'CREATE UNIQUE%' AND indexname NOT LIKE '%_pkey' ORDER BY indexname`.execute(db.kysely);
  return { columns, unique: unique.rows.map((row) => row.name) };
}

describe('Postgres', () => {
  it('has the same tables, columns and unique keys as SQLite', async () => {
    const onSqlite = keep(await openDatabase({ url: ':memory:' }));
    const { database } = await onPglite();
    const expected = await sqliteShape(onSqlite.db);
    expect(Object.keys(expected.columns)).toEqual(expect.arrayContaining(['entries', 'revisions', 'auth_user', 'search_documents', 'deals']));
    expect(expected.unique.length).toBeGreaterThan(5);
    expect(await postgresShape(database.db)).toEqual(expected);
  });

  it('keeps its tables in the schema it is given, velocity_cms unless told', async () => {
    const { database, pglite } = await onPglite('site_two');
    expect(database.db.schema).toBe('site_two');
    const { rows } = await pglite.query<{ n: number }>("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'site_two' AND table_name = 'entries'");
    expect(rows[0]?.n).toBe(1);
    expect(schemaName(undefined)).toBe('velocity_cms');
    expect(() => schemaName('Robert"); DROP')).toThrow(/cannot be the Postgres schema/);
  });

  it('runs each migration once, and refuses one that was changed after it was applied', async () => {
    const { pglite } = await onPglite();
    const plain = new Kysely<unknown>({ dialect: new PgliteDialect({ query: pglite.query.bind(pglite), close: async () => {} } as PgliteLike) });
    await migratePostgres(plain, 'velocity_cms');
    const { rows } = await pglite.query<{ tag: string }>('SELECT tag FROM velocity_cms.velocity_cms_migrations ORDER BY tag');
    expect(rows.map((row) => row.tag)).toEqual(POSTGRES_MIGRATIONS.map((migration) => migration.tag));
    await pglite.query("UPDATE velocity_cms.velocity_cms_migrations SET hash = 'other' WHERE tag = '0000_baseline'");
    await expect(migratePostgres(plain, 'velocity_cms')).rejects.toThrow(/was changed after this database had it/);
  });

  it('covers every SQLite migration of the baseline', () => {
    expect(MIGRATIONS.at(20)?.tag).toBe('0020_entry_likes');
  });
});

describe.runIf(POSTGRES_URL)('a real Postgres server', () => {
  const server = POSTGRES_URL ? realPostgres(POSTGRES_URL) : undefined;
  afterAll(() => server?.close());

  it('lets one server migrate while the others that start at the same moment wait, then find nothing to do', async () => {
    const found = await Promise.all(Array.from({ length: 4 }, () => server?.another?.()));
    const db = found[0] as Db;
    const { rows } = await sql<{ n: number }>`SELECT count(*) AS n FROM ${sql.table(`${db.schema}.velocity_cms_migrations`)}`.execute(db.kysely);
    expect(Number(rows[0]?.n)).toBe(POSTGRES_MIGRATIONS.length);
  });
});
