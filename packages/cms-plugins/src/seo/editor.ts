import type { PluginEditorApi } from '@velocity-astro/cms-admin';
import type { analyse as Analyse, SeoConfig, SeoOverrides, SeoProblem } from './analyse.js';
import type { EntrySearch, SeoSuggestion, SiteSearch } from './plugin.js';
import type { Opportunity, TipKind } from './search.js';

/** One entry with something to fix, as the server's review lists it. */
export interface SeoFinding {
  readonly id: string;
  readonly typeKey: string;
  readonly typeLabel: string;
  readonly name: string;
  readonly status: string;
  readonly problems: readonly SeoProblem[];
}

/**
 * The SEO plugin's part of the editor: a search preview beside every entry that has a page of its own, and a screen that
 * lists what needs attention across the site.
 *
 * This function is sent to the browser as text (see `plugin.ts`), so it must stand alone: it may
 * use nothing but its two arguments, and no helper from this file or any other.
 */
export function seoEditor({ React, ui, client, links, register }: PluginEditorApi, analyse: typeof Analyse): void {
  const h = React.createElement;
  const { Box, Button, Card, EmptyState, Grid, Inline, Link, Segmented, Skeleton, Stack, Stat, Switch, Table, Tabs, Tag, Text, TextArea, TextField, TrendChart } = ui;
  const WORDS: Readonly<Record<SeoProblem, string>> = {
    'no-title': 'No title',
    'long-title': 'Title too long',
    'no-description': 'No description',
    'long-description': 'Description too long',
  };
  const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
  const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
  const share = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
  const place = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const shortDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const longDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);
  const RANGES = [
    { id: '7', label: '7 days' },
    { id: '28', label: '28 days' },
    { id: '90', label: '90 days' },
  ];
  const TIPS: Readonly<Record<TipKind, { label: string; tone: 'warning' | 'info' | 'neutral' }>> = {
    'low-ctr': { label: 'Few clicks', tone: 'warning' },
    'missing-words': { label: 'Title', tone: 'info' },
    'almost-page-one': { label: 'Almost there', tone: 'info' },
    'losing-clicks': { label: 'Losing clicks', tone: 'warning' },
    'not-shown': { label: 'Not shown', tone: 'neutral' },
  };
  type Change = { direction: 'up' | 'down' | 'flat'; tone?: 'good' | 'bad' | 'neutral'; text: string };
  /** How a figure moved since the period before. A place in search is better when it is lower. */
  const changeOf = (now: number, before: number, days: number, lowerIsBetter = false): Change | undefined => {
    const period = `the ${days} days before`;
    if (now === before) return { direction: 'flat', text: `The same as ${period}` };
    if (before === 0) return lowerIsBetter ? undefined : { direction: 'up', tone: 'good', text: `Up from none in ${period}` };
    if (lowerIsBetter) {
      if (now === 0) return undefined;
      const climbed = before - now;
      if (Math.abs(climbed) < 0.05) return { direction: 'flat', text: `About the same as ${period}` };
      return climbed > 0 ? { direction: 'up', tone: 'good', text: `Up ${place.format(climbed)} places on ${period}` } : { direction: 'down', tone: 'bad', text: `Down ${place.format(-climbed)} places on ${period}` };
    }
    const moved = (now - before) / before;
    if (Math.abs(moved) < 0.005) return { direction: 'flat', text: `About the same as ${period}` };
    return moved > 0 ? { direction: 'up', tone: 'good', text: `Up ${share.format(moved)} on ${period}` } : { direction: 'down', tone: 'bad', text: `Down ${share.format(-moved)} on ${period}` };
  };
  /** A change in few words, for a narrow column: the period it is measured against is said once, below. */
  const withChange = (change: Change | undefined) => (change === undefined ? {} : { change: { ...change, text: change.text.replace(/ (on|in|as) the \d+ days before$/, '').replace(/^The same as$/, 'The same').replace(/^About the same as$/, 'About the same') } });

  /** The plugin's settings, asked for once and again whenever a panel or the screen is opened. */
  function useConfig(): SeoConfig | null {
    const [config, setConfig] = React.useState<SeoConfig | null>(null);
    React.useEffect(() => {
      let isCurrent = true;
      client.get('/config').then(
        (answer) => isCurrent && setConfig(answer as SeoConfig),
        () => undefined,
      );
      return () => {
        isCurrent = false;
      };
    }, []);
    return config;
  }

  type Written = { title: string; description: string; hidden: boolean };
  const EMPTY: Written = { title: '', description: '', hidden: false };
  const toWritten = (answer: unknown): Written => {
    const given = (typeof answer === 'object' && answer !== null ? answer : {}) as SeoOverrides;
    return { title: given.title ?? '', description: given.description ?? '', hidden: given.hidden === true };
  };

  const SearchPreview: Parameters<typeof register.entryPanel>[0]['Component'] = ({ type, entry, data }) => {
    const config = useConfig();
    const entryId = entry?.id ?? null;
    // What is saved for this entry, and what is typed over it and not saved yet.
    const [saved, setSaved] = React.useState<Written | null>(entryId === null ? EMPTY : null);
    const [typed, setTyped] = React.useState<Written>(EMPTY);
    const [isSaving, setSaving] = React.useState(false);
    // A title and description an agent suggested, for the person to use or put away.
    const [suggestion, setSuggestion] = React.useState<SeoSuggestion | null>(null);
    React.useEffect(() => {
      if (entryId === null) return undefined;
      let isCurrent = true;
      client.get(`/entries/${encodeURIComponent(entryId)}/suggestion`).then(
        (answer) => isCurrent && setSuggestion((answer as { suggestion: SeoSuggestion | null }).suggestion),
        () => undefined,
      );
      return () => {
        isCurrent = false;
      };
    }, [entryId]);
    const putAway = (used: boolean) => {
      if (entryId === null) return;
      client.delete(`/entries/${encodeURIComponent(entryId)}/suggestion`).then(
        () => {
          setSuggestion(null);
          if (!used) ui.toast({ title: 'Suggestion put away', tone: 'success' });
        },
        (error: unknown) => ui.toast({ title: 'The suggestion was not put away', description: messageOf(error), tone: 'danger' }),
      );
    };
    const useSuggestion = (offered: SeoSuggestion) => {
      setTyped((current) => ({ ...current, ...(offered.title !== undefined && { title: offered.title }), ...(offered.description !== undefined && { description: offered.description }) }));
      putAway(true);
      ui.toast({ title: 'Suggestion added below', description: 'Read it over, then press Save for search.', tone: 'success' });
    };
    React.useEffect(() => {
      if (entryId === null) return undefined;
      let isCurrent = true;
      client.get(`/entries/${encodeURIComponent(entryId)}`).then(
        (answer) => {
          if (!isCurrent) return;
          setSaved(toWritten(answer));
          setTyped(toWritten(answer));
        },
        // The preview still works from the entry's own fields.
        () => isCurrent && setSaved(EMPTY),
      );
      return () => {
        isCurrent = false;
      };
    }, [entryId]);

    if (config === null || saved === null) return h(Stack, { gap: 2, children: [h(Skeleton, { key: 'a', width: '1/3' }), h(Skeleton, { key: 'b', width: '1/4' })] });
    const found = analyse(type, data, config, typed);
    const has = (problem: SeoProblem) => found.problems.includes(problem);
    const hasChanges = typed.title !== saved.title || typed.description !== saved.description || typed.hidden !== saved.hidden;
    const save = () => {
      if (entryId === null) return;
      setSaving(true);
      client
        .put(`/entries/${encodeURIComponent(entryId)}`, { title: typed.title, description: typed.description, hidden: typed.hidden })
        .then(
          (answer) => {
            setSaved(toWritten(answer));
            setTyped(toWritten(answer));
            ui.toast({ title: 'Saved for search engines', description: 'The page on the site shows it now.', tone: 'success' });
          },
          (error: unknown) => ui.toast({ title: 'This was not saved', description: messageOf(error), tone: 'danger' }),
        )
        .finally(() => setSaving(false));
    };

    return h(Stack, {
      gap: 4,
      children: [
        suggestion !== null &&
          h(Box, {
            key: 'suggestion',
            surface: 'subtle',
            border: true,
            radius: 'md',
            padding: 3,
            children: h(Stack, {
              gap: 2,
              children: [
                h(Inline, { key: 'top', gap: 2, children: [h(Tag, { key: 'tag', tone: 'info', children: 'Suggested by an agent' })] }),
                suggestion.title !== undefined && h(Text, { key: 'title', weight: 'semibold', children: suggestion.title }),
                suggestion.description !== undefined && h(Text, { key: 'description', size: 'sm', children: suggestion.description }),
                suggestion.reason !== undefined && h(Text, { key: 'reason', size: 'sm', tone: 'muted', children: suggestion.reason }),
                h(Inline, {
                  key: 'actions',
                  gap: 2,
                  children: [
                    h(Button, { key: 'use', variant: 'secondary', size: 'sm', onPress: () => useSuggestion(suggestion), children: 'Use it' }),
                    h(Button, { key: 'away', variant: 'ghost', size: 'sm', onPress: () => putAway(false), children: 'Put away' }),
                  ],
                }),
              ],
            }),
          }),
        h(Stack, {
          key: 'preview',
          gap: 1,
          children: [
            h(Text, { key: 'title', weight: 'semibold', children: found.title === '' ? 'No title yet' : found.title }),
            h(Text, {
              key: 'description',
              size: 'sm',
              tone: 'muted',
              children: found.description !== '' ? found.description : 'No description yet. Search engines will choose text from the page.',
            }),
          ],
        }),
        h(Inline, {
          key: 'counts',
          gap: 2,
          children: [
            h(Tag, { key: 'title', tone: has('no-title') || has('long-title') ? 'warning' : 'success', children: `Title ${found.title.length} of ${config.maxTitle}` }),
            h(Tag, {
              key: 'description',
              tone: has('no-description') || has('long-description') ? 'warning' : found.description === '' ? 'neutral' : 'success',
              children: `Description ${found.description.length} of ${config.maxDescription}`,
            }),
            typed.hidden && h(Tag, { key: 'hidden', tone: 'warning', children: 'Hidden from search' }),
          ],
        }),
        entryId === null
          ? h(Text, { key: 'later', size: 'sm', tone: 'muted', children: 'Save the entry, then you can write a title and description just for search engines.' })
          : h(Stack, {
              key: 'written',
              gap: 3,
              children: [
                h(TextField, {
                  key: 'title',
                  label: 'Search title',
                  description: found.ownTitle === '' ? 'Shown in search results.' : `Leave empty to use "${found.ownTitle}".`,
                  value: typed.title,
                  onChange: (title: string) => setTyped((current) => ({ ...current, title })),
                }),
                h(TextArea, {
                  key: 'description',
                  label: 'Search description',
                  description: found.ownDescription === '' ? 'One or two sentences shown under the title.' : 'Leave empty to use the entry\'s own description.',
                  value: typed.description,
                  onChange: (description: string) => setTyped((current) => ({ ...current, description })),
                }),
                h(Switch, { key: 'hidden', label: 'Hide this page from search engines', isSelected: typed.hidden, onChange: (hidden: boolean) => setTyped((current) => ({ ...current, hidden })) }),
                h(Inline, {
                  key: 'save',
                  gap: 3,
                  children: [
                    h(Button, { key: 'button', variant: 'secondary', size: 'sm', isDisabled: !hasChanges || isSaving, isPending: isSaving, onPress: save, children: 'Save for search' }),
                    h(Text, { key: 'note', size: 'sm', tone: 'muted', children: 'Shows on the site at once.' }),
                  ],
                }),
              ],
            }),
      ],
    });
  };

  /* --- Google Search ------------------------------------------------------------------ */

  /** Asks the server again whenever `path` changes, and says how it went. */
  function useAnswer<T>(path: string | null, days: string): { state: { status: 'loading' } | { status: 'failed'; message: string } | { status: 'done'; answer: T }; again: () => void } {
    const [state, setState] = React.useState<{ status: 'loading' } | { status: 'failed'; message: string } | { status: 'done'; answer: T }>({ status: 'loading' });
    const [round, setRound] = React.useState(0);
    React.useEffect(() => {
      if (path === null) return undefined;
      let isCurrent = true;
      setState({ status: 'loading' });
      client.get(path, { days }).then(
        (answer) => isCurrent && setState({ status: 'done', answer: answer as T }),
        (error: unknown) => isCurrent && setState({ status: 'failed', message: messageOf(error) }),
      );
      return () => {
        isCurrent = false;
      };
    }, [path, days, round]);
    return { state, again: () => setRound((count) => count + 1) };
  }

  function TipList({ tips }: { tips: EntrySearch extends infer T ? (T extends { status: 'done'; tips: infer L } ? L : never) : never }) {
    return h(Stack, {
      gap: 2,
      children: tips.map((tip) =>
        h(Box, {
          key: tip.kind,
          surface: 'subtle',
          radius: 'md',
          padding: 3,
          children: h(Stack, { gap: 1, children: [h(Inline, { key: 'tag', children: h(Tag, { tone: TIPS[tip.kind].tone, children: TIPS[tip.kind].label }) }), h(Text, { key: 'text', size: 'sm', children: tip.text })] }),
        }),
      ),
    });
  }

  const SearchPanel: Parameters<typeof register.entryPanel>[0]['Component'] = ({ entry }) => {
    const [days, setDays] = React.useState('28');
    const entryId = entry?.id ?? null;
    const { state, again } = useAnswer<EntrySearch>(entryId === null ? null : `/entries/${encodeURIComponent(entryId)}/search`, days);
    if (entryId === null) return h(Text, { size: 'sm', tone: 'muted', children: 'Save and publish the entry, then see how its page does in Google Search.' });
    if (state.status === 'loading') return h(Stack, { gap: 3, children: [h(Skeleton, { key: 'a', width: '1/3' }), h(Skeleton, { key: 'b', width: '3/4' }), h(Skeleton, { key: 'c', width: '1/2' })] });
    if (state.status === 'failed') {
      return h(EmptyState, { level: 3, title: 'Search figures could not be read', description: state.message, action: h(Button, { variant: 'secondary', size: 'sm', onPress: again, children: 'Try again' }) });
    }
    const found = state.answer;
    if (found.status === 'off') return h(EmptyState, { level: 3, title: 'Connect Google to see search figures', description: found.message });
    if (found.status === 'no-page') return h(Text, { size: 'sm', tone: 'muted', children: 'This entry has no page of its own yet, so Google has nothing to show. Give it a slug and publish it.' });
    const range = Number(found.days);
    return h(Stack, {
      gap: 4,
      children: [
        h(Segmented, { key: 'range', label: 'Period', selected: days, onChange: setDays, options: RANGES }),
        h(Grid, {
          key: 'stats',
          columns: 2,
          children: [
            h(Stat, { key: 'clicks', label: 'Clicks', value: whole.format(found.totals.clicks), ...withChange(changeOf(found.totals.clicks, found.before.clicks, range)) }),
            h(Stat, { key: 'shown', label: 'Shown', value: whole.format(found.totals.impressions), ...withChange(changeOf(found.totals.impressions, found.before.impressions, range)) }),
            h(Stat, { key: 'ctr', label: 'Click-through', value: found.totals.impressions > 0 ? share.format(found.totals.ctr) : '–' }),
            h(Stat, { key: 'place', label: 'Average place', value: found.totals.position > 0 ? place.format(found.totals.position) : '–', ...withChange(changeOf(found.totals.position, found.before.position, range, true)) }),
          ],
        }),
        found.daily.length > 0 &&
          found.totals.clicks + found.totals.impressions > 0 &&
          h(TrendChart, {
            key: 'chart',
            label: `Times shown in Google a day, last ${range} days`,
            points: found.daily.map((day) => ({ id: day.day, label: shortDay.format(dateOf(day.day)), value: day.impressions, valueText: `${longDay.format(dateOf(day.day))}: ${whole.format(day.clicks)} clicks, shown ${whole.format(day.impressions)} times` })),
          }),
        found.tips.length > 0 && h(TipList, { key: 'tips', tips: found.tips }),
        found.queries.length > 0 &&
          h(Stack, {
            key: 'queries',
            gap: 2,
            children: [
              h(Text, { key: 'heading', weight: 'semibold', size: 'sm', children: 'Found by searching' }),
              ...found.queries.slice(0, 10).map((query) =>
                h(Inline, {
                  key: query.key,
                  justify: 'between',
                  gap: 3,
                  children: [
                    h(Text, { key: 'search', size: 'sm', children: query.key }),
                    h(Text, { key: 'figures', size: 'sm', tone: 'muted', children: `${whole.format(query.clicks)} clicks · place ${place.format(query.position)}` }),
                  ],
                }),
              ),
            ],
          }),
        h(Text, { key: 'note', size: 'sm', tone: 'muted', children: `Changes are against the ${range} days before. From Google Search Console, ${shortDay.format(dateOf(found.periods.now.start))} to ${shortDay.format(dateOf(found.periods.now.end))}. Google counts the last two days late.` }),
      ],
    });
  };

  function OpportunityTable({ label, items }: { label: string; items: readonly Opportunity[] }) {
    return h(Table, {
      label,
      frame: 'none',
      columns: [
        { id: 'page', label: 'Page' },
        { id: 'why', label: 'Why' },
        { id: 'clicks', label: 'Clicks', align: 'end', isSecondary: true },
        { id: 'shown', label: 'Shown', align: 'end', isSecondary: true },
      ],
      rows: items.map((item) => ({
        id: item.path,
        cells: {
          page: item.entry ? h(Link, { href: links.entry(item.entry.typeKey, item.entry.id), children: item.entry.name }) : h(Text, { size: 'sm', children: item.path }),
          why: h(Text, { size: 'sm', tone: 'muted', children: item.why }),
          clicks: h(Text, { size: 'sm', children: whole.format(item.clicks) }),
          shown: h(Text, { size: 'sm', children: whole.format(item.impressions) }),
        },
      })),
    });
  }

  function OpportunitiesView() {
    const [days, setDays] = React.useState('28');
    const { state, again } = useAnswer<SiteSearch>('/search', days);
    const top = h(Inline, {
      key: 'top',
      justify: 'between',
      align: 'center',
      gap: 3,
      wrap: true,
      children: [h(Segmented, { key: 'range', label: 'Period', selected: days, onChange: setDays, options: RANGES }), h(Button, { key: 'again', variant: 'secondary', size: 'sm', onPress: again, children: 'Check again' })],
    });
    if (state.status === 'loading') return h(Stack, { gap: 4, children: [top, h(Card, { key: 'wait', children: h(Stack, { gap: 5, children: [0, 1, 2].map((row) => h(Skeleton, { key: row, width: row === 1 ? '1/4' : '1/3' })) }) })] });
    if (state.status === 'failed') return h(EmptyState, { title: 'Search figures could not be read', description: state.message, action: h(Button, { variant: 'secondary', onPress: again, children: 'Try again' }) });
    const found = state.answer;
    if (found.status === 'off') return h(EmptyState, { title: 'Connect Google to find opportunities', description: found.message });
    const section = (key: string, title: string, description: string, items: readonly Opportunity[], none: string) =>
      h(Card, {
        key,
        title,
        description,
        isFlush: items.length > 0,
        children: items.length > 0 ? h(OpportunityTable, { label: title, items }) : h(Text, { size: 'sm', tone: 'muted', children: none }),
      });
    return h(Stack, {
      gap: 4,
      children: [
        top,
        h(Text, { key: 'count', tone: 'muted', children: `${whole.format(found.pages)} pages shown in Google from ${shortDay.format(dateOf(found.periods.now.start))} to ${shortDay.format(dateOf(found.periods.now.end))}. Open a page to see the searches it is found by.` }),
        section('low', 'Shown often, clicked rarely', 'People see these in results and pass them by. A clearer search title and description earns more clicks. Agents can suggest one, which you then use or not.', found.lowCtr, 'No page is clicked much less than its place would suggest.'),
        section('almost', 'Almost on page one', 'At places 5 to 15. A fuller page and a few links to it from your other pages could move it up, where most clicks are.', found.almostPageOne, 'No page sits just below the top results.'),
        section('losing', 'Losing clicks', `Fewer clicks than the ${found.days} days before.`, found.losingClicks, 'No page lost many clicks.'),
        h(Card, {
          key: 'missing',
          title: 'Searches with no page',
          description: 'Google shows the site for these, far down, and no page answers them. Each is an idea for a new page or post.',
          isFlush: found.missingPages.length > 0,
          children:
            found.missingPages.length > 0
              ? h(Table, {
                  label: 'Searches with no page',
                  frame: 'none',
                  columns: [
                    { id: 'search', label: 'Search' },
                    { id: 'shown', label: 'Shown', align: 'end' },
                    { id: 'place', label: 'Place', align: 'end', isSecondary: true },
                  ],
                  rows: found.missingPages.map((item) => ({
                    id: item.search,
                    cells: {
                      search: h(Text, { size: 'sm', children: item.search }),
                      shown: h(Text, { size: 'sm', children: whole.format(item.impressions) }),
                      place: h(Text, { size: 'sm', children: place.format(item.position) }),
                    },
                  })),
                })
              : h(Text, { size: 'sm', tone: 'muted', children: 'Every search the site shows up for has a page about it.' }),
        }),
      ],
    });
  }

  type Review = { status: 'loading' } | { status: 'failed'; message: string } | { status: 'done'; items: readonly SeoFinding[]; checked: number };

  function ReviewScreen() {
    const [state, setState] = React.useState<Review>({ status: 'loading' });
    const load = React.useCallback(() => {
      setState({ status: 'loading' });
      client.get('/review').then(
        (answer) => setState({ status: 'done', ...(answer as { items: readonly SeoFinding[]; checked: number }) }),
        (error: unknown) => setState({ status: 'failed', message: messageOf(error) }),
      );
    }, []);
    React.useEffect(load, [load]);

    if (state.status === 'loading') {
      return h(Card, { children: h(Stack, { gap: 5, children: [0, 1, 2].map((row) => h(Skeleton, { key: row, width: row === 1 ? '1/4' : '1/3' })) }) });
    }
    if (state.status === 'failed') {
      return h(EmptyState, { title: 'The review could not be read', description: state.message, action: h(Button, { variant: 'secondary', onPress: load, children: 'Try again' }) });
    }
    if (state.items.length === 0) {
      return h(EmptyState, { title: 'Nothing to fix', description: `All ${state.checked} entries have a title and a description that fit.` });
    }
    return h(Stack, {
      gap: 4,
      children: [
        h(Inline, {
          key: 'top',
          justify: 'between',
          children: [
            h(Text, { key: 'count', tone: 'muted', children: `${state.items.length} of ${state.checked} entries need attention.` }),
            h(Button, { key: 'again', variant: 'secondary', size: 'sm', onPress: load, children: 'Check again' }),
          ],
        }),
        h(Table, {
          key: 'table',
          label: 'Entries that need attention',
          columns: [
            { id: 'name', label: 'Entry' },
            { id: 'type', label: 'Type' },
            { id: 'problems', label: 'To fix' },
          ],
          rows: state.items.map((item) => ({
            id: item.id,
            cells: {
              name: h(Link, { href: links.entry(item.typeKey, item.id), children: item.name }),
              type: h(Text, { size: 'sm', tone: 'muted', children: item.typeLabel }),
              problems: h(Inline, { gap: 2, children: item.problems.map((problem) => h(Tag, { key: problem, tone: 'warning', children: WORDS[problem] })) }),
            },
          })),
        }),
      ],
    });
  }

  function SeoScreen() {
    return h(Tabs, {
      label: 'SEO',
      tabs: [
        { id: 'search', label: 'Google Search', content: h(OpportunitiesView) },
        { id: 'review', label: 'Titles and descriptions', content: h(ReviewScreen) },
      ],
    });
  }

  register.entryPanel({ id: 'preview', title: 'Search preview', pagesOnly: true, Component: SearchPreview });
  register.entryPanel({ id: 'search', title: 'Google Search', pagesOnly: true, Component: SearchPanel });
  register.screen({ id: 'review', label: 'SEO', description: 'How pages do in Google Search, what is worth working on, and the titles and descriptions search engines show.', place: 'main', icon: 'trending-up', Component: SeoScreen });
}
