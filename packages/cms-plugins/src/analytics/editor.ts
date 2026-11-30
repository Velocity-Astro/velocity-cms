import type { PluginEditorApi } from '@velocity-astro/cms-admin';
import type { AnalyticsReport, AnalyticsStatus, ReportPart } from './plugin.js';
import type { AnalyticsProperty, SearchConsoleSite } from './google.js';
import type { Ranked, SearchReport, SearchRow, TrafficReport } from './reports.js';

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
  const { BarChart, Button, Card, ConfirmDialog, EmptyState, Grid, Heading, Inline, Link, Segmented, Select, Skeleton, SkeletonGroup, Stack, Stat, Table, Tag, Text, TextField, TrendChart } = ui;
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

  type Change = { direction: 'up' | 'down' | 'flat'; tone?: 'good' | 'bad' | 'neutral'; text: string };
  /** How a figure moved since the period before. More is good news, unless it is a place in search. */
  const changeOf = (now: number, before: number, days: number): Change => {
    const period = `the ${days} days before`;
    if (now === before) return { direction: 'flat', text: `The same as ${period}` };
    if (before === 0) return { direction: 'up', tone: 'good', text: `Up from none in ${period}` };
    const moved = (now - before) / before;
    if (Math.abs(moved) < 0.005) return { direction: 'flat', text: `About the same as ${period}` };
    return moved > 0
      ? { direction: 'up', tone: 'good', text: `Up ${share.format(moved)} on ${period}` }
      : { direction: 'down', tone: 'bad', text: `Down ${share.format(-moved)} on ${period}` };
  };
  const placeChangeOf = (now: number, before: number, days: number): Change | undefined => {
    if (now === 0 || before === 0) return undefined;
    const climbed = before - now;
    if (Math.abs(climbed) < 0.05) return { direction: 'flat', text: `The same place as the ${days} days before` };
    return climbed > 0
      ? { direction: 'up', tone: 'good', text: `${place.format(climbed)} places higher than the ${days} days before` }
      : { direction: 'down', tone: 'bad', text: `${place.format(-climbed)} places lower than the ${days} days before` };
  };

  /* --- Asking the server ----------------------------------------------------- */

  type Loaded<T> = { status: 'loading' } | { status: 'failed'; message: string } | { status: 'done'; value: T };

  function useLoaded<T>(path: string | null, query?: Record<string, string>): [Loaded<T>, (again?: Record<string, string>) => void] {
    const [state, setState] = React.useState<Loaded<T>>({ status: 'loading' });
    const key = path === null ? null : `${path}?${new URLSearchParams(query).toString()}`;
    const load = React.useCallback(
      (again?: Record<string, string>) => {
        if (path === null) return undefined;
        let isCurrent = true;
        setState((current) => (current.status === 'done' && again === undefined ? current : { status: 'loading' }));
        client.get(path, { ...query, ...again }).then(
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

  function TrafficPart({ report, days, onRetry, part }: { report?: TrafficReport; days: number; onRetry: () => void; part: ReportPart<TrafficReport> }): ReactNode {
    if (part.status === 'off') return null;
    if (part.status === 'failed' || report === undefined) return failedPart('Google Analytics could not be read', part.status === 'failed' ? part.message : '', onRetry);
    const { totals, before } = report;
    const channels = report.channels.map((one: Ranked) => ({ id: one.name, label: one.name, value: one.value, valueText: whole.format(one.value) }));
    const sources = report.sources.map((one: Ranked) => ({ id: one.name, label: one.name, value: one.value, valueText: whole.format(one.value) }));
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
        h(Grid, {
          key: 'lists',
          columns: 2,
          children: [
            h(Card, {
              key: 'pages',
              title: 'Top pages',
              description: 'The pages visitors saw most.',
              isFlush: report.pages.length > 0,
              children:
                report.pages.length === 0
                  ? h(Text, { size: 'sm', tone: 'muted', children: 'No page was seen in this period.' })
                  : h(Table, {
                      label: 'Top pages',
                      frame: 'none',
                      columns: [
                        { id: 'page', label: 'Page' },
                        { id: 'views', label: 'Views', align: 'end' },
                        { id: 'visitors', label: 'Visitors', align: 'end', isSecondary: true },
                      ],
                      rows: report.pages.map((page) => ({
                        id: page.path,
                        cells: {
                          page: h(Text, { size: 'sm', truncate: true, mono: true, children: page.path }),
                          views: h(Text, { size: 'sm', weight: 'semibold', children: whole.format(page.views) }),
                          visitors: h(Text, { size: 'sm', tone: 'muted', children: whole.format(page.visitors) }),
                        },
                      })),
                    }),
            }),
            h(Card, {
              key: 'sources',
              title: 'Where visitors come from',
              description: 'Visits by kind of source, then by the site or service that sent them.',
              children:
                channels.length === 0
                  ? h(Text, { size: 'sm', tone: 'muted', children: 'Nobody came in this period.' })
                  : h(Stack, {
                      gap: 5,
                      children: [
                        h(BarChart, { key: 'channels', label: 'Visits by kind of source', layout: 'rows', bars: channels }),
                        sources.length > 0 && h(Heading, { key: 'heading', level: 3, children: 'Sources' }),
                        sources.length > 0 && h(BarChart, { key: 'sources', label: 'Visits by source', layout: 'rows', bars: sources }),
                      ],
                    }),
            }),
          ],
        }),
      ],
    });
  }

  const searchTable = (label: string, rows: readonly SearchRow[], first: string, asPath: boolean) =>
    h(Table, {
      label,
      frame: 'none',
      columns: [
        { id: 'key', label: first },
        { id: 'clicks', label: 'Clicks', align: 'end' },
        { id: 'impressions', label: 'Shown', align: 'end', isSecondary: true },
        { id: 'ctr', label: 'CTR', align: 'end', isSecondary: true },
        { id: 'position', label: 'Position', align: 'end' },
      ],
      rows: rows.map((row, index) => ({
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
            tone: 'neutral',
            points: report.days.map((day) => ({ id: day.day, label: shortDay.format(dateOf(day.day)), value: day.clicks, valueText: `${longDay.format(dateOf(day.day))}: ${plural(day.clicks, 'click', 'clicks')}, shown ${whole.format(day.impressions)} times` })),
            before: report.daysBefore,
            legend: { now: `Last ${days} days`, before: `The ${days} days before` },
          }),
        }),
        h(Grid, {
          key: 'lists',
          columns: 2,
          children: [
            h(Card, {
              key: 'queries',
              title: 'Top searches',
              description: 'What people searched for when they clicked through.',
              isFlush: report.queries.length > 0,
              children: report.queries.length === 0 ? h(Text, { size: 'sm', tone: 'muted', children: 'No searches yet in this period.' }) : searchTable('Top searches', report.queries, 'Search', false),
            }),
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
      return h(ClientForm, { status: current, onSaved: setShown, ...(current.hasClient && { onCancel: () => setMode('report') }) });
    }
    if (current.canManage && !current.isConnected) {
      return h(Card, {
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
      });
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
              // Home spends its one orange on the greeting.
              tone: 'neutral',
              label: traffic.status === 'done' ? 'Visitors a day, last 28 days' : 'Clicks from search a day, last 28 days',
              points: line.map((day) => ({ id: day.id, label: shortDay.format(dateOf(day.id)), value: day.value, valueText: `${longDay.format(dateOf(day.id))}: ${day.word}` })),
              before,
              legend: { now: 'Last 28 days', before: 'The 28 days before' },
            }),
        ],
      }),
    });
  }

  register.screen({ id: SCREEN, label: 'Analytics', description: 'Visitors from Google Analytics and searches from Google Search Console.', Component: AnalyticsScreen });
  register.homeCard({ id: 'visitors', Component: HomeCard });
}
