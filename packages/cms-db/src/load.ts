import { createClient } from '@libsql/client';
import { Kysely, sql } from 'kysely';
import { ConflictError, type SearchDocument } from '@velocity-astro/cms-core';
import { tableIn, type Db } from './dialect.js';
import { LibsqlDialect } from './libsql-dialect.js';
import type { Tables } from './schema.js';
import { SqlSearchIndex } from './search-index.js';

/** What `loadDatabase` copied, table by table. */
export interface LoadReport {
  readonly tables: ReadonlyArray<{ readonly name: string; readonly rows: number }>;
  /**
   * Tables of the starting database that held rows and were not copied, because they hold people,
   * what visitors sent or a site's own settings (`isKeptOut`). Empty for a clean starting database,
   * and always empty with `move`.
   */
  readonly left: ReadonlyArray<{ readonly name: string; readonly rows: number }>;
}

export interface LoadOptions {
  /** The database to copy from, such as a template's `cms/seed.db`, or a site moving to another database. Only read. */
  readonly from: Db;
  /** The site's database, already opened (and so migrated) by `openDatabase`. */
  readonly into: Db;
  /** Told each table as it is copied. */
  readonly onTable?: (name: string, rows: number) => void;
  /**
   * Copy every table, people, sign-in, what visitors sent and settings included: for a site moving
   * to another database. Leave it off for a starting database (a template's `cms/seed.db`), whose
   * people and settings are never brought (`isKeptOut`).
   */
  readonly move?: boolean;
}

/** The tables the migrators keep for themselves: the target already has its own. */
const OWN = new Set(['__drizzle_migrations', 'velocity_cms_migrations']);

/** Search is copied through the target's own index, which makes what Postgres searches by. */
const SEARCH = 'search_documents';

/**
 * Tables that belong to one site and never to a starting database: what visitors sent, the people
 * a site keeps in touch with, its own settings and keys, plugins' settings and secrets, and likes.
 * Copied, a person in a template's database would be an owner of every site made from it.
 */
const SITE_OWN = new Set([
  'form_submissions',
  'contacts',
  'contact_notes',
  'deals',
  'entry_like',
  'entry_presence',
  'plugin_data',
  'site_settings',
]);

/** Whether a table is left out of a copy: everyone who signs in, and how (`auth_*`), and `SITE_OWN`. */
export const isKeptOut = (table: string): boolean => table.startsWith('auth_') || SITE_OWN.has(table);

/**
 * Rows sent together. A batch is kept whole or not at all, and is kept small enough for a D1
 * database reached over the network, which takes a request of a few megabytes at most.
 */
const BATCH_ROWS = 50;
const BATCH_BYTES = 512 * 1024;

type Value = string | number | bigint | boolean | Uint8Array | ArrayBuffer | null;
type Row = Record<string, Value>;

const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;

const sizeOf = (value: Value): number => {
  if (typeof value === 'string') return value.length * 2;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  return 8;
};

interface Column {
  readonly name: string;
  /** A yes or no: `boolean` on Postgres. SQLite keeps it as 0 or 1. */
  readonly isFlag: boolean;
}

interface Table {
  readonly name: string;
  readonly columns: readonly Column[];
  readonly parents: readonly string[];
}

/** The CMS's tables in a database, with their columns and the tables they point at. */
async function tablesOf(db: Db): Promise<Map<string, Table>> {
  return db.dialect === 'postgres' ? postgresTables(db) : sqliteTables(db);
}

async function sqliteTables(db: Db): Promise<Map<string, Table>> {
  const { rows } = await sql<{ name: string; sql: string }>`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL ORDER BY rowid`.execute(db.kysely);
  // A virtual table (the search index) keeps its rows in tables of its own, named after it: those
  // are copied by copying it, never by hand.
  const shadows = rows.filter((row) => /^\s*create\s+virtual\s+table/i.test(row.sql)).map((row) => `${row.name}_`);
  const tables = new Map<string, Table>();
  for (const { name } of rows) {
    if (name.startsWith('sqlite_') || OWN.has(name) || shadows.some((prefix) => name.startsWith(prefix))) continue;
    const columns = await sql<{ name: string }>`SELECT name FROM pragma_table_info(${name})`.execute(db.kysely);
    const parents = await sql<{ table: string }>`SELECT "table" FROM pragma_foreign_key_list(${name})`.execute(db.kysely);
    tables.set(name, {
      name,
      columns: columns.rows.map((column) => ({ name: column.name, isFlag: false })),
      parents: parents.rows.map((parent) => parent.table),
    });
  }
  return tables;
}

async function postgresTables(db: Db): Promise<Map<string, Table>> {
  const schema = db.schema ?? 'public';
  const columns = await sql<{ table_name: string; column_name: string; data_type: string }>`
    SELECT c.table_name, c.column_name, c.data_type
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = ${schema} AND t.table_type = 'BASE TABLE'
    ORDER BY c.table_name, c.ordinal_position`.execute(db.kysely);
  const parents = await sql<{ child: string; parent: string }>`
    SELECT child.relname AS child, parent.relname AS parent
    FROM pg_constraint k
    JOIN pg_class child ON child.oid = k.conrelid
    JOIN pg_class parent ON parent.oid = k.confrelid
    JOIN pg_namespace space ON space.oid = child.relnamespace
    WHERE k.contype = 'f' AND space.nspname = ${schema}`.execute(db.kysely);
  const tables = new Map<string, { name: string; columns: Column[]; parents: string[] }>();
  for (const row of columns.rows) {
    if (OWN.has(row.table_name)) continue;
    const table = tables.get(row.table_name) ?? { name: row.table_name, columns: [], parents: [] };
    // What Postgres searches by is made from the words by the index, never copied.
    if (row.data_type !== 'tsvector') table.columns.push({ name: row.column_name, isFlag: row.data_type === 'boolean' });
    tables.set(row.table_name, table);
  }
  for (const row of parents.rows) tables.get(row.child)?.parents.push(row.parent);
  return tables;
}

/** Every table after the tables it points at, so each row's parent is there before it. */
function inOrder(tables: readonly Table[]): Table[] {
  const byName = new Map(tables.map((table) => [table.name, table]));
  const done = new Set<string>();
  const ordered: Table[] = [];
  const visit = (table: Table, seen: Set<string>): void => {
    if (done.has(table.name) || seen.has(table.name)) return;
    seen.add(table.name);
    for (const parent of table.parents) {
      const found = byName.get(parent);
      if (found && found.name !== table.name) visit(found, seen);
    }
    done.add(table.name);
    ordered.push(table);
  };
  for (const table of tables) visit(table, new Set());
  return ordered;
}

/** A value as the target keeps it: a yes or no is a boolean on Postgres and 0 or 1 on SQLite. */
function valueFor(into: Db, column: Column, value: Value): Value {
  if (value === null) return null;
  if (into.dialect === 'postgres' && column.isFlag) return value === true || value === 1 || value === '1' || value === 1n;
  if (into.dialect === 'sqlite' && typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

async function isEmpty(into: Db, tables: Map<string, Table>): Promise<boolean> {
  for (const table of ['content_types', 'entries', 'auth_user']) {
    if (!tables.has(table)) continue;
    const { rows } = await sql<{ n: number | string }>`SELECT count(*) AS n FROM ${tableIn(into, table)}`.execute(into.kysely);
    if (Number(rows[0]?.n ?? 0) > 0) return false;
  }
  return true;
}

/**
 * Copies a database into the site's own, which must hold no content yet: how a template's
 * starting content (`cms/seed.db`) becomes a site's, and, with `move`, how a site moves from one
 * database to another, on any database the CMS runs on (SQLite, libSQL, D1 and Postgres, either way).
 * Without `move`, people, sign-in, what visitors sent and a site's own settings are never copied
 * (`isKeptOut`): a person in a template's database would otherwise be an owner of every site made
 * from it. With `move`, every table is copied, since the site is the same one.
 *
 * It copies rows, never the file, so it works where there is no file to copy (D1, a hosted
 * database). Every value is sent as a bound value, so no statement is larger than its SQL, which D1
 * limits. Columns the two databases share are copied; a column only the site's has keeps its
 * default. Search is copied through the site's own index. The site's own migrations are left as
 * they are, since `openDatabase` already ran them.
 */
export async function loadDatabase({ from, into, onTable, move }: LoadOptions): Promise<LoadReport> {
  const target = await tablesOf(into);
  if (!(await isEmpty(into, target))) {
    throw new ConflictError('The site\'s database already holds content or people, so nothing was loaded into it. Load into a new, empty database: on Cloudflare, make a new D1 database and bind it in place of this one.');
  }
  const all = [...(await tablesOf(from)).values()];
  const left: Array<{ name: string; rows: number }> = [];
  if (!move) {
    for (const table of all.filter((one) => isKeptOut(one.name))) {
      const { rows } = await sql<{ n: number | string }>`SELECT count(*) AS n FROM ${tableIn(from, table.name)}`.execute(from.kysely);
      const held = Number(rows[0]?.n ?? 0);
      if (held > 0) left.push({ name: table.name, rows: held });
    }
  }
  const source = all.filter((table) => target.has(table.name) && (move === true || !isKeptOut(table.name)));
  const report: Array<{ name: string; rows: number }> = [];
  for (const table of inOrder(source)) {
    const theirs = new Map((target.get(table.name)?.columns ?? []).map((column) => [column.name, column]));
    const columns = table.columns.map((column) => theirs.get(column.name)).filter((column): column is Column => column !== undefined);
    if (columns.length === 0) continue;
    const names = columns.map((column) => column.name);
    const { rows } = await sql<Row>`SELECT ${sql.join(names.map((name) => sql.ref(name)))} FROM ${tableIn(from, table.name)}`.execute(from.kysely);
    if (table.name === SEARCH) await copySearch(into, rows);
    else await copyRows(into, table.name, columns, rows);
    report.push({ name: table.name, rows: rows.length });
    onTable?.(table.name, rows.length);
  }
  return { tables: report, left };
}

async function copyRows(into: Db, table: string, columns: readonly Column[], rows: readonly Row[]): Promise<void> {
  const list = sql.raw(columns.map((column) => quote(column.name)).join(', '));
  let batch: Row[] = [];
  let bytes = 0;
  const send = async (): Promise<void> => {
    if (batch.length === 0) return;
    // One statement a row, so none binds more values than D1 takes (100); the batch is one transaction.
    const sending = batch;
    await into.kysely.transaction().execute(async (tx) => {
      for (const row of sending) {
        const values = sql.join(columns.map((column) => valueFor(into, column, row[column.name] ?? null)));
        await sql`INSERT INTO ${tableIn(into, table)} (${list}) VALUES (${values})`.execute(tx);
      }
    });
    batch = [];
    bytes = 0;
  };
  for (const row of rows) {
    const size = columns.reduce((sum, column) => sum + sizeOf(row[column.name] ?? null), 0);
    if (batch.length >= BATCH_ROWS || (batch.length > 0 && bytes + size > BATCH_BYTES)) await send();
    batch.push(row);
    bytes += size;
  }
  await send();
}

async function copySearch(into: Db, rows: readonly Row[]): Promise<void> {
  const index = new SqlSearchIndex(into);
  const text = (value: Value | undefined): string => (value === null || value === undefined ? '' : String(value));
  for (let start = 0; start < rows.length; start += BATCH_ROWS) {
    const documents: SearchDocument[] = rows.slice(start, start + BATCH_ROWS).map((row) => ({
      id: text(row['id']),
      locale: text(row['locale']),
      url: text(row['url']),
      title: text(row['title']),
      body: text(row['body']),
    }));
    await index.put(documents);
  }
}

/** `loadDatabase` from a SQLite file on this computer, such as a template's `cms/seed.db`. */
export async function loadDatabaseFile(file: string, into: Db, onTable?: (name: string, rows: number) => void, options: { readonly move?: boolean } = {}): Promise<LoadReport> {
  const client = createClient({ url: `file:${file}` });
  const from = new Kysely<Tables>({ dialect: new LibsqlDialect(client) });
  try {
    return await loadDatabase({ from: { kysely: from, dialect: 'sqlite' }, into, ...(onTable && { onTable }), ...(options.move !== undefined && { move: options.move }) });
  } finally {
    client.close();
  }
}
