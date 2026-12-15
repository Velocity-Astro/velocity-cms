/**
 * Where sales come from, and how they reach Google Analytics: a payment provider tells the site
 * an order was paid (or refunded), and the site keeps the order, tells the buyer's contact, and
 * tells Google Analytics over the Measurement Protocol, with the visitor's own Google Analytics
 * id where the checkout link carried it. Google is told the order's id, its amounts and what was
 * in it, and never who bought: the buyer's email and name are for their contact alone.
 *
 * Each provider is a `SaleSource`: how its notice is checked and read. Polar is the first.
 */

/** What a provider said happened, in the words Google Analytics needs. Amounts are in minor units (cents). */
export interface SaleNotice {
  readonly kind: 'paid' | 'refunded';
  /** The provider's id for the order: Google's `transaction_id`, and how a notice sent twice is known. */
  readonly orderId: string;
  /** Upper case, as Google Analytics takes it: `USD`. */
  readonly currency: string;
  /** What the sale brought in, after any discount and before tax. */
  readonly value: number;
  readonly tax: number;
  /** For a refund: how much has been given back of the order in all, so far. */
  readonly refunded: number;
  readonly coupon?: string;
  readonly items: readonly SaleItem[];
  /** What the checkout link carried (`reference_id`), read by `referenceFrom`. */
  readonly reference?: string;
  /** When the order was made, as the provider says, in ISO 8601. */
  readonly at?: string;
  /** Who bought, as the provider says: for their contact, never for Google or the plugin's own record. */
  readonly buyer?: SaleBuyer;
}

export interface SaleBuyer {
  /** In lower case. */
  readonly email: string;
  readonly name?: string;
}

export interface SaleItem {
  readonly id: string;
  readonly name: string;
  /** In minor units. */
  readonly price: number;
  readonly quantity: number;
}

/** A payment provider that can tell the site about sales. */
export interface SaleSource {
  /** The part of the callback's address: `/api/cms/plugins/sales/callbacks/<name>`. */
  readonly name: string;
  readonly label: string;
  /** Whether the notice was signed with the secret the owner saved. */
  verify(headers: Readonly<Record<string, string>>, body: Uint8Array, secret: string, now: number): Promise<boolean>;
  /** The sale a notice is about, or nothing when it is about something else. */
  read(body: Uint8Array): SaleNotice | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const whole = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0);
const text = (value: unknown, longest = 200) => (typeof value === 'string' ? value.trim().slice(0, longest) : '');

/* --- Standard Webhooks, which Polar signs with ----------------------------------------------- */

/** How far a notice's time may be from the site's clock, as the Standard Webhooks libraries allow. */
export const SIGNED_TOLERANCE_S = 5 * 60;

const fromBase64 = (value: string): Uint8Array<ArrayBuffer> | undefined => {
  try {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  } catch {
    return undefined;
  }
};
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** The same length and the same characters, looked at whole whatever differs first. */
const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let differs = 0;
  for (let index = 0; index < a.length; index += 1) differs |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return differs === 0;
};

/**
 * Whether a notice was signed as Standard Webhooks says: HMAC-SHA256 over `<id>.<timestamp>.<body>`,
 * in base64, in `webhook-signature` as `v1,<signature>` (several, apart by spaces, while a secret
 * is being changed). The key is the part of a `whsec_` secret after the prefix, in base64. Polar
 * endpoints made before September 2026 sign with the whole `whsec_…` text as the key instead, so
 * both are tried, as Polar's own libraries do.
 */
export async function standardWebhookSigned(headers: Readonly<Record<string, string>>, body: Uint8Array, secret: string, now: number): Promise<boolean> {
  const id = headers['webhook-id'] ?? '';
  const timestamp = headers['webhook-timestamp'] ?? '';
  const signatures = (headers['webhook-signature'] ?? '')
    .split(' ')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1,'))
    .map((part) => part.slice(3));
  if (id === '' || id.length > 200 || !/^\d{1,12}$/.test(timestamp) || signatures.length === 0) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > SIGNED_TOLERANCE_S) return false;
  const trimmed = secret.trim();
  const keys: Uint8Array<ArrayBuffer>[] = [];
  if (trimmed.startsWith('whsec_')) {
    const decoded = fromBase64(trimmed.slice(6));
    if (decoded && decoded.length > 0) keys.push(decoded);
  }
  keys.push(new TextEncoder().encode(trimmed));
  const head = new TextEncoder().encode(`${id}.${timestamp}.`);
  const signed = new Uint8Array(head.length + body.length);
  signed.set(head);
  signed.set(body, head.length);
  for (const raw of keys) {
    const key = await globalThis.crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const expected = toBase64(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, signed)));
    if (signatures.some((given) => same(given, expected))) return true;
  }
  return false;
}

/* --- Polar ------------------------------------------------------------------------------------ */

/** Enough of an address to be one. The contact service checks it again. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isTime = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));

/** Reads Polar's `order.paid` and `order.refunded`. Everything else Polar sends is passed over. */
export function polarSaleOf(body: Uint8Array): SaleNotice | undefined {
  let event: unknown;
  try {
    event = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
  if (!isRecord(event) || !isRecord(event['data'])) return undefined;
  const kind = event['type'] === 'order.paid' ? 'paid' : event['type'] === 'order.refunded' ? 'refunded' : undefined;
  if (kind === undefined) return undefined;
  return polarOrderOf(event['data'], kind);
}

/**
 * One of Polar's orders, as its webhooks and its API (`GET /v1/orders/`) both give it, read as a
 * sale. An order that is not paid is passed over.
 */
export function polarOrderOf(order: Readonly<Record<string, unknown>>, kind: SaleNotice['kind']): SaleNotice | undefined {
  const orderId = text(order['id'], 100);
  const currency = text(order['currency'], 10).toUpperCase();
  if (orderId === '' || !/^[A-Z]{3}$/.test(currency)) return undefined;
  if (kind === 'paid' && order['paid'] === false) return undefined;
  const product = isRecord(order['product']) ? order['product'] : {};
  const productId = text(order['product_id'], 100) || text(product['id'], 100);
  const productName = text(product['name']);
  const lines = Array.isArray(order['items']) ? order['items'].filter(isRecord) : [];
  const items: SaleItem[] =
    lines.length > 0
      ? lines.map((line) => ({ id: productId || text(line['product_price_id'], 100) || orderId, name: productName || text(line['label']) || 'Order', price: whole(line['amount']), quantity: 1 }))
      : [{ id: productId || orderId, name: productName || text(order['description']) || 'Order', price: whole(order['subtotal_amount']), quantity: 1 }];
  const discount = isRecord(order['discount']) ? text(order['discount']['code'], 100) : '';
  const metadata = isRecord(order['metadata']) ? order['metadata'] : {};
  const reference = text(metadata['reference_id'], 200);
  const customer = isRecord(order['customer']) ? order['customer'] : {};
  const email = text(customer['email'], 254).toLowerCase();
  const name = text(customer['name'], 200) || text(order['billing_name'], 200);
  return {
    kind,
    orderId,
    currency,
    value: whole(order['net_amount']),
    tax: whole(order['tax_amount']),
    refunded: whole(order['refunded_amount']),
    ...(discount !== '' && { coupon: discount }),
    items,
    ...(reference !== '' && { reference }),
    ...(isTime(order['created_at']) && { at: new Date(order['created_at']).toISOString() }),
    ...(EMAIL.test(email) && { buyer: { email, ...(name !== '' && { name }) } }),
  };
}

export const polar: SaleSource = {
  name: 'polar',
  label: 'Polar',
  verify: standardWebhookSigned,
  read: polarSaleOf,
};

/** Every provider the plugin can hear sales from, by name. */
export const SALE_SOURCES: Readonly<Record<string, SaleSource>> = { polar };

export const isSaleSource = (name: unknown): name is string => typeof name === 'string' && Object.hasOwn(SALE_SOURCES, name);

/* --- The visitor's Google Analytics id ---------------------------------------------------------- */

/** Google Analytics' own client id, two numbers with a dot, and its session id. */
export interface VisitorReference {
  readonly clientId: string;
  readonly sessionId?: string;
}

const CLIENT_ID = /^\d{1,20}\.\d{1,20}$/;
const SESSION_ID = /^\d{1,20}$/;
/** What `/cms-checkout.js` and `checkoutLink` write into a checkout link: `ga:<client id>` and `:<session id>` when known. */
const REFERENCE = /^ga:(\d{1,20}\.\d{1,20})(?::(\d{1,20}))?$/;

/** The visitor a checkout link carried, or nothing when the reference is not one of ours. */
export function referenceFrom(reference: string | undefined): VisitorReference | undefined {
  const found = reference === undefined ? null : REFERENCE.exec(reference);
  if (!found?.[1]) return undefined;
  return { clientId: found[1], ...(found[2] !== undefined && { sessionId: found[2] }) };
}

/** A reference to carry in a checkout link. */
export const referenceOf = (visitor: VisitorReference) => `ga:${visitor.clientId}${visitor.sessionId !== undefined ? `:${visitor.sessionId}` : ''}`;

/**
 * The visitor's ids from the cookies Google Analytics keeps, as a `Cookie` header holds them:
 * `_ga=GA1.1.<client id>`, and `_ga_<stream>=GS1.1.<session id>.…` or `GS2.1.s<session id>$…`.
 * With no `_ga` cookie (the visitor said no, or blocks it) there is nothing to carry.
 */
export function visitorFromCookies(cookies: string, measurementId?: string): VisitorReference | undefined {
  const jar = new Map<string, string>();
  for (const part of cookies.split(';')) {
    const at = part.indexOf('=');
    if (at > 0) jar.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  const ga = (jar.get('_ga') ?? '').split('.');
  const clientId = ga.slice(-2).join('.');
  if (ga.length < 4 || !CLIENT_ID.test(clientId)) return undefined;
  const stream = measurementId?.replace(/^G-/, '');
  const sessions = [...jar.entries()].filter(([name]) => (stream ? name === `_ga_${stream}` : name.startsWith('_ga_')));
  const session = sessions.length === 1 ? sessionOf(sessions[0]?.[1] ?? '') : undefined;
  return { clientId, ...(session !== undefined && { sessionId: session }) };
}

const sessionOf = (value: string): string | undefined => {
  const found = value.startsWith('GS2.') ? /^GS2\.\d+\.s(\d{1,20})/.exec(value)?.[1] : value.startsWith('GS1.') ? value.split('.')[2] : undefined;
  return found !== undefined && SESSION_ID.test(found) ? found : undefined;
};

/** A client id for a sale whose visitor is not known: random, so it says nothing of anyone. */
export function anonymousClientId(now: number): string {
  const random = new Uint32Array(1);
  globalThis.crypto.getRandomValues(random);
  return `${random[0] ?? 0}.${Math.floor(now / 1000)}`;
}

/* --- Google Analytics' Measurement Protocol --------------------------------------------------- */

export const MEASUREMENT_PROTOCOL = 'https://www.google-analytics.com/mp/collect';

const money = (minor: number) => Math.round(minor) / 100;

/**
 * What Google Analytics is sent for a notice: `purchase` for a paid order, `refund` for what was
 * given back since the last notice (`refundedBefore`). A visitor not known is sent as no one, with
 * nothing allowed for ads.
 */
export function measurementOf(sale: SaleNotice, visitor: VisitorReference | undefined, now: number, refundedBefore = 0): Record<string, unknown> {
  const items = sale.items.map((item) => ({ item_id: item.id, item_name: item.name, price: money(item.price), quantity: item.quantity }));
  const session = visitor?.sessionId !== undefined ? { session_id: visitor.sessionId, engagement_time_msec: 1 } : {};
  const params =
    sale.kind === 'paid'
      ? { transaction_id: sale.orderId, currency: sale.currency, value: money(sale.value), tax: money(sale.tax), ...(sale.coupon !== undefined && { coupon: sale.coupon }), items, ...session }
      : { transaction_id: sale.orderId, currency: sale.currency, value: money(Math.max(0, sale.refunded - refundedBefore)), ...session };
  return {
    client_id: visitor?.clientId ?? anonymousClientId(now),
    ...(visitor === undefined && { consent: { ad_user_data: 'DENIED', ad_personalization: 'DENIED' } }),
    events: [{ name: sale.kind === 'paid' ? 'purchase' : 'refund', params }],
  };
}

/** Where a measurement is sent. The secret is Google's own, made for this purpose under Data streams. */
export function measurementAddress(measurementId: string, apiSecret: string): string {
  const url = new URL(MEASUREMENT_PROTOCOL);
  url.searchParams.set('measurement_id', measurementId);
  url.searchParams.set('api_secret', apiSecret);
  return url.toString();
}

/* --- Checkout links ------------------------------------------------------------------------------ */

/** Hosts whose checkout pages keep a `reference_id` for the order: Polar's, and its sandbox. */
export const CHECKOUT_HOSTS: readonly string[] = ['buy.polar.sh', 'polar.sh', 'sandbox.polar.sh', 'sandbox-api.polar.sh', 'api.polar.sh'];

/** Whether an address is a checkout page that carries a reference to the order it makes. */
export function isCheckoutAddress(address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' && CHECKOUT_HOSTS.includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * A checkout address with the visitor's Google Analytics ids in it, so the sale it makes is
 * credited to their visit. Left as it is when it is no checkout page, already carries a
 * reference, or the visitor has no Google Analytics cookie (they said no, or block it).
 */
export function checkoutWithVisitor(address: string, cookies: string | null | undefined, measurementId?: string): string {
  if (!isCheckoutAddress(address) || !cookies) return address;
  const visitor = visitorFromCookies(cookies, measurementId);
  if (!visitor) return address;
  const url = new URL(address);
  if (url.searchParams.has('reference_id')) return address;
  url.searchParams.set('reference_id', referenceOf(visitor));
  return url.toString();
}
