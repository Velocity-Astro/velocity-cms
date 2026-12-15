import { createCms, type Actor, type Cms } from '@velocity-astro/cms-core';
import { FakeClock, InMemoryEntryRepository, InMemoryPluginStore, InMemorySchemaRepository, SequentialIds } from '@velocity-astro/cms-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalogue, catalogueMoves } from '../index.js';
import type { SalesAnswer, SalesCustomer, SalesStatus } from './plugin.js';
import { checkoutWithVisitor, measurementOf, polarSaleOf, referenceFrom, standardWebhookSigned, visitorFromCookies } from './sources.js';

const owner: Actor = { kind: 'user', id: 'maya', role: 'owner' };
const editor: Actor = { kind: 'user', id: 'daniel', role: 'editor' };
const demo: Actor = { kind: 'user', id: 'guest', role: 'owner', demo: true };
const SITE = 'https://shop.example';
const CALLBACKS = `${SITE}/api/cms/plugins/sales/callbacks`;
// A Standard Webhooks secret: `whsec_` and a key in base64. Put together here so no scanner takes it for a real one.
const SECRET = ['whsec', btoa('a made-up signing key for tests')].join('_');
const encoder = new TextEncoder();

async function hmac(key: Uint8Array<ArrayBuffer>, text: string): Promise<string> {
  const imported = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', imported, encoder.encode(text)))));
}

/** Signs a notice as Polar does: Standard Webhooks, or the scheme of endpoints made before September 2026. */
async function signed(body: string, options: { secret?: string; legacy?: boolean; at?: number; id?: string } = {}) {
  const secret = options.secret ?? SECRET;
  const id = options.id ?? 'msg_1';
  const at = String(Math.floor((options.at ?? Date.now()) / 1000));
  const key = options.legacy ? encoder.encode(secret) : Uint8Array.from(atob(secret.slice(6)), (char) => char.charCodeAt(0));
  return { 'webhook-id': id, 'webhook-timestamp': at, 'webhook-signature': `v1,${await hmac(key, `${id}.${at}.${body}`)}` };
}

const order = (overrides: Record<string, unknown> = {}) => ({
  id: 'ord_123',
  status: 'paid',
  paid: true,
  currency: 'usd',
  subtotal_amount: 49900,
  discount_amount: 30000,
  net_amount: 19900,
  tax_amount: 1592,
  total_amount: 21492,
  refunded_amount: 0,
  billing_reason: 'purchase',
  product_id: 'prod_1',
  product: { id: 'prod_1', name: 'Velocity Premium' },
  discount: { code: 'LAUNCH' },
  items: [{ label: 'Velocity Premium', amount: 49900, tax_amount: 1592, product_price_id: 'price_1' }],
  metadata: { reference_id: 'ga:1234567890.1700000000:1765700000' },
  customer: { email: 'buyer@example.com', name: 'A Buyer' },
  billing_name: 'A Buyer',
  ...overrides,
});
const notice = (type: string, data: Record<string, unknown>) => JSON.stringify({ type, timestamp: new Date().toISOString(), data });

describe('a notice from Polar', () => {
  it('is believed only with the endpoint\'s secret, by either of Polar\'s schemes, and only while it is fresh', async () => {
    const body = notice('order.paid', order());
    const bytes = encoder.encode(body);
    const now = Date.now();
    expect(await standardWebhookSigned(await signed(body), bytes, SECRET, now)).toBe(true);
    expect(await standardWebhookSigned(await signed(body, { legacy: true }), bytes, SECRET, now)).toBe(true);
    expect(await standardWebhookSigned(await signed(body, { secret: ['whsec', btoa('another key')].join('_') }), bytes, SECRET, now)).toBe(false);
    expect(await standardWebhookSigned(await signed(body), encoder.encode(body.replace('19900', '1')), SECRET, now)).toBe(false);
    expect(await standardWebhookSigned(await signed(body, { at: now - 10 * 60_000 }), bytes, SECRET, now)).toBe(false);
    expect(await standardWebhookSigned({}, bytes, SECRET, now)).toBe(false);
    // While a secret is being changed, several signatures come, apart by spaces.
    const headers = await signed(body);
    expect(await standardWebhookSigned({ ...headers, 'webhook-signature': `v1,bm90IGl0 ${headers['webhook-signature']}` }, bytes, SECRET, now)).toBe(true);
  });

  it('is read for the order\'s id, amounts, what was bought, and the buyer for their contact', () => {
    const sale = polarSaleOf(encoder.encode(notice('order.paid', order())));
    expect(sale).toEqual({
      kind: 'paid',
      orderId: 'ord_123',
      currency: 'USD',
      value: 19900,
      tax: 1592,
      refunded: 0,
      coupon: 'LAUNCH',
      items: [{ id: 'prod_1', name: 'Velocity Premium', price: 49900, quantity: 1 }],
      reference: 'ga:1234567890.1700000000:1765700000',
      buyer: { email: 'buyer@example.com', name: 'A Buyer' },
    });
    // Google is never told who bought.
    if (!sale) throw new Error('no sale');
    expect(JSON.stringify(measurementOf(sale, undefined, Date.now()))).not.toContain('buyer@example.com');
    expect(polarSaleOf(encoder.encode(notice('order.paid', order({ customer: { email: 'not an address' } }))))?.buyer).toBeUndefined();
    expect(polarSaleOf(encoder.encode(notice('order.refunded', order({ refunded_amount: 5000 }))))).toMatchObject({ kind: 'refunded', refunded: 5000 });
    expect(polarSaleOf(encoder.encode(notice('order.created', order())))).toBeUndefined();
    expect(polarSaleOf(encoder.encode(notice('order.paid', order({ paid: false }))))).toBeUndefined();
    expect(polarSaleOf(encoder.encode(notice('order.paid', order({ currency: 'dollars' }))))).toBeUndefined();
    expect(polarSaleOf(encoder.encode('not json'))).toBeUndefined();
  });
});

describe('the visitor a sale is credited to', () => {
  it('is read from Google Analytics\' own cookies, in both of its session formats', () => {
    expect(visitorFromCookies('theme=dark; _ga=GA1.1.1234567890.1700000000; _ga_XSXKTE2W15=GS2.1.s1765700000$o3$g1$t1765700100$j0$l0$h0')).toEqual({ clientId: '1234567890.1700000000', sessionId: '1765700000' });
    expect(visitorFromCookies('_ga=GA1.2.55.66; _ga_ABC=GS1.1.1765700000.4.1.1765700100.0.0.0')).toEqual({ clientId: '55.66', sessionId: '1765700000' });
    // Two streams and no measurement ID to choose by: the client alone.
    expect(visitorFromCookies('_ga=GA1.1.55.66; _ga_A=GS1.1.1.1; _ga_B=GS1.1.2.1')).toEqual({ clientId: '55.66' });
    expect(visitorFromCookies('_ga=GA1.1.55.66; _ga_A=GS1.1.1.1; _ga_B=GS1.1.2.1', 'G-B')).toEqual({ clientId: '55.66', sessionId: '2' });
    expect(visitorFromCookies('theme=dark')).toBeUndefined();
    expect(visitorFromCookies('_ga=GA1.1.<script>.1')).toBeUndefined();
  });

  it('is carried by a checkout link as reference_id, and only to a checkout', () => {
    const cookies = '_ga=GA1.1.55.66; _ga_X=GS1.1.77.1';
    expect(checkoutWithVisitor('https://buy.polar.sh/polar_cl_abc?discount_code=LAUNCH', cookies)).toBe('https://buy.polar.sh/polar_cl_abc?discount_code=LAUNCH&reference_id=ga%3A55.66%3A77');
    expect(checkoutWithVisitor('https://buy.polar.sh/polar_cl_abc?reference_id=mine', cookies)).toBe('https://buy.polar.sh/polar_cl_abc?reference_id=mine');
    expect(checkoutWithVisitor('https://elsewhere.example/buy', cookies)).toBe('https://elsewhere.example/buy');
    expect(checkoutWithVisitor('https://buy.polar.sh/polar_cl_abc', null)).toBe('https://buy.polar.sh/polar_cl_abc');
    expect(referenceFrom('ga:55.66:77')).toEqual({ clientId: '55.66', sessionId: '77' });
    expect(referenceFrom('ga:55.66')).toEqual({ clientId: '55.66' });
    expect(referenceFrom('someone@example.com')).toBeUndefined();
  });

  it('is told to Google as a purchase in its visit, or as nobody with nothing allowed for ads', () => {
    const sale = polarSaleOf(encoder.encode(notice('order.paid', order())));
    if (!sale) throw new Error('no sale');
    expect(measurementOf(sale, { clientId: '55.66', sessionId: '77' }, Date.now())).toEqual({
      client_id: '55.66',
      events: [{ name: 'purchase', params: { transaction_id: 'ord_123', currency: 'USD', value: 199, tax: 15.92, coupon: 'LAUNCH', items: [{ item_id: 'prod_1', item_name: 'Velocity Premium', price: 499, quantity: 1 }], session_id: '77', engagement_time_msec: 1 } }],
    });
    const nobody = measurementOf(sale, undefined, Date.now());
    expect(nobody['client_id']).toMatch(/^\d+\.\d+$/);
    expect(nobody['consent']).toEqual({ ad_user_data: 'DENIED', ad_personalization: 'DENIED' });
    const refund = polarSaleOf(encoder.encode(notice('order.refunded', order({ refunded_amount: 19900 }))));
    if (!refund) throw new Error('no refund');
    expect(measurementOf(refund, undefined, Date.now(), 5000)['events']).toEqual([{ name: 'refund', params: { transaction_id: 'ord_123', currency: 'USD', value: 149 } }]);
  });
});

describe('the Sales plugin', () => {
  let cms: Cms;
  let sent: { url: URL; body: Record<string, unknown> }[];

  const fieldId = async (plugin: string, key: string) => (await cms.plugins.settings(owner, plugin)).fields.find((field) => field.key === key)?.id ?? '';

  beforeEach(async () => {
    sent = [];
    vi.stubGlobal('fetch', async (url: string, init: { method: string; body: string; redirect: string }) => {
      expect(init.redirect).toBe('manual');
      sent.push({ url: new URL(url), body: JSON.parse(init.body) as Record<string, unknown> });
      return new Response(null, { status: 204 });
    });
    cms = createCms({ pluginStore: new InMemoryPluginStore(), secret: 'a-test-secret-that-is-long-enough-0123456789', entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), clock: new FakeClock(), ids: new SequentialIds() });
    await cms.plugins.load(catalogue, { moves: catalogueMoves });
    await cms.plugins.setEnabled(owner, 'analytics', true);
    await cms.plugins.saveSettings(owner, 'analytics', { [await fieldId('analytics', 'googleAnalytics')]: 'G-XSXKTE2W15' });
    await cms.plugins.setEnabled(owner, 'sales', true);
  });
  afterEach(() => vi.unstubAllGlobals());

  const setUp = async (withGoogle = true) => {
    await cms.plugins.setSecret(owner, 'sales', 'signingSecret', SECRET);
    if (withGoogle) await cms.plugins.setSecret(owner, 'sales', 'measurementApiSecret', 'ga-api-secret');
  };
  const call = (actor: Actor, path: string, query: Record<string, string> = {}) => cms.plugins.call(actor, 'sales', 'GET', path, { query, body: undefined, site: SITE, callbacks: CALLBACKS });
  const post = async (body: string, headers?: Record<string, string>, plugin = 'sales', path = '/polar') =>
    cms.plugins.callback(plugin, 'POST', path, { query: {}, headers: headers ?? (await signed(body)), body: encoder.encode(body), address: `${CALLBACKS}/polar`, site: SITE });
  const buyer = async () => (await cms.contacts.find(owner, { search: 'buyer@example.com' })).items[0];

  it('tells an owner the address to give Polar and how each part stands, and never a secret', async () => {
    let status = (await call(owner, '/status')) as SalesStatus;
    expect(status).toMatchObject({ provider: 'polar', address: `${CALLBACKS}/polar`, hasSigningSecret: false, hasApiSecret: false, measurementId: 'G-XSXKTE2W15', isAnalyticsOn: true, addsBuyers: true, count: 0 });
    await setUp();
    status = (await call(owner, '/status')) as SalesStatus;
    expect(status).toMatchObject({ hasSigningSecret: true, hasApiSecret: true });
    expect(JSON.stringify(status)).not.toContain('ga-api-secret');
    expect(JSON.stringify(status)).not.toContain(SECRET);
    await expect(call(editor, '/status')).rejects.toThrow();
    await expect(cms.plugins.setSecret(demo, 'sales', 'signingSecret', SECRET)).rejects.toThrow(/demo/i);
  });

  it('sets its own webhook up in Polar once an owner connects Polar, replacing only its own', async () => {
    const asked: { method: string; path: string; body?: unknown }[] = [];
    cms.accounts.useLink({
      providers: async () => ['polar'],
      begin: async ({ state }) => ({ url: `https://connect.example/connect?state=${state}`, keep: '{}' }),
      finish: async () => ({ tokens: { access: 'polar-token', scopes: ['organizations:read', 'webhooks:read', 'webhooks:write'] }, accountId: 'org_1', accountName: 'Southwell Media' }),
      identify: async () => ({ tokens: { access: 'polar-token' }, accountId: 'org_1', accountName: 'Southwell Media' }),
      renew: async (_provider, tokens) => tokens,
      revoke: async () => undefined,
      send: async (_provider, _tokens, request) => {
        asked.push({ method: request.method, path: request.path, ...(request.body !== undefined && { body: request.body }) });
        if (request.method === 'GET') return { status: 200, data: { items: [{ id: 'we_old', url: `${CALLBACKS}/polar` }, { id: 'we_other', url: 'https://elsewhere.example/hook' }] } };
        if (request.method === 'POST') return { status: 201, data: { id: 'we_new', secret: SECRET } };
        return { status: 204, data: null };
      },
    });
    // The owner opens the Sales settings first, so the plugin knows its own address.
    expect(await call(owner, '/status')).toMatchObject({ isConnected: false, isSetUpForYou: false });
    expect((await cms.accounts.list(owner))[0]).toMatchObject({ provider: 'polar', usedBy: ['Sales'] });
    const { url } = await cms.accounts.start(owner, 'polar', `${SITE}/admin/settings/accounts`);
    await cms.accounts.finish(owner, { state: new URL(url).searchParams.get('state') ?? '', code: 'yes' });

    expect(asked).toEqual([
      { method: 'GET', path: '/v1/webhooks/endpoints' },
      { method: 'DELETE', path: '/v1/webhooks/endpoints/we_old' },
      { method: 'POST', path: '/v1/webhooks/endpoints', body: { url: `${CALLBACKS}/polar`, format: 'raw', events: ['order.paid', 'order.refunded'], name: 'Velocity CMS sales' } },
    ]);
    const status = (await call(owner, '/status')) as SalesStatus;
    expect(status).toMatchObject({ hasSigningSecret: true, isConnected: true, isSetUpForYou: true });
    expect(JSON.stringify(status)).not.toContain(SECRET);
    // Polar's notices are believed with the secret it handed over.
    expect(await post(notice('order.paid', order()))).toEqual({ status: 200 });
  });

  it('keeps a paid order once, tells the buyer\'s contact and Google, and a refund after it', async () => {
    await setUp();
    const body = notice('order.paid', order());
    expect(await post(body)).toEqual({ status: 200 });
    // Polar sends a notice again when it is not sure it arrived.
    expect(await post(body, await signed(body, { id: 'msg_2' }))).toEqual({ status: 200 });
    await cms.plugins.work({ now: true });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url.searchParams.get('measurement_id')).toBe('G-XSXKTE2W15');
    expect(sent[0]?.url.searchParams.get('api_secret')).toBe('ga-api-secret');
    expect(sent[0]?.body).toMatchObject({ client_id: '1234567890.1700000000', events: [{ name: 'purchase', params: { transaction_id: 'ord_123', value: 199, currency: 'USD', session_id: '1765700000' } }] });
    expect(JSON.stringify(sent[0]?.body)).not.toContain('buyer@example.com');

    const contact = await buyer();
    expect(contact).toMatchObject({ email: 'buyer@example.com', name: 'A Buyer' });
    if (!contact) throw new Error('no contact');
    const notes = (await cms.contacts.timeline(owner, contact.id)).flatMap((item) => (item.kind === 'note' ? [item.note.text] : []));
    expect(notes).toEqual(['Bought Velocity Premium for $199.00 (Polar order ord_123).']);

    let report = (await call(editor, '/report', { days: '7' })) as SalesAnswer;
    expect(report).toMatchObject({ currency: 'USD', count: 1, isSetUp: true, canManage: false, totals: { revenue: 19900, orders: 1, average: 19900, refunded: 0, refunds: 0 }, products: [{ name: 'Velocity Premium', orders: 1, revenue: 19900 }] });
    expect(report.recent[0]).toMatchObject({ products: 'Velocity Premium', value: 19900 });
    expect(JSON.stringify(report)).not.toContain('buyer@example.com');
    const customers = (await call(editor, '/customers')) as { products: string[]; customers: SalesCustomer[] };
    expect(customers.customers).toEqual([expect.objectContaining({ contactId: contact.id, email: 'buyer@example.com', products: ['Velocity Premium'], spent: [{ currency: 'USD', value: 19900 }] })]);
    expect(await call(editor, `/contact/${contact.id}`)).toMatchObject({ products: ['Velocity Premium'], orders: [{ value: 19900 }] });

    const refund = notice('order.refunded', order({ refunded_amount: 19900 }));
    expect(await post(refund)).toEqual({ status: 200 });
    expect(await post(refund, await signed(refund, { id: 'msg_3' }))).toEqual({ status: 200 });
    await cms.plugins.work({ now: true });
    expect(sent).toHaveLength(2);
    expect(sent[1]?.body).toMatchObject({ events: [{ name: 'refund', params: { transaction_id: 'ord_123', value: 199 } }] });
    const after = (await cms.contacts.timeline(owner, contact.id)).flatMap((item) => (item.kind === 'note' ? [item.note.text] : []));
    expect(after).toContain('Refunded $199.00 of the Polar order ord_123 (Velocity Premium).');
    report = (await call(editor, '/report', { days: '7' })) as SalesAnswer;
    expect(report.totals).toMatchObject({ revenue: 0, refunded: 19900, refunds: 1 });
    // Given back in full: no longer owned.
    expect(await call(editor, `/contact/${contact.id}`)).toMatchObject({ products: [] });
    await expect(call({ kind: 'user', id: 'ann', role: 'author' }, '/report')).rejects.toThrow();
  });

  it('marks the buyer\'s open deal won, worth at least what they paid', async () => {
    await setUp(false);
    const contact = await cms.contacts.create(owner, { email: 'buyer@example.com', name: 'A Buyer' });
    const deal = await cms.deals.create(owner, { contactId: contact.id, title: 'Premium', value: 50 });
    expect(await post(notice('order.paid', order()))).toEqual({ status: 200 });
    await cms.plugins.work({ now: true });
    const pipeline = await cms.pipeline.current();
    const now = await cms.deals.get(owner, deal.id);
    expect(pipeline.stages.find((stage) => stage.id === now.stage)?.kind).toBe('won');
    expect(now.value).toBe(199);
    // No API secret: nothing goes to Google, and the sale is kept all the same.
    expect(sent).toHaveLength(0);
    expect(((await call(owner, '/report')) as SalesAnswer).count).toBe(1);
  });

  it('keeps buyers out of Contacts when the owner says so, and forgets the buyer of an erased contact', async () => {
    await setUp(false);
    await cms.plugins.saveSettings(owner, 'sales', { [await fieldId('sales', 'keepOutOfContacts')]: true });
    await post(notice('order.paid', order({ id: 'ord_1' })));
    await cms.plugins.work({ now: true });
    expect(await buyer()).toBeUndefined();

    await cms.plugins.saveSettings(owner, 'sales', {});
    await post(notice('order.paid', order({ id: 'ord_2' })));
    await cms.plugins.work({ now: true });
    const contact = await buyer();
    if (!contact) throw new Error('no contact');
    await cms.contacts.erase(owner, contact.id);
    const left = (await call(owner, '/customers')) as { customers: SalesCustomer[] };
    expect(left.customers).toEqual([]);
    expect(((await call(owner, '/report', { days: '7' })) as SalesAnswer).totals.orders).toBe(2);
  });

  it('refuses a notice that is not signed with the saved secret, and says so to the owner', async () => {
    const body = notice('order.paid', order());
    expect(await post(body)).toEqual({ status: 503 });
    await setUp();
    // Anyone may post to the address: a post with no signature at all is refused and worries nobody.
    expect(await post(body, {})).toEqual({ status: 400 });
    expect(((await call(owner, '/status')) as SalesStatus).problem?.message ?? '').not.toMatch(/not signed/);
    expect(await post(body, await signed(body, { secret: ['whsec', btoa('somebody else')].join('_') }))).toEqual({ status: 400 });
    await cms.plugins.work({ now: true });
    expect(sent).toHaveLength(0);
    expect(((await call(owner, '/status')) as SalesStatus).problem?.message).toMatch(/not signed with the saved secret/);
    // Something Polar says that is not a sale is taken and passed over, and the problem is cleared.
    expect(await post(notice('customer.created', { id: 'cus_1' }))).toEqual({ status: 200 });
    expect(((await call(owner, '/status')) as SalesStatus).problem).toBeUndefined();
  });

  it('brings in the orders Polar had before, a few pages at a time, once each, with no deal moved and nothing sent to Google', async () => {
    await setUp();
    const pipeline = await cms.pipeline.current();
    const person = await cms.contacts.create(owner, { email: 'buyer@example.com' });
    const firstStage = pipeline.stages[0]?.id ?? '';
    const open = await cms.deals.create(owner, { contactId: person.id, title: 'Premium', value: 100, stage: firstStage });
    const asked: Record<string, string | undefined>[] = [];
    // 7 pages of Polar's orders: the second order was refunded since, and one was never paid.
    const all = Array.from({ length: 7 }, (_, page) => [order({ id: `ord_${page}`, created_at: `2026-12-0${page + 1}T10:00:00Z` })]);
    all[1] = [order({ id: 'ord_1', refunded_amount: 19900, status: 'refunded', customer: { email: 'second@example.com', name: 'Second Buyer' } })];
    all[6] = [order({ id: 'ord_6', paid: false, status: 'pending' })];
    cms.accounts.useLink({
      providers: async () => ['polar'],
      begin: async ({ state }) => ({ url: `https://connect.example/connect?state=${state}`, keep: '{}' }),
      finish: async () => ({ tokens: { access: 'polar-token' }, accountId: 'org_1', accountName: 'Southwell Media' }),
      identify: async () => ({ tokens: { access: 'polar-token' }, accountId: 'org_1', accountName: 'Southwell Media' }),
      renew: async (_provider, tokens) => tokens,
      revoke: async () => undefined,
      send: async (_provider, _tokens, request) => {
        if (request.path !== '/v1/orders/') return { status: 200, data: { items: [] } };
        asked.push(request.query ?? {});
        const page = Number(request.query?.['page'] ?? '1');
        return { status: 200, data: { items: all[page - 1] ?? [], pagination: { total_count: 7, max_page: 7 } } };
      },
    });
    const importing = (page: number) => cms.plugins.call(owner, 'sales', 'POST', '/import', { query: {}, body: { page }, site: SITE, callbacks: CALLBACKS });
    // Not connected yet: the owner is told where to connect.
    await expect(importing(1)).rejects.toThrow(/Connected accounts/);
    const { url } = await cms.accounts.start(owner, 'polar', `${SITE}/admin/settings/accounts`);
    await cms.accounts.finish(owner, { state: new URL(url).searchParams.get('state') ?? '', code: 'yes' });
    // Only an owner brings orders in.
    await expect(cms.plugins.call(editor, 'sales', 'POST', '/import', { query: {}, body: { page: 1 }, site: SITE, callbacks: CALLBACKS })).rejects.toThrow();

    const first = await importing(1);
    expect(first).toEqual({ added: 5, refunded: 0, passed: 0, next: 6 });
    expect(asked.map((query) => query['page'])).toEqual(['1', '2', '3', '4', '5']);
    expect(asked[0]).toMatchObject({ limit: '100' });
    expect(await importing(6)).toEqual({ added: 1, refunded: 0, passed: 1 });
    // Asked again, nothing doubles.
    expect(await importing(1)).toEqual({ added: 0, refunded: 0, passed: 5, next: 6 });
    await cms.plugins.work({ now: true });

    const report = (await call(owner, '/report', { days: '90' })) as SalesAnswer;
    expect(report.count).toBe(6);
    expect(report.totals.refunded).toBe(19900);
    const customers = (await call(owner, '/customers')) as { customers: SalesCustomer[] };
    expect(customers.customers.map((one) => one.email).sort()).toEqual(['buyer@example.com', 'second@example.com']);
    const theirs = (await call(owner, `/contact/${person.id}`)) as { orders: { at: string }[] };
    expect(theirs.orders).toHaveLength(5);
    expect(theirs.orders.at(-1)?.at).toBe('2026-12-01T10:00:00.000Z');
    // Nothing went to Google, and today's deal was left as it was.
    expect(sent).toHaveLength(0);
    expect((await cms.deals.get(owner, open.id)).stage).toBe(firstStage);
    const notes = (await cms.contacts.timeline(owner, person.id)).flatMap((item) => (item.kind === 'note' ? [item.note.text] : []));
    expect(notes.filter((text) => text.startsWith('Bought Velocity Premium'))).toHaveLength(5);
  });

  it('answers at the address Analytics gave Polar before sales had a plugin of their own', async () => {
    await setUp(false);
    const body = notice('order.paid', order());
    expect(await post(body, undefined, 'analytics', '/sales/polar')).toEqual({ status: 200 });
    expect(((await call(owner, '/report')) as SalesAnswer).count).toBe(1);
  });
});
