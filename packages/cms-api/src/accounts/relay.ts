import { isAccountProvider, type AccountProvider } from '@velocity-astro/cms-core';
import { boxFor, challengeOf, openWith, randomToken, sealWith } from './crypto.js';
import { OAUTH_PROVIDERS, type OAuthProvider } from './providers.js';
import type { RelayProvider } from './link.js';

/** An app the relay is registered as at one service. */
export interface RelayClient {
  readonly id: string;
  /** Only for a confidential service. Never sent anywhere but the service's own token address. */
  readonly secret?: string;
}

export interface AccountRelayOptions {
  /** What the relay seals its state with: at least 32 characters, kept only by the relay. */
  readonly secret: string;
  /** The relay's own address, as registered with every service, such as `https://connect.deployvelocity.com`. */
  readonly origin: string;
  /** The apps the relay is registered as, by service. A service with none is not offered. */
  readonly clients: Partial<Record<AccountProvider, RelayClient>>;
  readonly fetch?: typeof globalThis.fetch;
}

/** How long a sign-in may take at the service. */
const SIGN_IN_FOR_MS = 15 * 60_000;
const STATE = 'velocity-cms relay state';
const LONGEST = { state: 200, return: 500, scope: 1000, key: 200, challenge: 200 } as const;

/** A sign-in under way, as the relay seals it into the `state` the service hands back. */
interface RelayState {
  readonly p: AccountProvider;
  /** Where the browser goes back to. */
  readonly r: string;
  /** The site's own state, handed back untouched. */
  readonly s: string;
  /** The site's public key, to box the tokens for. */
  readonly k: string;
  /** The relay's own PKCE verifier, for a confidential service. */
  readonly v?: string;
  readonly e: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * Where a site may send an owner back to: its own editor, over `https` (or this computer, while a
 * site is being built), by a host name, with no credentials and nothing after a `#`.
 */
export function isReturnAddress(value: string): boolean {
  if (value.length > LONGEST.return) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const local = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost');
    if (url.username !== '' || url.password !== '' || url.hash !== '' || url.search !== '') return false;
    if (url.protocol === 'http:') return local;
    if (url.protocol !== 'https:') return false;
    const isNumber = host.startsWith('[') || /^[\d.]+$/.test(host);
    return local || (!isNumber && host.includes('.'));
  } catch {
    return false;
  }
}

/**
 * The relay: one fixed address the services know, which bounces an owner's sign-in back to
 * whichever site started it. It keeps nothing. For a public service it hands back the service's
 * code, which is useless without the verifier only the site holds; for a confidential one it
 * exchanges the code with the app's secret and hands back the tokens in a box only that site can
 * open. It renews tokens for confidential services when a site asks, and forgets them at once.
 *
 * Mount `handle` wherever web-standard Request and Response run.
 */
export class AccountRelay {
  readonly #options: AccountRelayOptions;
  readonly #fetch: typeof globalThis.fetch;
  readonly #origin: string;

  constructor(options: AccountRelayOptions) {
    if (options.secret.length < 32) throw new Error('The relay needs a secret of at least 32 characters.');
    this.#options = options;
    this.#origin = new URL(options.origin).origin;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (request.method === 'GET' && url.pathname === '/providers') return json({ providers: this.#offered() }, 200, 'public, max-age=300');
      if (request.method === 'GET' && url.pathname === '/connect') return await this.#connect(url);
      if (request.method === 'GET' && url.pathname === '/callback') return await this.#callback(url);
      if (request.method === 'POST' && url.pathname === '/renew') return await this.#renew(request);
      if (request.method === 'POST' && url.pathname === '/revoke') return await this.#revoke(request);
      if (request.method === 'GET' && url.pathname === '/') return page('Velocity CMS connections', '<h1>Velocity CMS connections</h1><p>This address signs site owners in to the services their Velocity CMS site connects to. It keeps nothing.</p>', 200);
      return json({ error: 'not_found' }, 404);
    } catch {
      // Nothing about the inside, and never a token, goes back.
      return json({ error: 'failed' }, 500);
    }
  }

  #offered(): RelayProvider[] {
    const offered: RelayProvider[] = [];
    for (const [key, client] of Object.entries(this.#options.clients)) {
      if (!isAccountProvider(key) || client === undefined) continue;
      const provider = OAUTH_PROVIDERS[key];
      if (provider.client === 'confidential' && client.secret === undefined) continue;
      offered.push({ key, client: provider.client, ...(provider.client === 'public' && { clientId: client.id }) });
    }
    return offered;
  }

  #client(key: AccountProvider): { provider: OAuthProvider; client: RelayClient } | null {
    const client = this.#options.clients[key];
    const provider = OAUTH_PROVIDERS[key];
    if (client === undefined || (provider.client === 'confidential' && client.secret === undefined)) return null;
    return { provider, client };
  }

  /** The owner arrives from their site's editor: say where the connection will go, and send them on. */
  async #connect(url: URL): Promise<Response> {
    const query = (name: keyof typeof LONGEST | 'provider') => url.searchParams.get(name) ?? '';
    const key = query('provider');
    const returnTo = query('return');
    const siteState = query('state');
    const siteKey = query('key');
    const scope = query('scope');
    const challenge = query('challenge');
    const found = isAccountProvider(key) ? this.#client(key) : null;
    if (!found || !isAccountProvider(key)) return page('Not available', '<h1>This service is not available</h1><p>Go back to your site and use a key instead.</p>', 400);
    if (!isReturnAddress(returnTo)) return page('Not a site address', '<h1>This connection cannot go back to that address</h1><p>Go back to your site and press Connect again.</p>', 400);
    if (!/^[A-Za-z0-9_-]{16,200}$/.test(siteState) || !/^[A-Za-z0-9_-]{40,200}$/.test(siteKey) || scope.length > LONGEST.scope || !/^[\w.:/ -]*$/.test(scope)) {
      return page('Not a connection', '<h1>Something is missing from this connection</h1><p>Go back to your site and press Connect again.</p>', 400);
    }
    const { provider, client } = found;
    // Only the scopes Velocity's plugins use: a link made by someone else asks for no more.
    const scopes = [...new Set(scope.split(' ').filter(Boolean))];
    if (scopes.some((one) => !provider.relayScopes.includes(one))) {
      return page('Not a connection', '<h1>This connection asks for more than Velocity CMS uses</h1><p>Go back to your site and press Connect again. If someone sent you this link, close this page.</p>', 400);
    }
    if (provider.client === 'public' && !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) return page('Not a connection', '<h1>Something is missing from this connection</h1><p>Go back to your site and press Connect again.</p>', 400);

    const verifier = provider.client === 'confidential' && provider.pkce ? randomToken(48) : undefined;
    const state: RelayState = { p: key, r: returnTo, s: siteState, k: siteKey, ...(verifier !== undefined && { v: verifier }), e: Date.now() + SIGN_IN_FOR_MS };
    const authorize = new URL(provider.authorize);
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('client_id', client.id);
    authorize.searchParams.set('redirect_uri', `${this.#origin}/callback`);
    authorize.searchParams.set('state', await sealWith(this.#options.secret, STATE, state));
    if (provider.scopeSeparator !== 'none' && scopes.length > 0) authorize.searchParams.set('scope', scopes.join(provider.scopeSeparator));
    const pkce = provider.client === 'public' ? challenge : verifier !== undefined ? await challengeOf(verifier) : undefined;
    if (pkce !== undefined) {
      authorize.searchParams.set('code_challenge', pkce);
      authorize.searchParams.set('code_challenge_method', 'S256');
    }
    for (const [name, value] of Object.entries(provider.authorizeParams ?? {})) authorize.searchParams.set(name, value);

    const site = new URL(returnTo).host;
    const cancel = new URL(returnTo);
    cancel.searchParams.set('state', siteState);
    cancel.searchParams.set('provider', key);
    cancel.searchParams.set('error', 'access_denied');
    return page(
      `Connect ${provider.name} to ${site}`,
      `<p class="eyebrow">Velocity CMS</p>
<h1>Connect ${escape(provider.name)} to <span class="site">${escape(site)}</span>?</h1>
<p>You will sign in at ${escape(provider.name)} and choose what to allow. The connection goes to <strong>${escape(site)}</strong> and nowhere else.</p>
<p class="quiet">Only continue if <strong>${escape(site)}</strong> is your own site and you pressed Connect in its editor just now. If someone sent you this link, press Cancel: whoever runs ${escape(site)} would be able to use your ${escape(provider.name)} account.</p>
<div class="actions"><a class="go" href="${escape(authorize.toString())}">Continue to ${escape(provider.name)}</a><a class="back" href="${escape(cancel.toString())}">Cancel</a></div>`,
      200,
    );
  }

  /** The service sends the owner back: hand what it said to the site that asked. */
  async #callback(url: URL): Promise<Response> {
    const opened = await openWith(this.#options.secret, STATE, url.searchParams.get('state') ?? '');
    const state = isRelayState(opened) ? opened : null;
    if (state === null || state.e < Date.now()) return page('Took too long', '<h1>This connection took too long</h1><p>Go back to your site and press Connect again.</p>', 400);
    const back = new URL(state.r);
    back.searchParams.set('state', state.s);
    back.searchParams.set('provider', state.p);
    const code = url.searchParams.get('code');
    const found = this.#client(state.p);
    if (code === null || code === '' || !found) {
      back.searchParams.set('error', url.searchParams.get('error') === 'access_denied' ? 'access_denied' : 'failed');
      return redirect(back);
    }
    const { provider, client } = found;
    if (provider.client === 'public') {
      back.searchParams.set('code', code);
      return redirect(back);
    }
    const answer = await this.#token(provider, client, { grant_type: 'authorization_code', code, redirect_uri: `${this.#origin}/callback`, ...(state.v !== undefined && { code_verifier: state.v }) });
    if (!answer.ok) {
      back.searchParams.set('error', 'failed');
      return redirect(back);
    }
    back.searchParams.set('sealed', await boxFor(state.k, answer.body));
    return redirect(back);
  }

  /** A site's tokens for a confidential service are about to expire: renew them with the app's secret, and keep nothing. */
  async #renew(request: Request): Promise<Response> {
    const body = await smallJson(request);
    const key = body?.['provider'];
    const refresh = body?.['refresh'];
    const found = isAccountProvider(key) ? this.#client(key) : null;
    if (!found || typeof refresh !== 'string' || refresh === '' || refresh.length > 4000) return json({ error: 'invalid_request' }, 400);
    if (found.provider.client !== 'confidential') return json({ error: 'renew_at_the_service' }, 400);
    const answer = await this.#token(found.provider, found.client, { grant_type: 'refresh_token', refresh_token: refresh });
    if (answer.ok) return json(answer.body, 200);
    // The service ended the connection: the site asks its owner to connect again.
    return json({ error: answer.status === 400 || answer.status === 401 ? 'ended' : 'failed' }, answer.status === 400 || answer.status === 401 ? 410 : 502);
  }

  async #revoke(request: Request): Promise<Response> {
    const body = await smallJson(request);
    const key = body?.['provider'];
    const token = body?.['token'];
    const found = isAccountProvider(key) ? this.#client(key) : null;
    if (!found || typeof token !== 'string' || token === '' || token.length > 4000) return json({ error: 'invalid_request' }, 400);
    const { provider, client } = found;
    if (provider.revoke !== undefined) {
      await this.#fetch(provider.revoke, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token, client_id: client.id, ...(client.secret !== undefined && { client_secret: client.secret }) }).toString(), redirect: 'manual', signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
    }
    return json({ ok: true }, 200);
  }

  async #token(provider: OAuthProvider, client: RelayClient, form: Record<string, string>): Promise<{ ok: boolean; status: number; body: unknown }> {
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    const fields: Record<string, string> = { ...form };
    if (provider.secretIn === 'basic') headers['authorization'] = `Basic ${btoa(`${client.secret ?? ''}:`)}`;
    else {
      fields['client_id'] = client.id;
      if (client.secret !== undefined) fields['client_secret'] = client.secret;
    }
    try {
      const response = await this.#fetch(provider.token, { method: 'POST', headers, body: new URLSearchParams(fields).toString(), redirect: 'manual', signal: AbortSignal.timeout(15_000) });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        // Not JSON: nothing to hand over.
      }
      // Slack answers 200 with `ok: false` when it refuses.
      const ok = response.ok && !(isRecord(body) && body['ok'] === false);
      return { ok, status: ok ? response.status : response.ok ? 400 : response.status, body };
    } catch {
      return { ok: false, status: 502, body: null };
    }
  }
}

function isRelayState(value: unknown): value is RelayState {
  return isRecord(value) && isAccountProvider(value['p']) && typeof value['r'] === 'string' && isReturnAddress(value['r']) && typeof value['s'] === 'string' && typeof value['k'] === 'string' && typeof value['e'] === 'number';
}

async function smallJson(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > 10_000) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function json(body: unknown, status: number, cache = 'no-store'): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache, 'x-content-type-options': 'nosniff' } });
}

function redirect(to: URL): Response {
  return new Response(null, { status: 303, headers: { location: to.toString(), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

const STYLE = `*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0c;color:#f4f4f5;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px}main{max-width:460px;width:100%;background:#151517;border:1px solid #27272a;border-radius:16px;padding:32px}h1{font-size:22px;line-height:1.3;margin:0 0 12px}.eyebrow{margin:0 0 8px;color:#a1a1aa;font-size:13px;letter-spacing:.04em;text-transform:uppercase}.site{color:#ff8a3d;word-break:break-all}p{margin:0 0 12px;color:#d4d4d8}.quiet{color:#a1a1aa;font-size:14px}.actions{display:flex;gap:12px;margin-top:24px;flex-wrap:wrap}a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 20px;border-radius:10px;font-weight:600;text-decoration:none}.go{background:#e8590c;color:#fff}.go:focus-visible,.back:focus-visible{outline:2px solid #ff8a3d;outline-offset:2px}.back{color:#f4f4f5;border:1px solid #3f3f46}`;

function page(title: string, body: string, status: number): Response {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escape(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    },
  });
}
