import { createAdapterFactory, type CleanedWhere, type CustomAdapter } from 'better-auth/adapters';
import type { Db } from '@velocity-astro/cms-db';
import { sql, type Expression, type ExpressionBuilder, type Kysely, type SqlBool } from 'kysely';

/**
 * How Better Auth keeps its records in the CMS's own `auth_*` tables, on every database the CMS
 * runs on. The tables are the CMS's (made by its migrations, kept as they always were: times as
 * whole milliseconds, a yes or no as 0 or 1 on SQLite), so no site's data changes. Better Auth's own
 * Kysely adapter would write a time as text on SQLite, which is why this one exists.
 *
 * Only this package uses it, through `CmsAuth`.
 */

/** Better Auth's names for each record and field, and the table and column the CMS keeps it in. */
const MODELS: Readonly<Record<string, { readonly table: string; readonly fields: Readonly<Record<string, string>> }>> = {
  user: {
    table: 'auth_user',
    fields: { id: 'id', name: 'name', email: 'email', emailVerified: 'email_verified', image: 'image', createdAt: 'created_at', updatedAt: 'updated_at', role: 'role' },
  },
  session: {
    table: 'auth_session',
    fields: { id: 'id', expiresAt: 'expires_at', token: 'token', createdAt: 'created_at', updatedAt: 'updated_at', ipAddress: 'ip_address', userAgent: 'user_agent', userId: 'user_id' },
  },
  account: {
    table: 'auth_account',
    fields: {
      id: 'id',
      accountId: 'account_id',
      providerId: 'provider_id',
      userId: 'user_id',
      accessToken: 'access_token',
      refreshToken: 'refresh_token',
      idToken: 'id_token',
      accessTokenExpiresAt: 'access_token_expires_at',
      refreshTokenExpiresAt: 'refresh_token_expires_at',
      scope: 'scope',
      password: 'password',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  verification: {
    table: 'auth_verification',
    fields: { id: 'id', identifier: 'identifier', value: 'value', expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' },
  },
  passkey: {
    table: 'auth_passkey',
    fields: {
      id: 'id',
      name: 'name',
      publicKey: 'public_key',
      userId: 'user_id',
      credentialID: 'credential_id',
      counter: 'counter',
      deviceType: 'device_type',
      backedUp: 'backed_up',
      transports: 'transports',
      createdAt: 'created_at',
      aaguid: 'aaguid',
    },
  },
};

/** The tables seen by name, since which one is asked for is known only as the request runs. */
type Loose = Record<string, Record<string, unknown>>;
type Row = Record<string, unknown>;

/** Thrown for a record or field the CMS keeps no column for: a plugin of Better Auth it does not run. */
export class UnknownAuthFieldError extends Error {}

function modelOf(model: string): { readonly table: string; readonly fields: Readonly<Record<string, string>> } {
  const found = MODELS[model];
  if (!found) throw new UnknownAuthFieldError(`Sign-in asked for "${model}" records, which the CMS keeps no table for.`);
  return found;
}

function columnOf(model: string, field: string): string {
  const column = modelOf(model).fields[field];
  if (column === undefined) throw new UnknownAuthFieldError(`Sign-in asked for the field "${field}" of "${model}", which the CMS keeps no column for.`);
  return column;
}

/** A record as stored, keyed by column. */
function toColumns(model: string, data: Row): Row {
  return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined).map(([field, value]) => [columnOf(model, field), value]));
}

/** A record as Better Auth knows it, keyed by field, with only the fields asked for when it says. */
function toFields(model: string, row: Row | undefined, select?: readonly string[]): Row | null {
  if (!row) return null;
  const fields = Object.entries(modelOf(model).fields).filter(([field]) => !select || select.length === 0 || select.includes(field));
  return Object.fromEntries(fields.filter(([, column]) => column in row).map(([field, column]) => [field, row[column]]));
}

const escaped = (text: string): string => text.replace(/[\\%_]/g, (mark) => `\\${mark}`);

function condition(eb: ExpressionBuilder<Loose, string>, model: string, where: CleanedWhere): Expression<SqlBool> {
  const column = sql.ref(columnOf(model, where.field));
  const { value } = where;
  const insensitive = where.mode === 'insensitive' && typeof value === 'string';
  const side = insensitive ? sql`lower(${column})` : column;
  const given = insensitive ? (value as string).toLowerCase() : value;
  const like = (pattern: string): Expression<SqlBool> => sql<SqlBool>`${side} like ${pattern} escape '\\'`;
  switch (where.operator) {
    case 'eq':
      return value === null ? eb(column, 'is', null) : eb(side, '=', given);
    case 'ne':
      return value === null ? eb(column, 'is not', null) : eb(side, '<>', given);
    case 'lt':
      return eb(column, '<', value);
    case 'lte':
      return eb(column, '<=', value);
    case 'gt':
      return eb(column, '>', value);
    case 'gte':
      return eb(column, '>=', value);
    case 'in':
      return Array.isArray(value) && value.length > 0 ? eb(column, 'in', value) : sql<SqlBool>`1 = 0`;
    case 'not_in':
      return Array.isArray(value) && value.length > 0 ? eb(column, 'not in', value) : sql<SqlBool>`1 = 1`;
    case 'contains':
      return like(`%${escaped(String(given))}%`);
    case 'starts_with':
      return like(`${escaped(String(given))}%`);
    case 'ends_with':
      return like(`%${escaped(String(given))}`);
    default:
      throw new UnknownAuthFieldError(`Sign-in asked to compare "${where.field}" of "${model}" in a way the CMS does not know.`);
  }
}

/** Every condition joined by AND, and those Better Auth joins by OR together as one more. */
function matching(eb: ExpressionBuilder<Loose, string>, model: string, where: readonly CleanedWhere[] | undefined): Expression<SqlBool> {
  if (!where || where.length === 0) return sql<SqlBool>`1 = 1`;
  const all = where.filter((one) => one.connector !== 'OR').map((one) => condition(eb, model, one));
  const any = where.filter((one) => one.connector === 'OR').map((one) => condition(eb, model, one));
  return eb.and(any.length > 0 ? [...all, eb.or(any)] : all);
}

/** What `updated_at` holds after a change, as the CMS always kept it, unless the change says. */
function touched(model: string, update: Row): Row {
  const columns = toColumns(model, update);
  if ('updated_at' in columns || !Object.values(modelOf(model).fields).includes('updated_at')) return columns;
  return { ...columns, updated_at: Date.now() };
}

function adapter(db: Db): CustomAdapter {
  const kysely = db.kysely as unknown as Kysely<Loose>;
  return {
    async create({ model, data, select }) {
      const { table } = modelOf(model);
      const values = toColumns(model, data);
      await kysely.insertInto(table).values(values).execute();
      const row = await kysely.selectFrom(table).selectAll().where('id', '=', values['id']).executeTakeFirst();
      return toFields(model, row, select) as typeof data;
    },
    async findOne({ model, where, select }) {
      const row = await kysely.selectFrom(modelOf(model).table).selectAll().where((eb) => matching(eb, model, where)).limit(1).executeTakeFirst();
      return toFields(model, row, select) as never;
    },
    async findMany({ model, where, limit, select, sortBy, offset }) {
      let query = kysely.selectFrom(modelOf(model).table).selectAll().where((eb) => matching(eb, model, where));
      if (sortBy) query = query.orderBy(columnOf(model, sortBy.field), sortBy.direction);
      query = query.limit(limit);
      if (offset) query = query.offset(offset);
      const rows = await query.execute();
      return rows.map((row) => toFields(model, row, select)) as never[];
    },
    async count({ model, where }) {
      const row = await kysely
        .selectFrom(modelOf(model).table)
        .where((eb) => matching(eb, model, where))
        .select((eb) => eb.fn.countAll<number | string>().as('total'))
        .executeTakeFirst();
      return Number(row?.total ?? 0);
    },
    async update({ model, where, update }) {
      const { table } = modelOf(model);
      const found = await kysely.selectFrom(table).select('id').where((eb) => matching(eb, model, where)).limit(1).executeTakeFirst();
      if (!found) return null;
      await kysely.updateTable(table).set(touched(model, update as Row)).where('id', '=', found['id']).execute();
      const row = await kysely.selectFrom(table).selectAll().where('id', '=', found['id']).executeTakeFirst();
      return toFields(model, row) as never;
    },
    async updateMany({ model, where, update }) {
      const result = await kysely.updateTable(modelOf(model).table).set(touched(model, update)).where((eb) => matching(eb, model, where)).executeTakeFirst();
      return Number(result.numUpdatedRows);
    },
    async delete({ model, where }) {
      await kysely.deleteFrom(modelOf(model).table).where((eb) => matching(eb, model, where)).execute();
    },
    async deleteMany({ model, where }) {
      const result = await kysely.deleteFrom(modelOf(model).table).where((eb) => matching(eb, model, where)).executeTakeFirst();
      return Number(result.numDeletedRows);
    },
  };
}

/** Better Auth's database, kept in the CMS's tables. */
export function cmsAuthAdapter(db: Db) {
  return createAdapterFactory({
    config: {
      adapterId: 'velocity-cms',
      adapterName: 'Velocity CMS',
      // Ids are made by Better Auth, as text, on every database.
      supportsNumericIds: false,
      supportsUUIDs: false,
      supportsJSON: false,
      supportsArrays: false,
      // A yes or no is a boolean on Postgres; on SQLite, Better Auth writes 0 or 1 and reads them back.
      supportsBooleans: db.dialect === 'postgres',
      // A time is kept as whole milliseconds on both, as the CMS always kept it.
      supportsDates: true,
      customTransformInput: ({ data, fieldAttributes }) => (fieldAttributes.type === 'date' && data instanceof Date ? data.getTime() : data),
      customTransformOutput: ({ data, fieldAttributes }) =>
        fieldAttributes.type === 'date' && data !== null && data !== undefined && !(data instanceof Date) ? new Date(Number(data)) : data,
      // D1 holds no transaction open, and nothing Better Auth does here needs one.
      transaction: false,
    },
    adapter: () => adapter(db),
  });
}
