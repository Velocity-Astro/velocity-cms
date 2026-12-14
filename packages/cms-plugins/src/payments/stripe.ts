/**
 * Stripe, spoken to with `fetch` and Web Crypto alone, so it runs wherever the site does
 * (Node, Vercel, Cloudflare Workers) with no SDK. Only Stripe's own address is ever asked.
 */

export const STRIPE_API = 'https://api.stripe.com';
/** How long Stripe has to answer before a try counts as failed. */
const ANSWER_WITHIN_MS = 10_000;
/** How old a signed callback may be, as Stripe's own libraries allow. */
export const STRIPE_TOLERANCE_SECONDS = 300;
/** What the site asks Stripe to tell it of. */
export const STRIPE_EVENTS: readonly string[] = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'charge.refunded',
];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** Whether a key is one of Stripe's secret or restricted keys, and which mode it works in. */
export function stripeMode(key: string): 'test' | 'live' | undefined {
  const match = /^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/.exec(key.trim());
  return match ? (match[2] as 'test' | 'live') : undefined;
}

/** What Stripe says of one checkout. */
export interface StripeCheckout {
  readonly id: string;
  readonly url?: string;
  /** `open`, `complete` or `expired`. */
  readonly status: string;
  /** `paid`, `unpaid` or `no_payment_required`. */
  readonly paymentStatus: string;
  readonly paymentIntent?: string;
  readonly amount?: number;
  readonly currency?: string;
  readonly expiresAt?: number;
  readonly livemode: boolean;
}

/** What Stripe says of a payment once made: how much of it has been given back. */
export interface StripePayment {
  readonly id: string;
  readonly status: string;
  readonly amount: number;
  readonly refunded: number;
}

/** What starts a checkout: one line, one amount. */
export interface StripeOrder {
  /** Our own id for the payment. Stripe holds it as `client_reference_id` and in the metadata, and as the key that makes a repeat ask harmless. */
  readonly id: string;
  readonly amount: number;
  readonly currency: string;
  readonly description: string;
  readonly email?: string;
  readonly formKey: string;
  readonly successUrl: string;
  readonly cancelUrl: string;
}

export class StripeError extends Error {}

/** Stripe's API, for one key. */
export class Stripe {
  readonly #key: string;
  readonly #fetch: typeof fetch;

  constructor(key: string, fetcher: typeof fetch = fetch) {
    this.#key = key.trim();
    this.#fetch = fetcher;
  }

  /** Starts a hosted checkout for one amount and answers where to send the visitor. */
  async startCheckout(order: StripeOrder): Promise<StripeCheckout> {
    const form = new URLSearchParams({
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': order.currency,
      'line_items[0][price_data][unit_amount]': String(order.amount),
      'line_items[0][price_data][product_data][name]': order.description,
      success_url: order.successUrl,
      cancel_url: order.cancelUrl,
      client_reference_id: order.id,
      'metadata[velocity_payment]': order.id,
      'metadata[velocity_form]': order.formKey,
      'payment_intent_data[metadata][velocity_payment]': order.id,
    });
    if (order.email !== undefined) form.set('customer_email', order.email);
    return checkoutOf(await this.#ask('POST', '/v1/checkout/sessions', form, order.id));
  }

  async checkout(id: string): Promise<StripeCheckout> {
    return checkoutOf(await this.#ask('GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`));
  }

  /** A payment, with how much of it was given back. */
  async payment(intent: string): Promise<StripePayment> {
    const answer = await this.#ask('GET', `/v1/payment_intents/${encodeURIComponent(intent)}?expand[]=latest_charge`);
    const charge = isRecord(answer['latest_charge']) ? answer['latest_charge'] : {};
    return {
      id: text(answer['id']) ?? intent,
      status: text(answer['status']) ?? 'unknown',
      amount: typeof answer['amount_received'] === 'number' ? answer['amount_received'] : 0,
      refunded: typeof charge['amount_refunded'] === 'number' ? charge['amount_refunded'] : 0,
    };
  }

  /** Gives back some or all of a payment. `key` makes asking twice harmless. */
  async refund(intent: string, amount: number, key: string): Promise<void> {
    await this.#ask('POST', '/v1/refunds', new URLSearchParams({ payment_intent: intent, amount: String(amount), 'metadata[velocity_refund]': key }), key);
  }

  /** Asks Stripe to tell the site's callback address of payments, and answers with what signs them. */
  async addEndpoint(address: string): Promise<{ readonly id: string; readonly secret: string }> {
    const form = new URLSearchParams({ url: address, description: 'Velocity CMS payments' });
    for (const [index, event] of STRIPE_EVENTS.entries()) form.set(`enabled_events[${index}]`, event);
    const answer = await this.#ask('POST', '/v1/webhook_endpoints', form);
    const id = text(answer['id']);
    const secret = text(answer['secret']);
    if (id === undefined || secret === undefined) throw new StripeError('Stripe did not hand back the secret that signs its messages.');
    return { id, secret };
  }

  async removeEndpoint(id: string): Promise<void> {
    await this.#ask('DELETE', `/v1/webhook_endpoints/${encodeURIComponent(id)}`).catch(() => undefined);
  }

  async #ask(method: 'GET' | 'POST' | 'DELETE', path: string, form?: URLSearchParams, idempotency?: string): Promise<Record<string, unknown>> {
    let answer: Response;
    try {
      answer = await this.#fetch(`${STRIPE_API}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.#key}`,
          'user-agent': 'Velocity-CMS-Payments/1',
          ...(form !== undefined && { 'content-type': 'application/x-www-form-urlencoded' }),
          ...(idempotency !== undefined && { 'idempotency-key': idempotency }),
        },
        ...(form !== undefined && { body: form.toString() }),
        redirect: 'manual',
        signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
      });
    } catch {
      throw new StripeError(`Stripe could not be reached within ${ANSWER_WITHIN_MS / 1000} seconds.`);
    }
    const body: unknown = await answer.json().catch(() => undefined);
    if (answer.status === 401) throw new StripeError('Stripe refused the key. Save a working one under Plugins, Payments.');
    if (answer.status === 403) throw new StripeError('The key may not do this. A restricted key needs Checkout Sessions, Payment Intents, Refunds and Webhook Endpoints.');
    if (!answer.ok || !isRecord(body)) {
      // Stripe's own words name what was wrong with the request, never the payer.
      const error = isRecord(body) && isRecord(body['error']) ? body['error'] : {};
      const said = text(error['message']);
      throw new StripeError(`Stripe answered ${answer.status}${said === undefined ? '' : `: ${said.slice(0, 200)}`}`);
    }
    return body;
  }
}

function checkoutOf(answer: Record<string, unknown>): StripeCheckout {
  const id = text(answer['id']);
  if (id === undefined) throw new StripeError('Stripe answered without a checkout.');
  const url = text(answer['url']);
  const intent = text(answer['payment_intent']) ?? (isRecord(answer['payment_intent']) ? text(answer['payment_intent']['id']) : undefined);
  const currency = text(answer['currency']);
  return {
    id,
    ...(url !== undefined && { url }),
    status: text(answer['status']) ?? 'open',
    paymentStatus: text(answer['payment_status']) ?? 'unpaid',
    ...(intent !== undefined && { paymentIntent: intent }),
    ...(typeof answer['amount_total'] === 'number' && { amount: answer['amount_total'] }),
    ...(currency !== undefined && { currency }),
    ...(typeof answer['expires_at'] === 'number' && { expiresAt: answer['expires_at'] }),
    livemode: answer['livemode'] === true,
  };
}

const encoder = new TextEncoder();

async function hmacHex(secret: string, message: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, message as Uint8Array<ArrayBuffer>));
  return [...signed].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Two strings compared in the same time whatever they hold. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let differs = 0;
  for (let index = 0; index < a.length; index += 1) differs |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return differs === 0;
}

/**
 * Whether a callback was signed by Stripe with this secret, over exactly this body, recently.
 * Only `t` and the `v1` entries of `Stripe-Signature` count: any other scheme is passed over.
 */
export async function stripeSigned(header: string | undefined, body: Uint8Array, secret: string, nowSeconds: number = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (header === undefined || header.length > 2000) return false;
  let at: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [name, ...rest] = part.trim().split('=');
    const value = rest.join('=');
    if (name === 't' && /^\d{1,12}$/.test(value)) at = Number(value);
    else if (name === 'v1' && /^[0-9a-f]{64}$/.test(value)) signatures.push(value);
  }
  if (at === undefined || signatures.length === 0) return false;
  if (Math.abs(nowSeconds - at) > STRIPE_TOLERANCE_SECONDS) return false;
  const prefix = encoder.encode(`${at}.`);
  const message = new Uint8Array(prefix.length + body.length);
  message.set(prefix, 0);
  message.set(body, prefix.length);
  const expected = await hmacHex(secret, message);
  return signatures.some((signature) => sameText(signature, expected));
}

/** Signs a body as Stripe would, for tests and for the plugin's own test of its callback. */
export async function stripeSignature(body: Uint8Array, secret: string, atSeconds: number): Promise<string> {
  const prefix = encoder.encode(`${atSeconds}.`);
  const message = new Uint8Array(prefix.length + body.length);
  message.set(prefix, 0);
  message.set(body, prefix.length);
  return `t=${atSeconds},v1=${await hmacHex(secret, message)}`;
}

/** What a Stripe callback is about: the checkout or the payment it names. */
export function stripeEventOf(body: Uint8Array): { readonly type: string; readonly checkout?: string; readonly intent?: string } | undefined {
  let event: unknown;
  try {
    event = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
  if (!isRecord(event) || typeof event['type'] !== 'string' || !isRecord(event['data']) || !isRecord(event['data']['object'])) return undefined;
  const object = event['data']['object'];
  const type = event['type'];
  if (type.startsWith('checkout.session.')) {
    const checkout = text(object['id']);
    return checkout === undefined ? undefined : { type, checkout };
  }
  if (type === 'charge.refunded') {
    const intent = text(object['payment_intent']);
    return intent === undefined ? undefined : { type, intent };
  }
  return { type };
}
