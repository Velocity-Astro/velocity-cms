import { createClient, type Client } from '@libsql/client';
import { Kysely, PostgresDialect, type PostgresPool } from 'kysely';
import type { Db, SqlDialect } from './dialect.js';
import { LibsqlDialect } from './libsql-dialect.js';
import { migratePostgres, migrateSqlite } from './migrate.js';
import { PgliteDialect, type PgliteLike } from './pglite-dialect.js';
import type { Tables } from './schema.js';

export type { Db, SqlDialect } from './dialect.js';

/** The Postgres schema the CMS keeps its tables in unless told otherwise. */
export const DEFAULT_POSTGRES_SCHEMA = 'velocity_cms';
/** How many connections a server keeps open to Postgres unless told otherwise. Small, for serverless hosts. */
export const DEFAULT_POOL_SIZE = 5;

export interface Database {
  readonly db: Db;
  /** The libSQL client underneath a SQLite, libSQL or D1 database. Undefined on Postgres. */
  readonly client?: Client;
  /** Releases the connections. Call it when a script or a build step is done. */
  close(): Promise<void>;
}

export type { PostgresPool } from 'kysely';

export interface DatabaseOptions {
  /**
   * Where the database is: `file:./cms/data.db` for a file on disk, `:memory:` for tests, a
   * `libsql://` address for a hosted libSQL database (Turso), or a `postgres://` (or
   * `postgresql://`) address for Postgres.
   */
  readonly url: string;
  /** Needed for a hosted libSQL database. */
  readonly authToken?: string;
  /** A libSQL client made elsewhere, for a database that is not reached by an address (Cloudflare D1). */
  readonly client?: Client;
  /** Postgres: the schema the tables are kept in. `velocity_cms` unless given. */
  readonly schema?: string;
  /** Postgres: the most connections this server keeps open. `5` unless given. */
  readonly poolSize?: number;
  /** Postgres: a pool made elsewhere (Neon's serverless `Pool`, or one with settings of its own). */
  readonly pool?: PostgresPool;
  /** Postgres run in this process (PGlite), for tests and tools. */
  readonly pglite?: PgliteLike;
  /**
   * Whether to bring the database up to date as it opens. Leave it on, except to read a database
   * that must not change, such as the one `velocity-cms load` copies from.
   */
  readonly migrate?: boolean;
}

/** True for an address of a Postgres database. */
export const isPostgresUrl = (url: string): boolean => /^postgres(ql)?:\/\//i.test(url);

/** What kind of database an address is for. */
export const dialectOf = (url: string): SqlDialect => (isPostgresUrl(url) ? 'postgres' : 'sqlite');

const SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/** Checks a Postgres schema's name: lower-case letters, digits and underscores, as an unquoted name is. */
export function schemaName(given: string | undefined): string {
  const name = given?.trim() || DEFAULT_POSTGRES_SCHEMA;
  if (!SCHEMA_NAME.test(name)) {
    throw new Error(`"${name}" cannot be the Postgres schema for the CMS. Use lower-case letters, digits and underscores, starting with a letter, such as velocity_cms.`);
  }
  return name;
}

async function postgresPool(options: DatabaseOptions): Promise<PostgresPool> {
  if (options.pool) return options.pool;
  const pg = (await import('pg')).default;
  // `int8` (a `bigint`, which `count(*)` answers) is read as a number, not as text; the rest as `pg` reads it.
  const types = {
    getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
      oid === 20 ? (value: string) => Number(value) : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser,
  };
  const size = options.poolSize ?? DEFAULT_POOL_SIZE;
  if (!Number.isInteger(size) || size < 1) throw new Error(`The Postgres pool size must be a whole number above 0, not ${String(size)}.`);
  return new pg.Pool({ connectionString: options.url, max: size, types, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 15_000 });
}

/**
 * Opens the database and brings it up to date. Migrations only move forward and are safe to run
 * on every start: the ones already applied are skipped. Every host runs the migrations bundled
 * with the code, so none needs a disk to read them from.
 */
export async function openDatabase(options: DatabaseOptions): Promise<Database> {
  if (options.pglite || isPostgresUrl(options.url)) {
    const schema = schemaName(options.schema);
    const dialect = options.pglite
      ? new PgliteDialect(options.pglite)
      : new PostgresDialect({ pool: await postgresPool(options) });
    const plain = new Kysely<Tables>({ dialect });
    try {
      if (options.migrate !== false) await migratePostgres(plain, schema);
    } catch (error) {
      await plain.destroy();
      throw error;
    }
    const kysely = plain.withSchema(schema);
    return { db: { kysely, dialect: 'postgres', schema }, close: () => plain.destroy() };
  }

  const client: Client =
    options.client ??
    createClient({
      url: options.url,
      ...(options.authToken !== undefined && { authToken: options.authToken }),
    });
  const kysely = new Kysely<Tables>({ dialect: new LibsqlDialect(client) });
  if (options.migrate !== false) await migrateSqlite(kysely);
  return { db: { kysely, dialect: 'sqlite' }, client, close: async () => client.close() };
}
