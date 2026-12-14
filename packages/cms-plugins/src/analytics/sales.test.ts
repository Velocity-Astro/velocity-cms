import { createCms, type Actor, type Cms } from '@velocity-astro/cms-core';
import { FakeClock, InMemoryEntryRepository, InMemoryPluginStore, InMemorySchemaRepository, SequentialIds } from '@velocity-astro/cms-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalogue } from '../index.js';
import type { SalesStatus } from './sales-plugin.js';
import { checkoutWithVisitor, measurementOf, polarSaleOf, referenceFrom, standardWebhookSigned, visitorFromCookies } from './sales.js';

const owner: Actor = { kind: 'user', id: 'maya', role: 'owner' };
const editor: Actor = { kind: 'user', id: 'daniel', role: 'editor' };
const demo: Actor = { kind: 'user', id: 'guest', role: 'owner', demo: true };
const SITE = 'https://shop.example';
const CALLBACKS = `${SITE}/api/cms/plugins/analytics/callbacks`;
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

  it('is read for the order\'s id, amounts and what was bought, and nothing about who bought it', () => {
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
    });
    expect(JSON.stringify(sale)).not.toContain('buyer@example.com');
    expect(JSON.stringify(sale)).not.toContain('A Buyer');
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

describe('sales tracking in the Analytics plugin', () => {
  let cms: Cms;
  let sent: { url: URL; body: Record<string, unknown> }[];

  beforeEach(async () => {
    sent = [];
    vi.stubGlobal('fetch', async (url: string, init: { method: string; body: string; redirect: string }) => {
      expect(init.redirect).toBe('manual');
      sent.push({ url: new URL(url), body: JSON.parse(init.body) as Record<string, unknown> });
      return new Response(null, { status: 204 });
    });
    cms = createCms({ pluginStore: new InMemoryPluginStore(), secret: 'a-test-secret-that-is-long-enough-0123456789', entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), clock: new FakeClock(), ids: new SequentialIds() });
    await cms.plugins.load(catalogue);
    await cms.plugins.setEnabled(owner, 'analytics', true);
    const { fields } = await cms.plugins.settings(owner, 'analytics');
    await cms.plugins.saveSettings(owner, 'analytics', { [fields.find((field) => field.key === 'googleAnalytics')?.id ?? '']: 'G-XSXKTE2W15' });
  });
  afterEach(() => vi.unstubAllGlobals());

  const call = (actor: Actor, method: string, body: unknown = {}) => cms.plugins.call(actor, 'analytics', method, '/sales', { query: {}, body, site: SITE, callbacks: CALLBACKS });
  const post = async (body: string, headers?: Record<string, string>) =>
    cms.plugins.callback('analytics', 'POST', '/sales/polar', { query: {}, headers: headers ?? (await signed(body)), body: encoder.encode(body), address: `${CALLBACKS}/sales/polar`, site: SITE });

  it('is set up by an owner, who is told the address and never a secret back', async () => {
    expect(((await call(owner, 'GET')) as SalesStatus).provider).toBeUndefined();
    const saved = (await call(owner, 'PUT', { provider: 'polar', apiSecret: 'ga-api-secret', signingSecret: SECRET })) as SalesStatus;
    expect(saved).toMatchObject({ provider: 'polar', address: `${CALLBACKS}/sales/polar`, measurementId: 'G-XSXKTE2W15', hasApiSecret: true, hasSigningSecret: true, count: 0 });
    expect(JSON.stringify(saved)).not.toContain('ga-api-secret');
    expect(JSON.stringify(saved)).not.toContain(SECRET);
    await expect(call(editor, 'GET')).rejects.toThrow();
    await expect(call(owner, 'PUT', { provider: 'paypal' })).rejects.toThrow(/Choose where sales are made/);
    await expect(call(demo, 'PUT', { provider: 'polar', apiSecret: 'x' })).rejects.toThrow(/demo/i);
  });

  it('sends a paid order to Google Analytics once, in the visit that led to it, and a refund after it', async () => {
    // Off until an owner chooses where people pay.
    expect(await post(notice('order.paid', order()))).toEqual({ status: 404 });
    await call(owner, 'PUT', { provider: 'polar', apiSecret: 'ga-api-secret', signingSecret: SECRET });

    const body = notice('order.paid', order());
    expect(await post(body)).toEqual({ status: 200 });
    // Polar sends a notice again when it is not sure it arrived.
    expect(await post(body, await signed(body, { id: 'msg_2' }))).toEqual({ status: 200 });
    await cms.plugins.work({ now: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url.origin + (sent[0]?.url.pathname ?? '')).toBe('https://www.google-analytics.com/mp/collect');
    expect(sent[0]?.url.searchParams.get('measurement_id')).toBe('G-XSXKTE2W15');
    expect(sent[0]?.url.searchParams.get('api_secret')).toBe('ga-api-secret');
    expect(sent[0]?.body).toMatchObject({ client_id: '1234567890.1700000000', events: [{ name: 'purchase', params: { transaction_id: 'ord_123', value: 199, currency: 'USD', session_id: '1765700000' } }] });
    expect(JSON.stringify(sent[0]?.body)).not.toContain('buyer@example.com');

    const refund = notice('order.refunded', order({ refunded_amount: 19900 }));
    expect(await post(refund)).toEqual({ status: 200 });
    expect(await post(refund, await signed(refund, { id: 'msg_3' }))).toEqual({ status: 200 });
    await cms.plugins.work({ now: true });
    expect(sent).toHaveLength(2);
    expect(sent[1]?.body).toMatchObject({ events: [{ name: 'refund', params: { transaction_id: 'ord_123', value: 199 } }] });

    const status = (await call(owner, 'GET')) as SalesStatus;
    expect(status.count).toBe(2);
    expect(status.last).toMatchObject({ kind: 'refunded', value: 19900, currency: 'USD' });
  });

  it('refuses a notice that is not signed with the saved secret, and says so to the owner', async () => {
    await call(owner, 'PUT', { provider: 'polar', apiSecret: 'ga-api-secret', signingSecret: SECRET });
    const body = notice('order.paid', order());
    expect(await post(body, await signed(body, { secret: ['whsec', btoa('somebody else')].join('_') }))).toEqual({ status: 400 });
    await cms.plugins.work({ now: true });
    expect(sent).toHaveLength(0);
    expect(((await call(owner, 'GET')) as SalesStatus).problem?.message).toMatch(/not signed with the saved secret/);
    // Something Polar says that is not a sale is taken and passed over, and the problem is cleared.
    expect(await post(notice('customer.created', { id: 'cus_1' }))).toEqual({ status: 200 });
    expect(((await call(owner, 'GET')) as SalesStatus).problem).toBeUndefined();
  });
});
