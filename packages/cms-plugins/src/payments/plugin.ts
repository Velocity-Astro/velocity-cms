import { definePlugin, DemoRefusedError, ForbiddenError, liveFields, NotFoundError, ValidationError, type Actor, type Contact, type Deal, type FormDef, type PluginContext, type Submission } from '@velocity-astro/cms-core';
import { paymentsEditor } from './editor.js';
import { amountDue, describe, keptRule, LEAST_AMOUNT, money, ruleFrom, wholeUnits, type PaymentRule } from './money.js';
import { Stripe, stripeEventOf, stripeMode, stripeSigned } from './stripe.js';

/**
 * A payment as the plugin keeps it. It holds no card details: those are typed on the provider's
 * page and never reach the site. It is personal data all the same (an email, what was bought),
 * read only by those who may read contacts, and removed when its person is forgotten.
 */
export interface PaymentRecord {
  readonly id: string;
  readonly provider: 'stripe';
  readonly mode: 'test' | 'live';
  /** The provider's id for the checkout. */
  readonly ref: string;
  /** The provider's id for the payment once one is made, for refunds. */
  readonly intent?: string;
  readonly formId: string;
  readonly formKey: string;
  readonly submissionId: string;
  /** The page the form was sent from, where the visitor comes back to. */
  readonly page: string;
  readonly email?: string;
  /** What the checkout said it was for. */
  readonly description: string;
  /** In minor units (cents). */
  readonly amount: number;
  readonly currency: string;
  readonly status: PaymentStatus;
  /** How much was given back, in minor units. */
  readonly refunded: number;
  readonly contactId?: string;
  readonly dealId?: string;
  /** Set once the contact's timeline and deal were told it was paid, so that is done once. */
  readonly recorded?: true;
  readonly createdAt: string;
  readonly paidAt?: string;
  readonly refundedAt?: string;
}

/** `started`: sent to pay. `paid`. `unfinished`: the checkout ended unpaid. `failed`: a bank payment that did not go through. */
export type PaymentStatus = 'started' | 'paid' | 'unfinished' | 'failed' | 'refunded' | 'partly-refunded';

const SETTLE = 'settle';
const PAYMENT = 'payment:';
const RULE = 'form:';
const BY_CHECKOUT = 'checkout:';
const BY_INTENT = 'intent:';
const ENDPOINT = 'stripe:endpoint';
const ID = /^[A-Za-z0-9_-]{1,100}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isPayment = (value: unknown): value is PaymentRecord => isRecord(value) && typeof value['id'] === 'string' && typeof value['ref'] === 'string' && typeof value['amount'] === 'number';
const wasPaid = (status: PaymentStatus) => status === 'paid' || status === 'refunded' || status === 'partly-refunded';

/** The path the visitor comes back to, with how it went, for the form's script to say. */
export function returnPath(page: string, formKey: string, state: 'paid' | 'unfinished'): string {
  const url = new URL(page, 'https://site.invalid');
  url.searchParams.set('cms-payment', state);
  url.searchParams.set('cms-form', formKey);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Refuses what the shared person of a public demo may not do: move real money, keep a key. */
function requireReal(actor: Actor, what: string): void {
  if (actor.demo === true) throw new DemoRefusedError(what);
}

/**
 * Payments: a form takes a payment. An owner saves a Stripe key and sets, on a form's Payment
 * tab, how the amount is worked out from the visitor's answers. A visitor who sends the form is
 * sent to Stripe's own checkout page, so no card reaches the site, and comes back to the same
 * page. Once Stripe confirms the payment, the contact's timeline says so and their deal moves.
 * Built on the plugin surface alone.
 */
export const payments = definePlugin({
  name: 'payments',
  apiVersion: 1,
  label: { en: 'Payments' },
  description: {
    en: 'Take a payment with any form, such as a deposit for a booking, on Stripe’s own checkout page. The payment lands on the sender’s contact and deal. Set the amount on a form’s Payment tab.',
  },
  version: '1.0.0',
  permissions: ['entry:read', 'submission:read', 'contact:read', 'contact:manage'],
  enabledByDefault: false,
  secrets: [
    {
      key: 'stripeKey',
      label: { en: 'Stripe secret key' },
      help: {
        en: 'In Stripe: Developers, API keys. A restricted key is safer: give it write access to Checkout Sessions, Payment Intents, Refunds and Webhook Endpoints. A key that starts with sk_test_ or rk_test_ takes test payments only.',
      },
    },
    {
      key: 'stripeSigningSecret',
      label: { en: 'Stripe signing secret' },
      help: { en: 'Filled in for you when you press Connect on the Payments screen. Paste one only if you added the endpoint in Stripe yourself: it starts with whsec_.' },
    },
  ],
  setup(cms) {
    const store = {
      get: async (id: string): Promise<PaymentRecord | undefined> => {
        const kept = await cms.store.get(`${PAYMENT}${id}`);
        return isPayment(kept) ? kept : undefined;
      },
      put: (record: PaymentRecord) => cms.store.set(`${PAYMENT}${record.id}`, record),
      all: async (): Promise<PaymentRecord[]> =>
        Object.values(await cms.store.list(PAYMENT))
          .filter(isPayment)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };

    const stripeNow = async (): Promise<Stripe> => {
      const key = await cms.secrets.get('stripeKey');
      if (key === undefined || stripeMode(key) === undefined) throw new Error('No Stripe key is saved. Save one under Plugins, Payments.');
      return new Stripe(key);
    };

    const ruleOf = async (formId: string): Promise<PaymentRule | undefined> => keptRule(await cms.store.get(`${RULE}${formId}`));

    /** The contact a payment belongs to: the one with the payer's email. */
    const contactOf = async (email: string | undefined): Promise<Contact | undefined> => {
      if (email === undefined) return undefined;
      const found = await cms.contacts.find(cms.actor, { search: email, limit: 20 });
      return found.items.find((contact) => contact.email.toLowerCase() === email.toLowerCase());
    };

    /** The deal a payment counts toward: the open one about the same entry the form made, else a new one when the form says so. */
    const dealOf = async (record: PaymentRecord, contact: Contact, rule: PaymentRule | undefined, about: Submission['about']): Promise<Deal | undefined> => {
      const found = await cms.deals.find(cms.actor, { contactId: contact.id, ...(about !== undefined && { about }), limit: 50 });
      const open = found.items.filter((deal) => deal.closedAt === undefined).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (open[0]) return open[0];
      if (rule?.makesDeal !== true) return undefined;
      return cms.deals.create(cms.actor, { contactId: contact.id, title: record.description.slice(0, 200), value: 0, ...(about !== undefined && { about }) });
    };

    /** Tells the CRM a payment went through: a line on the contact's timeline, and the deal's worth and stage. Done once. */
    const record = async (payment: PaymentRecord): Promise<PaymentRecord> => {
      const contact = await contactOf(payment.email);
      if (!contact) return { ...payment, recorded: true };
      const rule = await ruleOf(payment.formId);
      const form = await cms.forms.forSiteById(payment.formId).catch(() => null);
      const label = form ? (Object.values(form.label)[0] ?? form.key) : payment.formKey;
      const test = payment.mode === 'test' ? ' (test mode)' : '';
      await cms.contacts.addNote(cms.actor, contact.id, `Paid ${money(payment.amount, payment.currency)} by Stripe${test} with the form “${label}”: ${payment.description}`);
      const submission = await cms.submissions.get(cms.actor, payment.submissionId).catch(() => undefined);
      const deal = await dealOf(payment, contact, rule, submission?.about);
      if (deal) {
        const pipeline = await cms.pipeline.current();
        const sameMoney = (pipeline.currency ?? 'USD').toLowerCase() === payment.currency;
        const stage = rule?.paidStage !== undefined && pipeline.stages.some((known) => known.id === rule.paidStage) ? rule.paidStage : undefined;
        const worth = sameMoney ? Math.max(deal.value, wholeUnits(payment.amount, payment.currency)) : undefined;
        if ((worth !== undefined && worth !== deal.value) || (stage !== undefined && stage !== deal.stage)) {
          await cms.deals.update(cms.actor, deal.id, { ...(worth !== undefined && { value: worth }), ...(stage !== undefined && { stage }), expectedRevision: deal.revision });
        }
      }
      return { ...payment, contactId: contact.id, ...(deal && { dealId: deal.id }), recorded: true };
    };

    /**
     * Asks Stripe how a payment stands and keeps what it says. A callback only says "look": what
     * counts is Stripe's own answer. Safe to run any number of times, and at the same time.
     */
    const settle = async (id: string): Promise<PaymentRecord | undefined> => {
      const kept = await store.get(id);
      if (!kept) return undefined;
      const stripe = await stripeNow();
      const checkout = await stripe.checkout(kept.ref);
      let next: PaymentRecord = { ...kept, ...(checkout.paymentIntent !== undefined && { intent: checkout.paymentIntent }) };
      const now = new Date().toISOString();
      if ((checkout.paymentStatus === 'paid' || checkout.paymentStatus === 'no_payment_required') && !wasPaid(kept.status)) next = { ...next, status: 'paid', paidAt: now };
      else if (checkout.status === 'expired' && kept.status === 'started') next = { ...next, status: 'unfinished' };
      if (next.intent !== undefined && wasPaid(next.status)) {
        const payment = await stripe.payment(next.intent);
        const refunded = Math.min(payment.refunded, next.amount);
        if (refunded !== next.refunded) next = { ...next, refunded, refundedAt: now, status: refunded >= next.amount ? 'refunded' : refunded > 0 ? 'partly-refunded' : 'paid' };
      }
      if (next.intent !== undefined) await cms.store.set(`${BY_INTENT}${next.intent}`, next.id);
      // Kept before the CRM hears of it: a contact that cannot be told now is told on the next try.
      await store.put(next);
      if (wasPaid(next.status) && next.recorded !== true) {
        next = await record(next);
        await store.put(next);
      }
      if (next.refunded > kept.refunded && next.contactId !== undefined) {
        await cms.contacts.addNote(cms.actor, next.contactId, `Refunded ${money(next.refunded - kept.refunded, next.currency)} of a ${money(next.amount, next.currency)} payment by Stripe.`).catch(() => undefined);
      }
      return next;
    };

    cms.tasks.define(SETTLE, async (payload) => {
      if (!isRecord(payload) || typeof payload['payment'] !== 'string') throw new Error('This piece of work was kept in a form this version cannot read.');
      await settle(payload['payment']);
    });

    // After a visitor sends a form that takes a payment: start a checkout and send them to it.
    cms.formSteps.add(async ({ form, submission, callbacks }) => {
      const rule = await ruleOf(form.id);
      if (!rule?.on) return undefined;
      const amount = amountDue(rule, form, submission);
      if (amount < LEAST_AMOUNT) return undefined;
      const key = await cms.secrets.get('stripeKey');
      const mode = key === undefined ? undefined : stripeMode(key);
      if (key === undefined || mode === undefined) throw new Error(`The form "${form.key}" takes a payment, but no Stripe key is saved. Save one under Plugins, Payments.`);
      const id = globalThis.crypto.randomUUID();
      const description = describe(rule, form, submission);
      const back = `${callbacks}/return?payment=${id}`;
      const checkout = await new Stripe(key).startCheckout({
        id,
        amount,
        currency: rule.currency,
        description,
        ...(submission.email !== undefined && { email: submission.email }),
        formKey: form.key,
        successUrl: back,
        cancelUrl: back,
      });
      if (checkout.url === undefined) throw new Error('Stripe started a checkout without a page to send the visitor to.');
      await store.put({
        id,
        provider: 'stripe',
        mode,
        ref: checkout.id,
        formId: form.id,
        formKey: form.key,
        submissionId: submission.id,
        page: submission.page ?? '/',
        ...(submission.email !== undefined && { email: submission.email }),
        description,
        amount,
        currency: rule.currency,
        status: 'started',
        refunded: 0,
        createdAt: new Date().toISOString(),
      });
      await cms.store.set(`${BY_CHECKOUT}${checkout.id}`, id);
      return { next: checkout.url };
    });

    // Stripe saying something happened. Believed only once its signature checks out, and even
    // then only as a reason to ask Stripe itself.
    cms.callbacks.add('POST', '/stripe', async (request) => {
      const secret = await cms.secrets.get('stripeSigningSecret');
      if (secret === undefined) return { status: 400 };
      if (!(await stripeSigned(request.headers['stripe-signature'], request.body, secret))) return { status: 400 };
      const event = stripeEventOf(request.body);
      if (!event) return { status: 400 };
      const found = event.checkout !== undefined ? await cms.store.get(`${BY_CHECKOUT}${event.checkout}`) : event.intent !== undefined ? await cms.store.get(`${BY_INTENT}${event.intent}`) : undefined;
      // Not a payment of this site's forms, such as one taken elsewhere with the same account.
      if (typeof found !== 'string') return { status: 200 };
      await cms.tasks.add(SETTLE, { payment: found }, { label: 'A payment, checked with Stripe' });
      return { status: 200 };
    });

    // The visitor coming back from Stripe, paid or not: sent on to the page they came from.
    cms.callbacks.add('GET', '/return', async (request) => {
      const id = request.query['payment'] ?? '';
      const kept = ID.test(id) ? await store.get(id) : undefined;
      if (!kept) return { redirect: '/' };
      // Asked now, so the page can say it went through; the callback makes sure of it anyway.
      const settled = await settle(id).catch(() => kept);
      const paid = settled !== undefined && wasPaid(settled.status);
      return { redirect: returnPath(kept.page, kept.formKey, paid ? 'paid' : 'unfinished') };
    });

    // Forgetting a person forgets what they paid, here too.
    const forget = async (match: (payment: PaymentRecord) => boolean) => {
      for (const payment of await store.all()) {
        if (!match(payment)) continue;
        await cms.store.remove(`${PAYMENT}${payment.id}`);
        await cms.store.remove(`${BY_CHECKOUT}${payment.ref}`);
        if (payment.intent !== undefined) await cms.store.remove(`${BY_INTENT}${payment.intent}`);
      }
    };
    cms.events.on('contact.deleted', ({ contact }) => forget((payment) => payment.contactId === contact.id || (payment.email !== undefined && payment.email === contact.email.toLowerCase())));
    cms.events.on('submission.deleted', ({ ids }) => forget((payment) => ids.includes(payment.submissionId)));

    addRoutes(cms, { store, settle, stripeNow });

    cms.tools.add({
      name: 'list',
      title: 'List payments',
      description: 'The payments taken with the site’s forms, newest first: amount, currency, status (started, paid, unfinished, failed, refunded, partly-refunded), the form, and the contact and deal they belong to. Personal data: never put it on a page.',
      input: { contactId: { type: 'string', description: 'Only the payments of this contact, by id (from list_contacts or get_contact).', maxLength: 100 } },
      readOnly: true,
      requires: 'contact:read',
      run: async (input) => {
        const contactId = typeof input['contactId'] === 'string' ? input['contactId'] : undefined;
        const items = (await store.all()).filter((payment) => contactId === undefined || payment.contactId === contactId).slice(0, 100);
        return { items: items.map(({ recorded: _recorded, ...payment }) => payment) };
      },
    });
  },
  editor: `const editor = ${paymentsEditor.toString()};\nexport default (api) => editor(api);\n`,
});

interface Parts {
  readonly store: { get(id: string): Promise<PaymentRecord | undefined>; all(): Promise<PaymentRecord[]> };
  readonly settle: (id: string) => Promise<PaymentRecord | undefined>;
  readonly stripeNow: () => Promise<Stripe>;
}

/** What the editor asks of the plugin: how it is connected, a form's rule, the payments, a refund. */
function addRoutes(cms: PluginContext, { store, settle, stripeNow }: Parts): void {
  cms.routes.add(
    'GET',
    '/status',
    async () => {
      const key = await cms.secrets.get('stripeKey');
      const mode = key === undefined ? undefined : stripeMode(key);
      const signing = await cms.secrets.get('stripeSigningSecret');
      const pipeline = await cms.pipeline.current();
      return { provider: 'stripe', hasKey: mode !== undefined, ...(mode !== undefined && { mode }), connected: signing !== undefined, currency: (pipeline.currency ?? 'USD').toLowerCase() };
    },
    { requires: 'form:write' },
  );

  cms.routes.add(
    'POST',
    '/connect',
    async (request) => {
      requireReal(request.actor, 'connecting a payment account');
      if (request.callbacks === undefined) throw new ValidationError('The site does not know its own address, so Stripe cannot be told where to write. Set the site’s address, then try again.', []);
      const stripe = await stripeNow().catch(() => {
        throw new ValidationError('Save a Stripe secret key first, under the plugin’s settings.', [{ path: ['stripeKey'], message: 'Save a key first.' }]);
      });
      const before = await cms.store.get(ENDPOINT);
      const endpoint = await stripe.addEndpoint(`${request.callbacks}/stripe`);
      await cms.secrets.set('stripeSigningSecret', endpoint.secret);
      await cms.store.set(ENDPOINT, endpoint.id);
      if (typeof before === 'string' && before !== endpoint.id) await stripe.removeEndpoint(before);
      return { connected: true };
    },
    { requires: 'plugin:manage' },
  );

  const formOf = async (actor: Actor, id: string): Promise<FormDef> => {
    if (!ID.test(id)) throw new NotFoundError('Form', id);
    return cms.forms.get(actor, id);
  };

  cms.routes.add(
    'GET',
    '/forms/:id',
    async (request) => {
      const form = await formOf(request.actor, request.params['id'] ?? '');
      const pipeline = await cms.pipeline.current();
      const fields = liveFields(form.fields).map((field) => ({ key: field.key, label: Object.values(field.label)[0] ?? field.key, type: field.type, ...(Array.isArray(field.options?.['choices']) && { choices: field.options['choices'].filter((choice: unknown) => typeof choice === 'string') }) }));
      return {
        rule: keptRule(await cms.store.get(`${RULE}${form.id}`)) ?? null,
        fields,
        stages: pipeline.stages.map((stage) => ({ id: stage.id, ...(stage.label !== undefined && { label: stage.label }), kind: stage.kind })),
        currency: (pipeline.currency ?? 'USD').toLowerCase(),
        hasEmail: form.contact?.email !== undefined,
      };
    },
    { requires: 'form:write' },
  );

  cms.routes.add(
    'PUT',
    '/forms/:id',
    async (request) => {
      const form = await formOf(request.actor, request.params['id'] ?? '');
      const rule = ruleFrom(request.body, form);
      if (typeof rule === 'string') throw new ValidationError(rule, [{ path: ['rule'], message: rule }]);
      await cms.store.set(`${RULE}${form.id}`, rule);
      return { rule };
    },
    { requires: 'form:write' },
  );

  cms.routes.add(
    'GET',
    '/payments',
    async (request) => {
      const contactId = request.query['contact'];
      const items = (await store.all()).filter((payment) => contactId === undefined || payment.contactId === contactId).slice(0, 200);
      return { items: items.map(({ recorded: _recorded, ...payment }) => payment) };
    },
    { requires: 'contact:read' },
  );

  cms.routes.add(
    'POST',
    '/payments/:id/check',
    async (request) => {
      const id = request.params['id'] ?? '';
      const settled = ID.test(id) ? await settle(id) : undefined;
      if (!settled) throw new NotFoundError('Payment', id);
      return settled;
    },
    { requires: 'contact:read' },
  );

  cms.routes.add(
    'POST',
    '/payments/:id/refund',
    async (request) => {
      requireReal(request.actor, 'refunds');
      const id = request.params['id'] ?? '';
      const payment = ID.test(id) ? await store.get(id) : undefined;
      if (!payment) throw new NotFoundError('Payment', id);
      if (payment.intent === undefined || !wasPaid(payment.status)) throw new ForbiddenError('Only a payment that went through can be refunded.');
      const left = payment.amount - payment.refunded;
      const body = isRecord(request.body) ? request.body : {};
      const amount = body['amount'] === undefined ? left : body['amount'];
      if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > left) {
        throw new ValidationError(`Refund a whole number of cents, up to ${left}.`, [{ path: ['amount'], message: `Up to ${money(left, payment.currency)}.` }]);
      }
      const stripe = await stripeNow();
      await stripe.refund(payment.intent, amount, `${payment.id}-${payment.refunded + amount}`);
      return (await settle(id)) ?? payment;
    },
    { requires: 'plugin:manage' },
  );
}
