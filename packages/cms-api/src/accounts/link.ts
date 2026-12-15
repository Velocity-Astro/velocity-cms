import { AccountEndedError, ConflictError, isAccountProvider, type AccountAnswer, type AccountGrant, type AccountLink, type AccountProvider, type AccountRequest, type AccountTokens } from '@velocity-astro/cms-core';
import { boxKeys, challengeOf, openBox, randomToken } from './crypto.js';
import { OAUTH_PROVIDERS, pick, type OAuthProvider } from './providers.js';

/** The relay Velocity runs, which every site uses unless it names its own. */
export const DEFAULT_ACCOUNT_RELAY = 'https://connect.deployvelocity.com';

/** What the relay says about a service it can sign people in to. */
export interface RelayProvider {
  readonly key: AccountProvider;
  readonly client: 'public' | 'confidential';
  /** The app's id at the service, for a public one: the site exchanges and renews with it. */
  readonly clientId?: string;
}

export interface RelayAccountLinkOptions {
  /** The relay's address, such as `https://connect.deployvelocity.com`. */
  readonly relay: string;
  readonly fetch?: typeof globalThis.fetch;
  /** How long a service has to answer. */
  readonly timeoutMs?: number;
}

/** What a sign-in keeps on the site until the browser comes back. Sealed by `AccountService`. */
interface Kept {
  readonly verifier: string;
  readonly privateKey: string;
  readonly clientId?: string;
}

const PROVIDERS_FOR_MS = 5 * 60_000;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The site's side of connecting accounts through a relay (`AccountRelay`). The relay is the one
 * address the services know to send people back to, and the only one that holds an app's secret;
 * the site keeps the tokens. For a public service the relay never sees a token at all.
 *
 * An error says which step failed and what to do, and never repeats what a service answered,
 * since an answer may hold a token.
 */
export class RelayAccountLink implements AccountLink {
  readonly #relay: string;
  readonly #fetch: typeof globalThis.fetch;
  readonly #timeoutMs: number;
  #providers: { at: number; list: readonly RelayProvider[] } | null = null;

  constructor(options: RelayAccountLinkOptions) {
    const url = new URL(options.relay);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('The relay for connected accounts must be an https address.');
    this.#relay = url.origin;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#timeoutMs = options.timeoutMs ?? 15_000;
  }

  async providers(): Promise<readonly AccountProvider[]> {
    return (await this.#relayProviders()).map((provider) => provider.key);
  }

  async begin(input: { readonly provider: AccountProvider; readonly scopes: readonly string[]; readonly returnTo: string; readonly state: string }): Promise<{ readonly url: string; readonly keep: string }> {
    const offered = (await this.#relayProviders()).find((provider) => provider.key === input.provider);
    if (!offered) throw new ConflictError(`${OAUTH_PROVIDERS[input.provider].name} cannot be connected through the relay yet.`);
    const verifier = randomToken(48);
    const keys = await boxKeys();
    const url = new URL('/connect', this.#relay);
    url.searchParams.set('provider', input.provider);
    url.searchParams.set('state', input.state);
    url.searchParams.set('return', input.returnTo);
    url.searchParams.set('scope', [...new Set([...OAUTH_PROVIDERS[input.provider].baseScopes, ...input.scopes])].join(' '));
    url.searchParams.set('key', keys.publicKey);
    // A public service is asked for the code with the site's own challenge: the code is useless to anyone without the verifier, which never leaves the site.
    if (offered.client === 'public') url.searchParams.set('challenge', await challengeOf(verifier));
    const kept: Kept = { verifier, privateKey: keys.privateKey, ...(offered.clientId !== undefined && { clientId: offered.clientId }) };
    return { url: url.toString(), keep: JSON.stringify(kept) };
  }

  async finish(input: { readonly provider: AccountProvider; readonly returned: Readonly<Record<string, string>>; readonly keep: string }): Promise<AccountGrant> {
    const provider = OAUTH_PROVIDERS[input.provider];
    const kept = JSON.parse(input.keep) as Kept;
    let answer: unknown;
    const box = input.returned['sealed'];
    const code = input.returned['code'];
    if (box !== undefined) {
      try {
        answer = await openBox(kept.privateKey, box);
      } catch {
        throw new ConflictError(`What came back from ${provider.name} could not be opened here. Press Connect again.`);
      }
    } else if (code !== undefined && code !== '' && kept.clientId !== undefined) {
      answer = await this.#token(provider, { grant_type: 'authorization_code', code, client_id: kept.clientId, redirect_uri: `${this.#relay}/callback`, code_verifier: kept.verifier }, 'sign-in');
    } else {
      throw new ConflictError(`${provider.name} sent nothing back to connect with. Press Connect again.`);
    }
    const tokens = tokensFrom(answer, kept.clientId);
    if (!tokens) throw new ConflictError(`${provider.name} did not hand over a token. Press Connect again.`);
    return this.#identify(provider, tokens, answer);
  }

  async identify(provider: AccountProvider, key: string): Promise<AccountGrant> {
    return this.#identify(OAUTH_PROVIDERS[provider], { access: key }, undefined);
  }

  async renew(provider: AccountProvider, tokens: AccountTokens): Promise<AccountTokens> {
    const described = OAUTH_PROVIDERS[provider];
    if (tokens.refresh === undefined) throw new AccountEndedError(`The connection to ${described.name} cannot be renewed.`);
    const answer =
      described.client === 'public' && tokens.clientId !== undefined
        ? await this.#token(described, { grant_type: 'refresh_token', refresh_token: tokens.refresh, client_id: tokens.clientId }, 'renew')
        : await this.#relayCall('/renew', { provider, refresh: tokens.refresh }, described.name);
    const fresh = tokensFrom(answer, tokens.clientId);
    if (!fresh) throw new ConflictError(`${described.name} did not hand over a new token.`);
    // A service that renews without a new renewing token keeps the old one.
    return { ...fresh, ...(fresh.refresh === undefined && { refresh: tokens.refresh }), ...(fresh.scopes === undefined && tokens.scopes !== undefined && { scopes: tokens.scopes }) };
  }

  async send(provider: AccountProvider, tokens: AccountTokens, request: AccountRequest): Promise<AccountAnswer> {
    const described = OAUTH_PROVIDERS[provider];
    const host = request.host ?? described.api[0];
    if (host === undefined || !described.api.includes(host)) throw new ConflictError(`${described.name} answers only on its own hosts: ${described.api.join(', ')}.`);
    const url = new URL(request.path, host);
    for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value);
    const headers: Record<string, string> = { authorization: `Bearer ${tokens.access}`, accept: 'application/json' };
    let body: string | undefined;
    if (request.form !== undefined) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams({ ...request.form }).toString();
    } else if (request.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(request.body);
    }
    const response = await this.#call(url.toString(), { method: request.method, headers, ...(body !== undefined && { body }) }, described.name);
    return { status: response.status, data: await readJson(response) };
  }

  async revoke(provider: AccountProvider, tokens: AccountTokens): Promise<void> {
    const described = OAUTH_PROVIDERS[provider];
    if (described.revoke === undefined) return;
    if (described.client === 'public' && tokens.clientId !== undefined) {
      await this.#call(described.revoke, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: tokens.refresh ?? tokens.access, client_id: tokens.clientId }).toString() }, described.name);
      return;
    }
    await this.#relayCall('/revoke', { provider, token: tokens.refresh ?? tokens.access }, described.name).catch(() => undefined);
  }

  /** The account the tokens are for, by asking the service, or from what its token answer held. */
  async #identify(provider: OAuthProvider, tokens: AccountTokens, answer: unknown): Promise<AccountGrant> {
    const { identity } = provider;
    let source: unknown = answer;
    if ('path' in identity) {
      const response = await this.#call(new URL(identity.path, identity.host ?? provider.api[0]).toString(), { method: 'GET', headers: { authorization: `Bearer ${tokens.access}`, accept: 'application/json' } }, provider.name);
      if (response.status === 401 || response.status === 403) throw new ConflictError(`${provider.name} did not accept that ${answer === undefined ? 'key' : 'connection'}. Check it can read the account, then try again.`);
      if (!response.ok) throw new ConflictError(`${provider.name} could not say which account this is (${response.status}). Try again in a moment.`);
      source = await readJson(response);
    }
    const ids = 'path' in identity ? identity : identity.fromToken;
    const accountId = pick(source, ids.id);
    if (accountId === undefined) throw new ConflictError(`${provider.name} did not say which account this is. Check the account has what it needs, then try again.`);
    return { tokens, accountId, accountName: pick(source, ids.name) ?? provider.name };
  }

  async #token(provider: OAuthProvider, form: Record<string, string>, step: 'sign-in' | 'renew'): Promise<unknown> {
    const response = await this.#call(provider.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(form).toString() }, provider.name);
    const answer = await readJson(response);
    if (response.ok) return answer;
    const code = isRecord(answer) ? answer['error'] : undefined;
    if (step === 'renew' && (code === 'invalid_grant' || response.status === 401)) throw new AccountEndedError(`${provider.name} ended the connection.`);
    throw new ConflictError(step === 'sign-in' ? `${provider.name} did not accept the sign-in${typeof code === 'string' ? ` (${code.slice(0, 40)})` : ''}. Press Connect again.` : `${provider.name} could not renew the connection (${response.status}). Try again in a moment.`);
  }

  async #relayProviders(): Promise<readonly RelayProvider[]> {
    if (this.#providers !== null && Date.now() - this.#providers.at < PROVIDERS_FOR_MS) return this.#providers.list;
    const response = await this.#call(`${this.#relay}/providers`, { method: 'GET', headers: { accept: 'application/json' } }, 'The relay');
    const answer = await readJson(response);
    const listed = isRecord(answer) && Array.isArray(answer['providers']) ? answer['providers'] : [];
    const list = listed.filter((item): item is RelayProvider => isRecord(item) && isAccountProvider(item['key']) && (item['client'] === 'public' || item['client'] === 'confidential') && (item['clientId'] === undefined || typeof item['clientId'] === 'string'));
    this.#providers = { at: Date.now(), list };
    return list;
  }

  async #relayCall(path: string, body: Record<string, string>, name: string): Promise<unknown> {
    const response = await this.#call(`${this.#relay}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) }, 'The relay');
    const answer = await readJson(response);
    if (response.ok) return answer;
    if (response.status === 410) throw new AccountEndedError(`${name} ended the connection.`);
    throw new ConflictError(`The relay could not reach ${name} (${response.status}). Try again in a moment.`);
  }

  async #call(url: string, init: RequestInit, who: string): Promise<Response> {
    try {
      return await this.#fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(this.#timeoutMs) });
    } catch {
      throw new ConflictError(`${who} could not be reached. Try again in a moment.`);
    }
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Tokens from a service's token answer, in the shape the CMS keeps them. */
export function tokensFrom(answer: unknown, clientId: string | undefined): AccountTokens | undefined {
  if (!isRecord(answer)) return undefined;
  // Slack puts its bot token beside the user's; the bot's is the one a site acts with.
  const access = typeof answer['access_token'] === 'string' ? answer['access_token'] : undefined;
  if (access === undefined || access === '') return undefined;
  const refresh = typeof answer['refresh_token'] === 'string' && answer['refresh_token'] !== '' ? answer['refresh_token'] : undefined;
  const lasts = typeof answer['expires_in'] === 'number' && answer['expires_in'] > 0 ? answer['expires_in'] : undefined;
  const scope = typeof answer['scope'] === 'string' ? answer['scope'].split(/[\s,]+/).filter(Boolean) : undefined;
  return {
    access,
    ...(refresh !== undefined && { refresh }),
    ...(lasts !== undefined && { expiresAt: new Date(Date.now() + lasts * 1000).toISOString() }),
    ...(clientId !== undefined && { clientId }),
    ...(scope !== undefined && { scopes: scope }),
  };
}
