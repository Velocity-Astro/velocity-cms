import { describe, expect, it } from 'vitest';
import { buyerSummary, salesReport, type KeptOrder } from './orders.js';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const order = (orderId: string, at: string, value: number, more: Partial<KeptOrder> = {}): KeptOrder => ({
  source: 'polar',
  orderId,
  at,
  currency: 'USD',
  value,
  tax: 0,
  refunded: 0,
  items: [{ name: 'Velocity Premium', quantity: 1, price: value }],
  ...more,
});

describe('the figures of a period', () => {
  const orders = [
    order('a', '2026-12-15T09:00:00Z', 19900),
    order('b', '2026-12-10T09:00:00Z', 7900, { items: [{ name: 'Velocity UI Pro', quantity: 1, price: 7900 }] }),
    order('c', '2026-12-09T09:00:00Z', 19900, { refunded: 19900 }),
    // The 7 days before.
    order('d', '2026-12-05T09:00:00Z', 19900),
    // Another currency: kept, and left out of the figures.
    order('e', '2026-12-14T09:00:00Z', 9900, { currency: 'EUR' }),
  ];

  it('adds up revenue less refunds, by day and by product, beside the period before', () => {
    const report = salesReport(orders, 7, NOW);
    expect(report).toMatchObject({ currency: 'USD', others: ['EUR'], start: '2026-12-09', end: '2026-12-15' });
    expect(report.totals).toEqual({ revenue: 27800, orders: 3, average: 15900, refunded: 19900, refunds: 1 });
    expect(report.before).toEqual({ revenue: 19900, orders: 1, average: 19900, refunded: 0, refunds: 0 });
    expect(report.daily).toHaveLength(7);
    expect(report.daily.at(-1)).toEqual({ day: '2026-12-15', revenue: 19900, orders: 1 });
    expect(report.dailyBefore).toHaveLength(7);
    expect(report.products).toEqual([
      { name: 'Velocity Premium', orders: 2, revenue: 19900 },
      { name: 'Velocity UI Pro', orders: 1, revenue: 7900 },
    ]);
    expect(report.recent.map((one) => one.id)).toEqual(['polar:a', 'polar:b', 'polar:c']);
  });

  it('shares an order of several products by their listed prices', () => {
    const both = order('f', '2026-12-15T09:00:00Z', 20000, {
      items: [
        { name: 'One', quantity: 1, price: 15000 },
        { name: 'Two', quantity: 1, price: 5000 },
      ],
    });
    expect(salesReport([both], 7, NOW).products).toEqual([
      { name: 'One', orders: 1, revenue: 15000 },
      { name: 'Two', orders: 1, revenue: 5000 },
    ]);
  });
});

describe('what a buyer bought', () => {
  it('counts what they kept, in each currency, and only what they still own', () => {
    expect(buyerSummary([order('a', '2026-12-01T00:00:00Z', 19900), order('b', '2026-12-02T00:00:00Z', 7900, { refunded: 7900, items: [{ name: 'Velocity UI Pro', quantity: 1, price: 7900 }] })])).toEqual({
      spent: [{ currency: 'USD', value: 19900 }],
      orders: 2,
      products: ['Velocity Premium'],
      first: '2026-12-01T00:00:00Z',
      last: '2026-12-02T00:00:00Z',
    });
  });
});
