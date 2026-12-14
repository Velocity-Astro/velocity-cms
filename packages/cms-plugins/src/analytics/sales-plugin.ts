import { DemoRefusedError, ValidationError, type PluginContext } from '@velocity-astro/cms-core';
import {
  isSaleSource,
  measurementAddress,
  measurementOf,
  referenceFrom,
  SALE_SOURCES,
  type SaleNotice,
  type VisitorReference,
} from './sales.js';

/** What the editor is told about sales tracking. Never a secret: only whether one is saved. */
export interface SalesStatus {
  /** The provider sales are heard from, or none while tracking is off. */
  readonly provider?: string;
  readonly providers: readonly { readonly name: string; readonly label: string }[];
  /** Where the provider sends its notices, for the owner to paste into it. */
  readonly address?: string;
  /** The Google Analytics measurement ID saved in the settings, which sales are sent to. */
  readonly measurementId?: string;
  readonly hasApiSecret: boolean;
  readonly hasSigningSecret: boolean;
  /** How many sales and refunds were passed on, and the last one. */
  readonly count: number;
  readonly last?: { readonly at: string; readonly kind: 'paid' | 'refunded'; readonly value: number; readonly currency: string };
  /** Why the last notice could not be taken, until one is. */
  readonly problem?: { readonly at: string; readonly message: string };
}

/** A sale as the plugin keeps it, to know a notice sent twice: the order's id and amounts, nobody's name. */
interface KeptSale {
  readonly at: string;
  readonly refunded: number;
}

interface Sending {
  readonly notice: SaleNotice;
  readonly visitor?: VisitorReference;
  readonly refundedBefore: number;
}

const CONFIG = 'sales';
const SUMMARY = 'sales-summary';
const PROBLEM = 'sales-problem';
const SALE = 'sale:';
const SEND = 'sale';
const API_SECRET = 'measurementApiSecret';
const SIGNING_SECRET = 'salesSigningSecret';
/** A notice is known again for this long: providers retry for a few days at most. */
const SALE_KEPT_MS = 60 * 24 * 60 * 60_000;
const LONGEST_SECRET = 200;
const GA_ID = /^G-[A-Z0-9]{4,20}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const field = (body: unknown, key: string) => (isRecord(body) && typeof body[key] === 'string' ? body[key].trim() : '');
const isSending = (value: unknown): value is Sending => isRecord(value) && isRecord(value['notice']) && typeof value['notice']['orderId'] === 'string' && typeof value['refundedBefore'] === 'number';

/**
 * Sales in Google Analytics. A payment provider (Polar first) tells the site an order was paid or
 * refunded, at a callback signed with a secret only the owner and the provider hold, and the site
 * sends Google Analytics a `purchase` or `refund` over the Measurement Protocol, as a task, so a
 * moment when Google cannot be reached loses nothing. The visitor is the one the checkout link
 * carried (`reference_id`, see `/cms-checkout.js`), so the sale is credited to their visit; with
 * none, it is counted for nobody. Nothing about who bought is kept or sent.
 *
 * A notice moves no money and changes no record anyone reads as fact, so its signature is enough:
 * the numbers it gives go to Google's reports, and nowhere else.
 */
export function sales(cms: PluginContext): void {
  const provider = async (): Promise<string | undefined> => {
    const kept = await cms.store.get(CONFIG);
    return isRecord(kept) && isSaleSource(kept['provider']) ? kept['provider'] : undefined;
  };
  const measurementId = async (): Promise<string | undefined> => {
    const set = await cms.settings.get();
    const id = typeof set['googleAnalytics'] === 'string' ? set['googleAnalytics'].trim().toUpperCase() : '';
    return GA_ID.test(id) ? id : undefined;
  };
  const noteProblem = (message: string) => cms.store.set(PROBLEM, { at: new Date().toISOString(), message });

  const status = async (callbacks: string | undefined): Promise<SalesStatus> => {
    const chosen = await provider();
    const id = await measurementId();
    const summary = await cms.store.get(SUMMARY);
    const problem = await cms.store.get(PROBLEM);
    return {
      ...(chosen !== undefined && { provider: chosen }),
      providers: Object.values(SALE_SOURCES).map((source) => ({ name: source.name, label: source.label })),
      ...(chosen !== undefined && callbacks !== undefined && { address: `${callbacks}/sales/${chosen}` }),
      ...(id !== undefined && { measurementId: id }),
      hasApiSecret: (await cms.secrets.get(API_SECRET)) !== undefined,
      hasSigningSecret: (await cms.secrets.get(SIGNING_SECRET)) !== undefined,
      count: isRecord(summary) && typeof summary['count'] === 'number' ? summary['count'] : 0,
      ...(isRecord(summary) && isRecord(summary['last']) && { last: summary['last'] as unknown as NonNullable<SalesStatus['last']> }),
      ...(chosen !== undefined && isRecord(problem) && typeof problem['message'] === 'string' && typeof problem['at'] === 'string' && { problem: { at: problem['at'], message: problem['message'] } }),
    };
  };

  cms.routes.add('GET', '/sales', ({ callbacks }) => status(callbacks), { requires: 'plugin:manage' });

  cms.routes.add(
    'PUT',
    '/sales',
    async ({ actor, body, callbacks }) => {
      const chosen = field(body, 'provider');
      const apiSecret = field(body, 'apiSecret');
      const signingSecret = field(body, 'signingSecret');
      if (chosen !== '' && !isSaleSource(chosen)) throw new ValidationError('Choose where sales are made from the list.', [{ path: ['provider'], message: 'Choose one from the list.' }]);
      const issues = [
        ...(apiSecret.length > LONGEST_SECRET ? [{ path: ['apiSecret'], message: 'This is too long to be an API secret.' }] : []),
        ...(signingSecret.length > LONGEST_SECRET ? [{ path: ['signingSecret'], message: 'This is too long to be a signing secret.' }] : []),
      ];
      if (issues.length > 0) throw new ValidationError(`Sales tracking cannot be saved yet: ${issues[0]?.message ?? ''}`, issues);
      if ((apiSecret !== '' || signingSecret !== '') && actor.demo === true) throw new DemoRefusedError('Saving a secret');
      if (apiSecret !== '') await cms.secrets.set(API_SECRET, apiSecret);
      if (signingSecret !== '') await cms.secrets.set(SIGNING_SECRET, signingSecret);
      if (chosen !== (await provider())) await cms.store.remove(PROBLEM);
      await cms.store.set(CONFIG, chosen === '' ? {} : { provider: chosen });
      return status(callbacks);
    },
    { requires: 'plugin:manage' },
  );

  // A provider telling the site about an order. Believed only once its signature checks out.
  for (const source of Object.values(SALE_SOURCES)) {
    cms.callbacks.add('POST', `/sales/${source.name}`, async (request) => {
      if ((await provider()) !== source.name) return { status: 404 };
      const secret = await cms.secrets.get(SIGNING_SECRET);
      if (secret === undefined) {
        await noteProblem(`${source.label} sent a notice, but no signing secret is saved. Paste the one ${source.label} shows for this webhook.`);
        return { status: 503 };
      }
      if (!(await source.verify(request.headers, request.body, secret, Date.now()))) {
        await noteProblem(`A notice came that was not signed with the saved secret. Check that the signing secret is the one ${source.label} shows for this webhook.`);
        return { status: 400 };
      }
      await cms.store.remove(PROBLEM);
      const notice = source.read(request.body);
      // Something else the provider says, such as a new customer: taken, and passed over.
      if (notice === undefined) return { status: 200 };

      const key = `${SALE}${source.name}:${notice.orderId}`;
      const kept = await cms.store.get(key);
      const known: KeptSale | undefined = isRecord(kept) && typeof kept['refunded'] === 'number' ? (kept as unknown as KeptSale) : undefined;
      if (notice.kind === 'paid' && known !== undefined) return { status: 200 };
      if (notice.kind === 'refunded' && notice.refunded <= (known?.refunded ?? 0)) return { status: 200 };

      const at = new Date().toISOString();
      await cms.store.set(key, { at: known?.at ?? at, refunded: notice.kind === 'refunded' ? notice.refunded : (known?.refunded ?? 0) } satisfies KeptSale);
      const visitor = referenceFrom(notice.reference);
      const sending: Sending = { notice, ...(visitor !== undefined && { visitor }), refundedBefore: known?.refunded ?? 0 };
      await cms.tasks.add(SEND, sending, { label: notice.kind === 'paid' ? 'A sale, to Google Analytics' : 'A refund, to Google Analytics' });

      const summary = await cms.store.get(SUMMARY);
      const count = isRecord(summary) && typeof summary['count'] === 'number' ? summary['count'] : 0;
      const value = notice.kind === 'paid' ? notice.value : notice.refunded - (known?.refunded ?? 0);
      await cms.store.set(SUMMARY, { count: count + 1, last: { at, kind: notice.kind, value, currency: notice.currency } });

      // Forget orders old enough that no provider will send them again.
      for (const [name, one] of Object.entries(await cms.store.list(SALE))) {
        if (!isRecord(one) || typeof one['at'] !== 'string' || Date.now() - Date.parse(one['at']) > SALE_KEPT_MS) await cms.store.remove(name);
      }
      return { status: 200 };
    });
  }

  cms.tasks.define(SEND, async (payload) => {
    if (!isSending(payload)) throw new Error('This sale was kept in a form this version cannot read.');
    const id = await measurementId();
    if (id === undefined) throw new Error('No Google Analytics measurement ID is saved in the Analytics settings, so the sale has nowhere to go.');
    const secret = await cms.secrets.get(API_SECRET);
    if (secret === undefined) throw new Error('No Measurement Protocol API secret is saved. An owner adds one on the Analytics screen, under Sales.');
    let answer: Response;
    try {
      answer = await fetch(measurementAddress(id, secret), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(measurementOf(payload.notice, payload.visitor, Date.now(), payload.refundedBefore)),
        redirect: 'manual',
      });
    } catch {
      throw new Error('Google Analytics could not be reached.');
    }
    if (answer.status < 200 || answer.status >= 300) throw new Error(`Google Analytics answered ${answer.status}.`);
  });
}
