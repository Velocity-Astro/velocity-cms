import type { MemoryAdminClient } from '../src/testing/index.js';

/** A signing secret made up for the preview, in Polar's form. */
const SECRET = ['whsec', btoa('the editor preview signs its own sales')].join('_');
const PRODUCTS = [
  { name: 'Velocity Premium', price: 19900 },
  { name: 'Velocity UI Pro', price: 7900 },
  { name: 'Velocity Cloud', price: 2900 },
];
const BUYERS = ['Ana Ruiz', 'Ben Okafor', 'Chloe Martin', 'Dev Patel', 'Ella Novak', 'Finn Larsen', 'Grace Kim', 'Hugo Silva', 'Iris Chen', 'Jonah Weiss', 'Kara Lopez', 'Liam Byrne'];

async function sign(body: string, id: string): Promise<Record<string, string>> {
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(atob(SECRET.slice(6)), (char) => char.charCodeAt(0)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const at = String(Math.floor(Date.now() / 1000));
  const signature = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${at}.${body}`)))));
  return { 'webhook-id': id, 'webhook-timestamp': at, 'webhook-signature': `v1,${signature}` };
}

/**
 * Switches Analytics and Sales on and sends Sales three months of orders as Polar would: more
 * lately, mostly Premium, a few refunds, buyers who come back. Same every time it opens.
 */
export async function fillSales(client: MemoryAdminClient): Promise<void> {
  await client.setPluginEnabled('analytics', true);
  const analytics = await client.getPluginSettings('analytics');
  const id = analytics.fields.find((field) => field.key === 'googleAnalytics')?.id;
  if (id !== undefined) await client.savePluginSettings('analytics', { [id]: 'G-XSXKTE2W15' });
  await client.setPluginEnabled('sales', true);
  await client.setPluginSecret('sales', 'signingSecret', SECRET);

  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const day = 24 * 60 * 60_000;
  let count = 0;
  for (let back = 89; back >= 0; back -= 1) {
    const orders = Math.floor(next() * (back < 28 ? 3 : 2.2));
    for (let one = 0; one < orders; one += 1) {
      count += 1;
      const roll = next();
      const product = PRODUCTS[roll < 0.5 ? 0 : roll < 0.85 ? 1 : 2] ?? PRODUCTS[0];
      if (!product) continue;
      const name = BUYERS[Math.floor(next() * BUYERS.length)] ?? 'A Buyer';
      const order = {
        id: `ord_${String(count).padStart(4, '0')}`,
        created_at: new Date(Date.now() - back * day - Math.floor(next() * 8) * 3600_000).toISOString(),
        paid: true,
        currency: 'usd',
        net_amount: product.price,
        tax_amount: 0,
        refunded_amount: 0,
        product: { id: product.name, name: product.name },
        items: [{ label: product.name, amount: product.price }],
        customer: { email: `${name.split(' ')[0]?.toLowerCase() ?? 'buyer'}@example.com`, name },
      };
      const paid = JSON.stringify({ type: 'order.paid', data: order });
      await client.pluginCallback('sales', '/polar', paid, await sign(paid, `msg_${count}`));
      if (next() < 0.06) {
        const refunded = JSON.stringify({ type: 'order.refunded', data: { ...order, refunded_amount: product.price } });
        await client.pluginCallback('sales', '/polar', refunded, await sign(refunded, `msg_${count}_r`));
      }
    }
  }
  await client.workPlugins();
}
