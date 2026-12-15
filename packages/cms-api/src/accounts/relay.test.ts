import { AccountEndedError, ConflictError } from '@velocity-astro/cms-core';
import { describe, expect, it } from 'vitest';
import { RelayAccountLink, tokensFrom } from './link.js';
import { AccountRelay, isReturnAddress } from './relay.js';

const RELAY = 'https://connect.example.com';
const SITE = 'https://site.example.com/admin/accounts/return';
const SECRET = 'a relay secret that is long enough to seal with';

interface Seen {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

/** Polar, Slack and the relay, answering one fetch: what each service was asked is kept. */
function world(options: { readonly refuseRenew?: boolean } = {}) {
  const seen: Seen[] = [];
  let relay: AccountRelay;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    seen.push({ url, init });
    if (url.startsWith(RELAY)) return relay.handle(new Request(url, init as RequestInit));
    const form = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
    if (url === 'https://api.polar.sh/v1/oauth2/token') {
      if (form.get('grant_type') === 'refresh_token') {
        if (options.refuseRenew) return Response.json({ error: 'invalid_grant' }, { status: 400 });
        return Response.json({ access_token: 'polar-access-2', refresh_token: 'polar-refresh-2', expires_in: 864000, scope: 'organizations:read webhooks:write' });
      }
      if (form.get('code') !== 'polar-code' || form.get('code_verifier') === null) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      return Response.json({ access_token: 'polar-access', refresh_token: 'polar-refresh', expires_in: 864000, scope: 'organizations:read webhooks:write' });
    }
    if (url === 'https://api.polar.sh/v1/organizations/') {
      const auth = new Headers(init?.headers).get('authorization');
      if (auth !== 'Bearer polar-access' && auth !== 'Bearer polar-key') return new Response(null, { status: 401 });
      return Response.json({ items: [{ id: 'org_1', name: 'Southwell Media' }] });
    }
    if (url === 'https://slack.com/api/oauth.v2.access') {
      if (form.get('client_secret') !== 'slack-secret') return Response.json({ ok: false, error: 'invalid_client' });
      if (form.get('grant_type') === 'refresh_token') return options.refuseRenew ? Response.json({ ok: false, error: 'invalid_refresh_token' }, { status: 400 }) : Response.json({ ok: true, access_token: 'slack-access-2', expires_in: 43200 });
      return Response.json({ ok: true, access_token: 'slack-access', refresh_token: 'slack-refresh', expires_in: 43200, scope: 'incoming-webhook', team: { id: 'T1', name: 'Velocity' } });
    }
    return new Response('not here', { status: 404 });
  };
  relay = new AccountRelay({ secret: SECRET, origin: RELAY, clients: { polar: { id: 'polar-client' }, slack: { id: 'slack-client', secret: 'slack-secret' }, stripe: { id: 'stripe-client' } }, fetch });
  const link = new RelayAccountLink({ relay: RELAY, fetch });
  return { seen, relay, link, fetch };
}

const STATE = 'site-state-0123456789';

/** An owner goes from `begin` through the relay's page and the service, back to the site. */
async function signIn(w: ReturnType<typeof world>, provider: 'polar' | 'slack', code: string, scopes: string[] = []) {
  const begun = await w.link.begin({ provider, scopes, returnTo: SITE, state: STATE });
  const confirm = await w.relay.handle(new Request(begun.url));
  expect(confirm.status).toBe(200);
  const html = await confirm.text();
  const authorize = new URL(/class="go" href="([^"]+)"/.exec(html)?.[1]?.replaceAll('&#38;', '&') ?? '');
  // The service sends the owner back to the relay with the code and the relay's state.
  const callback = await w.relay.handle(new Request(`${RELAY}/callback?code=${code}&state=${encodeURIComponent(authorize.searchParams.get('state') ?? '')}`));
  expect(callback.status).toBe(303);
  const back = new URL(callback.headers.get('location') ?? '');
  return { begun, html, authorize, back };
}

describe('the relay and the site, together', () => {
  it('says only which services it offers, and a public one with its app id', async () => {
    const w = world();
    const answer = await w.relay.handle(new Request(`${RELAY}/providers`));
    expect(await answer.json()).toEqual({ providers: [{ key: 'polar', client: 'public', clientId: 'polar-client' }, { key: 'slack', client: 'confidential' }] });
    expect(await w.link.providers()).toEqual(['polar', 'slack']);
  });

  it('connects Polar with the site’s own PKCE: the relay never sees a token', async () => {
    const w = world();
    const { html, authorize, back, begun } = await signIn(w, 'polar', 'polar-code', ['webhooks:write']);
    expect(html).toContain('Connect Polar to <span class="site">site.example.com</span>?');
    expect(authorize.origin + authorize.pathname).toBe('https://polar.sh/oauth2/authorize');
    expect(authorize.searchParams.get('client_id')).toBe('polar-client');
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${RELAY}/callback`);
    expect(authorize.searchParams.get('scope')).toBe('organizations:read webhooks:write');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('sub_type')).toBe('organization');
    expect(back.origin + back.pathname).toBe(SITE);
    expect(back.searchParams.get('state')).toBe(STATE);
    expect(back.searchParams.get('code')).toBe('polar-code');

    const grant = await w.link.finish({ provider: 'polar', returned: Object.fromEntries(back.searchParams), keep: begun.keep });
    expect(grant).toMatchObject({ accountId: 'org_1', accountName: 'Southwell Media', tokens: { access: 'polar-access', refresh: 'polar-refresh', clientId: 'polar-client', scopes: ['organizations:read', 'webhooks:write'] } });
    const relayCalls = w.seen.filter((call) => call.url.startsWith(RELAY));
    expect(relayCalls.every((call) => !String(call.init?.body ?? '').includes('polar-access'))).toBe(true);
  });

  it('connects Slack through the relay’s secret, in a box only the site opens', async () => {
    const w = world();
    const { back, begun } = await signIn(w, 'slack', 'slack-code', ['incoming-webhook']);
    expect(back.searchParams.get('code')).toBeNull();
    const sealed = back.searchParams.get('sealed') ?? '';
    expect(sealed).not.toContain('slack-access');
    const grant = await w.link.finish({ provider: 'slack', returned: Object.fromEntries(back.searchParams), keep: begun.keep });
    expect(grant).toMatchObject({ accountId: 'T1', accountName: 'Velocity', tokens: { access: 'slack-access', refresh: 'slack-refresh' } });

    // Another site's key cannot open it.
    const other = await w.link.begin({ provider: 'slack', scopes: [], returnTo: SITE, state: STATE });
    await expect(w.link.finish({ provider: 'slack', returned: Object.fromEntries(back.searchParams), keep: other.keep })).rejects.toThrow(ConflictError);
  });

  it('renews a public service at the service and a confidential one through the relay, and says when it ended', async () => {
    const w = world();
    const polar = await w.link.renew('polar', { access: 'old', refresh: 'polar-refresh', clientId: 'polar-client' });
    expect(polar).toMatchObject({ access: 'polar-access-2', refresh: 'polar-refresh-2' });
    const slack = await w.link.renew('slack', { access: 'old', refresh: 'slack-refresh' });
    // Slack handed no new renewing token, so the old one is kept.
    expect(slack).toMatchObject({ access: 'slack-access-2', refresh: 'slack-refresh' });

    const ended = world({ refuseRenew: true });
    await expect(ended.link.renew('polar', { access: 'old', refresh: 'polar-refresh', clientId: 'polar-client' })).rejects.toThrow(AccountEndedError);
    await expect(ended.link.renew('slack', { access: 'old', refresh: 'slack-refresh' })).rejects.toThrow(AccountEndedError);
    await expect(ended.link.renew('slack', { access: 'old' })).rejects.toThrow(AccountEndedError);
  });

  it('names the account a pasted key belongs to, and refuses one the service refuses', async () => {
    const w = world();
    expect(await w.link.identify('polar', 'polar-key')).toMatchObject({ accountId: 'org_1', tokens: { access: 'polar-key' } });
    await expect(w.link.identify('polar', 'wrong')).rejects.toThrow('did not accept that key');
  });

  it('sends a plugin’s request only to the service’s own hosts', async () => {
    const w = world();
    const answer = await w.link.send('polar', { access: 'polar-access' }, { method: 'GET', path: '/v1/organizations/' });
    expect(answer.status).toBe(200);
    await expect(w.link.send('polar', { access: 'polar-access' }, { method: 'GET', path: '/x', host: 'https://evil.example.com' })).rejects.toThrow('answers only on its own hosts');
  });

  it('refuses a connection that would go back anywhere but a site', async () => {
    const w = world();
    const begun = new URL((await w.link.begin({ provider: 'polar', scopes: [], returnTo: SITE, state: STATE })).url);
    for (const bad of ['javascript:alert(1)', 'http://site.example.com/x', 'https://1.2.3.4/x', 'https://site.example.com/x?next=1', 'https://user:pw@site.example.com/x']) {
      begun.searchParams.set('return', bad);
      const answer = await w.relay.handle(new Request(begun.toString()));
      expect(answer.status).toBe(400);
    }
    expect(isReturnAddress('http://localhost:4321/admin/accounts/return')).toBe(true);
  });

  it('refuses a service it has no app for, a missing challenge and a state it did not make', async () => {
    const w = world();
    const begun = new URL((await w.link.begin({ provider: 'polar', scopes: [], returnTo: SITE, state: STATE })).url);
    begun.searchParams.delete('challenge');
    expect((await w.relay.handle(new Request(begun.toString()))).status).toBe(400);
    begun.searchParams.set('provider', 'stripe');
    expect((await w.relay.handle(new Request(begun.toString()))).status).toBe(400);
    await expect(w.link.begin({ provider: 'stripe', scopes: [], returnTo: SITE, state: STATE })).rejects.toThrow('cannot be connected through the relay yet');
    const forged = await w.relay.handle(new Request(`${RELAY}/callback?code=x&state=forged`));
    expect(forged.status).toBe(400);
    expect(await forged.text()).toContain('took too long');
  });

  it('sends the owner back with the refusal when they say no at the service', async () => {
    const w = world();
    const begun = await w.link.begin({ provider: 'polar', scopes: [], returnTo: SITE, state: STATE });
    const html = await (await w.relay.handle(new Request(begun.url))).text();
    const authorize = new URL(/class="go" href="([^"]+)"/.exec(html)?.[1]?.replaceAll('&#38;', '&') ?? '');
    const answer = await w.relay.handle(new Request(`${RELAY}/callback?error=access_denied&state=${encodeURIComponent(authorize.searchParams.get('state') ?? '')}`));
    const back = new URL(answer.headers.get('location') ?? '');
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('state')).toBe(STATE);
  });

  it('keeps tokens in the CMS’s shape', () => {
    expect(tokensFrom({ access_token: 'a', expires_in: 60, scope: 'x,y' }, 'c')).toMatchObject({ access: 'a', clientId: 'c', scopes: ['x', 'y'] });
    expect(tokensFrom({ error: 'nope' }, undefined)).toBeUndefined();
  });
});
