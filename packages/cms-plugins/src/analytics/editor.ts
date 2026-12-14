import type { PluginEditorApi } from '@velocity-astro/cms-admin';
import type { AnalyticsReport, AnalyticsStatus, ReportPart } from './plugin.js';
import type { SalesStatus } from './sales-plugin.js';
import type { AnalyticsProperty, SearchConsoleSite } from './google.js';
import type { Ranked, SearchReport, SearchRow, TopPage, TrafficReport } from './reports.js';

/**
 * The Analytics plugin's part of the editor: a card on Home with the last four weeks of visitors
 * and search clicks, and an Analytics screen with the whole report, where an owner also connects
 * Google, step by step.
 *
 * This function is sent to the browser as text (see `plugin.ts`), so it must stand alone: it may
 * use nothing but its argument, and no helper from this file or any other.
 */
export function analyticsEditor({ React, ui, client, links, register }: PluginEditorApi): void {
  const h = React.createElement;
  /** What a part of this file draws. */
  type ReactNode = ReturnType<typeof h> | null;
  const { BarChart, Button, Card, ConfirmDialog, DonutChart, EmptyState, Grid, Heading, Inline, Link, Segmented, Select, Skeleton, SkeletonGroup, Stack, Stat, Table, Tag, Text, TextField, TrendChart } = ui;
  const SCREEN = 'overview';
  const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

  /* --- Words ------------------------------------------------------------------ */

  const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
  const share = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
  const place = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const shortDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const longDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
  const minutes = (seconds: number) => {
    const rounded = Math.round(seconds);
    return rounded < 60 ? `${rounded}s` : `${Math.floor(rounded / 60)}m ${String(rounded % 60).padStart(2, '0')}s`;
  };
  const plural = (count: number, one: string, many: string) => `${whole.format(count)} ${count === 1 ? one : many}`;
  /** A page Search Console names by its whole address, shown by its path. */
  const pathOf = (address: string) => {
    try {
      const url = new URL(address);
      return `${url.pathname}${url.search}`;
    } catch {
      return address;
    }
  };

  type Change = { direction: 'up' | 'down' | 'flat'; tone?: 'good' | 'bad' | 'neutral'; badge: string; text: string };
  /**
   * How a figure moved since the period before, as a badge and the words after it: "+12%" "on
   * the 28 days before". More is good news, unless it is a place in search. A jump past ten times
   * is said as times ("39×"), which a percentage of thousands hides.
   */
  const changeOf = (now: number, before: number, days: number): Change => {
    const period = `the ${days} days before`;
    if (now === before) return { direction: 'flat', badge: '0%', text: `the same as ${period}` };
    if (before === 0) return { direction: 'up', tone: 'good', badge: 'New', text: `none in ${period}` };
    const moved = (now - before) / before;
    if (Math.abs(moved) < 0.005) return { direction: 'flat', badge: '0%', text: `about the same as ${period}` };
    if (moved >= 9) return { direction: 'up', tone: 'good', badge: `${whole.format(now / before)}×`, text: period };
    return moved > 0
      ? { direction: 'up', tone: 'good', badge: `+${share.format(moved)}`, text: `on ${period}` }
      : { direction: 'down', tone: 'bad', badge: `−${share.format(-moved)}`, text: `on ${period}` };
  };
  const placeChangeOf = (now: number, before: number, days: number): Change | undefined => {
    if (now === 0 || before === 0) return undefined;
    const climbed = before - now;
    if (Math.abs(climbed) < 0.05) return { direction: 'flat', badge: '0', text: `the same place as the ${days} days before` };
    return climbed > 0
      ? { direction: 'up', tone: 'good', badge: place.format(climbed), text: `places higher than the ${days} days before` }
      : { direction: 'down', tone: 'bad', badge: place.format(-climbed), text: `places lower than the ${days} days before` };
  };

  /* --- Asking the server ----------------------------------------------------- */

  type Loaded<T> = { status: 'loading' } | { status: 'failed'; message: string } | { status: 'done'; value: T };

  /**
   * One request for many parts: Home draws several cards from one report, and each asks as it is
   * drawn. A question asked moments ago is answered by the same request; asked again (a button
   * that reloads), it goes to the server.
   */
  const asked = new Map<string, { at: number; answer: Promise<unknown> }>();
  const SHARED_FOR_MS = 5000;
  const askOnce = (path: string, query: Record<string, string> | undefined, isAgain: boolean): Promise<unknown> => {
    const key = `${path}?${new URLSearchParams(query).toString()}`;
    const kept = asked.get(key);
    if (!isAgain && kept && Date.now() - kept.at < SHARED_FOR_MS) return kept.answer;
    const answer = client.get(path, query);
    asked.set(key, { at: Date.now(), answer });
    // Kept a few seconds from when it was answered, unless a newer request took its place.
    answer.then(
      () => asked.get(key)?.answer === answer && asked.set(key, { at: Date.now(), answer }),
      () => asked.get(key)?.answer === answer && asked.delete(key),
    );
    return answer;
  };

  function useLoaded<T>(path: string | null, query?: Record<string, string>): [Loaded<T>, (again?: Record<string, string>) => void] {
    const [state, setState] = React.useState<Loaded<T>>({ status: 'loading' });
    const key = path === null ? null : `${path}?${new URLSearchParams(query).toString()}`;
    const load = React.useCallback(
      (again?: Record<string, string>) => {
        if (path === null) return undefined;
        let isCurrent = true;
        setState((current) => (current.status === 'done' && again === undefined ? current : { status: 'loading' }));
        askOnce(path, { ...query, ...again }, again !== undefined).then(
          (value) => isCurrent && setState({ status: 'done', value: value as T }),
          (error: unknown) => isCurrent && setState({ status: 'failed', message: messageOf(error) }),
        );
        return () => {
          isCurrent = false;
        };
      },
      // The key says everything the request depends on.
      [key],
    );
    React.useEffect(() => load(), [load]);
    return [state, load];
  }

  const loading = (label: string, rows = 3) =>
    h(SkeletonGroup, {
      label,
      children: h(Stack, { gap: 3, children: Array.from({ length: rows }, (_, row) => h(Skeleton, { key: row, width: row === 0 ? '1/3' : row % 2 === 0 ? '3/4' : 'full' })) }),
    });

  /* --- The parts of a report -------------------------------------------------- */

  const failedPart = (title: string, message: string, onRetry: () => void) =>
    h(EmptyState, { level: 3, title, description: message, action: h(Button, { variant: 'secondary', size: 'sm', onPress: onRetry, children: 'Try again' }) });

  /** A part of the report as a card of its own, for the screen and for Home. `limit` cuts a list short for Home. */
  const quiet = (words: string) => h(Text, { size: 'sm', tone: 'muted', children: words });

  const pagesCard = (pages: readonly TopPage[], limit?: number, action?: ReactNode) =>
    h(Card, {
      key: 'pages',
      title: 'Top pages',
      description: 'The pages visitors saw most.',
      isFlush: pages.length > 0,
      ...(action !== undefined && { actions: action }),
      children:
        pages.length === 0
          ? quiet('No page was seen in this period.')
          : h(Table, {
              label: 'Top pages',
              frame: 'none',
              columns: [
                { id: 'page', label: 'Page' },
                { id: 'views', label: 'Views', align: 'end' },
                { id: 'visitors', label: 'Visitors', align: 'end', isSecondary: true },
              ],
              rows: pages.slice(0, limit).map((page) => ({
                id: page.path,
                cells: {
                  page: h(Stack, {
                    gap: 0,
                    children: [
                      page.title !== '' && h(Text, { key: 'title', size: 'sm', weight: 'medium', truncate: true, children: page.title }),
                      h(Text, { key: 'path', size: page.title !== '' ? 'xs' : 'sm', tone: page.title !== '' ? 'muted' : 'default', truncate: true, mono: true, children: page.path }),
                    ],
                  }),
                  views: h(Text, { size: 'sm', weight: 'semibold', children: whole.format(page.views) }),
                  visitors: h(Text, { size: 'sm', tone: 'muted', children: whole.format(page.visitors) }),
                },
              })),
            }),
    });

  /** The few largest parts and the rest together, for a ring. */
  const slicesOf = (ranked: readonly Ranked[], named: (name: string) => string = (name) => name) => {
    const top = ranked.slice(0, 5);
    const rest = ranked.slice(5).reduce((sum, one) => sum + one.value, 0);
    return [
      ...top.map((one) => ({ id: one.name, label: named(one.name), value: one.value, valueText: whole.format(one.value) })),
      ...(rest > 0 ? [{ id: '(rest)', label: 'Other', value: rest, valueText: whole.format(rest), isRest: true }] : []),
    ];
  };
  const barsOf = (ranked: readonly Ranked[]) => ranked.map((one) => ({ id: one.name, label: one.name, value: one.value, valueText: whole.format(one.value) }));

  const channelsCard = (report: TrafficReport, withSources: boolean, action?: ReactNode) =>
    h(Card, {
      key: 'channels',
      title: 'Where visitors come from',
      description: withSources ? 'Visits by kind of source, then by the site or service that sent them.' : 'Visits by kind of source.',
      ...(action !== undefined && { actions: action }),
      children:
        report.channels.length === 0
          ? quiet('Nobody came in this period.')
          : h(Stack, {
              gap: 6,
              children: [
                h(DonutChart, { key: 'channels', label: 'Visits by kind of source', slices: slicesOf(report.channels), centre: { value: whole.format(report.totals.sessions), label: 'visits' } }),
                withSources && report.sources.length > 0 && h(Heading, { key: 'heading', level: 3, children: 'Sources' }),
                withSources && report.sources.length > 0 && h(BarChart, { key: 'sources', label: 'Visits by source', layout: 'rows', tone: 'brand', bars: barsOf(report.sources) }),
              ],
            }),
    });

  const countriesCard = (report: TrafficReport, limit?: number, action?: ReactNode) =>
    h(Card, {
      key: 'countries',
      title: 'Countries',
      description: 'Where visitors were, as Google Analytics places them.',
      ...(action !== undefined && { actions: action }),
      children: report.countries.length === 0 ? quiet('Nobody came in this period.') : h(BarChart, { label: 'Visitors by country', layout: 'rows', tone: 'brand', bars: barsOf(report.countries.slice(0, limit)) }),
    });

  const DEVICES: Readonly<Record<string, string>> = { desktop: 'Desktop', mobile: 'Mobile', tablet: 'Tablet', smart_tv: 'TV' };
  const devicesCard = (report: TrafficReport) =>
    h(Card, {
      key: 'devices',
      title: 'Devices',
      description: 'What visitors used to see the site.',
      children:
        report.devices.length === 0
          ? quiet('Nobody came in this period.')
          : h(DonutChart, { label: 'Visitors by device', slices: slicesOf(report.devices, (name) => DEVICES[name] ?? name), centre: { value: whole.format(report.totals.visitors), label: 'visitors' } }),
    });

  function TrafficPart({ report, days, onRetry, part }: { report?: TrafficReport; days: number; onRetry: () => void; part: ReportPart<TrafficReport> }): ReactNode {
    if (part.status === 'off') return null;
    if (part.status === 'failed' || report === undefined) return failedPart('Google Analytics could not be read', part.status === 'failed' ? part.message : '', onRetry);
    const { totals, before } = report;
    return h(Stack, {
      gap: 4,
      children: [
        h(Grid, {
          key: 'figures',
          columns: 4,
          children: [
            h(Stat, { key: 'visitors', label: 'Visitors', value: whole.format(totals.visitors), change: changeOf(totals.visitors, before.visitors, days) }),
            h(Stat, { key: 'sessions', label: 'Visits', value: whole.format(totals.sessions), change: changeOf(totals.sessions, before.sessions, days) }),
            h(Stat, { key: 'views', label: 'Page views', value: whole.format(totals.views), change: changeOf(totals.views, before.views, days) }),
            h(Stat, { key: 'time', label: 'Time on the site', value: minutes(totals.engagedSeconds), detail: `Each visitor, on average. ${share.format(totals.engagementRate)} of visits were engaged.` }),
          ],
        }),
        h(Card, {
          key: 'chart',
          title: 'Visitors a day',
          description: `${plural(totals.visitors, 'visitor', 'visitors')} in the last ${days} days, beside the ${days} days before.`,
          children: h(TrendChart, {
            label: `Visitors a day, last ${days} days`,
            points: report.days.map((day) => ({ id: day.day, label: shortDay.format(dateOf(day.day)), value: day.visitors, valueText: `${longDay.format(dateOf(day.day))}: ${plural(day.visitors, 'visitor', 'visitors')}` })),
            before: report.daysBefore,
            legend: { now: `Last ${days} days`, before: `The ${days} days before` },
          }),
        }),
        h(Grid, { key: 'lists', columns: 2, children: [pagesCard(report.pages), channelsCard(report, true)] }),
        h(Grid, { key: 'places', columns: 2, children: [countriesCard(report), devicesCard(report)] }),
      ],
    });
  }

  type SearchSort = { column: string; direction: 'ascending' | 'descending' };
  /** A row's value in a column, to sort by. A lower position is a better place, so it sorts as the others do: best first. */
  const sortValue = (row: SearchRow, column: string) =>
    column === 'key' ? row.key.toLowerCase() : column === 'impressions' ? row.impressions : column === 'ctr' ? row.ctr : column === 'position' ? -row.position : row.clicks;
  const sorted = (rows: readonly SearchRow[], sort: SearchSort) =>
    [...rows].sort((a, b) => {
      const [x, y] = [sortValue(a, sort.column), sortValue(b, sort.column)];
      const order = x < y ? -1 : x > y ? 1 : 0;
      return sort.direction === 'ascending' ? order : -order;
    });

  const searchTable = (label: string, rows: readonly SearchRow[], first: string, asPath: boolean, sort?: SearchSort, onSort?: (sort: SearchSort) => void) =>
    h(Table, {
      label,
      frame: 'none',
      columns: [
        { id: 'key', label: first, isSortable: sort !== undefined },
        { id: 'clicks', label: 'Clicks', align: 'end', isSortable: sort !== undefined },
        { id: 'impressions', label: 'Shown', align: 'end', isSecondary: true, isSortable: sort !== undefined },
        { id: 'ctr', label: 'CTR', align: 'end', isSecondary: true, isSortable: sort !== undefined },
        { id: 'position', label: 'Position', align: 'end', isSortable: sort !== undefined },
      ],
      ...(sort && onSort && { sort, onSortChange: onSort }),
      rows: (sort ? sorted(rows, sort) : rows).map((row, index) => ({
        id: `${index}-${row.key}`,
        cells: {
          key: h(Text, { size: 'sm', truncate: true, ...(asPath && { mono: true }), children: asPath ? pathOf(row.key) : row.key }),
          clicks: h(Text, { size: 'sm', weight: 'semibold', children: whole.format(row.clicks) }),
          impressions: h(Text, { size: 'sm', tone: 'muted', children: whole.format(row.impressions) }),
          ctr: h(Text, { size: 'sm', tone: 'muted', children: share.format(row.ctr) }),
          position: h(Text, { size: 'sm', children: place.format(row.position) }),
        },
      })),
    });

  /** What people searched for, sorted by any column on the screen; the first few, by clicks, on Home. */
  function SearchesCard({ rows, limit, action }: { rows: readonly SearchRow[]; limit?: number; action?: ReactNode }): ReactNode {
    const [sort, setSort] = React.useState<SearchSort>({ column: 'clicks', direction: 'descending' });
    const isShort = limit !== undefined;
    return h(Card, {
      title: 'Top searches',
      description: isShort ? 'What people searched for when they clicked through.' : 'What people searched for when they clicked through. Press a heading to sort.',
      isFlush: rows.length > 0,
      ...(action !== undefined && { actions: action }),
      children:
        rows.length === 0
          ? quiet('No searches yet in this period.')
          : isShort
            ? searchTable('Top searches', rows.slice(0, limit), 'Search', false)
            : searchTable('Top searches', rows, 'Search', false, sort, setSort),
    });
  }

  function SearchPart({ part, days, onRetry }: { part: ReportPart<SearchReport>; days: number; onRetry: () => void }): ReactNode {
    if (part.status === 'off') return null;
    if (part.status === 'failed') return failedPart('Search Console could not be read', part.message, onRetry);
    const { totals, before } = part.report;
    const report = part.report;
    const position = placeChangeOf(totals.position, before.position, days);
    return h(Stack, {
      gap: 4,
      children: [
        h(Grid, {
          key: 'figures',
          columns: 4,
          children: [
            h(Stat, { key: 'clicks', label: 'Clicks from search', value: whole.format(totals.clicks), change: changeOf(totals.clicks, before.clicks, days) }),
            h(Stat, { key: 'impressions', label: 'Shown in search', value: whole.format(totals.impressions), change: changeOf(totals.impressions, before.impressions, days) }),
            h(Stat, { key: 'ctr', label: 'Click-through rate', value: share.format(totals.ctr), detail: 'Clicks for each time the site was shown.' }),
            h(Stat, {
              key: 'position',
              label: 'Average position',
              value: totals.impressions === 0 ? '–' : place.format(totals.position),
              ...(position ? { change: position } : { detail: '1 is the top of the results.' }),
            }),
          ],
        }),
        h(Card, {
          key: 'chart',
          title: 'Clicks from Google search a day',
          description: 'Google counts the last two days late, so they may rise.',
          children: h(TrendChart, {
            label: `Clicks from search a day, last ${days} days`,
            points: report.days.map((day) => ({ id: day.day, label: shortDay.format(dateOf(day.day)), value: day.clicks, valueText: `${longDay.format(dateOf(day.day))}: ${plural(day.clicks, 'click', 'clicks')}, shown ${whole.format(day.impressions)} times` })),
            before: report.daysBefore,
            legend: { now: `Last ${days} days`, before: `The ${days} days before` },
          }),
        }),
        // Searches have five columns and up to 25 rows: the whole width, with the pages under them.
        h(Stack, {
          key: 'lists',
          gap: 4,
          children: [
            h(SearchesCard, { key: 'queries', rows: report.queries }),
            h(Card, {
              key: 'pages',
              title: 'Top pages in search',
              description: 'The pages Google sent people to.',
              isFlush: report.pages.length > 0,
              children: report.pages.length === 0 ? h(Text, { size: 'sm', tone: 'muted', children: 'No page was clicked in search in this period.' }) : searchTable('Top pages in search', report.pages, 'Page', true),
            }),
          ],
        }),
      ],
    });
  }

  /* --- Connecting Google --------------------------------------------------------- */

  /** Google sends the owner back to this screen, at this address, which the OAuth client must list. */
  const redirectAddress = () => `${location.origin}${location.pathname.replace(/\/plugins\/analytics\/.*$/, '')}/plugins/analytics/${SCREEN}`;

  const STEPS: readonly [string, string][] = [
    ['Open Google Cloud', 'Go to console.cloud.google.com and sign in. At the top, choose a project, or press New project and give it any name, such as "Website analytics".'],
    [
      'Switch on three APIs',
      'In the menu, open APIs & Services, then Library. Search for each of these, open it and press Enable: Google Analytics Data API, Google Analytics Admin API and Google Search Console API.',
    ],
    [
      'Set up the sign-in screen',
      'Open Google Auth Platform (search for it at the top). Press Get started if it asks. App name: your site\'s name. User support email: yours. Audience: Internal if your Google account is part of a Google Workspace organization, otherwise External. Contact email: yours. Agree and press Create.',
    ],
    [
      'If you chose External, publish it',
      'In Google Auth Platform, open Audience and press Publish app, then Confirm, so it says In production. Left in Testing, Google ends the connection after 7 days. Google does not need to review it: only you sign in with it.',
    ],
    [
      'Make the OAuth client',
      'In Google Auth Platform, open Clients and press Create client. Application type: Web application. Name: anything, such as "Velocity CMS". Under Authorized redirect URIs press Add URI and paste the address below, exactly. Press Create.',
    ],
    [
      'Copy the ID and the secret here',
      'Google shows the Client ID and the Client secret (open the client again to see them). Paste both below and press Save and connect Google. Sign in with a Google account that can see your Analytics property and your Search Console site, and allow both.',
    ],
  ];

  function ClientForm({ status, onSaved, onCancel }: { status: AnalyticsStatus; onSaved: (next: AnalyticsStatus) => void; onCancel?: () => void }): ReactNode {
    const [clientId, setClientId] = React.useState(status.clientId ?? '');
    const [clientSecret, setClientSecret] = React.useState('');
    const [errors, setErrors] = React.useState<Record<string, string>>({});
    const [isSaving, setSaving] = React.useState(false);
    const redirectUri = redirectAddress();
    const save = () => {
      setSaving(true);
      setErrors({});
      client
        .put('/client', { clientId, clientSecret })
        .then(async (answer) => {
          try {
            const { url } = (await client.post('/connect', { redirectUri })) as { url: string };
            location.assign(url);
          } catch (error) {
            // The client is saved: the screen moves on to its Connect Google button.
            onSaved(answer as AnalyticsStatus);
            throw error;
          }
        })
        .catch((error: unknown) => {
          const issues = (error as { issues?: readonly { path: readonly (string | number)[]; message: string }[] }).issues ?? [];
          setErrors(Object.fromEntries(issues.map((issue) => [String(issue.path[0] ?? ''), issue.message])));
          ui.toast({ title: 'Google was not connected', description: messageOf(error), tone: 'danger' });
          setSaving(false);
        });
    };
    return h(Card, {
      title: 'Connect Google Analytics and Search Console',
      description: 'Once, about five minutes in Google Cloud: the site gets its own sign-in with Google, which only reads your reports. Nothing else of your Google account is shared.',
      footer: h(Inline, {
        gap: 2,
        children: [
          h(Button, { key: 'save', variant: 'brand', isPending: isSaving, isDisabled: isSaving || clientId.trim() === '', onPress: save, children: 'Save and connect Google' }),
          onCancel && h(Button, { key: 'cancel', variant: 'ghost', onPress: onCancel, children: 'Cancel' }),
        ],
      }),
      children: h(Stack, {
        gap: 6,
        children: [
          h(Stack, {
            key: 'steps',
            gap: 4,
            children: STEPS.map(([title, words], index) =>
              h(Stack, {
                key: title,
                gap: 1,
                children: [
                  h(Text, { key: 'title', weight: 'semibold', children: `${index + 1}. ${title}` }),
                  h(Text, { key: 'words', size: 'sm', tone: 'secondary', children: words }),
                ],
              }),
            ),
          }),
          h(Link, { key: 'console', href: 'https://console.cloud.google.com/auth/clients', opensInNewTab: true, children: 'Open Google Cloud, Clients' }),
          h(TextField, { key: 'redirect', label: 'Authorized redirect URI', description: 'Paste this into the OAuth client in step 5, exactly as it is.', value: redirectUri, isReadOnly: true }),
          h(TextField, { key: 'id', label: 'Client ID', placeholder: '1234567890-abc123.apps.googleusercontent.com', value: clientId, onChange: setClientId, autoComplete: 'off', ...(errors['clientId'] !== undefined && { errorMessage: errors['clientId'] }) }),
          h(TextField, {
            key: 'secret',
            label: 'Client secret',
            type: 'password',
            autoComplete: 'off',
            value: clientSecret,
            onChange: setClientSecret,
            description: status.hasClient ? 'Saved and sealed. Leave empty to keep it, or paste a new one.' : 'Kept sealed on the site and never shown again.',
            ...(errors['clientSecret'] !== undefined && { errorMessage: errors['clientSecret'] }),
          }),
        ],
      }),
    });
  }

  function SourcesForm({ status, onSaved, onCancel }: { status: AnalyticsStatus; onSaved: (next: AnalyticsStatus) => void; onCancel?: () => void }): ReactNode {
    type Choices = { properties: ReportPart<never> | { status: 'done'; report: AnalyticsProperty[] }; sites: ReportPart<never> | { status: 'done'; report: SearchConsoleSite[] } };
    const [choices, reload] = useLoaded<Choices>('/choices');
    const [property, setProperty] = React.useState(status.property?.id ?? '');
    const [site, setSite] = React.useState(status.site?.url ?? '');
    const [isSaving, setSaving] = React.useState(false);
    const NONE = '-';
    if (choices.status === 'loading') return h(Card, { title: 'Choose what to show', children: loading('Reading your Google Analytics properties and Search Console sites') });
    if (choices.status === 'failed') return h(Card, { title: 'Choose what to show', children: failedPart('Your properties and sites could not be read', choices.message, () => reload({})) });
    const { properties, sites } = choices.value;
    // With only one to choose, it is chosen.
    const onlyProperty = properties.status === 'done' && properties.report.length === 1 ? properties.report[0]?.id : undefined;
    const onlySite = sites.status === 'done' && sites.report.length === 1 ? sites.report[0]?.url : undefined;
    if (property === '' && onlyProperty !== undefined) setProperty(onlyProperty);
    if (site === '' && onlySite !== undefined) setSite(onlySite);
    const save = () => {
      setSaving(true);
      client.put('/sources', { property: property === NONE ? '' : property, site: site === NONE ? '' : site }).then(
        (answer) => {
          ui.toast({ title: 'Analytics is ready', description: 'The reports are on their way from Google.', tone: 'success' });
          onSaved(answer as AnalyticsStatus);
        },
        (error: unknown) => {
          ui.toast({ title: 'This was not saved', description: messageOf(error), tone: 'danger' });
          setSaving(false);
        },
      );
    };
    const chosen = (property !== '' && property !== NONE) || (site !== '' && site !== NONE);
    return h(Card, {
      title: 'Choose what to show',
      description: `Connected as ${status.email ?? 'your Google account'}. Choose the Analytics property and the Search Console site that measure this site.`,
      footer: h(Inline, {
        gap: 2,
        children: [
          h(Button, { key: 'save', variant: 'brand', isPending: isSaving, isDisabled: isSaving || !chosen, onPress: save, children: 'Show the reports' }),
          onCancel && h(Button, { key: 'cancel', variant: 'ghost', onPress: onCancel, children: 'Cancel' }),
        ],
      }),
      children: h(Stack, {
        gap: 5,
        children: [
          properties.status === 'done'
            ? h(Select, {
                key: 'property',
                label: 'Google Analytics property',
                placeholder: 'Choose a property',
                value: property,
                onChange: setProperty,
                options: [{ id: NONE, label: 'None' }, ...properties.report.map((one) => ({ id: one.id, label: one.account === '' ? one.name : `${one.name} (${one.account})` }))],
                description: properties.report.length === 0 ? 'This Google account cannot see any Analytics property. Connect one that can, or add this account to the property in Google Analytics, Admin, Property access management.' : 'Where the site\'s visitors are counted.',
              })
            : h(Text, { key: 'property', size: 'sm', tone: 'danger', children: properties.status === 'failed' ? properties.message : '' }),
          sites.status === 'done'
            ? h(Select, {
                key: 'site',
                label: 'Search Console site',
                placeholder: 'Choose a site',
                value: site,
                onChange: setSite,
                options: [{ id: NONE, label: 'None' }, ...sites.report.map((one) => ({ id: one.url, label: one.url.startsWith('sc-domain:') ? `${one.url.slice('sc-domain:'.length)} (whole domain)` : one.url }))],
                description: sites.report.length === 0 ? 'This Google account cannot see any Search Console site. Add the site in Search Console first, or connect an account that has it.' : 'Where Google counts searches that show the site.',
              })
            : h(Text, { key: 'site', size: 'sm', tone: 'danger', children: sites.status === 'failed' ? sites.message : '' }),
        ],
      }),
    });
  }

  function ConnectionCard({ status, onChange }: { status: AnalyticsStatus; onChange: (next: AnalyticsStatus | null, choose?: boolean) => void }): ReactNode {
    const [isAsking, setAsking] = React.useState(false);
    const [isPending, setPending] = React.useState(false);
    const disconnect = () => {
      setPending(true);
      client.delete('/connection').then(
        (answer) => {
          ui.toast({ title: 'Google is disconnected', description: 'The site no longer reads your reports.', tone: 'success' });
          setAsking(false);
          onChange(answer as AnalyticsStatus);
        },
        (error: unknown) => {
          ui.toast({ title: 'Google was not disconnected', description: messageOf(error), tone: 'danger' });
          setPending(false);
        },
      );
    };
    const missing = status.missing.map((part) => (part === 'analytics' ? 'Google Analytics' : 'Search Console'));
    return h(Card, {
      title: 'Connection',
      description: `Connected as ${status.email ?? 'a Google account'}${status.connectedAt ? ` since ${new Date(status.connectedAt).toLocaleDateString()}` : ''}.`,
      footer: h(Inline, {
        gap: 2,
        wrap: true,
        children: [
          h(Button, { key: 'choose', variant: 'secondary', size: 'sm', onPress: () => onChange(null, true), children: 'Change property or site' }),
          h(Button, { key: 'client', variant: 'ghost', size: 'sm', onPress: () => onChange(null, false), children: 'Change the OAuth client' }),
          h(Button, { key: 'disconnect', variant: 'ghost', size: 'sm', onPress: () => setAsking(true), children: 'Disconnect Google' }),
          h(ConfirmDialog, {
            key: 'ask',
            isOpen: isAsking,
            onOpenChange: setAsking,
            title: 'Disconnect Google?',
            confirmLabel: 'Disconnect',
            cancelLabel: 'Keep it',
            tone: 'danger',
            isPending,
            onConfirm: disconnect,
            children: 'Home and this screen stop showing visitors and search until an owner connects Google again. The OAuth client stays saved, so connecting again is one button.',
          }),
        ],
      }),
      children: h(Stack, {
        gap: 2,
        children: [
          h(Inline, { key: 'property', gap: 2, wrap: true, children: [h(Text, { key: 'label', size: 'sm', tone: 'muted', children: 'Analytics property' }), h(Text, { key: 'value', size: 'sm', weight: 'medium', children: status.property?.name ?? 'None' })] }),
          h(Inline, { key: 'site', gap: 2, wrap: true, children: [h(Text, { key: 'label', size: 'sm', tone: 'muted', children: 'Search Console site' }), h(Text, { key: 'value', size: 'sm', weight: 'medium', children: status.site?.url ?? 'None' })] }),
          missing.length > 0 &&
            h(Inline, {
              key: 'missing',
              gap: 2,
              children: [
                h(Tag, { key: 'tag', tone: 'warning', children: 'Not allowed' }),
                h(Text, { key: 'words', size: 'sm', children: `${missing.join(' and ')} was not ticked on Google's page. Disconnect and connect again, and allow it.` }),
              ],
            }),
        ],
      }),
    });
  }

  /* --- Sales ---------------------------------------------------------------------------- */

  /** Where each provider keeps its webhooks, and what to tick there. */
  const SALE_STEPS: Readonly<Record<string, { readonly where: string; readonly link: string; readonly events: string; readonly secret: string }>> = {
    polar: {
      where: 'In Polar: Settings, Webhooks, Add Endpoint. Paste this address as the URL, keep the format Raw, and tick order.paid and order.refunded.',
      link: 'https://polar.sh/dashboard',
      events: 'order.paid, order.refunded',
      secret: 'Polar shows the endpoint\'s secret once it is made (it starts with whsec_). Paste it here.',
    },
  };
  const money = (minor: number, currency: string) => {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100);
    } catch {
      return `${(minor / 100).toFixed(2)} ${currency}`;
    }
  };
  const OFF = 'off';

  function SalesCard(): ReactNode {
    const [loaded, reload] = useLoaded<SalesStatus>('/sales');
    const [shown, setShown] = React.useState<SalesStatus | null>(null);
    const [provider, setProvider] = React.useState<string | null>(null);
    const [apiSecret, setApiSecret] = React.useState('');
    const [signingSecret, setSigningSecret] = React.useState('');
    const [errors, setErrors] = React.useState<Record<string, string>>({});
    const [isSaving, setSaving] = React.useState(false);
    const current = shown ?? (loaded.status === 'done' ? loaded.value : null);
    const title = 'Sales';
    const description = 'Send each order paid on your checkout to Google Analytics as a purchase, with its revenue, so sales show in your reports beside the visits, ads and pages that led to them.';
    if (current === null) {
      return h(Card, { title, description, children: loaded.status === 'failed' ? failedPart('Sales tracking could not be read', loaded.message, () => reload({})) : loading('Loading sales tracking', 2) });
    }
    const chosen = provider ?? current.provider ?? OFF;
    const steps = SALE_STEPS[chosen];
    const label = current.providers.find((one) => one.name === chosen)?.label ?? chosen;
    const isChanged = chosen !== (current.provider ?? OFF) || apiSecret.trim() !== '' || signingSecret.trim() !== '';
    const save = () => {
      setSaving(true);
      setErrors({});
      client.put('/sales', { provider: chosen === OFF ? '' : chosen, apiSecret, signingSecret }).then(
        (answer) => {
          const next = answer as SalesStatus;
          ui.toast({ title: next.provider === undefined ? 'Sales tracking is off' : 'Sales tracking is saved', description: next.provider === undefined ? 'No sale is sent to Google Analytics.' : `Sales from ${label} go to Google Analytics as they are paid.`, tone: 'success' });
          setShown(next);
          setProvider(null);
          setApiSecret('');
          setSigningSecret('');
          setSaving(false);
        },
        (error: unknown) => {
          const issues = (error as { issues?: readonly { path: readonly (string | number)[]; message: string }[] }).issues ?? [];
          setErrors(Object.fromEntries(issues.map((issue) => [String(issue.path[0] ?? ''), issue.message])));
          ui.toast({ title: 'Sales tracking was not saved', description: messageOf(error), tone: 'danger' });
          setSaving(false);
        },
      );
    };
    const state = (isSet: boolean, words: string) => h(Inline, { gap: 2, align: 'center', children: [h(Tag, { key: 'tag', tone: isSet ? 'success' : 'warning', children: isSet ? 'Saved' : 'Needed' }), h(Text, { key: 'words', size: 'sm', children: words })] });
    const step = (key: string, heading: string, words: string, ...rest: (ReactNode | false | undefined)[]) =>
      h(Stack, { key, gap: 2, children: [h(Text, { key: 'title', weight: 'semibold', children: heading }), h(Text, { key: 'words', size: 'sm', tone: 'secondary', children: words }), ...rest.map((node, index) => (node ? h(React.Fragment, { key: `r${index}` }, node) : null))] });
    return h(Card, {
      title,
      description,
      footer: h(Inline, { gap: 2, children: [h(Button, { key: 'save', variant: 'brand', isPending: isSaving, isDisabled: isSaving || !isChanged, onPress: save, children: 'Save' })] }),
      children: h(Stack, {
        gap: 6,
        children: [
          h(Select, {
            key: 'provider',
            label: 'Where people pay',
            value: chosen,
            onChange: setProvider,
            options: [{ id: OFF, label: 'Off' }, ...current.providers.map((one) => ({ id: one.name, label: one.label }))],
            description: 'The payment provider whose checkout your buy buttons lead to.',
            ...(errors['provider'] !== undefined && { errorMessage: errors['provider'] }),
          }),
          steps &&
            h(Stack, {
              key: 'steps',
              gap: 5,
              children: [
                current.measurementId === undefined
                  ? h(Inline, { key: 'id', gap: 2, align: 'center', children: [h(Tag, { key: 'tag', tone: 'warning', children: 'Needed' }), h(Text, { key: 'words', size: 'sm', children: 'Save your Google Analytics measurement ID (G-…) in this plugin\'s settings, under Plugins. Sales are sent to it.' })] })
                  : state(true, `Sales go to ${current.measurementId}.`),
                step(
                  'api',
                  '1. A Measurement Protocol API secret',
                  'In Google Analytics: Admin, Data streams, your site\'s stream, Measurement Protocol API secrets, Create. Paste the secret here.',
                  h(TextField, {
                    key: 'field',
                    label: 'Measurement Protocol API secret',
                    type: 'password',
                    autoComplete: 'off',
                    value: apiSecret,
                    onChange: setApiSecret,
                    description: current.hasApiSecret ? 'Saved and sealed. Leave empty to keep it, or paste a new one.' : 'Kept sealed on the site and never shown again.',
                    ...(errors['apiSecret'] !== undefined && { errorMessage: errors['apiSecret'] }),
                  }),
                ),
                step(
                  'hook',
                  `2. A webhook in ${label}`,
                  current.provider === chosen ? steps.where : `Save first: the address appears here once ${label} is chosen.`,
                  current.provider === chosen && current.address !== undefined && h(TextField, { key: 'address', label: 'Webhook address', value: current.address, isReadOnly: true, description: `Events: ${steps.events}.` }),
                  h(Link, { key: 'open', href: steps.link, opensInNewTab: true, children: `Open ${label}` }),
                ),
                step(
                  'signing',
                  '3. The webhook\'s secret',
                  steps.secret,
                  h(TextField, {
                    key: 'field',
                    label: 'Webhook secret',
                    type: 'password',
                    autoComplete: 'off',
                    value: signingSecret,
                    onChange: setSigningSecret,
                    description: current.hasSigningSecret ? 'Saved and sealed. Leave empty to keep it, or paste a new one.' : 'Kept sealed on the site and never shown again.',
                    ...(errors['signingSecret'] !== undefined && { errorMessage: errors['signingSecret'] }),
                  }),
                ),
                step(
                  'visit',
                  '4. Credit each sale to its visit',
                  'Pages with buy buttons load the site\'s checkout script, which adds the visitor\'s Google Analytics ids to the checkout link, so Google knows which visit, ad and page led to the sale. Without it, sales are still counted, for nobody. A developer adds it once:',
                  h(Text, { key: 'code', size: 'sm', mono: true, children: '<script src="/cms-checkout.js" defer></script>' }),
                ),
                current.provider !== undefined &&
                  h(Stack, {
                    key: 'received',
                    gap: 2,
                    children: [
                      h(Text, { key: 'title', weight: 'semibold', children: 'Received' }),
                      h(Text, {
                        key: 'words',
                        size: 'sm',
                        children:
                          current.last === undefined
                            ? `No sale has come in from ${label} yet.`
                            : `${plural(current.count, 'sale or refund', 'sales and refunds')} sent to Google Analytics. The last, ${current.last.kind === 'paid' ? 'a sale' : 'a refund'} of ${money(current.last.value, current.last.currency)}, on ${new Date(current.last.at).toLocaleString()}.`,
                      }),
                      current.problem !== undefined &&
                        h(Inline, { key: 'problem', gap: 2, align: 'center', children: [h(Tag, { key: 'tag', tone: 'danger', children: 'Problem' }), h(Text, { key: 'words', size: 'sm', children: current.problem.message })] }),
                    ],
                  }),
              ],
            }),
        ],
      }),
    });
  }

  /** The screen's own part, with sales tracking under it for an owner, who may set it up with or without Google connected. */
  const withSales = (status: AnalyticsStatus, node: ReactNode): ReactNode => (status.canManage ? h(Stack, { gap: 8, children: [h(React.Fragment, { key: 'main' }, node), h(SalesCard, { key: 'sales' })] }) : node);

  /* --- The screen ------------------------------------------------------------------ */

  type Mode = 'report' | 'client' | 'sources';

  function AnalyticsScreen(): ReactNode {
    const [days, setDays] = React.useState('28');
    const [status, reloadStatus] = useLoaded<AnalyticsStatus>('/status');
    const [shown, setShown] = React.useState<AnalyticsStatus | null>(null);
    const [mode, setMode] = React.useState<Mode>('report');
    const [isFinishing, setFinishing] = React.useState(() => new URLSearchParams(location.search).has('state'));

    // Google sends the owner back here with a code, or with why not.
    React.useEffect(() => {
      const given = new URLSearchParams(location.search);
      const state = given.get('state');
      if (state === null) return;
      history.replaceState(history.state, '', location.pathname);
      const code = given.get('code') ?? '';
      if (code === '') {
        ui.toast({ title: 'Google was not connected', description: given.get('error') === 'access_denied' ? 'Google was not allowed. Press Connect Google to try again.' : 'Google did not say yes. Press Connect Google to try again.', tone: 'danger' });
        setFinishing(false);
        return;
      }
      client.post('/connect/finish', { state, code }).then(
        (answer) => {
          ui.toast({ title: 'Google is connected', description: 'Now choose what the reports show.', tone: 'success' });
          setShown(answer as AnalyticsStatus);
          setMode('sources');
          setFinishing(false);
        },
        (error: unknown) => {
          ui.toast({ title: 'Google was not connected', description: messageOf(error), tone: 'danger' });
          setFinishing(false);
          reloadStatus({});
        },
      );
      // Once, as the screen opens.
    }, []);

    const current = shown ?? (status.status === 'done' ? status.value : null);
    const isReady = current !== null && current.isConnected && (current.property !== undefined || current.site !== undefined);
    const [report, reloadReport] = useLoaded<AnalyticsReport>(isReady && mode === 'report' ? '/report' : null, { days });

    if (isFinishing) return h(Card, { title: 'Connecting Google', children: loading('Finishing the sign-in with Google', 2) });
    if (current === null) {
      return status.status === 'failed' ? failedPart('Analytics could not be read', status.message, () => reloadStatus({})) : h(Card, { children: loading('Loading analytics') });
    }
    const changed = (next: AnalyticsStatus | null, choose?: boolean) => {
      if (next) {
        setShown(next);
        setMode('report');
      } else setMode(choose === true ? 'sources' : 'client');
    };

    if (!current.canManage && !isReady) {
      return h(EmptyState, {
        title: current.problem !== undefined ? 'Google stopped sharing the reports' : 'Analytics is not connected yet',
        description: 'An owner of the site connects Google Analytics and Search Console on this screen. Then everyone here sees visitors and searches.',
      });
    }
    if (current.canManage && (mode === 'client' || !current.hasClient)) {
      return withSales(current, h(ClientForm, { status: current, onSaved: setShown, ...(current.hasClient && { onCancel: () => setMode('report') }) }));
    }
    if (current.canManage && !current.isConnected) {
      return withSales(current, h(Card, {
        title: current.problem !== undefined ? 'Connect Google again' : 'Connect Google',
        description: current.problem ?? 'The OAuth client is saved. Sign in with the Google account that can see your Analytics property and Search Console site, and allow both.',
        footer: h(Inline, {
          gap: 2,
          children: [
            h(Button, {
              key: 'connect',
              variant: 'brand',
              onPress: () =>
                client.post('/connect', { redirectUri: redirectAddress() }).then(
                  (answer) => location.assign((answer as { url: string }).url),
                  (error: unknown) => ui.toast({ title: 'Google was not connected', description: messageOf(error), tone: 'danger' }),
                ),
              children: 'Connect Google',
            }),
            h(Button, { key: 'client', variant: 'ghost', onPress: () => setMode('client'), children: 'Change the OAuth client' }),
          ],
        }),
      }));
    }
    if (current.canManage && (mode === 'sources' || !isReady)) {
      return h(SourcesForm, { status: current, onSaved: (next: AnalyticsStatus) => changed(next), ...(isReady && { onCancel: () => setMode('report') }) });
    }

    const range = Number(days);
    const value = report.status === 'done' ? report.value : null;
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
            value &&
              h(Inline, {
                key: 'when',
                gap: 2,
                align: 'center',
                children: [
                  h(Text, { key: 'at', size: 'sm', tone: 'muted', children: `${shortDay.format(dateOf(value.periods.now.start))} to ${shortDay.format(dateOf(value.periods.now.end))}, from Google at ${clock.format(new Date(value.at))}` }),
                  h(Button, { key: 'again', variant: 'ghost', size: 'sm', onPress: () => reloadReport({ fresh: '1' }), children: 'Refresh' }),
                ],
              }),
          ],
        }),
        report.status === 'loading' && h(Card, { key: 'loading', children: loading('Asking Google for the reports', 6) }),
        report.status === 'failed' && h(Card, { key: 'failed', children: failedPart('The reports could not be read', report.message, () => reloadReport({})) }),
        value &&
          value.traffic.status !== 'off' &&
          h(Stack, {
            key: 'traffic',
            as: 'section',
            gap: 4,
            children: [
              h(Heading, { key: 'heading', level: 2, children: 'Visitors' }),
              h(TrafficPart, { key: 'part', part: value.traffic, ...(value.traffic.status === 'done' && { report: value.traffic.report }), days: range, onRetry: () => reloadReport({ fresh: '1' }) }),
            ],
          }),
        value &&
          value.search.status !== 'off' &&
          h(Stack, {
            key: 'search',
            as: 'section',
            gap: 4,
            children: [h(Heading, { key: 'heading', level: 2, children: 'Google search' }), h(SearchPart, { key: 'part', part: value.search, days: range, onRetry: () => reloadReport({ fresh: '1' }) })],
          }),
        current.canManage && h(ConnectionCard, { key: 'connection', status: current, onChange: changed }),
        current.canManage && h(SalesCard, { key: 'sales' }),
      ],
    });
  }

  /* --- Home ---------------------------------------------------------------------- */

  function HomeCard(): ReactNode {
    const [status] = useLoaded<AnalyticsStatus>('/status');
    const current = status.status === 'done' ? status.value : null;
    const isReady = current !== null && current.isConnected && (current.property !== undefined || current.site !== undefined);
    const [report] = useLoaded<AnalyticsReport>(isReady ? '/report' : null, { days: '28' });
    if (current === null) return null;
    if (!isReady) {
      if (!current.canManage) return null;
      return h(Card, {
        title: 'Visitors and search',
        description: current.problem ?? 'Connect Google Analytics and Search Console to see who comes to the site and what they searched for, right here.',
        actions: h(Link, { href: links.screen(SCREEN), children: current.problem !== undefined ? 'Connect again' : 'Connect Google' }),
      });
    }
    const open = h(Link, { href: links.screen(SCREEN), children: 'Open analytics' });
    if (report.status === 'loading') return h(Card, { title: 'Visitors and search', actions: open, children: loading('Asking Google for the last 28 days', 4) });
    if (report.status === 'failed') return h(Card, { title: 'Visitors and search', description: report.message, actions: open });
    const { traffic, search } = report.value;
    const problem = traffic.status === 'failed' ? traffic.message : search.status === 'failed' ? search.message : undefined;
    const figures = [
      traffic.status === 'done' && h(Stat, { key: 'visitors', label: 'Visitors', value: whole.format(traffic.report.totals.visitors), change: changeOf(traffic.report.totals.visitors, traffic.report.before.visitors, 28) }),
      traffic.status === 'done' && h(Stat, { key: 'views', label: 'Page views', value: whole.format(traffic.report.totals.views), change: changeOf(traffic.report.totals.views, traffic.report.before.views, 28) }),
      search.status === 'done' && h(Stat, { key: 'clicks', label: 'Clicks from search', value: whole.format(search.report.totals.clicks), change: changeOf(search.report.totals.clicks, search.report.before.clicks, 28) }),
      search.status === 'done' && h(Stat, { key: 'shown', label: 'Shown in search', value: whole.format(search.report.totals.impressions), change: changeOf(search.report.totals.impressions, search.report.before.impressions, 28) }),
    ].filter(Boolean);
    const line = traffic.status === 'done' ? traffic.report.days.map((day) => ({ id: day.day, value: day.visitors, word: plural(day.visitors, 'visitor', 'visitors') })) : search.status === 'done' ? search.report.days.map((day) => ({ id: day.day, value: day.clicks, word: plural(day.clicks, 'click', 'clicks') })) : [];
    const before = traffic.status === 'done' ? traffic.report.daysBefore : search.status === 'done' ? search.report.daysBefore : [];
    return h(Card, {
      title: 'Visitors and search, last 28 days',
      description: problem ?? 'From Google Analytics and Search Console, beside the 28 days before.',
      actions: open,
      children: h(Stack, {
        gap: 5,
        children: [
          figures.length > 0 && h(Grid, { key: 'figures', columns: figures.length >= 4 ? 4 : figures.length === 3 ? 3 : 2, children: figures }),
          line.length > 0 &&
            h(TrendChart, {
              key: 'line',
              label: traffic.status === 'done' ? 'Visitors a day, last 28 days' : 'Clicks from search a day, last 28 days',
              points: line.map((day) => ({ id: day.id, label: shortDay.format(dateOf(day.id)), value: day.value, valueText: `${longDay.format(dateOf(day.id))}: ${day.word}` })),
              before,
              legend: { now: 'Last 28 days', before: 'The 28 days before' },
            }),
        ],
      }),
    });
  }

  /**
   * What the cards under it on Home are drawn from: the same last 28 days, asked once for all of
   * them. Nothing while Google is not connected, or the report is on its way or failed: the card
   * above says so, and these leave their place to the next.
   */
  function useHomeReport(): AnalyticsReport | null {
    const [status] = useLoaded<AnalyticsStatus>('/status');
    const current = status.status === 'done' ? status.value : null;
    const isReady = current !== null && current.isConnected && (current.property !== undefined || current.site !== undefined);
    const [report] = useLoaded<AnalyticsReport>(isReady ? '/report' : null, { days: '28' });
    return report.status === 'done' ? report.value : null;
  }
  const seeAll = () => h(Link, { href: links.screen(SCREEN), children: 'See all' });
  const HOME_ROWS = 5;

  function TopPagesCard(): ReactNode {
    const report = useHomeReport();
    return report?.traffic.status === 'done' ? pagesCard(report.traffic.report.pages, HOME_ROWS, seeAll()) : null;
  }
  function SourcesCard(): ReactNode {
    const report = useHomeReport();
    return report?.traffic.status === 'done' ? channelsCard(report.traffic.report, false, seeAll()) : null;
  }
  function TopSearchesCard(): ReactNode {
    const report = useHomeReport();
    return report?.search.status === 'done' ? h(SearchesCard, { rows: report.search.report.queries, limit: HOME_ROWS, action: seeAll() }) : null;
  }
  function CountriesCard(): ReactNode {
    const report = useHomeReport();
    return report?.traffic.status === 'done' ? countriesCard(report.traffic.report, HOME_ROWS, seeAll()) : null;
  }

  // A screen people open every day: beside Home in the sidebar, not under Plugins.
  register.screen({ id: SCREEN, label: 'Analytics', description: 'Visitors from Google Analytics and searches from Google Search Console.', place: 'main', icon: 'chart-line', Component: AnalyticsScreen });
  register.homeCard({ id: 'visitors', Component: HomeCard });
  register.homeCard({ id: 'top-pages', size: 'half', Component: TopPagesCard });
  register.homeCard({ id: 'sources', size: 'half', Component: SourcesCard });
  register.homeCard({ id: 'top-searches', size: 'half', Component: TopSearchesCard });
  register.homeCard({ id: 'countries', size: 'half', Component: CountriesCard });
}
