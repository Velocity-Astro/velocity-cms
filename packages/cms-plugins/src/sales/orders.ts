/**
 * The orders a site keeps, and the figures drawn from them. An order holds what was sold, for how
 * much and when, and the id of the buyer's contact once there is one: never the buyer's email or
 * name, which live on the contact alone, with its rules. A contact that is erased takes that id
 * away, and the order stays a sale by nobody.
 */

export interface KeptOrder {
  /** The provider's name, as in `SALE_SOURCES`. */
  readonly source: string;
  /** The provider's id for the order. */
  readonly orderId: string;
  /** When the order was made, as the provider said, or when the site heard of it. */
  readonly at: string;
  /** Upper case: `USD`. */
  readonly currency: string;
  /** What the sale brought in, in minor units, after any discount and before tax. */
  readonly value: number;
  readonly tax: number;
  /** How much of it was given back, in minor units. */
  readonly refunded: number;
  readonly refundedAt?: string;
  readonly items: readonly KeptItem[];
  readonly contactId?: string;
  /** Set once the buyer's contact was told of the sale, so that is done once. */
  readonly noted?: true;
  /** How much of the refund the contact was told of. */
  readonly notedRefund?: number;
}

export interface KeptItem {
  readonly name: string;
  readonly quantity: number;
  /** In minor units. */
  readonly price: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const isKeptOrder = (value: unknown): value is KeptOrder =>
  isRecord(value) && typeof value['orderId'] === 'string' && typeof value['at'] === 'string' && typeof value['currency'] === 'string' && typeof value['value'] === 'number' && typeof value['refunded'] === 'number' && Array.isArray(value['items']);

/** What an order is called: its products' names, apart by commas. */
export const productsOf = (order: KeptOrder): string => order.items.map((item) => item.name).join(', ') || 'Order';

export type RangeDays = 7 | 28 | 90;
export const isRangeDays = (value: number): value is RangeDays => value === 7 || value === 28 || value === 90;

export interface SalesTotals {
  /** What was kept of the sales in the period: their value less what was given back. */
  readonly revenue: number;
  readonly orders: number;
  /** The value of an order, on average, before refunds. */
  readonly average: number;
  readonly refunded: number;
  /** How many orders were given back in part or whole. */
  readonly refunds: number;
}

export interface SalesReport {
  /** The money the figures are in: the one most orders were paid in. Orders in another are left out of the figures, and named in `others`. */
  readonly currency: string;
  readonly others: readonly string[];
  readonly days: number;
  readonly start: string;
  readonly end: string;
  readonly totals: SalesTotals;
  /** The same for the period before, to compare. */
  readonly before: SalesTotals;
  /** Revenue on each day of the period, oldest first, as `YYYY-MM-DD` in UTC. */
  readonly daily: readonly { readonly day: string; readonly revenue: number; readonly orders: number }[];
  /** Revenue on each day of the period before, for the chart's second line. */
  readonly dailyBefore: readonly number[];
  readonly products: readonly { readonly name: string; readonly orders: number; readonly revenue: number }[];
  /** The newest orders of the period, newest first: what was sold, for how much. Nobody's name. */
  readonly recent: readonly { readonly id: string; readonly at: string; readonly products: string; readonly value: number; readonly refunded: number; readonly currency: string }[];
}

const DAY_MS = 24 * 60 * 60_000;
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The money most orders were paid in, so figures are never added up across currencies. */
export function mainCurrency(orders: readonly KeptOrder[]): string {
  const counts = new Map<string, number>();
  for (const order of orders) counts.set(order.currency, (counts.get(order.currency) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? 'USD';
}

function totalsOf(orders: readonly KeptOrder[]): SalesTotals {
  const value = orders.reduce((sum, order) => sum + order.value, 0);
  const refunded = orders.reduce((sum, order) => sum + Math.min(order.refunded, order.value), 0);
  return {
    revenue: value - refunded,
    orders: orders.length,
    average: orders.length === 0 ? 0 : Math.round(value / orders.length),
    refunded,
    refunds: orders.filter((order) => order.refunded > 0).length,
  };
}

/** The figures for the last `days` days to `now`, beside the same number of days before. */
export function salesReport(all: readonly KeptOrder[], days: RangeDays, now: number, recentRows = 6): SalesReport {
  const currency = mainCurrency(all);
  const others = [...new Set(all.map((order) => order.currency).filter((one) => one !== currency))].sort();
  // Whole days in UTC, today included.
  const endDay = Date.parse(`${dayOf(now)}T00:00:00Z`);
  const start = endDay - (days - 1) * DAY_MS;
  const startBefore = start - days * DAY_MS;
  const inMoney = all.filter((order) => order.currency === currency);
  const timeOf = (order: KeptOrder) => Date.parse(order.at);
  const current = inMoney.filter((order) => timeOf(order) >= start && timeOf(order) < endDay + DAY_MS);
  const previous = inMoney.filter((order) => timeOf(order) >= startBefore && timeOf(order) < start);

  const byDay = (orders: readonly KeptOrder[], from: number) =>
    Array.from({ length: days }, (_, index) => {
      const day = from + index * DAY_MS;
      const that = orders.filter((order) => timeOf(order) >= day && timeOf(order) < day + DAY_MS);
      return { day: dayOf(day), revenue: totalsOf(that).revenue, orders: that.length };
    });

  const products = new Map<string, { orders: number; revenue: number }>();
  for (const order of current) {
    const kept = order.value - Math.min(order.refunded, order.value);
    const listed = order.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    for (const item of order.items.length > 0 ? order.items : [{ name: 'Order', quantity: 1, price: order.value }]) {
      const one = products.get(item.name) ?? { orders: 0, revenue: 0 };
      // An order of several products shares what it brought in by each one's listed price.
      const part = listed > 0 ? Math.round((kept * item.price * item.quantity) / listed) : Math.round(kept / Math.max(1, order.items.length));
      products.set(item.name, { orders: one.orders + 1, revenue: one.revenue + part });
    }
  }

  return {
    currency,
    others,
    days,
    start: dayOf(start),
    end: dayOf(endDay),
    totals: totalsOf(current),
    before: totalsOf(previous),
    daily: byDay(current, start),
    dailyBefore: byDay(previous, startBefore).map((day) => day.revenue),
    products: [...products.entries()].map(([name, one]) => ({ name, ...one })).sort((a, b) => b.revenue - a.revenue || b.orders - a.orders || a.name.localeCompare(b.name)),
    recent: [...current]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, recentRows)
      .map((order) => ({ id: `${order.source}:${order.orderId}`, at: order.at, products: productsOf(order), value: order.value, refunded: order.refunded, currency: order.currency })),
  };
}

/** What one buyer bought, for their contact: what they spent in each currency, and every product. */
export interface BuyerSummary {
  readonly spent: readonly { readonly currency: string; readonly value: number }[];
  readonly orders: number;
  readonly products: readonly string[];
  readonly first?: string;
  readonly last?: string;
}

export function buyerSummary(orders: readonly KeptOrder[]): BuyerSummary {
  const spent = new Map<string, number>();
  for (const order of orders) spent.set(order.currency, (spent.get(order.currency) ?? 0) + order.value - Math.min(order.refunded, order.value));
  const times = orders.map((order) => order.at).sort();
  const first = times[0];
  const last = times.at(-1);
  // A product given back in full is not owned.
  const owned = orders.filter((order) => order.refunded < order.value || order.value === 0).flatMap((order) => order.items.map((item) => item.name));
  return {
    spent: [...spent.entries()].map(([currency, value]) => ({ currency, value })).sort((a, b) => b.value - a.value),
    orders: orders.length,
    products: [...new Set(owned)].sort(),
    ...(first !== undefined && { first }),
    ...(last !== undefined && { last }),
  };
}
