import { createClient, type Client, type InStatement, type InValue } from '@libsql/client';
import { ConflictError } from '@velocity-astro/cms-core';

/** What `loadDatabase` copied, table by table. */
export interface LoadReport {
  readonly tables: ReadonlyArray<{ readonly name: string; readonly rows: number }>;
  /**
   * Tables of the starting database that held rows and were not copied, because they hold people,
   * what visitors sent or a site's own settings (`isKeptOut`). Empty for a clean starting database.
   */
  readonly left: ReadonlyArray<{ readonly name: string; readonly rows: number }>;
}

export interface LoadOptions {
  /** The database to copy from, such as a template's `cms/seed.db`. Only read. */
  readonly from: Client;
  /** The site's database, already opened (and so migrated) by `openDatabase`. */
  readonly into: Client;
  /** Told each table as it is copied. */
  readonly onTable?: (name: string, rows: number) => void;
}

/** The tables the migrator keeps for itself: the target already has its own. */
const OWN = new Set(['__drizzle_migrations']);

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
 * Statements sent together. A batch is kept whole or not at all, and is kept small enough for a
 * D1 database reached over the network, which takes a request of a few megabytes at most.
 */
const BATCH_ROWS = 50;
const BATCH_BYTES = 512 * 1024;

const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;

const sizeOf = (value: InValue): number => {
  if (typeof value === 'string') return value.length * 2;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  return 8;
};

interface Table {
  readonly name: string;
  readonly virtual: boolean;
}

async function tablesOf(client: Client): Promise<Table[]> {
  const result = await client.execute("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL ORDER BY rowid");
  const all = result.rows.map((row) => ({ name: String(row['name']), virtual: /^\s*create\s+virtual\s+table/i.test(String(row['sql'])) }));
  // A virtual table (the search index) keeps its rows in tables of its own, named after it: those
  // are copied by copying it, never by hand.
  const virtual = all.filter((table) => table.virtual).map((table) => `${table.name}_`);
  return all.filter((table) => !table.name.startsWith('sqlite_') && !OWN.has(table.name) && !virtual.some((prefix) => table.name.startsWith(prefix)));
}

async function columnsOf(client: Client, table: string): Promise<string[]> {
  const result = await client.execute(`PRAGMA table_info(${quote(table)})`);
  return result.rows.map((row) => String(row['name']));
}

async function parentsOf(client: Client, table: string): Promise<string[]> {
  const result = await client.execute(`PRAGMA foreign_key_list(${quote(table)})`);
  return result.rows.map((row) => String(row['table']));
}

/** Every table after the tables it points at, so each row's parent is there before it. */
async function inOrder(client: Client, tables: Table[]): Promise<Table[]> {
  const parents = new Map<string, string[]>();
  for (const table of tables) parents.set(table.name, table.virtual ? [] : await parentsOf(client, table.name));
  const done = new Set<string>();
  const ordered: Table[] = [];
  const visit = (table: Table, seen: Set<string>): void => {
    if (done.has(table.name) || seen.has(table.name)) return;
    seen.add(table.name);
    for (const parent of parents.get(table.name) ?? []) {
      const found = tables.find((one) => one.name === parent);
      if (found && found.name !== table.name) visit(found, seen);
    }
    done.add(table.name);
    ordered.push(table);
  };
  for (const table of tables) visit(table, new Set());
  return ordered;
}

/**
 * Copies a database's content into the site's own, which must hold no content yet: how a template's
 * starting content (`cms/seed.db`) becomes a site's, on any database the CMS runs on, D1 included.
 * People, sign-in, what visitors sent and a site's own settings are never copied (`isKeptOut`).
 *
 * It copies rows, never the file, so it works where there is no file to copy (D1, a hosted libSQL
 * database). Every value is sent as a bound value, so no statement is larger than its SQL, which D1
 * limits. Columns the two databases share are copied; a column only the site's has keeps its default.
 * The site's own migrations are left as they are, since `openDatabase` already ran them.
 */
export async function loadDatabase({ from, into, onTable }: LoadOptions): Promise<LoadReport> {
  const target = new Map((await tablesOf(into)).map((table) => [table.name, table]));
  for (const table of ['content_types', 'entries', 'auth_user']) {
    if (!target.has(table)) continue;
    const held = await into.execute(`SELECT count(*) AS n FROM ${quote(table)}`);
    if (Number(held.rows[0]?.['n'] ?? 0) > 0) {
      throw new ConflictError('The site\'s database already holds content or people, so nothing was loaded into it. Load into a new, empty database: on Cloudflare, make a new D1 database and bind it in place of this one.');
    }
  }
  const all = await tablesOf(from);
  const left: Array<{ name: string; rows: number }> = [];
  for (const table of all.filter((one) => isKeptOut(one.name))) {
    const held = await from.execute(`SELECT count(*) AS n FROM ${quote(table.name)}`);
    const rows = Number(held.rows[0]?.['n'] ?? 0);
    if (rows > 0) left.push({ name: table.name, rows });
  }
  const source = all.filter((table) => target.has(table.name) && !isKeptOut(table.name));
  const report: Array<{ name: string; rows: number }> = [];
  for (const table of await inOrder(from, source)) {
    const theirs = new Set(await columnsOf(into, table.name));
    const columns = (await columnsOf(from, table.name)).filter((column) => theirs.has(column));
    if (columns.length === 0) continue;
    const list = columns.map(quote).join(', ');
    const insert = `INSERT INTO ${quote(table.name)} (${list}) VALUES (${columns.map(() => '?').join(', ')})`;
    const rows = await from.execute(`SELECT ${list} FROM ${quote(table.name)}`);
    let batch: InStatement[] = [];
    let bytes = 0;
    const send = async (): Promise<void> => {
      if (batch.length > 0) await into.batch(batch, 'write');
      batch = [];
      bytes = 0;
    };
    for (const row of rows.rows) {
      const args = columns.map((_, index) => row[index] as InValue);
      const size = args.reduce((sum: number, value) => sum + sizeOf(value), 0);
      if (batch.length >= BATCH_ROWS || (batch.length > 0 && bytes + size > BATCH_BYTES)) await send();
      batch.push({ sql: insert, args });
      bytes += size;
    }
    await send();
    report.push({ name: table.name, rows: rows.rows.length });
    onTable?.(table.name, rows.rows.length);
  }
  return { tables: report, left };
}

/** `loadDatabase` from a SQLite file on this computer, such as a template's `cms/seed.db`. */
export async function loadDatabaseFile(file: string, into: Client, onTable?: (name: string, rows: number) => void): Promise<LoadReport> {
  const from = createClient({ url: `file:${file}` });
  try {
    return await loadDatabase({ from, into, ...(onTable && { onTable }) });
  } finally {
    from.close();
  }
}
