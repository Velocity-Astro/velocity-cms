import { liveFields, type FieldDef, type FormDef, type Submission } from '@velocity-astro/cms-core';

/**
 * How a form works out what a visitor pays. Amounts are in minor units (cents). The site works
 * the amount out from what was sent and this rule, and never takes a price from the browser: a
 * template's live price is for show, and when it differs, this is what is charged.
 */
export interface PaymentRule {
  /** Whether a visitor who sends the form is sent on to pay. */
  readonly on: boolean;
  readonly amount: AmountRule;
  /** Yes or no fields that add to the price when ticked, such as add-ons, by field key. */
  readonly extras?: Readonly<Record<string, number>>;
  /** The share of the price taken now, from 1 to 100, for a deposit. Left out, all of it. */
  readonly share?: number;
  /** An ISO 4217 code in lower case, such as `usd`. */
  readonly currency: string;
  /** What the checkout page says the payment is for. `{key}` is the answer to that field. */
  readonly description: string;
  /** The stage a deal moves to once paid, by its id. Left out, it stays where it is. */
  readonly paidStage?: string;
  /** Whether a paid submission makes a deal when the form made none. */
  readonly makesDeal?: boolean;
}

/** `fixed`: one price. `perUnit`: a price for each unit of a number field (per guest). `choices`: a price for each choice of a field (a package). */
export type AmountRule =
  | { readonly kind: 'fixed'; readonly amount: number }
  | { readonly kind: 'perUnit'; readonly field: string; readonly amount: number }
  | { readonly kind: 'choices'; readonly field: string; readonly prices: Readonly<Record<string, number>> };

/** The least a card payment may be: Stripe's floor for most currencies is 50 of the minor unit. */
export const LEAST_AMOUNT = 50;
/** The most one payment may be, as a guard against a typing slip: 999,999.99 in the currency. */
export const MOST_AMOUNT = 99_999_999;
/** How many units of a number field are counted at most (guests, tickets). */
const MOST_UNITS = 1000;
const LONGEST_DESCRIPTION = 200;
const CURRENCY = /^[a-z]{3}$/;
const KEY = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MOST_AMOUNT;

/** Checks a rule an owner sent from the editor. Answers the rule, or the first thing wrong with it in words for them. */
export function ruleFrom(value: unknown, form: FormDef): PaymentRule | string {
  if (!isRecord(value)) return 'Send the payment settings as an object.';
  const fields = liveFields(form.fields);
  const fieldOf = (key: unknown): FieldDef | undefined => (typeof key === 'string' ? fields.find((field) => field.key === key) : undefined);
  const amount = value['amount'];
  if (!isRecord(amount)) return 'Say how the amount is worked out.';
  let rule: AmountRule;
  if (amount['kind'] === 'fixed') {
    if (!isAmount(amount['amount'])) return 'The price is a whole number of cents, from 0 to 99,999,999.';
    rule = { kind: 'fixed', amount: amount['amount'] };
  } else if (amount['kind'] === 'perUnit') {
    const field = fieldOf(amount['field']);
    if (!field || field.type !== 'number') return 'Choose a number field of this form to count, such as guests.';
    if (!isAmount(amount['amount'])) return 'The price for each is a whole number of cents.';
    rule = { kind: 'perUnit', field: field.key, amount: amount['amount'] };
  } else if (amount['kind'] === 'choices') {
    const field = fieldOf(amount['field']);
    if (!field) return 'Choose the field of this form whose choice sets the price.';
    const prices = amount['prices'];
    if (!isRecord(prices) || Object.keys(prices).length === 0 || Object.keys(prices).length > 100) return 'Give a price for each choice.';
    for (const [choice, price] of Object.entries(prices)) if (choice.length > 200 || !isAmount(price)) return `The price for "${choice.slice(0, 40)}" is a whole number of cents.`;
    rule = { kind: 'choices', field: field.key, prices: prices as Record<string, number> };
  } else {
    return 'The amount is fixed, a price for each, or a price for each choice.';
  }
  const extras: Record<string, number> = {};
  if (value['extras'] !== undefined) {
    if (!isRecord(value['extras'])) return 'Add-ons are a price for each yes or no field.';
    for (const [key, price] of Object.entries(value['extras'])) {
      const field = fieldOf(key);
      if (!field || field.type !== 'boolean') return `"${key.slice(0, 40)}" is not a yes or no field of this form.`;
      if (!isAmount(price)) return `The price of "${key}" is a whole number of cents.`;
      extras[field.key] = price;
    }
  }
  const share = value['share'];
  if (share !== undefined && (typeof share !== 'number' || !Number.isInteger(share) || share < 1 || share > 100)) return 'The share taken now is a whole percent from 1 to 100.';
  const currency = typeof value['currency'] === 'string' ? value['currency'].toLowerCase() : '';
  if (!CURRENCY.test(currency)) return 'The currency is a three-letter code, such as USD.';
  const description = typeof value['description'] === 'string' ? value['description'].trim() : '';
  if (description === '' || description.length > LONGEST_DESCRIPTION) return `Say what the payment is for, in under ${LONGEST_DESCRIPTION} characters.`;
  const paidStage = value['paidStage'];
  if (paidStage !== undefined && (typeof paidStage !== 'string' || paidStage.length > 100)) return 'Choose a stage of the pipeline.';
  return {
    on: value['on'] === true,
    amount: rule,
    ...(Object.keys(extras).length > 0 && { extras }),
    ...(typeof share === 'number' && share !== 100 && { share }),
    currency,
    description,
    ...(typeof paidStage === 'string' && paidStage !== '' && { paidStage }),
    ...(value['makesDeal'] === true && { makesDeal: true }),
  };
}

/** A rule as it was kept, or `undefined` when nothing usable is. */
export function keptRule(value: unknown): PaymentRule | undefined {
  if (!isRecord(value) || typeof value['currency'] !== 'string' || !isRecord(value['amount']) || typeof value['description'] !== 'string') return undefined;
  return value as unknown as PaymentRule;
}

/** The answer to a field of the form, by its key. */
function answerOf(form: FormDef, submission: Submission, key: string): unknown {
  const field = liveFields(form.fields).find((candidate) => candidate.key === key);
  return field === undefined ? undefined : submission.data[field.id];
}

/**
 * What the visitor pays now, in minor units, worked out from what they sent. Answers 0 when the
 * rule asks nothing of this submission (no units, a choice with no price).
 */
export function amountDue(rule: PaymentRule, form: FormDef, submission: Submission): number {
  let total = 0;
  if (rule.amount.kind === 'fixed') total = rule.amount.amount;
  else if (rule.amount.kind === 'perUnit') {
    const units = answerOf(form, submission, rule.amount.field);
    const counted = typeof units === 'number' && Number.isFinite(units) ? Math.min(Math.max(Math.floor(units), 0), MOST_UNITS) : 0;
    total = counted * rule.amount.amount;
  } else {
    const choice = answerOf(form, submission, rule.amount.field);
    const chosen = Array.isArray(choice) ? choice : [choice];
    for (const one of chosen) {
      const price = typeof one === 'string' || typeof one === 'number' ? rule.amount.prices[String(one)] : undefined;
      if (isAmount(price)) total += price;
    }
  }
  for (const [key, price] of Object.entries(rule.extras ?? {})) if (answerOf(form, submission, key) === true) total += price;
  const now = Math.round((total * (rule.share ?? 100)) / 100);
  return Math.min(now, MOST_AMOUNT);
}

/** The words for the checkout page, with each `{key}` filled from the visitor's answers as plain text. */
export function describe(rule: PaymentRule, form: FormDef, submission: Submission): string {
  const filled = rule.description.replace(/\{([a-zA-Z][a-zA-Z0-9_-]{0,63})\}/g, (whole, key: string) => {
    if (!KEY.test(key)) return whole;
    const answer = answerOf(form, submission, key);
    if (typeof answer === 'string' || typeof answer === 'number') return String(answer);
    if (Array.isArray(answer)) return answer.filter((part) => typeof part === 'string').join(', ');
    return '';
  });
  // Only words reach the provider: no line breaks, nothing longer than the page shows.
  return filled.replace(/\s+/g, ' ').trim().slice(0, LONGEST_DESCRIPTION) || form.key;
}

/** Currencies whose amounts have no minor unit: an amount in them is already whole. */
const WHOLE_CURRENCIES: ReadonlySet<string> = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);

/** An amount in minor units as whole units of its currency, rounded down: what a deal is worth. */
export function wholeUnits(amount: number, currency: string): number {
  return WHOLE_CURRENCIES.has(currency.toLowerCase()) ? amount : Math.floor(amount / 100);
}

/** An amount for people to read, such as `$80.00`. */
export function money(amount: number, currency: string, locale = 'en'): string {
  const whole = WHOLE_CURRENCIES.has(currency.toLowerCase());
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: currency.toUpperCase() }).format(whole ? amount : amount / 100);
  } catch {
    return `${(whole ? amount : amount / 100).toFixed(whole ? 0 : 2)} ${currency.toUpperCase()}`;
  }
}
