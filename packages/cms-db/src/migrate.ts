import type { Client } from '@libsql/client';
import { sql, type Kysely } from 'kysely';
import { MIGRATIONS, POSTGRES_MIGRATIONS } from './migrations.generated.js';

/** How long a server waits for another that is migrating the same Postgres database before giving up. */
export const MIGRATION_LOCK_TIMEOUT_MS = 60_000;

/**
 * Brings a SQLite, libSQL or D1 database up to date. It keeps the `__drizzle_migrations` table the
 * Drizzle migrator kept before, with the same rows, so a database made by any earlier version is
 * recognised as it is and nothing already applied runs again.
 *
 * Each migration is sent as one batch with the row that records it, which libSQL runs as one
 * transaction and D1 keeps all or none: a migration that fails part of the way through (a server
 * stopped mid-start, a statement refused) leaves nothing behind, and runs whole on the next start.
 */
export async function migrateSqlite(client: Client): Promise<void> {
  await client.execute('CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)');
  const { rows } = await client.execute('SELECT created_at FROM "__drizzle_migrations" ORDER BY created_at DESC LIMIT 1');
  const last = rows[0]?.['created_at'];
  const done = last === undefined || last === null ? -1 : Number(last);
  for (const migration of MIGRATIONS) {
    if (migration.when <= done) continue;
    await client.batch(
      [
        ...migration.statements.filter(holdsSql),
        { sql: 'INSERT INTO "__drizzle_migrations" ("hash", "created_at") VALUES (?, ?)', args: [migration.hash, migration.when] },
      ],
      'write',
    );
  }
}

/** False for a part of a migration that is only blank lines and comments. */
const holdsSql = (statement: string): boolean =>
  statement
    .split('\n')
    .some((line) => line.trim() !== '' && !line.trim().startsWith('--'));

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/**
 * Brings a Postgres database up to date, in its schema (made if missing). Everything happens in one
 * transaction that first takes a lock held for this schema alone, so when several servers start at
 * once, one migrates and the others wait for it, then find nothing left to do. A server that waits
 * longer than `MIGRATION_LOCK_TIMEOUT_MS` stops with an error rather than hanging.
 *
 * Which migrations a database has had is kept by name in `velocity_cms_migrations`, with the digest
 * of each: a migration that was changed after it was applied is refused, not run again.
 */
export async function migratePostgres<Schema>(db: Kysely<Schema>, schema: string): Promise<void> {
  await db.transaction().execute(async (tx) => {
    await sql.raw(`SET LOCAL lock_timeout = '${MIGRATION_LOCK_TIMEOUT_MS}ms'`).execute(tx);
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`velocity-cms:${schema}`}))`.execute(tx);
    await sql.raw(`CREATE SCHEMA IF NOT EXISTS ${quoted(schema)}`).execute(tx);
    await sql.raw(`SET LOCAL search_path TO ${quoted(schema)}`).execute(tx);
    await sql`CREATE TABLE IF NOT EXISTS "velocity_cms_migrations" ("tag" text PRIMARY KEY NOT NULL, "hash" text NOT NULL, "applied_at" text NOT NULL)`.execute(tx);
    const { rows } = await sql<{ tag: string; hash: string }>`SELECT tag, hash FROM "velocity_cms_migrations"`.execute(tx);
    const applied = new Map(rows.map((row) => [row.tag, row.hash]));
    for (const migration of POSTGRES_MIGRATIONS) {
      const had = applied.get(migration.tag);
      if (had !== undefined) {
        if (had !== migration.hash) {
          throw new Error(`The Postgres migration ${migration.tag} was changed after this database had it. A migration that has shipped is never edited: add a new one instead.`);
        }
        continue;
      }
      for (const statement of migration.statements) {
        if (holdsSql(statement)) await sql.raw(statement).execute(tx);
      }
      await sql`INSERT INTO "velocity_cms_migrations" ("tag", "hash", "applied_at") VALUES (${migration.tag}, ${migration.hash}, ${new Date().toISOString()})`.execute(tx);
    }
  });
}
