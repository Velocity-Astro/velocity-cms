import { describe, expect, it } from 'vitest';
import { AccountEndedError, ConflictError, DemoRefusedError, ForbiddenError, NotFoundError, ValidationError, createCms, definePlugin, type AccountAnswer, type AccountGrant, type AccountLink, type AccountProvider, type AccountRequest, type AccountTokens, type Actor, type Clock } from './index.js';
import { InMemoryEntryRepository, InMemorySchemaRepository, InMemorySettingsStore } from './testing/index.js';

const owner: Actor = { kind: 'user', id: 'u1', role: 'owner' };
const otherOwner: Actor = { kind: 'user', id: 'u9', role: 'owner' };
const editor: Actor = { kind: 'user', id: 'u2', role: 'editor' };
const demo: Actor = { kind: 'user', id: 'u3', role: 'owner', demo: true };
const SECRET = 's'.repeat(32);
const RETURN = 'https://example.com/admin/settings/accounts';

/** A service that answers as Polar would, and remembers what it was asked. */
class FakeLink implements AccountLink {
  readonly sent: { tokens: AccountTokens; request: AccountRequest }[] = [];
  readonly revoked: string[] = [];
  readonly begun: { scopes: readonly string[]; returnTo: string; state: string }[] = [];
  renewals = 0;
  /** What the next `send` answers with, in turn. */
  statuses: number[] = [];
  ended = false;
  constructor(private readonly expiresAt?: string) {}
  async providers(): Promise<readonly AccountProvider[]> {
    return ['polar'];
  }
  async begin(input: { provider: AccountProvider; scopes: readonly string[]; returnTo: string; state: string }) {
    this.begun.push(input);
    return { url: `https://connect.example/connect?state=${input.state}`, keep: `verifier-for-${input.state}` };
  }
  async finish(input: { provider: AccountProvider; returned: Readonly<Record<string, string>>; keep: string }): Promise<AccountGrant> {
    if (input.keep !== `verifier-for-${input.returned['state']}`) throw new Error('kept the wrong verifier');
    return { accountId: 'org_1', accountName: 'Southwell Media', tokens: { access: 'polar_at_secret', refresh: 'polar_rt_secret', ...(this.expiresAt !== undefined && { expiresAt: this.expiresAt }) } };
  }
  async identify(_provider: AccountProvider, key: string): Promise<AccountGrant> {
    return { accountId: 'org_2', accountName: 'By key', tokens: { access: key } };
  }
  async renew(_provider: AccountProvider, tokens: AccountTokens): Promise<AccountTokens> {
    if (this.ended) throw new AccountEndedError('ended');
    this.renewals += 1;
    return { ...tokens, access: `polar_at_${this.renewals}`, expiresAt: '2099-01-01T00:00:00.000Z' };
  }
  async send(_provider: AccountProvider, tokens: AccountTokens, request: AccountRequest): Promise<AccountAnswer> {
    this.sent.push({ tokens, request });
    return { status: this.statuses.shift() ?? 200, data: { ok: true } };
  }
  async revoke(_provider: AccountProvider, tokens: AccountTokens): Promise<void> {
    this.revoked.push(tokens.access);
  }
}

const fixedClock = (now: string): Clock => ({ now: () => now });

const sales = definePlugin({
  name: 'sales',
  apiVersion: 1,
  label: { en: 'Sales' },
  accounts: [{ provider: 'polar', scopes: ['webhooks:write', 'orders:read'] }],
  setup() {},
});

async function site(options: { link?: FakeLink; clock?: Clock; demo?: boolean; plugins?: unknown[] } = {}) {
  const settings = new InMemorySettingsStore();
  const cms = createCms({ entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), settings, secret: SECRET, ...(options.clock && { clock: options.clock }), ...(options.demo === true && { demo: true }) });
  const link = options.link ?? new FakeLink();
  cms.accounts.useLink(link);
  await cms.plugins.load(options.plugins ?? [sales]);
  return { cms, link, settings };
}

/** Connects Polar as `owner` and answers with what the browser would have brought back. */
async function connect(cms: Awaited<ReturnType<typeof site>>['cms']) {
  const { url } = await cms.accounts.start(owner, 'polar', RETURN);
  const state = new URL(url).searchParams.get('state') ?? '';
  return cms.accounts.finish(owner, { state, code: 'abc' });
}

describe('AccountService: connecting', () => {
  it('lists the services the site can connect to, with who uses each', async () => {
    const { cms } = await site();
    expect(await cms.accounts.list(owner)).toEqual([{ provider: 'polar', name: 'Polar', available: true, takesKey: true, usedBy: ['Sales'] }]);
  });

  it('asks for every scope the running plugins need, and keeps the tokens sealed', async () => {
    const { cms, link, settings } = await site();
    const info = await connect(cms);
    expect(link.begun[0]?.scopes).toEqual(['orders:read', 'webhooks:write']);
    expect(link.begun[0]?.returnTo).toBe(RETURN);
    expect(info.connection).toMatchObject({ accountId: 'org_1', accountName: 'Southwell Media', via: 'link', missingScopes: [] });
    const kept = JSON.stringify([await settings.get('account:polar'), await settings.get('accounts:pending')]);
    expect(kept).not.toContain('polar_at_secret');
    expect(kept).not.toContain('polar_rt_secret');
    expect(kept).not.toContain('verifier-for');
    expect(JSON.stringify(info)).not.toContain('polar_at');
  });

  it('finishes a sign-in once, only for the owner who started it, and only while it is fresh', async () => {
    const { cms } = await site();
    const { url } = await cms.accounts.start(owner, 'polar', RETURN);
    const state = new URL(url).searchParams.get('state') ?? '';
    await expect(cms.accounts.finish(otherOwner, { state, code: 'abc' })).rejects.toBeInstanceOf(ConflictError);
    // Taken by the wrong owner, it cannot be finished by anyone now.
    await expect(cms.accounts.finish(owner, { state, code: 'abc' })).rejects.toBeInstanceOf(ConflictError);
    await expect(cms.accounts.finish(owner, { state: 'made-up', code: 'abc' })).rejects.toThrow(/Press Connect again/);
    const second = await cms.accounts.start(owner, 'polar', RETURN);
    const again = new URL(second.url).searchParams.get('state') ?? '';
    await expect(cms.accounts.finish(owner, { state: again, error: 'access_denied' })).rejects.toThrow(/Polar did not say yes/);
    expect((await cms.accounts.get(owner, 'polar')).connection).toBeUndefined();
  });

  it('is for owners, refuses the demo, and names an unknown service', async () => {
    const { cms } = await site();
    await expect(cms.accounts.list(editor)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cms.accounts.start(editor, 'polar', RETURN)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cms.accounts.start(demo, 'polar', RETURN)).rejects.toBeInstanceOf(DemoRefusedError);
    await expect(cms.accounts.connectWithKey(demo, 'polar', 'polar_oat_1')).rejects.toBeInstanceOf(DemoRefusedError);
    await expect(cms.accounts.disconnect(demo, 'polar')).rejects.toBeInstanceOf(DemoRefusedError);
    await expect(cms.accounts.start(owner, 'myspace', RETURN)).rejects.toBeInstanceOf(NotFoundError);
    await expect(cms.accounts.start(owner, 'stripe', RETURN)).rejects.toThrow(/cannot connect to Stripe by signing in yet/);
  });

  it('takes a key pasted by hand, checked with the service', async () => {
    const { cms } = await site();
    await expect(cms.accounts.connectWithKey(owner, 'polar', 'two words')).rejects.toBeInstanceOf(ValidationError);
    const info = await cms.accounts.connectWithKey(owner, 'polar', ' polar_oat_1 ');
    expect(info.connection).toMatchObject({ accountName: 'By key', via: 'key', missingScopes: [] });
  });

  it('disconnects: the service is asked to forget the tokens, and plugins hear of it', async () => {
    const { cms, link } = await site();
    const heard: unknown[] = [];
    cms.events.on('account.changed', (event) => void heard.push({ provider: event.provider, connected: event.connected }));
    await connect(cms);
    const info = await cms.accounts.disconnect(owner, 'polar');
    expect(info.connection).toBeUndefined();
    expect(link.revoked).toEqual(['polar_at_secret']);
    expect(heard).toEqual([{ provider: 'polar', connected: true }, { provider: 'polar', connected: false }]);
  });

  it('says which scopes a plugin needs that the connection was not given', async () => {
    const more = definePlugin({ name: 'refunds', apiVersion: 1, label: { en: 'Refunds' }, accounts: [{ provider: 'polar', scopes: ['refunds:write'] }], setup() {} });
    const { cms } = await site();
    await connect(cms);
    await cms.plugins.load([more]);
    expect((await cms.accounts.get(owner, 'polar')).connection?.missingScopes).toEqual(['refunds:write']);
  });
});

describe('cms.accounts in a plugin', () => {
  const using = (run: (accounts: Parameters<Parameters<typeof definePlugin>[0]['setup']>[0]['accounts']) => void) =>
    definePlugin({ name: 'shop', apiVersion: 1, label: { en: 'Shop' }, accounts: [{ provider: 'polar', scopes: ['orders:read'] }], setup: (cms) => run(cms.accounts) });

  it('sends a request with the tokens, which the plugin never sees', async () => {
    let accounts: Parameters<Parameters<typeof using>[0]>[0] | undefined;
    const { cms, link } = await site({ plugins: [using((given) => (accounts = given))] });
    expect(await accounts?.isConnected('polar')).toBe(false);
    await expect(accounts?.request('polar', { method: 'GET', path: '/v1/orders' })).rejects.toThrow(/Polar is not connected/);
    await connect(cms);
    expect(await accounts?.isConnected('polar')).toBe(true);
    expect(await accounts?.request('polar', { method: 'GET', path: '/v1/orders', query: { limit: '1' } })).toEqual({ status: 200, data: { ok: true } });
    expect(link.sent[0]?.tokens.access).toBe('polar_at_secret');
    await expect(accounts?.request('polar', { method: 'GET', path: '//evil.example/v1' })).rejects.toBeInstanceOf(ValidationError);
    await expect(accounts?.request('polar', { method: 'GET', path: '/v1/../admin' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('reaches only the services the plugin named', async () => {
    let accounts: Parameters<Parameters<typeof using>[0]>[0] | undefined;
    const { cms } = await site({ plugins: [using((given) => (accounts = given))] });
    await connect(cms);
    await expect(accounts?.request('stripe', { method: 'GET', path: '/v1/charges' })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await accounts?.isConnected('stripe')).toBe(false);
    expect(() => accounts?.onConnected('stripe', () => undefined)).toThrow(ForbiddenError);
  });

  it('renews tokens about to expire, and once more when the service refuses them', async () => {
    let accounts: Parameters<Parameters<typeof using>[0]>[0] | undefined;
    const link = new FakeLink('2026-12-15T10:00:30.000Z');
    const { cms } = await site({ link, clock: fixedClock('2026-12-15T10:00:00.000Z'), plugins: [using((given) => (accounts = given))] });
    await connect(cms);
    await accounts?.request('polar', { method: 'GET', path: '/v1/orders' });
    expect(link.renewals).toBe(1);
    expect(link.sent.at(-1)?.tokens.access).toBe('polar_at_1');
    // The renewed tokens were kept: the next request needs no renewal.
    await accounts?.request('polar', { method: 'GET', path: '/v1/orders' });
    expect(link.renewals).toBe(1);
    link.statuses = [401, 200];
    expect(await accounts?.request('polar', { method: 'GET', path: '/v1/orders' })).toMatchObject({ status: 200 });
    expect(link.renewals).toBe(2);
  });

  it('marks a connection the service ended, so an owner connects again', async () => {
    let accounts: Parameters<Parameters<typeof using>[0]>[0] | undefined;
    const link = new FakeLink('2026-12-15T10:00:30.000Z');
    const { cms } = await site({ link, clock: fixedClock('2026-12-15T10:00:00.000Z'), plugins: [using((given) => (accounts = given))] });
    await connect(cms);
    link.ended = true;
    await expect(accounts?.request('polar', { method: 'GET', path: '/v1/orders' })).rejects.toBeInstanceOf(AccountEndedError);
    expect((await cms.accounts.get(owner, 'polar')).connection?.problem).toMatch(/ended the connection/);
    expect(await accounts?.isConnected('polar')).toBe(false);
    await connect(cms);
    expect((await cms.accounts.get(owner, 'polar')).connection?.problem).toBeUndefined();
  });

  it('runs a plugin when an owner connects, and notes a failure without undoing the connection', async () => {
    const ran: string[] = [];
    const good = definePlugin({ name: 'good', apiVersion: 1, label: { en: 'Good' }, accounts: [{ provider: 'polar', scopes: [] }], setup: (cms) => void cms.accounts.onConnected('polar', () => void ran.push('good')) });
    const bad = definePlugin({ name: 'bad', apiVersion: 1, label: { en: 'Bad' }, accounts: [{ provider: 'polar', scopes: [] }], setup: (cms) => void cms.accounts.onConnected('polar', () => { throw new Error('webhook refused'); }) });
    const { cms } = await site({ plugins: [good, bad] });
    expect((await connect(cms)).connection).toBeDefined();
    expect(ran).toEqual(['good']);
    expect((await cms.plugins.list(owner)).find((plugin) => plugin.name === 'bad')?.lastFault?.message).toBe('webhook refused');
  });

  it('refuses a plugin that names an account in a shape it cannot use', async () => {
    const wrong = { name: 'wrong', apiVersion: 1, label: { en: 'Wrong' }, accounts: [{ provider: 'myspace', scopes: [] }], setup() {} };
    const { cms } = await site({ plugins: [wrong] });
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ name: 'wrong', status: 'invalid' });
  });
});
