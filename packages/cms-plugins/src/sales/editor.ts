import type { PluginEditorApi } from '@velocity-astro/cms-admin';
import type { Contact } from '@velocity-astro/cms-core';
import type { BuyerSummary } from './orders.js';
import type { SalesAnswer, SalesCustomer, SalesImport, SalesStatus } from './plugin.js';

/**
 * The Sales plugin's part of the editor: a Sales screen beside Home with revenue, orders, top
 * products, the newest orders and the buyers, a card on Home, what a contact bought on their
 * screen, and in the plugin's settings window the address to give the provider and how each
 * part of the setup stands.
 *
 * This function is sent to the browser as text (see `plugin.ts`), so it must stand alone: it may
 * use nothing but its argument, and no helper from this file or any other.
 */
export function salesEditor({ React, ui, client, links, register }: PluginEditorApi): void {
  const h = React.createElement;
  type ReactNode = ReturnType<typeof h> | null;
  const { Button, Card, EmptyState, Grid, Inline, Link, Segmented, Select, Skeleton, SkeletonGroup, Stack, Stat, Table, Tag, Text, TextField, TrendChart } = ui;
  const SCREEN = 'overview';
  const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

  /* --- Words ------------------------------------------------------------------ */

  const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
  const share = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 });
  const shortDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const longDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const when = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
  const plural = (count: number, one: string, many: string) => `${whole.format(count)} ${count === 1 ? one : many}`;
  const money = (minor: number, currency: string, round = false) => {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency, ...(round && { maximumFractionDigits: 0 }) }).format(minor / 100);
    } catch {
      return `${(minor / 100).toFixed(round ? 0 : 2)} ${currency}`;
    }
  };

  type Change = { direction: 'up' | 'down' | 'flat'; tone?: 'good' | 'bad' | 'neutral'; badge: string; text: string };
  /** How a figure moved since the period before. More is good news, except for refunds. */
  const changeOf = (now: number, before: number, days: number, moreIsBad = false): Change => {
    const period = `the ${days} days before`;
    const good = moreIsBad ? 'bad' : 'good';
    const bad = moreIsBad ? 'good' : 'bad';
    if (now === before) return { direction: 'flat', badge: '0%', text: `the same as ${period}` };
    if (before === 0) return { direction: 'up', tone: good, badge: 'New', text: `none in ${period}` };
    const moved = (now - before) / before;
    if (moved >= 9) return { direction: 'up', tone: good, badge: `${whole.format(now / before)}×`, text: period };
    return moved > 0 ? { direction: 'up', tone: good, badge: `+${share.format(moved)}`, text: `on ${period}` } : { direction: 'down', tone: bad, badge: `−${share.format(-moved)}`, text: `on ${period}` };
  };

  /* --- Asking the server ----------------------------------------------------- */

  type Loaded<T> = { status: 'loading' } | { status: 'failed'; message: string } | { status: 'done'; value: T };

  function useLoaded<T>(path: string | null, query?: Record<string, string>): [Loaded<T>, () => void] {
    const [state, setState] = React.useState<Loaded<T>>({ status: 'loading' });
    const [round, setRound] = React.useState(0);
    const key = path === null ? null : `${path}?${new URLSearchParams(query).toString()}`;
    React.useEffect(() => {
      if (path === null) return undefined;
      let isCurrent = true;
      setState((current) => (current.status === 'done' ? current : { status: 'loading' }));
      client.get(path, query).then(
        (value) => isCurrent && setState({ status: 'done', value: value as T }),
        (error: unknown) => isCurrent && setState({ status: 'failed', message: messageOf(error) }),
      );
      return () => {
        isCurrent = false;
      };
      // The key says everything the request depends on.
    }, [key, round]);
    return [state, () => setRound((before) => before + 1)];
  }

  const loading = (label: string, rows = 3) =>
    h(SkeletonGroup, { label, children: h(Stack, { gap: 3, children: Array.from({ length: rows }, (_, row) => h(Skeleton, { key: row, width: row === 0 ? '1/3' : row % 2 === 0 ? '3/4' : 'full' })) }) });
  const failed = (title: string, message: string, onRetry: () => void) =>
    h(EmptyState, { level: 3, title, description: message, action: h(Button, { variant: 'secondary', size: 'sm', onPress: onRetry, children: 'Try again' }) });
  const quiet = (words: string) => h(Text, { size: 'sm', tone: 'muted', children: words });

  /* --- Parts ------------------------------------------------------------------- */

  type Recent = SalesAnswer['recent'][number];
  const ordersTable = (label: string, rows: readonly Recent[]) =>
    h(Table, {
      label,
      frame: 'none',
      columns: [
        { id: 'products', label: 'Product' },
        { id: 'at', label: 'When', isSecondary: true },
        { id: 'value', label: 'Amount', align: 'end' },
      ],
      rows: rows.map((order) => ({
        id: order.id,
        cells: {
          products: h(Inline, {
            gap: 2,
            align: 'center',
            children: [
              h(Text, { key: 'name', size: 'sm', weight: 'medium', truncate: true, children: order.products }),
              order.refunded > 0 && h(Tag, { key: 'refunded', tone: 'danger', children: order.refunded >= order.value ? 'Refunded' : `${money(order.refunded, order.currency)} refunded` }),
            ],
          }),
          at: h(Text, { size: 'sm', tone: 'muted', children: when.format(new Date(order.at)) }),
          value: h(Text, { size: 'sm', weight: 'semibold', children: money(order.value, order.currency) }),
        },
      })),
    });

  const productsTable = (report: SalesAnswer, limit?: number) =>
    h(Table, {
      label: 'Top products',
      frame: 'none',
      columns: [
        { id: 'name', label: 'Product' },
        { id: 'orders', label: 'Orders', align: 'end', isSecondary: true },
        { id: 'revenue', label: 'Revenue', align: 'end' },
      ],
      rows: report.products.slice(0, limit).map((product) => ({
        id: product.name,
        cells: {
          name: h(Text, { size: 'sm', weight: 'medium', truncate: true, children: product.name }),
          orders: h(Text, { size: 'sm', tone: 'muted', children: whole.format(product.orders) }),
          revenue: h(Text, { size: 'sm', weight: 'semibold', children: money(product.revenue, report.currency) }),
        },
      })),
    });

  /** Buyers, newest first, narrowed to one product. Only for people who may read contacts, who alone reach this screen. */
  function CustomersCard(): ReactNode {
    const [product, setProduct] = React.useState('');
    const [loaded, reload] = useLoaded<{ products: string[]; customers: SalesCustomer[] }>('/customers', product === '' ? {} : { product });
    const ALL = '(all)';
    const products = loaded.status === 'done' ? loaded.value.products : [];
    return h(Card, {
      title: 'Customers',
      description: 'Everyone who bought, with what they own now. Open one to see their contact.',
      isFlush: loaded.status === 'done' && loaded.value.customers.length > 0,
      actions:
        products.length > 1 &&
        h(Select, {
          label: 'Bought',
          value: product === '' ? ALL : product,
          onChange: (next: string) => setProduct(next === ALL ? '' : next),
          options: [{ id: ALL, label: 'Any product' }, ...products.map((name) => ({ id: name, label: name }))],
        }),
      children:
        loaded.status === 'loading'
          ? loading('Loading customers')
          : loaded.status === 'failed'
            ? failed('Customers could not be read', loaded.message, reload)
            : loaded.value.customers.length === 0
              ? quiet(product === '' ? 'No buyer is in Contacts yet.' : `Nobody owns ${product} now.`)
              : h(Table, {
                  label: 'Customers',
                  frame: 'none',
                  columns: [
                    { id: 'who', label: 'Customer' },
                    { id: 'products', label: 'Owns', isSecondary: true },
                    { id: 'spent', label: 'Spent', align: 'end' },
                  ],
                  rows: loaded.value.customers.map((customer) => ({
                    id: customer.contactId,
                    cells: {
                      who: h(Stack, {
                        gap: 0,
                        children: [
                          h(Link, { key: 'name', href: links.contact(customer.contactId), children: customer.name ?? customer.email }),
                          customer.name !== undefined && h(Text, { key: 'email', size: 'xs', tone: 'muted', truncate: true, children: customer.email }),
                        ],
                      }),
                      products: h(Text, { size: 'sm', tone: 'secondary', children: customer.products.join(', ') || 'Nothing now' }),
                      spent: h(Text, { size: 'sm', weight: 'semibold', children: customer.spent.map((one) => money(one.value, one.currency)).join(' + ') || '—' }),
                    },
                  })),
                }),
    });
  }

  /* --- The screen ------------------------------------------------------------------ */

  function SalesScreen(): ReactNode {
    const [days, setDays] = React.useState('28');
    const [loaded, reload] = useLoaded<SalesAnswer>('/report', { days });
    if (loaded.status === 'loading') return h(Card, { children: loading('Adding up the sales', 6) });
    if (loaded.status === 'failed') return failed('Sales could not be read', loaded.message, reload);
    const report = loaded.value;
    const range = Number(days);
    if (report.count === 0) {
      return h(EmptyState, {
        title: report.isSetUp ? 'No sales yet' : 'Sales are not set up yet',
        description: report.isSetUp
          ? 'Each order paid on your checkout shows here within seconds: revenue, top products and who bought.'
          : report.canManage
            ? 'Give your checkout the site’s address and paste its signing secret in the Sales settings. Orders show here as they are paid.'
            : 'An owner of the site sets sales up. Then orders show here as they are paid.',
        ...(report.canManage && { action: h(Link, { href: links.settings(), children: report.isSetUp ? 'Sales settings' : 'Set up sales' }) }),
      });
    }
    const { totals, before } = report;
    return h(Stack, {
      gap: 8,
      children: [
        h(Inline, {
          key: 'top',
          justify: 'between',
          align: 'center',
          gap: 3,
          wrap: true,
          children: [
            h(Segmented, {
              key: 'range',
              label: 'Period',
              selected: days,
              onChange: setDays,
              options: [
                { id: '7', label: '7 days' },
                { id: '28', label: '28 days' },
                { id: '90', label: '90 days' },
              ],
            }),
            h(Inline, {
              key: 'when',
              gap: 3,
              align: 'center',
              children: [
                h(Text, { key: 'at', size: 'sm', tone: 'muted', children: `${shortDay.format(dateOf(report.start))} to ${shortDay.format(dateOf(report.end))}, in ${report.currency}` }),
                report.canManage && h(Link, { key: 'settings', href: links.settings(), children: 'Settings' }),
              ],
            }),
          ],
        }),
        h(Grid, {
          key: 'figures',
          columns: 4,
          children: [
            h(Stat, { key: 'revenue', label: 'Revenue', value: money(totals.revenue, report.currency, true), change: changeOf(totals.revenue, before.revenue, range) }),
            h(Stat, { key: 'orders', label: 'Orders', value: whole.format(totals.orders), change: changeOf(totals.orders, before.orders, range) }),
            h(Stat, { key: 'average', label: 'Average order', value: money(totals.average, report.currency, true), change: changeOf(totals.average, before.average, range) }),
            h(Stat, { key: 'refunds', label: 'Refunds', value: money(totals.refunded, report.currency, true), detail: totals.refunds === 0 ? 'None given back' : plural(totals.refunds, 'order', 'orders'), ...(totals.refunded > 0 && { change: changeOf(totals.refunded, before.refunded, range, true) }) }),
          ],
        }),
        h(Card, {
          key: 'chart',
          title: 'Revenue a day',
          description: `${money(totals.revenue, report.currency)} kept from ${plural(totals.orders, 'order', 'orders')} in the last ${range} days, beside the ${range} days before. Refunds are taken off the day of the order.`,
          children: h(TrendChart, {
            label: `Revenue a day, last ${range} days`,
            points: report.daily.map((day) => ({ id: day.day, label: shortDay.format(dateOf(day.day)), value: day.revenue / 100, valueText: `${longDay.format(dateOf(day.day))}: ${money(day.revenue, report.currency)} from ${plural(day.orders, 'order', 'orders')}` })),
            before: report.dailyBefore.map((value) => value / 100),
            legend: { now: `Last ${range} days`, before: `The ${range} days before` },
          }),
        }),
        h(Grid, {
          key: 'lists',
          columns: 2,
          children: [
            h(Card, { key: 'products', title: 'Top products', description: 'What brought in the most in this period.', isFlush: report.products.length > 0, children: report.products.length === 0 ? quiet('Nothing was sold in this period.') : productsTable(report) }),
            h(Card, { key: 'recent', title: 'Latest orders', description: 'The newest orders of this period.', isFlush: report.recent.length > 0, children: report.recent.length === 0 ? quiet('Nothing was sold in this period.') : ordersTable('Latest orders', report.recent) }),
          ],
        }),
        h(CustomersCard, { key: 'customers' }),
        report.others.length > 0 && h(Text, { key: 'others', size: 'sm', tone: 'muted', children: `Orders paid in ${report.others.join(', ')} are kept too, and left out of these figures, which are in ${report.currency}.` }),
      ],
    });
  }

  /* --- Home ---------------------------------------------------------------------- */

  function HomeCard(): ReactNode {
    const [loaded] = useLoaded<SalesAnswer>('/report', { days: '28' });
    const open = h(Link, { href: links.screen(SCREEN), children: 'Open sales' });
    if (loaded.status === 'loading') return h(Card, { title: 'Sales', actions: open, children: loading('Adding up the sales', 3) });
    if (loaded.status === 'failed') return null;
    const report = loaded.value;
    if (report.count === 0) {
      if (!report.canManage || report.isSetUp) return null;
      return h(Card, { title: 'Sales', description: 'See revenue, orders and who bought, as orders are paid.', actions: h(Link, { href: links.settings(), children: 'Set up sales' }) });
    }
    return h(Card, {
      title: 'Sales, last 28 days',
      actions: open,
      children: h(Stack, {
        gap: 4,
        children: [
          h(Grid, {
            key: 'figures',
            columns: 4,
            children: [
              h(Stat, { key: 'revenue', label: 'Revenue', value: money(report.totals.revenue, report.currency, true), change: changeOf(report.totals.revenue, report.before.revenue, 28) }),
              h(Stat, { key: 'orders', label: 'Orders', value: whole.format(report.totals.orders), change: changeOf(report.totals.orders, report.before.orders, 28) }),
              h(Stat, { key: 'average', label: 'Average order', value: money(report.totals.average, report.currency, true), change: changeOf(report.totals.average, report.before.average, 28) }),
              h(Stat, { key: 'refunds', label: 'Refunds', value: money(report.totals.refunded, report.currency, true), detail: report.totals.refunds === 0 ? 'None given back' : plural(report.totals.refunds, 'order', 'orders'), ...(report.totals.refunded > 0 && { change: changeOf(report.totals.refunded, report.before.refunded, 28, true) }) }),
            ],
          }),
          report.products.length > 0 ? h(React.Fragment, { key: 'products' }, productsTable(report, 3)) : h(React.Fragment, { key: 'products' }, quiet('Nothing was sold in the last 28 days.')),
        ],
      }),
    });
  }

  /* --- A contact ------------------------------------------------------------------ */

  function PurchasesPanel({ contact }: { contact: Contact }): ReactNode {
    const [loaded, reload] = useLoaded<BuyerSummary & { orders: Recent[] }>(`/contact/${encodeURIComponent(contact.id)}`);
    if (loaded.status === 'loading') return loading('Loading purchases', 2);
    if (loaded.status === 'failed') return failed('Purchases could not be read', loaded.message, reload);
    const bought = loaded.value;
    if (bought.orders.length === 0) return quiet('Nothing bought yet.');
    return h(Stack, {
      gap: 4,
      children: [
        h(Grid, {
          key: 'figures',
          columns: 2,
          children: [
            h(Stat, { key: 'spent', label: 'Total spent', value: bought.spent.map((one) => money(one.value, one.currency)).join(' + ') || '—', detail: plural(bought.orders.length, 'order', 'orders') }),
            h(Stack, {
              key: 'owns',
              gap: 2,
              children: [h(Text, { key: 'label', size: 'sm', tone: 'muted', children: 'Owns' }), bought.products.length === 0 ? quiet('Nothing now') : h(Inline, { key: 'tags', gap: 2, wrap: true, children: bought.products.map((name) => h(Tag, { key: name, children: name })) })],
            }),
          ],
        }),
        h(React.Fragment, { key: 'orders' }, ordersTable('Orders', bought.orders)),
      ],
    });
  }

  /* --- Settings ------------------------------------------------------------------- */

  /** Where each provider keeps its webhooks, and what to tick there. */
  const STEPS: Readonly<Record<string, { readonly where: string; readonly link: string; readonly events: string }>> = {
    polar: {
      where: 'In Polar: Settings, Webhooks, Add Endpoint. Paste this address as the URL, keep the format Raw, tick order.paid and order.refunded, and paste the endpoint’s secret (whsec_…) below.',
      link: 'https://polar.sh/dashboard',
      events: 'order.paid, order.refunded',
    },
  };

  function SettingsPanel(): ReactNode {
    const [loaded, reload] = useLoaded<SalesStatus>('/status');
    const [setting, setSetting] = React.useState<{ busy: boolean; problem?: string }>({ busy: false });
    const setUpForMe = () => {
      setSetting({ busy: true });
      client.post('/polar/webhook').then(
        () => {
          setSetting({ busy: false });
          reload();
        },
        (error: unknown) => setSetting({ busy: false, problem: messageOf(error) }),
      );
    };
    const [past, setPast] = React.useState<{ busy: boolean; added: number; refunded: number; passed: number; done: boolean; problem?: string }>({ busy: false, added: 0, refunded: 0, passed: 0, done: false });
    /** Asks for a few pages at a time until the provider has no more, adding up what each step did. */
    const bringIn = () => {
      setPast({ busy: true, added: 0, refunded: 0, passed: 0, done: false });
      const step = (page: number, sum: { added: number; refunded: number; passed: number }) => {
        client.post('/import', { page }).then(
          (answer: unknown) => {
            const got = answer as SalesImport;
            const total = { added: sum.added + got.added, refunded: sum.refunded + got.refunded, passed: sum.passed + got.passed };
            if (got.next !== undefined) {
              setPast({ busy: true, ...total, done: false });
              step(got.next, total);
            } else {
              setPast({ busy: false, ...total, done: true });
              reload();
            }
          },
          (error: unknown) => setPast({ busy: false, ...sum, done: false, problem: messageOf(error) }),
        );
      };
      step(1, { added: 0, refunded: 0, passed: 0 });
    };
    if (loaded.status === 'loading') return loading('Loading how sales are set up', 3);
    if (loaded.status === 'failed') return failed('How sales are set up could not be read', loaded.message, reload);
    const status = loaded.value;
    const steps = STEPS[status.provider];
    const line = (key: string, tone: 'success' | 'warning' | 'danger' | 'neutral', tag: string, words: string) =>
      h(Inline, { key, gap: 2, align: 'start', children: [h(Tag, { key: 'tag', tone, children: tag }), h(Text, { key: 'words', size: 'sm', children: words })] });
    const google =
      !status.hasApiSecret
        ? line('google', 'neutral', 'Optional', 'Paste a Measurement Protocol API secret below to send each sale to Google Analytics as a purchase.')
        : status.measurementId === undefined
          ? line('google', 'warning', 'Needed', status.isAnalyticsOn ? 'Save your Google Analytics measurement ID (G-…) in the Analytics plugin’s settings. Sales are sent to it.' : 'Activate the Analytics plugin and save your measurement ID (G-…) there. Sales are sent to it.')
          : line('google', 'success', 'On', `Each sale also goes to Google Analytics, ${status.measurementId}.`);
    return h(Stack, {
      gap: 4,
      children: [
        status.provider === 'polar' &&
          !status.hasSigningSecret &&
          h(Stack, {
            key: 'connect',
            gap: 2,
            children: status.isConnected
              ? [
                  h(Text, { key: 'words', size: 'sm', children: `Polar is connected. The site can make the webhook there itself and keep its secret.` }),
                  h(Inline, { key: 'go', gap: 2, children: [h(Button, { key: 'set', size: 'sm', isPending: setting.busy, onPress: setUpForMe, children: 'Set up the webhook in Polar' })] }),
                  setting.problem !== undefined && h(Text, { key: 'problem', size: 'sm', tone: 'danger', children: setting.problem }),
                ]
              : [
                  h(Text, { key: 'words', size: 'sm', children: 'Connect Polar under Settings, Connected accounts, and the site makes the webhook there itself: nothing to copy or paste.' }),
                  h(Link, { key: 'open', href: links.accounts(), children: 'Connect Polar' }),
                ],
          }),
        steps &&
          !status.isSetUpForYou &&
          h(Stack, {
            key: 'hook',
            gap: 2,
            children: [
              status.provider === 'polar' && !status.hasSigningSecret && h(Text, { key: 'or', size: 'sm', tone: 'muted', children: 'Or add the webhook by hand:' }),
              status.address !== undefined && h(TextField, { key: 'address', label: `Address to give ${status.providerLabel}`, value: status.address, isReadOnly: true, description: steps.where }),
              h(Link, { key: 'open', href: steps.link, opensInNewTab: true, children: `Open ${status.providerLabel}` }),
            ],
          }),
        h(Stack, {
          key: 'state',
          gap: 2,
          children: [
            status.problem !== undefined
              ? line('state', 'danger', 'Problem', status.problem.message)
              : !status.hasSigningSecret
                ? line('state', 'warning', 'Needed', status.provider === 'polar' ? 'Connect Polar, or paste the webhook’s signing secret below, so the site believes Polar.' : `Paste the webhook’s signing secret below, so the site believes ${status.providerLabel}.`)
                : status.last === undefined
                  ? line('state', 'success', 'Ready', status.isSetUpForYou ? `The webhook was made in ${status.providerLabel} through your connection. No order has come in yet.` : `No order has come in from ${status.providerLabel} yet.`)
                  : line('state', 'success', 'Receiving', `${plural(status.count, 'order', 'orders')} so far. The last, ${status.last.kind === 'paid' ? 'a sale' : 'a refund'} of ${money(status.last.value, status.last.currency)}, ${when.format(new Date(status.last.at))}.`),
            google,
            line('contacts', status.addsBuyers ? 'success' : 'neutral', status.addsBuyers ? 'On' : 'Off', status.addsBuyers ? 'Buyers become contacts, with each purchase on their timeline.' : 'Buyers are kept out of Contacts.'),
          ],
        }),
        status.provider === 'polar' &&
          h(Stack, {
            key: 'past',
            gap: 2,
            children: [
              h(Text, { key: 'title', size: 'sm', weight: 'medium', children: 'Orders from before' }),
              status.isConnected
                ? h(Text, { key: 'words', size: 'sm', children: 'Bring in every order Polar has, so the Sales screen and each buyer’s contact show them too. Orders already here are left as they are. No deal is moved and nothing is sent to Google Analytics for them.' })
                : h(Text, { key: 'words', size: 'sm', children: 'To bring in orders made before sales were set up, connect Polar under Settings, Connected accounts: by signing in, or by pasting an organization access token that may read orders.' }),
              h(Inline, {
                key: 'go',
                gap: 2,
                children: status.isConnected
                  ? [h(Button, { key: 'import', size: 'sm', variant: 'secondary', isPending: past.busy, onPress: bringIn, children: 'Import past orders from Polar' })]
                  : [h(Link, { key: 'open', href: links.accounts(), children: 'Connect Polar' })],
              }),
              past.busy && h(Text, { key: 'busy', size: 'sm', tone: 'muted', children: `Reading Polar’s orders… ${plural(past.added, 'order', 'orders')} brought in so far.` }),
              past.done &&
                line(
                  'done',
                  'success',
                  'Done',
                  past.added + past.refunded === 0
                    ? 'Every order Polar has was here already.'
                    : `${plural(past.added, 'order', 'orders')} brought in${past.refunded > 0 ? `, ${plural(past.refunded, 'refund', 'refunds')} taken` : ''}${status.addsBuyers ? '. Their buyers are being added to Contacts.' : '.'}`,
                ),
              past.problem !== undefined && h(Text, { key: 'problem', size: 'sm', tone: 'danger', children: past.problem }),
            ],
          }),
        h(Text, { key: 'script', size: 'sm', tone: 'muted', children: 'To credit each sale to the visit that led to it, pages with buy buttons load the site’s checkout script: <script src="/cms-checkout.js" defer></script>.' }),
      ],
    });
  }

  register.screen({ id: SCREEN, label: 'Sales', description: 'Revenue, orders, top products and buyers, from your checkout.', place: 'main', icon: 'credit-card', Component: SalesScreen });
  register.homeCard({ id: 'sales', Component: HomeCard });
  register.contactPanel({ id: 'purchases', title: 'Purchases', Component: PurchasesPanel });
  register.settingsPanel({ id: 'setup', Component: SettingsPanel });
}
