import { createCms, type Actor, type Cms, type FormDef } from '@velocity-astro/cms-core';
import { FakeClock, InMemoryEntryRepository, InMemoryPluginStore, InMemorySchemaRepository, SequentialIds } from '@velocity-astro/cms-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalogue } from '../index.js';
import { amountDue, describe as describePayment, money, ruleFrom } from './money.js';
import { returnPath } from './plugin.js';
import { stripeMode, stripeSignature, stripeSigned } from './stripe.js';

const owner: Actor = { kind: 'user', id: 'maya', role: 'owner' };
const editor: Actor = { kind: 'user', id: 'daniel', role: 'editor' };
const demo: Actor = { kind: 'user', id: 'guest', role: 'owner', demo: true };
// Put together here so no scanner takes a made-up key for a real one.
const KEY = ['sk', 'test', 'madeUpKeyForTestsSECRET'].join('_');
const SIGNING = 'whsec_testsigningsecret';
const SITE = 'https://bistro.example';

/** Stripe as far as the plugin uses it: checkouts, payments, refunds and the endpoint. */
interface FakeStripe {
  sessions: Map<string, { status: string; payment_status: string; payment_intent?: string; sent: URLSearchParams }>;
  refunded: Map<string, number>;
  asked: { method: string; path: string; key: string | undefined; idempotency: string | undefined }[];
}

let cms: Cms;
let store: InMemoryPluginStore;
let stripe: FakeStripe;
let form: FormDef;

beforeEach(async () => {
  stripe = { sessions: new Map(), refunded: new Map(), asked: [] };
  vi.stubGlobal('fetch', async (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect: string }) => {
    expect(init.redirect).toBe('manual');
    const address = new URL(url);
    expect(address.origin).toBe('https://api.stripe.com');
    stripe.asked.push({ method: init.method, path: address.pathname, key: init.headers['authorization'], idempotency: init.headers['idempotency-key'] });
    const sent = new URLSearchParams(init.body ?? '');
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    const path = address.pathname;
    if (init.method === 'POST' && path === '/v1/checkout/sessions') {
      const id = `cs_test_${stripe.sessions.size + 1}`;
      stripe.sessions.set(id, { status: 'open', payment_status: 'unpaid', sent });
      return json({ id, url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', payment_status: 'unpaid' });
    }
    if (init.method === 'GET' && path.startsWith('/v1/checkout/sessions/')) {
      const id = path.split('/').pop() ?? '';
      const session = stripe.sessions.get(id);
      if (!session) return json({ error: { message: 'No such checkout.session' } }, 404);
      return json({ id, status: session.status, payment_status: session.payment_status, ...(session.payment_intent !== undefined && { payment_intent: session.payment_intent }) });
    }
    if (init.method === 'GET' && path.startsWith('/v1/payment_intents/')) {
      const id = path.split('/').pop() ?? '';
      return json({ id, status: 'succeeded', amount_received: 0, latest_charge: { amount_refunded: stripe.refunded.get(id) ?? 0 } });
    }
    if (init.method === 'POST' && path === '/v1/refunds') {
      const intent = sent.get('payment_intent') ?? '';
      stripe.refunded.set(intent, (stripe.refunded.get(intent) ?? 0) + Number(sent.get('amount')));
      return json({ id: 're_1', status: 'succeeded' });
    }
    if (init.method === 'POST' && path === '/v1/webhook_endpoints') return json({ id: 'we_1', secret: SIGNING });
    if (init.method === 'DELETE') return json({ deleted: true });
    return json({ error: { message: 'Unknown' } }, 404);
  });
  store = new InMemoryPluginStore();
  cms = createCms({ pluginStore: store, secret: 'a-test-secret-that-is-long-enough-0123456789', entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), clock: new FakeClock(), ids: new SequentialIds() });
  form = await cms.forms.create(editor, {
    key: 'reserve',
    label: { en: 'Reserve a table' },
    fields: [
      { key: 'name', type: 'text', label: { en: 'Name' } },
      { key: 'email', type: 'email', label: { en: 'Email' }, required: true },
      { key: 'guests', type: 'number', label: { en: 'Guests' } },
      { key: 'date', type: 'text', label: { en: 'Date' } },
      { key: 'cake', type: 'boolean', label: { en: 'Birthday cake' } },
    ],
    contact: { name: 'name', email: 'email' },
  });
  await cms.plugins.load(catalogue);
  await cms.plugins.setEnabled(owner, 'payments', true);
});

afterEach(() => vi.unstubAllGlobals());

const call = (actor: Actor, method: string, path: string, body?: unknown, query: Record<string, string> = {}) =>
  cms.plugins.call(actor, 'payments', method, path, { query, body, site: SITE, callbacks: `${SITE}/api/cms/plugins/payments/callbacks` });

const RULE = { on: true, amount: { kind: 'perUnit', field: 'guests', amount: 2000 }, extras: { cake: 1500 }, share: 50, currency: 'USD', description: 'Deposit for {guests} on {date}', makesDeal: true };

async function sendForm(answers: Record<string, unknown> = { name: 'Ana Ruiz', email: 'ana@example.com', guests: 4, date: 'Friday', cake: true }) {
  const submission = await cms.submissions.submit('reserve', answers, { page: '/reserve/' });
  return { submission, next: await cms.plugins.nextAfter(form, submission, SITE) };
}

const notesOf = async (contactId: string) => (await cms.contacts.timeline(editor, contactId)).flatMap((item) => (item.kind === 'note' ? [item.note.text] : [])).reverse();

const paymentsNow = async () => ((await call(owner, 'GET', '/payments')) as { items: { id: string; status: string; amount: number; refunded: number; dealId?: string; contactId?: string }[] }).items;

async function onlyPayment() {
  const [payment] = await paymentsNow();
  if (!payment) throw new Error('No payment was kept.');
  return payment;
}

function stripeChanges(id: string, change: { status: string; payment_status?: string; payment_intent?: string }) {
  const session = stripe.sessions.get(id);
  if (!session) throw new Error(`No checkout ${id}.`);
  stripe.sessions.set(id, { ...session, ...change });
}

async function stripeSays(body: unknown, secret = SIGNING) {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  const signature = await stripeSignature(bytes, secret, Math.floor(Date.now() / 1000));
  return cms.plugins.callback('payments', 'POST', '/stripe', { query: {}, headers: { 'stripe-signature': signature }, body: bytes, address: '203.0.113.9', site: SITE });
}

describe('working out the amount', () => {
  it('counts units, adds ticked add-ons and takes the share, from the answers alone', async () => {
    const rule = ruleFrom(RULE, form);
    if (typeof rule === 'string') throw new Error(rule);
    expect(rule.currency).toBe('usd');
    const { submission } = await sendForm({ email: 'a@example.com', guests: 4, date: 'Friday', cake: true, price: 1 });
    // (4 × $20 + $15) × 50%
    expect(amountDue(rule, form, submission)).toBe(4750);
    expect(describePayment(rule, form, submission)).toBe('Deposit for 4 on Friday');
    expect(money(4750, 'usd')).toBe('$47.50');
    expect(money(5000, 'jpy')).toBe('¥5,000');
  });

  it('refuses a rule that names no field of the form or a price that is not whole cents', () => {
    expect(ruleFrom({ ...RULE, amount: { kind: 'perUnit', field: 'date', amount: 100 } }, form)).toMatch(/number field/);
    expect(ruleFrom({ ...RULE, amount: { kind: 'fixed', amount: 12.5 } }, form)).toMatch(/whole number of cents/);
    expect(ruleFrom({ ...RULE, extras: { name: 100 } }, form)).toMatch(/not a yes or no field/);
    expect(ruleFrom({ ...RULE, currency: 'dollars' }, form)).toMatch(/three-letter/);
    expect(ruleFrom({ ...RULE, share: 0 }, form)).toMatch(/1 to 100/);
  });
});

describe('Stripe', () => {
  it('tells a test key from a live one and believes only a fresh, true signature', async () => {
    expect(stripeMode(KEY)).toBe('test');
    expect(stripeMode('rk_live_abcdefghijklmn')).toBe('live');
    expect(stripeMode('pk_test_abcdefghijklmn')).toBeUndefined();
    const body = new TextEncoder().encode('{"type":"checkout.session.completed"}');
    const now = 1_800_000_000;
    const header = await stripeSignature(body, SIGNING, now);
    expect(await stripeSigned(header, body, SIGNING, now + 10)).toBe(true);
    expect(await stripeSigned(header, body, 'whsec_other', now)).toBe(false);
    expect(await stripeSigned(header, new TextEncoder().encode('{"type":"x"}'), SIGNING, now)).toBe(false);
    expect(await stripeSigned(header, body, SIGNING, now + 301)).toBe(false);
    expect(await stripeSigned(undefined, body, SIGNING, now)).toBe(false);
  });
});

describe('the Payments plugin', () => {
  it('ships switched off and asks only for what it uses', async () => {
    const fresh = createCms({ entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository() });
    await fresh.plugins.load(catalogue);
    expect((await fresh.plugins.list(owner)).find((plugin) => plugin.name === 'payments')).toMatchObject({ status: 'off', permissions: ['entry:read', 'submission:read', 'contact:read', 'contact:manage'] });
  });

  it('leaves a form alone until it takes a payment, and says plainly when no key is saved', async () => {
    expect((await sendForm()).next).toBeUndefined();
    await call(editor, 'PUT', `/forms/${form.id}`, RULE);
    expect((await sendForm()).next).toBeUndefined();
    expect((await cms.plugins.list(owner)).find((plugin) => plugin.name === 'payments')?.lastFault?.message).toMatch(/no Stripe key is saved/);
    expect(stripe.asked).toEqual([]);
  });

  it('sends the visitor to Stripe for the amount the site worked out, and records the payment once Stripe confirms it', async () => {
    await cms.plugins.setSecret(owner, 'payments', 'stripeKey', KEY);
    await call(editor, 'PUT', `/forms/${form.id}`, RULE);
    const { next } = await sendForm();
    expect(next).toBe('https://checkout.stripe.com/c/pay/cs_test_1');
    const sent = stripe.sessions.get('cs_test_1')?.sent;
    expect(sent?.get('line_items[0][price_data][unit_amount]')).toBe('4750');
    expect(sent?.get('line_items[0][price_data][currency]')).toBe('usd');
    expect(sent?.get('customer_email')).toBe('ana@example.com');
    expect(sent?.get('success_url')).toMatch(/^https:\/\/bistro\.example\/api\/cms\/plugins\/payments\/callbacks\/return\?payment=/);
    expect(stripe.asked[0]).toMatchObject({ key: `Bearer ${KEY}`, idempotency: expect.any(String) });
    expect(await paymentsNow()).toMatchObject([{ status: 'started', amount: 4750 }]);

    // A callback that is not signed is refused and changes nothing.
    expect(await stripeSays({ type: 'checkout.session.completed', data: { object: { id: 'cs_test_1' } } })).toEqual({ status: 400 });

    // Paid at Stripe; the visitor comes back.
    stripeChanges('cs_test_1', { status: 'complete', payment_status: 'paid', payment_intent: 'pi_1' });
    const payment = await onlyPayment();
    const back = await cms.plugins.callback('payments', 'GET', '/return', { query: { payment: payment.id }, headers: {}, body: new Uint8Array(), address: '203.0.113.9', site: SITE });
    expect(back).toEqual({ redirect: returnPath('/reserve/', 'reserve', 'paid') });
    expect(back).toEqual({ redirect: '/reserve/?cms-payment=paid&cms-form=reserve' });

    const paid = await onlyPayment();
    expect(paid).toMatchObject({ status: 'paid', contactId: expect.any(String), dealId: expect.any(String) });
    expect((await notesOf(paid.contactId ?? '')).join('\n')).toContain('Paid $47.50 by Stripe (test mode) with the form “Reserve a table”: Deposit for 4 on Friday');
    const deal = await cms.deals.get(editor, paid.dealId ?? '');
    expect(deal.value).toBe(47);

    // Asked again (the signed callback, a second visit): nothing is told twice.
    await cms.plugins.setSecret(owner, 'payments', 'stripeSigningSecret', SIGNING);
    expect(await stripeSays({ type: 'checkout.session.completed', data: { object: { id: 'cs_test_1' } } })).toEqual({ status: 200 });
    await cms.plugins.work({ now: true });
    expect((await notesOf(paid.contactId ?? '')).filter((note) => note.startsWith('Paid'))).toHaveLength(1);
  });

  it('says a checkout left unpaid was not finished', async () => {
    await cms.plugins.setSecret(owner, 'payments', 'stripeKey', KEY);
    await call(editor, 'PUT', `/forms/${form.id}`, RULE);
    await sendForm();
    const payment = await onlyPayment();
    const back = await cms.plugins.callback('payments', 'GET', '/return', { query: { payment: payment.id }, headers: {}, body: new Uint8Array(), address: '203.0.113.9', site: SITE });
    expect(back).toEqual({ redirect: '/reserve/?cms-payment=unfinished&cms-form=reserve' });
    stripeChanges('cs_test_1', { status: 'expired' });
    await call(owner, 'POST', `/payments/${payment.id}/check`);
    expect(await paymentsNow()).toMatchObject([{ status: 'unfinished' }]);
    // An address it does not know sends the visitor home.
    expect(await cms.plugins.callback('payments', 'GET', '/return', { query: { payment: '../x' }, headers: {}, body: new Uint8Array(), address: '203.0.113.9', site: SITE })).toEqual({ redirect: '/' });
  });

  it('lets only a real owner refund, notes it on the contact, and never twice by mistake', async () => {
    await cms.plugins.setSecret(owner, 'payments', 'stripeKey', KEY);
    await call(editor, 'PUT', `/forms/${form.id}`, RULE);
    await sendForm();
    stripeChanges('cs_test_1', { status: 'complete', payment_status: 'paid', payment_intent: 'pi_1' });
    const payment = await onlyPayment();
    await call(owner, 'POST', `/payments/${payment.id}/check`);
    await expect(call(editor, 'POST', `/payments/${payment.id}/refund`, {})).rejects.toThrow();
    await expect(call(demo, 'POST', `/payments/${payment.id}/refund`, {})).rejects.toThrow(/demo/i);
    await expect(call(owner, 'POST', `/payments/${payment.id}/refund`, { amount: 99_999 })).rejects.toThrow(/up to 4750/);
    expect(await call(owner, 'POST', `/payments/${payment.id}/refund`, { amount: 1000 })).toMatchObject({ status: 'partly-refunded', refunded: 1000 });
    expect(await call(owner, 'POST', `/payments/${payment.id}/refund`, {})).toMatchObject({ status: 'refunded', refunded: 4750 });
    const notes = await notesOf((await onlyPayment()).contactId ?? '');
    expect(notes.filter((note) => note.startsWith('Refunded'))).toEqual(['Refunded $10.00 of a $47.50 payment by Stripe.', 'Refunded $37.50 of a $47.50 payment by Stripe.']);
    await expect(call(owner, 'POST', `/payments/${payment.id}/refund`, {})).rejects.toThrow(/up to 0/);
  });

  it('connects Stripe for an owner, keeps the signing secret sealed, and never for the demo', async () => {
    await expect(call(owner, 'POST', '/connect')).rejects.toThrow(/Save a Stripe secret key first/);
    await cms.plugins.setSecret(owner, 'payments', 'stripeKey', KEY);
    await expect(call(demo, 'POST', '/connect')).rejects.toThrow(/demo/i);
    expect(await call(owner, 'POST', '/connect')).toEqual({ connected: true });
    expect(await call(editor, 'GET', '/status')).toEqual({ provider: 'stripe', hasKey: true, mode: 'test', connected: true, currency: 'usd' });
    expect(JSON.stringify(await store.list('payments', ''))).not.toContain(SIGNING);
    expect(JSON.stringify(await store.list('payments', ''))).not.toContain('SECRET');
  });

  it('forgets what a person paid when they are forgotten', async () => {
    await cms.plugins.setSecret(owner, 'payments', 'stripeKey', KEY);
    await call(editor, 'PUT', `/forms/${form.id}`, RULE);
    await sendForm();
    stripeChanges('cs_test_1', { status: 'complete', payment_status: 'paid', payment_intent: 'pi_1' });
    const payment = await onlyPayment();
    await call(owner, 'POST', `/payments/${payment.id}/check`);
    const paid = await onlyPayment();
    await cms.contacts.erase(owner, paid.contactId ?? '');
    expect(await paymentsNow()).toEqual([]);
    expect(JSON.stringify(await store.list('payments', ''))).not.toContain('ana@example.com');
  });

  it('lists payments to agents that may read contacts', async () => {
    const tools = await cms.plugins.tools(editor);
    expect(tools.find((tool) => tool.name === 'payments_list')).toMatchObject({ readOnly: true });
    expect((await cms.plugins.tools({ kind: 'user', id: 'al', role: 'author' })).some((tool) => tool.name === 'payments_list')).toBe(false);
  });
});
