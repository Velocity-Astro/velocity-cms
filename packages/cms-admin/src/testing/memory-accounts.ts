import { ConflictError, type AccountAnswer, type AccountGrant, type AccountLink, type AccountProvider, type AccountTokens } from '@velocity-astro/cms-core';

/** The code a memory sign-in comes back with: any other is refused, as a service would. */
export const MEMORY_ACCOUNT_CODE = 'memory-code';
/** Where a sign-in on a site with no server comes back to: the editor's own screen. */
export const MEMORY_ACCOUNTS_RETURN = '/settings/accounts';
/** The one key a memory service takes when it is pasted. */
export const MEMORY_ACCOUNT_KEY = 'memory-key-0123456789';

/**
 * Connected accounts on a site that reaches no service: a sign-in comes straight back to the
 * editor with `MEMORY_ACCOUNT_CODE`, and every request a plugin sends is kept in `sent`.
 */
export class MemoryAccountLink implements AccountLink {
  /** The services that can be connected by signing in. */
  offered: AccountProvider[] = ['polar', 'google', 'slack'];
  /** Every request a plugin sent through a connection, in order. */
  readonly sent: { provider: AccountProvider; method: string; path: string }[] = [];
  /** Where each sign-in was asked to come back to. */
  readonly returns: string[] = [];
  /** The orders the memory Polar lists (`GET /v1/orders/`), all on one page. */
  orders: Record<string, unknown>[] = [];

  async providers(): Promise<readonly AccountProvider[]> {
    return this.offered;
  }

  async begin(input: { readonly provider: AccountProvider; readonly scopes: readonly string[]; readonly returnTo: string; readonly state: string }): Promise<{ readonly url: string; readonly keep: string }> {
    this.returns.push(input.returnTo);
    const back = new URLSearchParams({ state: input.state, provider: input.provider, code: MEMORY_ACCOUNT_CODE });
    return { url: `${input.returnTo}?${back}`, keep: JSON.stringify({ scopes: input.scopes }) };
  }

  async finish(input: { readonly provider: AccountProvider; readonly returned: Readonly<Record<string, string>>; readonly keep: string }): Promise<AccountGrant> {
    if (input.returned['code'] !== MEMORY_ACCOUNT_CODE) throw new ConflictError('The service did not accept the sign-in. Press Connect again.');
    const { scopes } = JSON.parse(input.keep) as { scopes: string[] };
    return { tokens: { access: `memory-${input.provider}-token`, refresh: 'memory-refresh', scopes }, ...ACCOUNT };
  }

  async identify(_provider: AccountProvider, key: string): Promise<AccountGrant> {
    if (key !== MEMORY_ACCOUNT_KEY) throw new ConflictError('The service did not accept that key. Check it can read the account, then try again.');
    return { tokens: { access: key }, ...ACCOUNT };
  }

  async renew(_provider: AccountProvider, tokens: AccountTokens): Promise<AccountTokens> {
    return tokens;
  }

  async send(provider: AccountProvider, _tokens: AccountTokens, request: { readonly method: string; readonly path: string }): Promise<AccountAnswer> {
    this.sent.push({ provider, method: request.method, path: request.path });
    // Polar makes a webhook and hands over its signing secret, as the Sales plugin asks it to.
    if (provider === 'polar' && request.method === 'POST' && request.path === '/v1/webhooks/endpoints') return { status: 201, data: { id: `we_${this.sent.length}`, secret: ['whsec', btoa('a webhook the memory Polar made')].join('_') } };
    if (provider === 'polar' && request.method === 'GET' && request.path === '/v1/orders/') return { status: 200, data: { items: this.orders, pagination: { total_count: this.orders.length, max_page: 1 } } };
    return { status: 200, data: { items: [] } };
  }

  async revoke(): Promise<void> {}
}

const ACCOUNT = { accountId: 'org_lakeshore', accountName: 'Lakeshore Realty' } as const;
