import { CompiledQuery, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler, type DatabaseConnection, type Dialect, type Driver, type Kysely, type QueryResult } from 'kysely';

/** The part of a PGlite database (`@electric-sql/pglite`) this uses. */
export interface PgliteLike {
  query<Row>(sql: string, params?: unknown[], options?: { parsers?: Record<number, (value: string) => unknown> }): Promise<{ rows: Row[]; affectedRows?: number }>;
  close(): Promise<void>;
}

/** `int8` (a `bigint`, as `count(*)` answers) is read as a number, as from a `pg` pool here. */
const PARSERS = { 20: (value: string) => Number(value) };

class PgliteConnection implements DatabaseConnection {
  constructor(private readonly database: PgliteLike) {}

  async executeQuery<Row>(query: CompiledQuery): Promise<QueryResult<Row>> {
    const result = await this.database.query<Row>(query.sql, [...query.parameters], { parsers: PARSERS });
    const writes = /^\s*(insert|update|delete|merge)\b/i.test(query.sql);
    return { rows: result.rows, ...(writes && { numAffectedRows: BigInt(result.affectedRows ?? 0) }) };
  }

  // eslint-disable-next-line require-yield -- PGlite answers whole.
  async *streamQuery<Row>(): AsyncIterableIterator<QueryResult<Row>> {
    throw new Error('Streaming results is not supported on PGlite.');
  }
}

/**
 * PGlite holds one connection. Work takes it in turn, so a transaction never takes in another's
 * statements: the next caller waits until the one before has released it.
 */
class PgliteDriver implements Driver {
  #turn: Promise<void> = Promise.resolve();
  #release: (() => void) | undefined;
  readonly #connection: PgliteConnection;

  constructor(private readonly database: PgliteLike) {
    this.#connection = new PgliteConnection(database);
  }

  async init(): Promise<void> {}

  async acquireConnection(): Promise<DatabaseConnection> {
    const before = this.#turn;
    let release!: () => void;
    this.#turn = new Promise<void>((resolve) => (release = resolve));
    await before;
    this.#release = release;
    return this.#connection;
  }

  async beginTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw('begin'));
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw('commit'));
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw('rollback'));
  }

  async releaseConnection(): Promise<void> {
    const release = this.#release;
    this.#release = undefined;
    release?.();
  }

  async destroy(): Promise<void> {
    await this.database.close();
  }
}

/**
 * Kysely over PGlite: Postgres compiled to WebAssembly and run in the same process. The tests run
 * every repository on it, so Postgres is checked on any machine, with nothing to install.
 */
export class PgliteDialect implements Dialect {
  constructor(private readonly database: PgliteLike) {}

  createAdapter(): PostgresAdapter {
    return new PostgresAdapter();
  }

  createDriver(): Driver {
    return new PgliteDriver(this.database);
  }

  createIntrospector(db: Kysely<unknown>): PostgresIntrospector {
    return new PostgresIntrospector(db);
  }

  createQueryCompiler(): PostgresQueryCompiler {
    return new PostgresQueryCompiler();
  }
}
