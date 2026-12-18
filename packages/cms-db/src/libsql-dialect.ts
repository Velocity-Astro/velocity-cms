import type { Client, InValue, ResultSet, Transaction } from '@libsql/client';
import type {
  CompiledQuery} from 'kysely';
import {
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type DatabaseConnection,
  type Dialect,
  type Driver,
  type Kysely,
  type QueryResult,
} from 'kysely';

/** A value as libSQL takes it. Kysely hands over what the repositories wrote, which is always one of these. */
const value = (given: unknown): InValue => {
  if (given === undefined) return null;
  if (given instanceof Date) return given.valueOf();
  return given as InValue;
};

const resultOf = <Row>(result: ResultSet): QueryResult<Row> => {
  const changed = result.rowsAffected > 0 || result.columns.length === 0;
  return {
    rows: result.rows.map((row) => ({ ...row }) as Row),
    ...(changed && { numAffectedRows: BigInt(result.rowsAffected) }),
    ...(result.lastInsertRowid !== undefined && { insertId: result.lastInsertRowid }),
  };
};

/**
 * One connection: the client, or a transaction of it while one is open. Each request gets its own,
 * so a transaction never takes in a statement sent by other work at the same moment.
 */
class LibsqlConnection implements DatabaseConnection {
  #transaction: Transaction | undefined;

  constructor(private readonly client: Client) {}

  async executeQuery<Row>(query: CompiledQuery): Promise<QueryResult<Row>> {
    const statement = { sql: query.sql, args: query.parameters.map(value) };
    const result = this.#transaction ? await this.#transaction.execute(statement) : await this.client.execute(statement);
    return resultOf<Row>(result);
  }

  // eslint-disable-next-line require-yield -- libSQL answers whole; a stream is not offered.
  async *streamQuery<Row>(): AsyncIterableIterator<QueryResult<Row>> {
    throw new Error('Streaming results is not supported on libSQL.');
  }

  async begin(): Promise<void> {
    if (this.#transaction) throw new Error('A transaction is already open on this connection.');
    this.#transaction = await this.client.transaction('write');
  }

  async commit(): Promise<void> {
    const transaction = this.#end();
    await transaction.commit();
    transaction.close();
  }

  async rollback(): Promise<void> {
    const transaction = this.#end();
    await transaction.rollback();
    transaction.close();
  }

  #end(): Transaction {
    const transaction = this.#transaction;
    if (!transaction) throw new Error('No transaction is open on this connection.');
    this.#transaction = undefined;
    return transaction;
  }
}

class LibsqlDriver implements Driver {
  constructor(private readonly client: Client) {}

  async init(): Promise<void> {}

  async acquireConnection(): Promise<DatabaseConnection> {
    return new LibsqlConnection(this.client);
  }

  async beginTransaction(connection: DatabaseConnection): Promise<void> {
    await (connection as LibsqlConnection).begin();
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    await (connection as LibsqlConnection).commit();
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    await (connection as LibsqlConnection).rollback();
  }

  async releaseConnection(): Promise<void> {}

  async destroy(): Promise<void> {
    this.client.close();
  }
}

/**
 * Kysely over a libSQL client: a SQLite file, a hosted libSQL database (Turso), or a Cloudflare D1
 * database through `d1Client`, which speaks as the same client. A transaction is the client's own
 * (`transaction('write')`), so D1's rules for one (reads first, writes last, one batch) hold here.
 */
export class LibsqlDialect implements Dialect {
  constructor(private readonly client: Client) {}

  createAdapter(): SqliteAdapter {
    return new SqliteAdapter();
  }

  createDriver(): Driver {
    return new LibsqlDriver(this.client);
  }

  createIntrospector(db: Kysely<unknown>): SqliteIntrospector {
    return new SqliteIntrospector(db);
  }

  createQueryCompiler(): SqliteQueryCompiler {
    return new SqliteQueryCompiler();
  }
}
