/**
 * The databases the CMS's tests run on, for any package whose tests reach the database: SQLite in
 * memory and Postgres in this process (PGlite, `@electric-sql/pglite`, which the test's own package
 * installs) always, and a real Postgres server when `VELOCITY_CMS_TEST_POSTGRES_URL` names one,
 * such as postgres://postgres:postgres@localhost:5432/cms_test. For tests only.
 *
 * ```ts
 * for (const database of testDatabases()) describe(database.name, () => { … await database.fresh() … });
 * ```
 */
import { randomUUID } from 'node:crypto';
import { sql, type PostgresPool } from 'kysely';
import { openDatabase, type Database } from './database.js';
import { tableIn, type Db } from './dialect.js';
import type { PgliteLike } from './pglite-dialect.js';

export interface TestDatabase {
  readonly name: string;
  /** A database with every table and nothing in them. */
  fresh(): Promise<Db>;
  /** A second way in to the same database, as another server would have (real Postgres only). */
  another?(): Promise<Db>;
  close(): Promise<void>;
}

export const POSTGRES_URL = process.env['VELOCITY_CMS_TEST_POSTGRES_URL'];

/** Empties every table of a Postgres schema, which is much faster than migrating a new one each test. */
async function emptied(db: Db): Promise<Db> {
  const { rows } = await sql<{ name: string }>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = ${db.schema ?? 'public'} AND table_type = 'BASE TABLE' AND table_name <> 'velocity_cms_migrations'`.execute(db.kysely);
  if (rows.length > 0) await sql`TRUNCATE ${sql.join(rows.map((row) => tableIn(db, row.name)))} CASCADE`.execute(db.kysely);
  return db;
}

export function sqliteMemory(): TestDatabase {
  const opened: Database[] = [];
  return {
    name: 'SQLite',
    async fresh() {
      const database = await openDatabase({ url: ':memory:' });
      opened.push(database);
      return database.db;
    },
    async close() {
      await Promise.all(opened.map((database) => database.close()));
    },
  };
}

export function pglite(): TestDatabase {
  let database: Database | undefined;
  return {
    name: 'PGlite',
    async fresh() {
      if (!database) {
        const { PGlite } = await import('@electric-sql/pglite');
        database = await openDatabase({ url: 'postgres://pglite', pglite: new PGlite() as unknown as PgliteLike });
      }
      return emptied(database.db);
    },
    async close() {
      await database?.close();
    },
  };
}

export function realPostgres(url: string): TestDatabase {
  const pool = import('pg').then(({ default: pg }) => new pg.Pool({ connectionString: url, max: 10 }));
  // Each database the tests open borrows the one pool and leaves it open for the others.
  const borrowed = async (): Promise<PostgresPool> => {
    const shared = await pool;
    return { options: shared.options, connect: () => shared.connect(), end: async () => {} };
  };
  const schema = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let database: Database | undefined;
  const open = async () => openDatabase({ url, schema, pool: await borrowed() });
  return {
    name: 'Postgres',
    async fresh() {
      database ??= await open();
      return emptied(database.db);
    },
    async another() {
      const other = await open();
      database ??= other;
      return other.db;
    },
    async close() {
      if (database) await sql`DROP SCHEMA IF EXISTS ${sql.id(schema)} CASCADE`.execute(database.db.kysely);
      await (await pool).end();
    },
  };
}

/** Every database to run a test on here. */
export function testDatabases(): TestDatabase[] {
  return [sqliteMemory(), pglite(), ...(POSTGRES_URL ? [realPostgres(POSTGRES_URL)] : [])];
}
