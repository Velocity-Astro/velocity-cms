import type { AccessToken, ApiSession, MadeAccessToken, NewAccessToken, Tokens } from '@velocity-astro/cms-api';
import { AccessControl, NotFoundError, TOKEN_ROLES, ValidationError, tokenPermissions, type Actor, type Role } from '@velocity-astro/cms-core';
import { flag, type Db } from '@velocity-astro/cms-db';

/** What every token starts with, so a leaked one is easy to recognise and to search for. */
export const TOKEN_PREFIX = 'vcms_';
const MAX_DAYS = 365;
const MAX_NAME_LENGTH = 200;
/** How often a token's last use is written down. Every request would be a write. */
const USE_NOTED_EVERY_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;

const isTokenRole = (value: unknown): value is Role => TOKEN_ROLES.includes(value as Role);

async function hashOf(token: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function newToken(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return `${TOKEN_PREFIX}${Buffer.from(bytes).toString('base64url')}`;
}

/** The token a request carries as `Authorization: Bearer vcms_…`, or `null`. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1]?.startsWith(TOKEN_PREFIX) ? match[1] : null;
}

/**
 * Access tokens, kept in the CMS's own database (`auth_token`). Only a hash of each is stored, so
 * a copy of the database opens nothing. A token acts as an `agent` with exactly the permissions
 * `tokenPermissions` gives it: an editor's or an author's writing, publishing only when allowed,
 * personal data only when allowed, and never people, plugins, settings or content types.
 */
export class AccessTokens implements Tokens {
  readonly #db: Db;
  readonly #access: AccessControl;

  constructor(db: Db, access: AccessControl = new AccessControl()) {
    this.#db = db;
    this.#access = access;
  }

  async listTokens(actor: Actor): Promise<AccessToken[]> {
    this.#access.require(actor, 'user:manage');
    const rows = await this.#db.kysely
      .selectFrom('auth_token')
      .leftJoin('auth_user', 'auth_user.id', 'auth_token.user_id')
      .selectAll('auth_token')
      .select('auth_user.name as maker')
      .where('auth_token.expires_at', '>', Date.now())
      .orderBy('auth_token.created_at', 'desc')
      .orderBy('auth_token.id')
      .execute();
    return rows.map((row) => shown(row, row.maker));
  }

  /** Makes a token. The token itself is in the answer and nowhere else, ever: only its hash is kept. */
  async createToken(actor: Actor, input: NewAccessToken): Promise<MadeAccessToken> {
    this.#access.require(actor, 'user:manage');
    this.#access.requireReal(actor, 'making access tokens');
    const name = input.name.trim();
    const issues = [
      ...(name === '' || name.length > MAX_NAME_LENGTH ? [{ path: ['name'], message: `Say what the token is for, in ${MAX_NAME_LENGTH} characters or fewer, such as "Claude on my laptop".` }] : []),
      ...(isTokenRole(input.role) ? [] : [{ path: ['role'], message: `A token acts as ${TOKEN_ROLES.join(' or ')}. People, plugins and settings stay with a person.` }]),
      ...(Number.isInteger(input.days) && input.days >= 1 && input.days <= MAX_DAYS ? [] : [{ path: ['days'], message: `A token works for 1 to ${MAX_DAYS} days.` }]),
    ];
    const [first] = issues;
    if (first) throw new ValidationError(first.message, issues);

    const secret = newToken();
    const id = globalThis.crypto.randomUUID();
    const now = Date.now();
    const row = {
      id,
      name,
      hash: await hashOf(secret),
      hint: secret.slice(-4),
      role: input.role,
      can_publish: input.publish,
      personal_data: input.personalData,
      // Made from the command line, a token belongs to nobody, and lasts until it ends or is taken away.
      user_id: actor.kind === 'user' ? actor.id : null,
      expires_at: now + input.days * DAY_MS,
      last_used_at: null,
      created_at: now,
    };
    await this.#db.kysely.insertInto('auth_token').values(row).execute();
    const maker = row.user_id ? await this.#db.kysely.selectFrom('auth_user').select('name').where('id', '=', row.user_id).limit(1).executeTakeFirst() : undefined;
    return { token: shown(row, maker?.name ?? null), secret };
  }

  async revokeToken(actor: Actor, id: string): Promise<void> {
    this.#access.require(actor, 'user:manage');
    this.#access.requireReal(actor, 'taking access tokens away');
    const removed = await this.#db.kysely.deleteFrom('auth_token').where('id', '=', id).executeTakeFirst();
    if (Number(removed.numDeletedRows) === 0) throw new NotFoundError('Access token', id);
  }

  /**
   * Who a request comes from, by the token it carries: `null` when it carries none, or one that
   * has ended, was taken away, or whose maker can no longer manage people.
   */
  async authenticate(request: Request): Promise<ApiSession | null> {
    const token = bearerToken(request);
    if (token === null) return null;
    const row = await this.#db.kysely
      .selectFrom('auth_token')
      .leftJoin('auth_user', 'auth_user.id', 'auth_token.user_id')
      .selectAll('auth_token')
      .select('auth_user.role as makerRole')
      .where('auth_token.hash', '=', await hashOf(token))
      .where('auth_token.expires_at', '>', Date.now())
      .limit(1)
      .executeTakeFirst();
    if (!row) return null;
    const { makerRole } = row;
    // A role this version does not know grants nothing. Nor does a token whose maker was made less than an owner.
    if (!isTokenRole(row.role)) return null;
    if (row.user_id !== null && makerRole !== 'owner') return null;
    if (row.last_used_at === null || Date.now() - Number(row.last_used_at) > USE_NOTED_EVERY_MS) {
      await this.#db.kysely.updateTable('auth_token').set({ last_used_at: Date.now() }).where('id', '=', row.id).execute();
    }
    const permissions = tokenPermissions(row.role, { publish: flag(row.can_publish), personalData: flag(row.personal_data) });
    return { user: { id: row.id, email: '', name: row.name }, actor: { kind: 'agent', id: row.id, role: row.role, permissions } };
  }
}

/** A token as kept: times in milliseconds, a yes or no as SQLite or Postgres keeps it. */
interface Row {
  readonly id: string;
  readonly name: string;
  readonly hash: string;
  readonly hint: string;
  readonly role: string;
  readonly can_publish: boolean | number;
  readonly personal_data: boolean | number;
  readonly user_id: string | null;
  readonly expires_at: number | string;
  readonly last_used_at: number | string | null;
  readonly created_at: number | string;
}

const iso = (ms: number | string): string => new Date(Number(ms)).toISOString();

function shown(row: Row, maker: string | null): AccessToken {
  return {
    id: row.id,
    name: row.name,
    hint: row.hint,
    role: isTokenRole(row.role) ? row.role : 'author',
    publish: flag(row.can_publish),
    personalData: flag(row.personal_data),
    expiresAt: iso(row.expires_at),
    lastUsedAt: row.last_used_at === null ? null : iso(row.last_used_at),
    createdAt: iso(row.created_at),
    madeBy: maker,
  };
}
