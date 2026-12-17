import { sql, type Expression, type Kysely, type RawBuilder, type SelectQueryBuilder, type Transaction } from 'kysely';
import { ConflictError } from '@velocity-astro/cms-core';
import type { Tables } from './schema.js';

/**
 * Which kind of database is underneath. The repositories are written once; this is consulted only
 * at the few places where SQLite and Postgres must be asked differently, all of them in this file
 * or in `search-index.ts`.
 */
export type SqlDialect = 'sqlite' | 'postgres';

/** The query builder over the CMS's tables, or one transaction of it. */
export type Query = Kysely<Tables> | Transaction<Tables>;

/**
 * The database as the repositories see it: the query builder and what kind of database it is.
 * `Db` is the name the rest of the CMS knows it by (sign-in, the Astro integration).
 */
export interface Db {
  readonly kysely: Kysely<Tables>;
  readonly dialect: SqlDialect;
  /**
   * The Postgres schema the tables are in (`velocity_cms` unless the site chose another). Raw
   * SQL names a table through `tableIn()`, which adds it, since the query builder adds it only to
   * the tables it names itself. Undefined on SQLite.
   */
  readonly schema?: string;
}

/**
 * Runs work that reads and then writes as one transaction. On Postgres every read inside it that
 * a write depends on locks its rows (`lockedFor`), which is what SQLite's one writer at a time
 * gives for free. A write refused because a unique key is already taken, by work that ran at the
 * same moment, is the same conflict as a revision that moved on.
 */
export async function inTransaction<Result>(db: Db, work: (tx: Transaction<Tables>) => Promise<Result>, conflict: string): Promise<Result> {
  try {
    return await db.kysely.transaction().execute(work);
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError(conflict);
    throw error;
  }
}

/**
 * A read that a write in the same transaction depends on. On Postgres the rows it finds are locked
 * until the transaction ends, so two saves of the same thing can't both pass the same check. SQLite
 * (and D1) let one writer in at a time, so there is nothing to add.
 */
export const lockedFor = <Query extends SelectQueryBuilder<Tables, keyof Tables, object>>(db: Db, query: Query): Query =>
  db.dialect === 'postgres' ? (query.forUpdate() as Query) : query;

/**
 * A text column to sort by, compared letter code by letter code as SQLite does. Postgres would
 * otherwise sort by the database's language rules, which can put `a-b` after `ab` and vary from
 * one server to the next, so lists come out in the same order on every database.
 */
export const byText = (db: Db, column: string): RawBuilder<string> =>
  db.dialect === 'postgres' ? sql<string>`${sql.ref(column)} collate "C"` : sql<string>`${sql.ref(column)}`;

/** A table named in raw SQL: in the site's schema on Postgres. */
export const tableIn = (db: Db, name: string): RawBuilder<unknown> => sql.table(db.schema === undefined ? name : `${db.schema}.${name}`);

/** A JSON value as stored (text). */
export const json = (value: unknown): string => JSON.stringify(value);
/** A JSON value as read back. */
export const parsed = <Value>(text: string): Value => JSON.parse(text) as Value;
/** A JSON value that may be missing. */
export const parsedOrNull = <Value>(text: string | null): Value | null => (text === null ? null : parsed<Value>(text));

/** A whole number as read: Postgres may hand a `bigint` over as text. */
export const whole = (value: number | string | bigint): number => Number(value);
/** A yes or no as read: `0` or `1` from SQLite, a boolean from Postgres. */
export const flag = (value: boolean | number | string): boolean => value === true || value === 1 || value === '1' || value === 't';

/**
 * Words compared without regard to case. SQLite's `lower()` folds only ASCII letters, so text is
 * compared the same way on both: lower-cased by the database, against a pattern lower-cased here.
 */
export const lowered = (column: Expression<unknown> | string): RawBuilder<string> =>
  typeof column === 'string' ? sql<string>`lower(${sql.ref(column)})` : sql<string>`lower(${column})`;

/** True for a refusal because a unique key or primary key is already taken. */
export function isUniqueViolation(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== null && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const { code, message } = current as { code?: unknown; message?: unknown };
    // Postgres: unique_violation. SQLite and libSQL: SQLITE_CONSTRAINT_PRIMARYKEY / _UNIQUE.
    if (code === '23505' || code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || code === 'SQLITE_CONSTRAINT_UNIQUE') return true;
    if (typeof message === 'string' && /UNIQUE constraint failed|duplicate key value violates unique constraint/i.test(message)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
