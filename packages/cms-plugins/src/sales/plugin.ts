import { ConflictError, definePlugin, NotFoundError, type Contact, type PluginContext, type PluginMove } from '@velocity-astro/cms-core';
import { salesEditor } from './editor.js';
import { buyerSummary, isKeptOrder, isRangeDays, productsOf, salesReport, type BuyerSummary, type KeptOrder, type SalesReport } from './orders.js';
import { measurementAddress, measurementOf, polarOrderOf, referenceFrom, SALE_SOURCES, type SaleBuyer, type SaleNotice, type VisitorReference } from './sources.js';

/** What the plugin's part of its settings window is told. Never a secret: only whether one is saved. */
export interface SalesStatus {
  /** The provider orders are heard from. */
  readonly provider: string;
  readonly providerLabel: string;
  /** Where the provider sends its notices, for the owner to paste into it. */
  readonly address?: string;
  readonly hasSigningSecret: boolean;
  /** Whether the site is connected to the provider's account, so the plugin can set the webhook up itself. */
  readonly isConnected: boolean;
  /** Whether the webhook was set up through that connection, rather than by hand. */
  readonly isSetUpForYou: boolean;
  /** Whether sales also go to Google Analytics: an API secret is saved, and the Analytics plugin has a measurement ID. */
  readonly hasApiSecret: boolean;
  readonly measurementId?: string;
  readonly isAnalyticsOn: boolean;
  readonly addsBuyers: boolean;
  /** How many orders the site has heard of, and the last. */
  readonly count: number;
  readonly last?: { readonly at: string; readonly kind: 'paid' | 'refunded'; readonly value: number; readonly currency: string };
  /** Why the last notice could not be taken, until one is. */
  readonly problem?: { readonly at: string; readonly message: string };
}

/** The Sales screen's figures, with whether the person may set sales up. */
export interface SalesAnswer extends SalesReport {
  readonly count: number;
  readonly isSetUp: boolean;
  readonly canManage: boolean;
}

/** A buyer as the Sales screen lists them, for people who may read contacts. */
export interface SalesCustomer extends BuyerSummary {
  readonly contactId: string;
  readonly name?: string;
  readonly email: string;
}

/** A sale on its way to Google Analytics: the order and the visit, never the buyer. */
interface ToGoogle {
  readonly notice: Omit<SaleNotice, 'buyer'>;
  readonly visitor?: VisitorReference;
  readonly refundedBefore: number;
}

/** A sale on its way to the buyer's contact. It carries their email, and is dropped once done. */
interface ToContact {
  readonly order: string;
  readonly buyer: SaleBuyer;
  /** An order brought in from before: noted on the buyer's timeline, and no deal is moved for it. */
  readonly past?: boolean;
}

/** What one step of bringing in past orders did. The editor asks again, from `page`, while `more` says so. */
export interface SalesImport {
  /** Orders the site did not have. */
  readonly added: number;
  /** Orders it had, with a refund it had not heard of now taken. */
  readonly refunded: number;
  /** Orders it had already, and orders not paid. */
  readonly passed: number;
  /** The page of the provider's list to ask for next, while there is one. */
  readonly next?: number;
}

const ORDER = 'order:';
const SUMMARY = 'summary';
const PROBLEM = 'problem';
const GOOGLE = 'google';
const CONTACT = 'contact';
const SIGNING_SECRET = 'signingSecret';
const API_SECRET = 'measurementApiSecret';
const GA_ID = /^G-[A-Z0-9]{4,20}$/;
/** Where the plugin's callbacks were last served, as the editor saw them: the webhook's address when Polar is connected. */
const CALLBACKS_AT = 'callbacks-at';
/** The webhook the plugin made in Polar through the connection, by its id. */
const POLAR_HOOK = 'polar-hook';
const POLAR_HOOK_NAME = 'Velocity CMS sales';
const POLAR_EVENTS = ['order.paid', 'order.refunded'] as const;
/** How many of Polar's orders one page holds (its most), and how many pages one step of an import reads. */
const ORDERS_A_PAGE = 100;
const PAGES_A_STEP = 5;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isToGoogle = (value: unknown): value is ToGoogle => isRecord(value) && isRecord(value['notice']) && typeof value['notice']['orderId'] === 'string' && typeof value['refundedBefore'] === 'number';
const isToContact = (value: unknown): value is ToContact => isRecord(value) && typeof value['order'] === 'string' && isRecord(value['buyer']) && typeof value['buyer']['email'] === 'string';

const money = (minor: number, currency: string) => {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
};
/** A whole amount of a currency, as deals hold them. */
const wholeUnits = (minor: number) => Math.round(minor / 100);

/**
 * Sales tracking began in Analytics (0.1.0-beta.40). What an owner saved for it there moves here
 * when the site starts, and the address Polar was given there keeps working.
 */
export const SALES_MOVES: readonly PluginMove[] = [
  {
    from: 'analytics',
    to: 'sales',
    secrets: { measurementApiSecret: API_SECRET, salesSigningSecret: SIGNING_SECRET },
    forget: ['sales', 'sales-summary', 'sales-problem', 'sale:*'],
    callbacks: Object.fromEntries(Object.keys(SALE_SOURCES).map((name) => [`/sales/${name}`, `/${name}`])),
  },
];

/**
 * Sales: orders paid on a provider's checkout (Polar first) reach the site at a callback signed
 * with a secret only the owner and the provider hold. The site keeps each order (what, how much,
 * when), shows the figures on a Sales screen and on Home, puts the sale on the buyer's contact
 * (made for them, matched by email) and marks their open deal won, and sends it to Google
 * Analytics as a `purchase`, credited to the visit the checkout link carried. A site that sells
 * nothing leaves it off, and none of it is there. Built on the plugin surface alone.
 */
export const sales = definePlugin({
  name: 'sales',
  apiVersion: 1,
  label: { en: 'Sales' },
  description: {
    en: 'See what sells: revenue, orders and top products from your checkout (Polar), on a Sales screen and on Home. Each buyer becomes a contact with what they bought, their open deal is marked won, and each sale reaches Google Analytics as a purchase.',
  },
  version: '1.0.0',
  permissions: ['entry:read', 'contact:read', 'contact:manage'],
  enabledByDefault: false,
  // Connected under Settings, Connected accounts: the plugin makes its own webhook there and keeps its secret.
  accounts: [{ provider: 'polar', scopes: ['webhooks:read', 'webhooks:write', 'orders:read'], why: 'Sets up the webhook that tells the site of each order, and brings in orders from before.' }],
  settings: [
    {
      key: 'keepOutOfContacts',
      type: 'boolean',
      label: { en: 'Keep buyers out of Contacts' },
      help: { en: 'Left off, each buyer becomes a contact, matched by email, with every purchase and refund on their timeline. Turned on, orders are counted for nobody.' },
    },
    {
      key: 'leaveDeals',
      type: 'boolean',
      label: { en: 'Leave buyers’ deals as they are' },
      help: { en: 'Left off, a sale moves the buyer’s open deal to the first won stage, worth at least what they paid.' },
    },
  ],
  settingsSections: [{ key: 'buyers', label: { en: 'Buyers' }, fields: ['keepOutOfContacts', 'leaveDeals'] }],
  secrets: [
    {
      key: SIGNING_SECRET,
      label: { en: 'Webhook signing secret' },
      help: { en: 'The provider shows it once the webhook is made. Polar’s starts with whsec_.' },
    },
    {
      key: API_SECRET,
      label: { en: 'Measurement Protocol secret' },
      help: { en: 'Sends each sale to Google Analytics as a purchase, to the measurement ID saved in the Analytics plugin. In Google Analytics: Admin, Data streams, your stream, Measurement Protocol API secrets, Create.' },
      optional: true,
    },
  ],
  editor: `const editor = ${salesEditor.toString()};\nexport default (api) => editor(api);\n`,
  setup(cms) {
    run(cms);
  },
});

function run(cms: PluginContext): void {
  const settings = async () => {
    const set = await cms.settings.get();
    return {
      // Polar is the one provider today. A second comes with a setting to choose between them.
      provider: 'polar',
      addBuyers: set['keepOutOfContacts'] !== true,
      winDeals: set['leaveDeals'] !== true,
    };
  };
  const measurementId = async (): Promise<string | undefined> => {
    if (!(await cms.plugins.isOn('analytics'))) return undefined;
    try {
      const answer = await cms.plugins.read(cms.actor, 'analytics', '/measurement');
      const id = isRecord(answer) && typeof answer['measurementId'] === 'string' ? answer['measurementId'] : '';
      return GA_ID.test(id) ? id : undefined;
    } catch {
      return undefined;
    }
  };
  const orders = async (): Promise<KeptOrder[]> => Object.values(await cms.store.list(ORDER)).filter(isKeptOrder);
  const orderAt = async (key: string): Promise<KeptOrder | undefined> => {
    const kept = await cms.store.get(key);
    return isKeptOrder(kept) ? kept : undefined;
  };
  const noteProblem = (message: string) => cms.store.set(PROBLEM, { at: new Date().toISOString(), message });

  /**
   * Makes the webhook in Polar through the connection an owner made, and keeps its signing secret:
   * the one in place before, if it was the plugin's, is removed first, so Polar sends each order once.
   */
  const setUpPolar = async (callbacks: string): Promise<void> => {
    const address = `${callbacks}/polar`;
    const listed = await cms.accounts.request('polar', { method: 'GET', path: '/v1/webhooks/endpoints', query: { limit: '100' } });
    if (listed.status === 401 || listed.status === 403) throw new ConflictError('Polar did not let the site read its webhooks. Connect Polar again under Settings, Connected accounts, and allow webhooks.');
    const items = isRecord(listed.data) && Array.isArray(listed.data['items']) ? listed.data['items'] : [];
    const ours = await cms.store.get(POLAR_HOOK);
    for (const item of items) {
      // Only an endpoint for this site's own address is replaced: anything else in the account is someone else's.
      if (!isRecord(item) || typeof item['id'] !== 'string' || (item['url'] !== address && item['id'] !== ours)) continue;
      await cms.accounts.request('polar', { method: 'DELETE', path: `/v1/webhooks/endpoints/${encodeURIComponent(item['id'])}` });
    }
    const made = await cms.accounts.request('polar', { method: 'POST', path: '/v1/webhooks/endpoints', body: { url: address, format: 'raw', events: [...POLAR_EVENTS], name: POLAR_HOOK_NAME } });
    const secret = isRecord(made.data) && typeof made.data['secret'] === 'string' ? made.data['secret'] : '';
    const id = isRecord(made.data) && typeof made.data['id'] === 'string' ? made.data['id'] : '';
    if (made.status >= 300 || secret === '' || id === '') throw new ConflictError(`Polar did not make the webhook (${made.status}). Try again, or add it by hand with the address below.`);
    await cms.secrets.set(SIGNING_SECRET, secret);
    await cms.store.set(POLAR_HOOK, id);
    await cms.store.remove(PROBLEM);
  };

  // An owner connected Polar: the webhook is made at once, at the address the editor last saw.
  cms.accounts.onConnected('polar', async () => {
    const at = await cms.store.get(CALLBACKS_AT);
    if (typeof at === 'string' && (await settings()).provider === 'polar') await setUpPolar(at);
  });

  const status = async (callbacks: string | undefined): Promise<SalesStatus> => {
    const { provider, addBuyers } = await settings();
    if (callbacks !== undefined && (await cms.store.get(CALLBACKS_AT)) !== callbacks) await cms.store.set(CALLBACKS_AT, callbacks);
    const summary = await cms.store.get(SUMMARY);
    const problem = await cms.store.get(PROBLEM);
    const id = await measurementId();
    return {
      provider,
      providerLabel: SALE_SOURCES[provider]?.label ?? provider,
      ...(callbacks !== undefined && { address: `${callbacks}/${provider}` }),
      hasSigningSecret: (await cms.secrets.get(SIGNING_SECRET)) !== undefined,
      isConnected: provider === 'polar' && (await cms.accounts.isConnected('polar')),
      isSetUpForYou: (await cms.store.get(POLAR_HOOK)) !== undefined,
      hasApiSecret: (await cms.secrets.get(API_SECRET)) !== undefined,
      ...(id !== undefined && { measurementId: id }),
      isAnalyticsOn: await cms.plugins.isOn('analytics'),
      addsBuyers: addBuyers,
      count: (await orders()).length,
      ...(isRecord(summary) && isRecord(summary['last']) && { last: summary['last'] as unknown as NonNullable<SalesStatus['last']> }),
      ...(isRecord(problem) && typeof problem['message'] === 'string' && typeof problem['at'] === 'string' && { problem: { at: problem['at'], message: problem['message'] } }),
    };
  };

  /* --- What providers send ------------------------------------------------------------------- */

  for (const source of Object.values(SALE_SOURCES)) {
    cms.callbacks.add('POST', `/${source.name}`, async (request) => {
      const { provider, addBuyers } = await settings();
      if (provider !== source.name) return { status: 404 };
      const secret = await cms.secrets.get(SIGNING_SECRET);
      if (secret === undefined) {
        await noteProblem(`${source.label} sent a notice, but no signing secret is saved. Paste the one ${source.label} shows for this webhook in the Sales settings.`);
        return { status: 503 };
      }
      if (!(await source.verify(request.headers, request.body, secret, Date.now()))) {
        // Only a notice that carries a signature, like the provider's, is worth the owner's notice:
        // anyone can post to this address, and an unsigned post is simply refused.
        if ((request.headers['webhook-signature'] ?? '') === '') return { status: 400 };
        await noteProblem(`A notice came that was not signed with the saved secret. Check that the signing secret is the one ${source.label} shows for this webhook.`);
        return { status: 400 };
      }
      await cms.store.remove(PROBLEM);
      const notice = source.read(request.body);
      // Something else the provider says, such as a new customer: taken, and passed over.
      if (notice === undefined) return { status: 200 };

      const key = `${ORDER}${source.name}:${notice.orderId}`;
      const known = await orderAt(key);
      if (notice.kind === 'paid' && known !== undefined) return { status: 200 };
      if (notice.kind === 'refunded' && notice.refunded <= (known?.refunded ?? 0)) return { status: 200 };

      const at = new Date().toISOString();
      // When the order was made, as the provider says, never later than now.
      const madeAt = notice.at !== undefined && notice.at < at ? notice.at : at;
      const order: KeptOrder = known
        ? { ...known, refunded: notice.refunded, refundedAt: at }
        : {
            source: source.name,
            orderId: notice.orderId,
            at: madeAt,
            currency: notice.currency,
            value: notice.value,
            tax: notice.tax,
            refunded: notice.kind === 'refunded' ? notice.refunded : 0,
            ...(notice.kind === 'refunded' && { refundedAt: at }),
            items: notice.items.map((item) => ({ name: item.name, quantity: item.quantity, price: item.price })),
          };
      await cms.store.set(key, order);

      const { buyer, ...withoutBuyer } = notice;
      if ((await cms.secrets.get(API_SECRET)) !== undefined) {
        const visitor = referenceFrom(notice.reference);
        const toGoogle: ToGoogle = { notice: withoutBuyer, ...(visitor !== undefined && { visitor }), refundedBefore: known?.refunded ?? 0 };
        await cms.tasks.add(GOOGLE, toGoogle, { label: notice.kind === 'paid' ? 'A sale, to Google Analytics' : 'A refund, to Google Analytics' });
      }
      if (addBuyers && buyer !== undefined) {
        await cms.tasks.add(CONTACT, { order: key, buyer } satisfies ToContact, { label: notice.kind === 'paid' ? 'A sale, to the buyer’s contact' : 'A refund, to the buyer’s contact' });
      }
      const value = notice.kind === 'paid' ? notice.value : notice.refunded - (known?.refunded ?? 0);
      await cms.store.set(SUMMARY, { last: { at, kind: notice.kind, value, currency: notice.currency } });
      return { status: 200 };
    });
  }

  /* --- Google Analytics ---------------------------------------------------------------------- */

  cms.tasks.define(GOOGLE, async (payload) => {
    if (!isToGoogle(payload)) throw new Error('This sale was kept in a form this version cannot read.');
    const secret = await cms.secrets.get(API_SECRET);
    if (secret === undefined) throw new Error('No Measurement Protocol API secret is saved. An owner adds one in the Sales settings.');
    const id = await measurementId();
    if (id === undefined) throw new Error('The Analytics plugin is off or has no Google Analytics measurement ID, so the sale has nowhere to go.');
    let answer: Response;
    try {
      answer = await fetch(measurementAddress(id, secret), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(measurementOf(payload.notice as SaleNotice, payload.visitor, Date.now(), payload.refundedBefore)),
        redirect: 'manual',
      });
    } catch {
      throw new Error('Google Analytics could not be reached.');
    }
    if (answer.status < 200 || answer.status >= 300) throw new Error(`Google Analytics answered ${answer.status}.`);
  });

  /* --- The buyer's contact and deal ------------------------------------------------------------- */

  const contactOf = async (buyer: SaleBuyer): Promise<Contact> => {
    const found = await cms.contacts.find(cms.actor, { search: buyer.email, limit: 20 });
    const same = found.items.find((contact) => contact.email.toLowerCase() === buyer.email);
    if (same) return same;
    return cms.contacts.create(cms.actor, { email: buyer.email, ...(buyer.name !== undefined && { name: buyer.name }) });
  };

  /** A sale's buyer's open deal, if they have one, moved to the first won stage and worth at least what they paid. */
  const winDeal = async (contact: Contact, order: KeptOrder) => {
    const pipeline = await cms.pipeline.current();
    const won = pipeline.stages.find((stage) => stage.kind === 'won');
    if (!won) return;
    const found = await cms.deals.find(cms.actor, { contactId: contact.id, limit: 50 });
    const open = found.items.filter((deal) => deal.closedAt === undefined).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!open) return;
    const isSameMoney = (pipeline.currency ?? 'USD').toUpperCase() === order.currency;
    const worth = isSameMoney ? Math.max(open.value, wholeUnits(order.value)) : open.value;
    await cms.deals.update(cms.actor, open.id, { stage: won.id, ...(worth !== open.value && { value: worth }), expectedRevision: open.revision });
  };

  cms.tasks.define(CONTACT, async (payload) => {
    if (!isToContact(payload)) throw new Error('This sale was kept in a form this version cannot read.');
    let order = await orderAt(payload.order);
    if (!order) return;
    const contact = order.contactId !== undefined ? await cms.contacts.get(cms.actor, order.contactId).catch(() => contactOf(payload.buyer)) : await contactOf(payload.buyer);
    const label = SALE_SOURCES[order.source]?.label ?? order.source;
    if (order.noted !== true) {
      await cms.contacts.addNote(cms.actor, contact.id, `Bought ${productsOf(order)} for ${money(order.value, order.currency)} (${label} order ${order.orderId}).`);
      order = { ...order, contactId: contact.id, noted: true };
      await cms.store.set(payload.order, order);
      // An order from before says what happened then: today's deals are left as they are.
      if (payload.past !== true && (await settings()).winDeals) await winDeal(contact, order);
    }
    const toTell = order.refunded - (order.notedRefund ?? 0);
    if (toTell > 0) {
      await cms.contacts.addNote(cms.actor, contact.id, `Refunded ${money(toTell, order.currency)} of the ${label} order ${order.orderId} (${productsOf(order)}).`);
      await cms.store.set(payload.order, { ...order, contactId: contact.id, notedRefund: order.refunded });
    }
  });

  // A person who is forgotten leaves their orders as sales by nobody.
  cms.events.on('contact.deleted', async ({ contact }) => {
    for (const [key, order] of Object.entries(await cms.store.list(ORDER))) {
      if (!isKeptOrder(order) || order.contactId !== contact.id) continue;
      const { contactId: _gone, ...rest } = order;
      await cms.store.set(key, rest);
    }
  });

  /* --- What the editor asks ------------------------------------------------------------------- */

  cms.routes.add('GET', '/status', ({ callbacks }) => status(callbacks), { requires: 'plugin:manage' });

  /** Sets the webhook up again through the connection, such as after it was removed in Polar. */
  cms.routes.add(
    'POST',
    '/polar/webhook',
    async ({ callbacks }) => {
      if (callbacks === undefined) throw new ConflictError('The site does not know its own address yet. Set the site’s address, then try again.');
      await setUpPolar(callbacks);
      return status(callbacks);
    },
    { requires: 'plugin:manage' },
  );

  /**
   * Brings in the orders a provider has from before the site heard of them, a few pages at a time
   * (`PAGES_A_STEP` of `ORDERS_A_PAGE`), through the connection an owner made. An order the site has
   * is left as it is, unless the provider now says more of it was refunded. Each buyer is added to
   * Contacts with the sale on their timeline, as for a new order, but no deal is moved and nothing is
   * sent to Google Analytics: those orders were counted, or not, when they were made.
   */
  cms.routes.add(
    'POST',
    '/import',
    async ({ body }): Promise<SalesImport> => {
      const { provider, addBuyers } = await settings();
      if (provider !== 'polar') throw new ConflictError('Bringing in past orders works with Polar only.');
      if (!(await cms.accounts.isConnected('polar'))) throw new ConflictError('Connect Polar under Settings, Connected accounts, then bring in past orders.');
      const from = isRecord(body) && typeof body['page'] === 'number' && Number.isInteger(body['page']) && body['page'] >= 1 && body['page'] <= 10_000 ? body['page'] : 1;
      let added = 0;
      let refunded = 0;
      let passed = 0;
      for (let page = from; page < from + PAGES_A_STEP; page += 1) {
        const answer = await cms.accounts.request('polar', { method: 'GET', path: '/v1/orders/', query: { page: String(page), limit: String(ORDERS_A_PAGE), sorting: 'created_at' } });
        if (answer.status === 401 || answer.status === 403) throw new ConflictError('Polar did not let the site read its orders. Connect Polar again under Settings, Connected accounts, and allow orders.');
        if (answer.status >= 300 || !isRecord(answer.data)) throw new ConflictError(`Polar did not list its orders (${answer.status}). Try again in a minute.`);
        const items = Array.isArray(answer.data['items']) ? answer.data['items'].filter(isRecord) : [];
        for (const item of items) {
          const notice = polarOrderOf(item, 'paid');
          if (notice === undefined) {
            passed += 1;
            continue;
          }
          const key = `${ORDER}polar:${notice.orderId}`;
          const known = await orderAt(key);
          if (known !== undefined) {
            if (notice.refunded <= known.refunded) {
              passed += 1;
              continue;
            }
            await cms.store.set(key, { ...known, refunded: notice.refunded, refundedAt: new Date().toISOString() });
            refunded += 1;
          } else {
            const now = new Date().toISOString();
            const order: KeptOrder = {
              source: 'polar',
              orderId: notice.orderId,
              at: notice.at !== undefined && notice.at < now ? notice.at : now,
              currency: notice.currency,
              value: notice.value,
              tax: notice.tax,
              refunded: notice.refunded,
              ...(notice.refunded > 0 && { refundedAt: now }),
              items: notice.items.map((line) => ({ name: line.name, quantity: line.quantity, price: line.price })),
            };
            await cms.store.set(key, order);
            added += 1;
          }
          if (addBuyers && notice.buyer !== undefined) {
            await cms.tasks.add(CONTACT, { order: key, buyer: notice.buyer, past: true } satisfies ToContact, { label: 'An order from before, to the buyer’s contact' });
          }
        }
        const pagination = isRecord(answer.data['pagination']) ? answer.data['pagination'] : {};
        const last = typeof pagination['max_page'] === 'number' ? pagination['max_page'] : page;
        if (items.length === 0 || page >= last) return { added, refunded, passed };
        if (page === from + PAGES_A_STEP - 1) return { added, refunded, passed, next: page + 1 };
      }
      return { added, refunded, passed };
    },
    { requires: 'plugin:manage' },
  );

  const rangeOf = (query: Readonly<Record<string, string>>) => {
    const days = Number(query['days'] ?? '28');
    return isRangeDays(days) ? days : 28;
  };

  cms.routes.add(
    'GET',
    '/report',
    async ({ query, can }): Promise<SalesAnswer> => {
      const all = await orders();
      return { ...salesReport(all, rangeOf(query), Date.now()), count: all.length, isSetUp: (await cms.secrets.get(SIGNING_SECRET)) !== undefined, canManage: can('plugin:manage') };
    },
    { requires: 'contact:read' },
  );

  /** The buyers, with what each bought: read as the person who asked, so they see only what they may. */
  cms.routes.add(
    'GET',
    '/customers',
    async ({ actor, query }) => {
      const product = (query['product'] ?? '').trim();
      const byContact = new Map<string, KeptOrder[]>();
      for (const order of await orders()) {
        if (order.contactId !== undefined) byContact.set(order.contactId, [...(byContact.get(order.contactId) ?? []), order]);
      }
      const customers: SalesCustomer[] = [];
      for (const [contactId, theirs] of byContact) {
        const summary = buyerSummary(theirs);
        if (product !== '' && !summary.products.includes(product)) continue;
        const contact = await cms.contacts.get(actor, contactId).catch(() => undefined);
        if (!contact) continue;
        customers.push({ contactId, email: contact.email, ...(contact.name !== undefined && { name: contact.name }), ...summary });
      }
      const products = [...new Set((await orders()).flatMap((order) => order.items.map((item) => item.name)))].sort();
      return { products, customers: customers.sort((a, b) => (b.last ?? '').localeCompare(a.last ?? '')).slice(0, 200) };
    },
    { requires: 'contact:read' },
  );

  /** What one contact bought, for the panel on their screen. */
  cms.routes.add(
    'GET',
    '/contact/:id',
    async ({ actor, params }) => {
      const id = params['id'] ?? '';
      // Asked as the person, so one who may not read this contact is refused here too.
      await cms.contacts.get(actor, id).catch(() => {
        throw new NotFoundError('Contact', id);
      });
      const theirs = (await orders()).filter((order) => order.contactId === id).sort((a, b) => b.at.localeCompare(a.at));
      return { ...buyerSummary(theirs), orders: theirs.map((order) => ({ id: `${order.source}:${order.orderId}`, at: order.at, products: productsOf(order), value: order.value, refunded: order.refunded, currency: order.currency })) };
    },
    { requires: 'contact:read' },
  );

  cms.tools.add({
    name: 'report',
    title: 'Sales figures',
    description: 'Revenue, orders, average order, refunds and top products for the last 7, 28 or 90 days, beside the period before, from the orders the site kept. Amounts are in minor units (cents) of `currency`. No buyer is named.',
    input: { days: { type: 'number', description: 'How many days: 7, 28 or 90. Left out, 28.' } },
    readOnly: true,
    requires: 'contact:read',
    run: async (input) => {
      const days = typeof input['days'] === 'number' && isRangeDays(input['days']) ? input['days'] : 28;
      const { recent: _recent, daily: _daily, dailyBefore: _before, ...report } = salesReport(await orders(), days, Date.now());
      return report;
    },
  });
}
