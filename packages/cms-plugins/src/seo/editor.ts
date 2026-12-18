import type { PluginEditorApi } from '@velocity-astro/cms-admin';
import type { analyse as Analyse, SeoConfig, SeoOverrides, SeoProblem } from './analyse.js';
import type { HealthKey } from './health.js';
import type { SeoAction } from './overview.js';
import type { EntrySearch, Overview, PageRow, SeoSuggestion, SiteSearch, SuggestedBy, WritingWhat } from './plugin.js';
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
  const { Box, Button, Card, Checkbox, Dialog, EmptyState, Grid, Inline, Link, Meter, ScatterChart, SearchField, Segmented, Select, Skeleton, Stack, Stat, Switch, Table, Tabs, Tag, Text, TextArea, TextField, TrendChart } = ui;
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

  type Written = { title: string; description: string; hidden: boolean; imageAlt: string };
  const EMPTY: Written = { title: '', description: '', hidden: false, imageAlt: '' };
  const toWritten = (answer: unknown): Written => {
    const given = (typeof answer === 'object' && answer !== null ? answer : {}) as SeoOverrides;
    return { title: given.title ?? '', description: given.description ?? '', hidden: given.hidden === true, imageAlt: given.imageAlt ?? '' };
  };
  /** Whether the server said what it answered waits for the page to be published. */
  const waitsIn = (answer: unknown) => typeof answer === 'object' && answer !== null && (answer as { waits?: unknown }).waits === true;
  /** Who wrote a suggestion, as a person reads it. */
  const BY: Readonly<Record<SuggestedBy, string>> = { rules: 'Shortened, not reworded', agent: 'Suggested by your agent', anthropic: 'Written by Claude', openai: 'Written by ChatGPT' };

  const SearchPreview: Parameters<typeof register.entryPanel>[0]['Component'] = ({ type, entry, data, onState }) => {
    const config = useConfig();
    // An editor that saves a panel with the page is told what waits here, and the page's Save
    // button saves it; an older one has none, and the panel keeps a button of its own.
    const savesWithPage = onState !== undefined;
    const entryId = entry?.id ?? null;
    // What is saved for this entry, and what is typed over it and not saved yet.
    const [saved, setSaved] = React.useState<Written | null>(entryId === null ? EMPTY : null);
    const [typed, setTyped] = React.useState<Written>(EMPTY);
    const [isSaving, setSaving] = React.useState(false);
    // Whether what is saved here waits for the page to be published: it goes on the site with it.
    const [isHeld, setHeld] = React.useState(false);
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
      ui.toast({ title: 'Suggestion added below', description: savesWithPage ? 'Read it over, then save the page.' : 'Read it over, then press Save with draft.', tone: 'success' });
    };
    // Read again when the page is published, since what waited with its draft is on the site now.
    const publishedAt = entry?.published?.at ?? null;
    React.useEffect(() => {
      if (entryId === null) return undefined;
      let isCurrent = true;
      client.get(`/entries/${encodeURIComponent(entryId)}`).then(
        (answer) => {
          if (!isCurrent) return;
          setSaved(toWritten(answer));
          setTyped(toWritten(answer));
          setHeld(waitsIn(answer));
        },
        // The preview still works from the entry's own fields.
        () => isCurrent && setSaved(EMPTY),
      );
      return () => {
        isCurrent = false;
      };
    }, [entryId, publishedAt]);

    const hasChanges = saved !== null && (typed.title !== saved.title || typed.description !== saved.description || typed.hidden !== saved.hidden || typed.imageAlt !== saved.imageAlt);
    const write = (): Promise<void> => {
      if (entryId === null) return Promise.resolve();
      return client.put(`/entries/${encodeURIComponent(entryId)}`, { title: typed.title, description: typed.description, hidden: typed.hidden, imageAlt: typed.imageAlt }).then((answer) => {
        setSaved(toWritten(answer));
        setTyped(toWritten(answer));
        setHeld(waitsIn(answer));
      });
    };
    const latest = React.useRef(write);
    latest.current = write;
    const saveWithPage = React.useCallback(() => latest.current(), []);
    const found = config === null || saved === null ? null : analyse(type, data, config, typed);
    // Too long is said on the tab, so it is not missed while the page's content is in view.
    const tooLong = found === null ? 0 : found.problems.filter((problem) => problem === 'long-title' || problem === 'long-description').length;
    const waits = hasChanges && entryId !== null;
    React.useEffect(() => {
      onState?.({ ...(waits && { save: saveWithPage }), problems: tooLong });
    }, [onState, waits, tooLong, saveWithPage]);
    React.useEffect(() => () => onState?.({}), [onState]);

    if (config === null || saved === null || found === null) return h(Stack, { gap: 2, children: [h(Skeleton, { key: 'a', width: '1/3' }), h(Skeleton, { key: 'b', width: '1/4' })] });
    const has = (problem: SeoProblem) => found.problems.includes(problem);
    const save = () => {
      setSaving(true);
      write()
        .then(
          () => ui.toast({ title: 'Saved with the draft', description: 'It goes on the site when the page is published.', tone: 'success' }),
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
                h(Inline, { key: 'top', gap: 2, children: [h(Tag, { key: 'tag', tone: 'info', children: BY[suggestion.by ?? 'agent'] })] }),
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
            isHeld && !hasChanges && h(Tag, { key: 'waits', tone: 'info', children: 'Goes live when you publish' }),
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
                h(TextField, {
                  key: 'imageAlt',
                  label: 'What the share image shows',
                  description: 'A few words for people who cannot see the picture where the page is shared.',
                  value: typed.imageAlt,
                  onChange: (imageAlt: string) => setTyped((current) => ({ ...current, imageAlt })),
                }),
                h(Switch, { key: 'hidden', label: 'Hide this page from search engines', isSelected: typed.hidden, onChange: (hidden: boolean) => setTyped((current) => ({ ...current, hidden })) }),
                savesWithPage
                  ? h(Text, { key: 'save', size: 'sm', tone: 'muted', children: 'Saved with the page\'s draft, and shown on the site when the page is published.' })
                  : h(Inline, {
                      key: 'save',
                      gap: 3,
                      children: [
                        h(Button, { key: 'button', variant: 'secondary', size: 'sm', isDisabled: !hasChanges || isSaving, isPending: isSaving, onPress: save, children: 'Save with draft' }),
                        h(Text, { key: 'note', size: 'sm', tone: 'muted', children: 'Shows on the site when the page is published.' }),
                      ],
                    }),
              ],
            }),
      ],
    });
  };

  /* --- Google Search ------------------------------------------------------------------ */

  /** Asks the server again whenever `path` changes, and says how it went. */
  function useAnswer<T>(path: string | null, days: string, version = 0): { state: { status: 'loading' } | { status: 'failed'; message: string } | { status: 'done'; answer: T }; again: () => void } {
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
    }, [path, days, round, version]);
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

  /* --- Suggestions: asked for, reviewed and used ------------------------------------- */

  type Writer = Overview['writer'];
  /** The words of a button that writes suggestions, so a person knows who will write them. */
  const writeLabel = (writer: Writer, what: string) => (writer === 'agent' ? `Ask your agent to ${what}` : `${what.charAt(0).toUpperCase()}${what.slice(1)} with ${writer === 'anthropic' ? 'Claude' : 'ChatGPT'}`);
  /** How many entries one request to write names: the server takes 24. */
  const AT_ONCE = 24;

  /** Asks for suggestions for many entries, a few at a time, and says how it went. Answers whether any are ready to review. */
  const askToWrite = async (ids: readonly string[], what: WritingWhat | 'fix'): Promise<boolean> => {
    const sum = { written: 0, shortened: 0, asked: 0, by: 'agent' as string };
    try {
      for (let at = 0; at < ids.length; at += AT_ONCE) {
        const answer = (await client.post('/suggest', { ids: ids.slice(at, at + AT_ONCE), ...(what !== 'fix' && { what }) })) as { by: string; written: number; shortened: number; asked: number };
        sum.written += answer.written;
        sum.shortened += answer.shortened;
        sum.asked += answer.asked;
        sum.by = answer.by;
      }
    } catch (error) {
      ui.toast({ title: 'No suggestions were written', description: messageOf(error), tone: 'danger' });
      return false;
    }
    const ready = sum.written + sum.shortened;
    if (sum.by !== 'agent') {
      ui.toast({ title: `${whole.format(sum.written)} suggestions written`, description: 'Read them over and use the ones you like. Nothing changes on the site until you do.', tone: 'success' });
    } else {
      const parts = [
        sum.shortened > 0 ? `${whole.format(sum.shortened)} long descriptions shortened, ready to review.` : '',
        sum.asked > 0 ? `${whole.format(sum.asked)} pages wait for your connected agent: ask it to improve search for the site, and its suggestions show up here.` : '',
      ].filter((part) => part !== '');
      ui.toast({ title: ready > 0 ? 'Suggestions ready to review' : 'Asked your agent', description: parts.join(' '), tone: 'success' });
    }
    return ready > 0;
  };

  type Waiting = {
    suggestions: readonly { id: string; name: string; typeLabel: string; path?: string; title: string; description: string; titleSuffix: string; suggestion: SeoSuggestion }[];
    asked: readonly { id: string; name: string; what: WritingWhat }[];
    maxTitle: number;
    maxDescription: number;
  };

  /** The suggestions waiting, each to read, change and use, or put away. */
  function ReviewDialog({ isOpen, onClose, onDone }: { isOpen: boolean; onClose: () => void; onDone: () => void }) {
    const [state, setState] = React.useState<{ status: 'loading' } | { status: 'failed'; message: string } | { status: 'done'; waiting: Waiting }>({ status: 'loading' });
    // What the person changed, and which they left unticked, by entry.
    const [edits, setEdits] = React.useState<Record<string, { title?: string; description?: string }>>({});
    const [left, setLeft] = React.useState<readonly string[]>([]);
    const [isSaving, setSaving] = React.useState(false);
    React.useEffect(() => {
      if (!isOpen) return undefined;
      let isCurrent = true;
      setState({ status: 'loading' });
      setEdits({});
      setLeft([]);
      client.get('/suggestions').then(
        (answer) => isCurrent && setState({ status: 'done', waiting: answer as Waiting }),
        (error: unknown) => isCurrent && setState({ status: 'failed', message: messageOf(error) }),
      );
      return () => {
        isCurrent = false;
      };
    }, [isOpen]);
    const items = state.status === 'done' ? state.waiting.suggestions : [];
    const chosen = items.filter((item) => !left.includes(item.id));
    const finish = (path: string, body: unknown, said: string) => {
      setSaving(true);
      client
        .post(path, body)
        .then(
          () => {
            ui.toast({ title: said, tone: 'success' });
            onDone();
            onClose();
          },
          (error: unknown) => ui.toast({ title: 'Nothing was changed', description: messageOf(error), tone: 'danger' }),
        )
        .finally(() => setSaving(false));
    };
    const use = () =>
      finish(
        '/suggestions/use',
        { items: chosen.map((item) => ({ id: item.id, ...(item.suggestion.title !== undefined && { title: edits[item.id]?.title ?? item.suggestion.title }), ...(item.suggestion.description !== undefined && { description: edits[item.id]?.description ?? item.suggestion.description }) })) },
        chosen.length === 1 ? 'Used on 1 page' : `Used on ${whole.format(chosen.length)} pages`,
      );
    const putAway = () => finish('/suggestions/dismiss', { ids: chosen.map((item) => item.id) }, chosen.length === 1 ? '1 suggestion put away' : `${whole.format(chosen.length)} suggestions put away`);
    const limits = state.status === 'done' ? state.waiting : { maxTitle: 60, maxDescription: 160 };
    return h(Dialog, {
      isOpen,
      onOpenChange: (open: boolean) => !open && onClose(),
      title: 'Review suggestions',
      closeLabel: 'Close',
      size: 'lg',
      footer: [
        h(Button, { key: 'away', variant: 'secondary', isDisabled: chosen.length === 0 || isSaving, onPress: putAway, children: 'Put away ticked' }),
        h(Button, { key: 'use', isDisabled: chosen.length === 0 || isSaving, isPending: isSaving, onPress: use, children: chosen.length === 1 ? 'Use 1' : `Use ${whole.format(chosen.length)}` }),
      ],
      children:
        state.status === 'loading'
          ? h(Stack, { gap: 3, children: [0, 1, 2].map((row) => h(Skeleton, { key: row, width: row === 1 ? '1/2' : '3/4' })) })
          : state.status === 'failed'
            ? h(Text, { tone: 'danger', children: state.message })
            : h(Stack, {
                gap: 5,
                children: [
                  h(Text, { key: 'note', size: 'sm', tone: 'muted', children: items.length === 0 ? 'No suggestions wait for review.' : 'Change any words before you use them. What you use shows on the site at once, in place of the page\'s own title and description for search.' }),
                  ...items.map((item) => {
                    const title = edits[item.id]?.title ?? item.suggestion.title;
                    const description = edits[item.id]?.description ?? item.suggestion.description;
                    const edit = (part: 'title' | 'description', value: string) => setEdits((before) => ({ ...before, [item.id]: { ...before[item.id], [part]: value } }));
                    return h(Box, {
                      key: item.id,
                      border: true,
                      radius: 'md',
                      padding: 4,
                      children: h(Stack, {
                        gap: 3,
                        children: [
                          h(Inline, {
                            key: 'top',
                            justify: 'between',
                            gap: 3,
                            wrap: true,
                            children: [
                              h(Checkbox, { key: 'use', label: item.name, isSelected: !left.includes(item.id), onChange: (on: boolean) => setLeft((before) => (on ? before.filter((id) => id !== item.id) : [...before, item.id])) }),
                              h(Tag, { key: 'by', tone: 'info', children: BY[item.suggestion.by ?? 'agent'] }),
                            ],
                          }),
                          title !== undefined &&
                            h(TextField, {
                              key: 'title',
                              label: 'Search title',
                              description: `${whole.format(`${title}${item.titleSuffix}`.length)} of ${whole.format(limits.maxTitle)} with the ending. Now: ${item.title === '' ? 'none' : item.title}`,
                              value: title,
                              onChange: (value: string) => edit('title', value),
                            }),
                          description !== undefined &&
                            h(TextArea, {
                              key: 'description',
                              label: 'Search description',
                              description: `${whole.format(description.length)} of ${whole.format(limits.maxDescription)}. Now: ${item.description === '' ? 'none' : item.description}`,
                              value: description,
                              onChange: (value: string) => edit('description', value),
                            }),
                          item.suggestion.reason !== undefined && h(Text, { key: 'reason', size: 'sm', tone: 'muted', children: item.suggestion.reason }),
                        ],
                      }),
                    });
                  }),
                  state.waiting.asked.length > 0 &&
                    h(Text, {
                      key: 'asked',
                      size: 'sm',
                      tone: 'muted',
                      children: `Waiting for your connected agent: ${state.waiting.asked.map((one) => one.name).join(', ')}. Ask it to improve search for the site (it uses seo_audit and seo_suggest_many).`,
                    }),
                ],
              }),
    });
  }

  /* --- Overview ------------------------------------------------------------------------ */

  const PARTS: Readonly<Record<HealthKey, string>> = {
    text: 'Titles and descriptions',
    index: 'In Google\'s index',
    clicks: 'Clicked as often as their place earns',
    trend: 'Clicks against the period before',
    gaps: 'Searches the site has a page for',
  };
  /** Of every hundred times a result is shown at a place, about how many are clicked, as the server judges it. */
  const USUAL = [0.28, 0.15, 0.11, 0.08, 0.07, 0.05, 0.04, 0.03, 0.03, 0.025];
  const SEARCH_CONSOLE = 'https://search.google.com/search-console';

  /** A figure and how it moved, with the change as a badge: "12%" and "on the 28 days before". */
  const statOf = (key: string, label: string, value: string, change: Change | undefined) => {
    const badge = change?.text.match(/(\d[\d.,]*%|\d[\d.,]* places?)/)?.[0];
    return h(Stat, { key, label, value, ...(change && { change: { ...change, ...(badge !== undefined && { badge, text: change.text.replace(/^(Up|Down) [^ ]+( places)? /, '') }) } }) });
  };

  function OverviewView({ go, review, version }: { go: (tab: string, show?: string) => void; review: () => void; version: number }) {
    const [days, setDays] = React.useState('28');
    const [measure, setMeasure] = React.useState('clicks');
    const [busy, setBusy] = React.useState<string | null>(null);
    const { state, again } = useAnswer<Overview>('/overview', days, version);
    const top = h(Inline, {
      key: 'top',
      justify: 'between',
      align: 'center',
      gap: 3,
      wrap: true,
      children: [h(Segmented, { key: 'range', label: 'Period', selected: days, onChange: setDays, options: RANGES }), h(Button, { key: 'again', variant: 'secondary', size: 'sm', onPress: again, children: 'Check again' })],
    });
    if (state.status === 'loading') {
      return h(Stack, { gap: 4, children: [top, h(Grid, { key: 'wait', columns: 2, children: [0, 1].map((card) => h(Card, { key: card, children: h(Stack, { gap: 4, children: [0, 1, 2].map((row) => h(Skeleton, { key: row, width: row === 1 ? '1/2' : '3/4' })) }) })) })] });
    }
    if (state.status === 'failed') return h(EmptyState, { title: 'The overview could not be read', description: state.message, action: h(Button, { variant: 'secondary', onPress: again, children: 'Try again' }) });
    const found = state.answer;
    const range = Number(found.days);
    const run = (key: string, work: () => Promise<unknown>) => {
      setBusy(key);
      void work().finally(() => {
        setBusy(null);
        again();
      });
    };
    const write = (action: SeoAction, what: WritingWhat | 'fix') =>
      run(action.kind, async () => {
        if (await askToWrite(action.ids ?? [], what)) review();
      });
    const checkIndex = (key: string) =>
      run(key, () =>
        client.post('/index/check', {}).then(
          (answer) => {
            const { checked, waiting } = answer as { checked: number; waiting: number };
            ui.toast({ title: `Asked Google about ${whole.format(checked)} pages`, ...(waiting > 0 && { description: `${whole.format(waiting)} more to ask about. Google answers a few at a time.` }), tone: 'success' });
          },
          (error: unknown) => ui.toast({ title: 'Google could not be asked', description: messageOf(error), tone: 'danger' }),
        ),
      );
    const button = (action: SeoAction, label: string, onPress: () => void) => h(Button, { variant: 'secondary', size: 'sm', isPending: busy === action.kind, isDisabled: busy !== null, onPress, children: label });
    const count = (value: number, one: string, many: string) => `${whole.format(value)} ${value === 1 ? one : many}`;
    const ACTIONS: Readonly<Record<SeoAction['kind'], (action: SeoAction) => { text: string; button?: unknown }>> = {
      'review-suggestions': (action) => ({ text: `${count(action.count, 'suggestion waits', 'suggestions wait')} for you to read and use.`, button: button(action, 'Review', review) }),
      'agent-waiting': (action) => ({ text: `${count(action.count, 'page waits', 'pages wait')} for your connected agent. Ask it to improve search for the site: its suggestions come back here to review.`, button: button(action, 'See which', () => go('pages', 'asked')) }),
      'shorten-descriptions': (action) => ({ text: `${count(action.count, 'description is', 'descriptions are')} longer than Google shows, so they are cut off mid-sentence.`, button: button(action, found.writer === 'agent' ? 'Shorten them' : writeLabel(found.writer, 'shorten them'), () => write(action, 'description')) }),
      'write-descriptions': (action) => ({ text: `${count(action.count, 'page has', 'pages have')} no description, so Google picks words from the page.`, button: button(action, writeLabel(found.writer, 'write them'), () => write(action, 'description')) }),
      'write-titles': (action) => ({ text: `${count(action.count, 'page has a title', 'pages have titles')} missing or too long to show whole.`, button: button(action, writeLabel(found.writer, 'write them'), () => write(action, 'title')) }),
      'rewrite-low-ctr': (action) => ({ text: `${count(action.count, 'page is', 'pages are')} shown often but clicked rarely for their place. A plainer title and description earn more of those clicks.`, button: button(action, writeLabel(found.writer, 'suggest new text'), () => write(action, 'both')) }),
      'not-indexed': (action) => ({ text: `${count(action.count, 'page is', 'pages are')} not in Google's index.`, button: button(action, 'See which', () => go('pages', 'not-indexed')) }),
      'check-index': (action) => ({ text: `Google has not been asked about ${count(action.count, 'page', 'pages')} yet.`, button: button(action, 'Ask Google', () => checkIndex(action.kind)) }),
      'submit-sitemap': () => ({ text: 'Google has no sitemap for the site. Add sitemap-index.xml under Sitemaps in Search Console, so it finds every page.', button: h(Link, { href: `${SEARCH_CONSOLE}/sitemaps`, opensInNewTab: true, children: 'Open Search Console' }) }),
      'sitemap-errors': (action) => ({ text: `Google found ${count(action.count, 'error', 'errors')} in the site's sitemaps.`, button: h(Link, { href: `${SEARCH_CONSOLE}/sitemaps`, opensInNewTab: true, children: 'See them in Search Console' }) }),
      'missing-pages': (action) => ({ text: `${count(action.count, 'search shows', 'searches show')} the site far down with no page about it: ideas for new pages.`, button: button(action, 'See them', () => go('opportunities')) }),
      'connect-google': () => ({ text: 'Connect Google under Analytics, then choose the Search Console site there: this screen then shows clicks, the index and the sitemap.' }),
    };

    const search = found.search;
    const health = found.health;
    const scoreTone = health.score === null ? 'neutral' : health.score >= 80 ? 'success' : health.score >= 50 ? 'warning' : 'danger';
    return h(Stack, {
      gap: 4,
      children: [
        top,
        h(Grid, {
          key: 'first',
          columns: 2,
          children: [
            h(Card, {
              key: 'health',
              title: 'Search health',
              description: 'One score from what the site can be judged on now. Each part counts for its share.',
              actions: h(Tag, { tone: scoreTone, children: health.score === null ? 'Not judged yet' : health.score >= 80 ? 'Good' : health.score >= 50 ? 'Fair' : 'Needs work' }),
              children: h(Stack, {
                gap: 4,
                children: [
                  h(Stat, { key: 'score', label: 'Score', value: health.score === null ? '–' : `${whole.format(health.score)} of 100` }),
                  ...health.parts.map((part) => h(Meter, { key: part.key, label: `${PARTS[part.key]} (${share.format(part.weight)} of the score)`, value: Math.round(part.score * 100), max: 100, valueText: part.value })),
                ],
              }),
            }),
            h(Card, {
              key: 'next',
              title: 'What to do next',
              description: 'Most worth doing first. Suggestions wait for you: nothing changes on the site until you use one.',
              children:
                found.actions.length === 0
                  ? h(Text, { size: 'sm', tone: 'muted', children: 'Nothing to do now. Every page has a title and a description that fit.' })
                  : h(Stack, {
                      gap: 4,
                      children: found.actions.map((action) => {
                        const said = ACTIONS[action.kind](action);
                        return h(Stack, { key: action.kind, gap: 2, align: 'start', children: [h(Text, { key: 'text', size: 'sm', children: said.text }), said.button !== undefined && h(Box, { key: 'button', children: said.button as never })] });
                      }),
                    }),
            }),
          ],
        }),
        search.status === 'done'
          ? h(Grid, {
              key: 'figures',
              columns: 4,
              children: [
                statOf('clicks', 'Clicks', whole.format(search.totals.clicks), changeOf(search.totals.clicks, search.before.clicks, range)),
                statOf('shown', 'Shown in results', whole.format(search.totals.impressions), changeOf(search.totals.impressions, search.before.impressions, range)),
                statOf('ctr', 'Click-through', search.totals.impressions > 0 ? share.format(search.totals.ctr) : '–', search.before.impressions > 0 && search.totals.impressions > 0 ? changeOf(search.totals.ctr, search.before.ctr, range) : undefined),
                statOf('place', 'Average place', search.totals.position > 0 ? place.format(search.totals.position) : '–', changeOf(search.totals.position, search.before.position, range, true)),
              ],
            })
          : h(Card, { key: 'figures', children: h(EmptyState, { level: 3, title: 'Connect Google to see clicks, the index and the sitemap', description: search.message === '' ? 'Activate the Analytics plugin and connect Google there.' : search.message }) }),
        search.status === 'done' &&
          h(Card, {
            key: 'trend',
            title: measure === 'clicks' ? 'Clicks a day' : 'Times shown a day',
            description: `From Google Search Console, ${shortDay.format(dateOf(search.periods.now.start))} to ${shortDay.format(dateOf(search.periods.now.end))}. The dashed line is the ${range} days before.`,
            actions: h(Segmented, { label: 'Show', selected: measure, onChange: setMeasure, options: [{ id: 'clicks', label: 'Clicks' }, { id: 'shown', label: 'Shown' }] }),
            children: h(TrendChart, {
              label: `${measure === 'clicks' ? 'Clicks' : 'Times shown'} a day in Google, last ${range} days`,
              points: search.daily.map((day) => {
                const value = measure === 'clicks' ? day.clicks : day.impressions;
                return { id: day.day, label: shortDay.format(dateOf(day.day)), value, valueText: `${longDay.format(dateOf(day.day))}: ${whole.format(day.clicks)} clicks, shown ${whole.format(day.impressions)} times` };
              }),
              before: search.dailyBefore.map((day) => (measure === 'clicks' ? day.clicks : day.impressions)),
              legend: { now: `Last ${range} days`, before: `The ${range} days before` },
            }),
          }),
        search.status === 'done' &&
          h(Grid, {
            key: 'google',
            columns: 2,
            children: [
              found.index.status === 'done' &&
                h(Card, {
                  key: 'index',
                  title: 'In Google\'s index',
                  description: 'What Google says of each published page, asked a few at a time and kept a day.',
                  footer: found.index.checked < found.index.pages ? h(Button, { variant: 'secondary', size: 'sm', isPending: busy === 'index', isDisabled: busy !== null, onPress: () => checkIndex('index'), children: 'Ask Google about more pages' }) : undefined,
                  children: h(Stack, {
                    gap: 4,
                    children: [
                      h(Meter, { key: 'meter', label: 'Pages in the index', value: found.index.indexed, max: Math.max(1, found.index.checked), valueText: found.index.checked === 0 ? 'None checked yet' : `${whole.format(found.index.indexed)} of ${whole.format(found.index.checked)} checked` }),
                      h(Text, { key: 'checked', size: 'sm', tone: 'muted', children: `${whole.format(found.index.checked)} of ${whole.format(found.index.pages)} published pages checked.` }),
                      ...found.index.notIndexed.map((one) =>
                        h(Inline, { key: one.id, justify: 'between', gap: 3, wrap: true, children: [h(Link, { key: 'page', href: links.entry(one.typeKey, one.id), children: one.name }), h(Text, { key: 'why', size: 'sm', tone: 'muted', children: one.coverage })] }),
                      ),
                    ],
                  }),
                }),
              h(Card, {
                key: 'sitemaps',
                title: 'Sitemaps',
                description: 'The lists of pages Google reads to find the site\'s pages.',
                children:
                  found.sitemaps.status !== 'done'
                    ? h(Text, { size: 'sm', tone: 'muted', children: found.sitemaps.message ?? 'Google could not be asked about the sitemaps.' })
                    : found.sitemaps.sitemaps.length === 0
                      ? h(Stack, { gap: 2, children: [h(Text, { key: 'none', size: 'sm', children: 'Google has no sitemap for the site.' }), h(Link, { key: 'add', href: `${SEARCH_CONSOLE}/sitemaps`, opensInNewTab: true, children: 'Add one in Search Console' })] })
                      : h(Stack, {
                          gap: 3,
                          children: found.sitemaps.sitemaps.map((one) =>
                            h(Stack, {
                              key: one.path,
                              gap: 1,
                              children: [
                                h(Inline, { key: 'path', justify: 'between', gap: 2, wrap: true, children: [h(Text, { key: 'path', size: 'sm', weight: 'medium', children: one.path.replace(/^https?:\/\/[^/]+/, '') }), h(Tag, { key: 'state', tone: one.errors > 0 ? 'danger' : one.warnings > 0 ? 'warning' : one.isPending ? 'neutral' : 'success', children: one.errors > 0 ? count(one.errors, 'error', 'errors') : one.warnings > 0 ? count(one.warnings, 'warning', 'warnings') : one.isPending ? 'Waiting for Google' : 'Read' })] }),
                                h(Text, { key: 'read', size: 'sm', tone: 'muted', children: `${count(one.addresses, 'page', 'pages')} listed${one.lastRead !== undefined ? `, last read ${shortDay.format(new Date(one.lastRead))}` : ''}.` }),
                              ],
                            }),
                          ),
                        }),
              }),
            ],
          }),
        search.status === 'done' &&
          search.points.length > 0 &&
          h(Card, {
            key: 'scatter',
            title: 'Place and click-through',
            description: 'Each dot is a page Google showed often enough to judge. Orange ones are clicked less than half as often as results at their place usually are: their titles and descriptions are the first to rewrite.',
            children: (() => {
              const furthest = Math.min(50, Math.max(10, Math.ceil(Math.max(...search.points.map((point) => point.position)) / 10) * 10));
              const highest = Math.min(1, Math.max(0.1, Math.ceil(Math.max(...search.points.map((point) => point.ctr)) * 10) / 10));
              const most = Math.max(...search.points.map((point) => point.impressions));
              return h(ScatterChart, {
                label: 'Pages by average place in Google and how often they are clicked',
                points: search.points.map((point) => ({ id: point.path, x: point.position, y: point.ctr, isMarked: point.isLow, weight: most > 0 ? Math.sqrt(point.impressions / most) : 0, valueText: `${point.name}: place ${place.format(point.position)}, ${share.format(point.ctr)} clicked, shown ${whole.format(point.impressions)} times` })),
                x: { min: 0, max: furthest, label: 'Average place', ticks: [0, 1, 2, 3, 4, 5].map((step) => whole.format((furthest / 5) * step)) },
                y: { min: 0, max: highest, label: 'Clicked', ticks: [0, 1, 2, 3, 4].map((step) => share.format((highest / 4) * step)) },
                guide: Array.from({ length: furthest }, (_, index) => [index + 1, USUAL[index] ?? (index < 20 ? 0.01 : 0.005)] as const),
                legend: { marked: 'Clicked less than usual', other: 'Other pages', guide: 'Usual for the place' },
              });
            })(),
          }),
        h(Text, { key: 'note', size: 'sm', tone: 'muted', children: `${whole.format(found.text.checked)} pages checked. Changes are against the ${range} days before. Google counts the last two days late.` }),
      ],
    });
  }

  /* --- Pages ------------------------------------------------------------------------- */

  const SHOWS = [
    { id: 'all', label: 'All pages' },
    { id: 'fix', label: 'Something to fix' },
    { id: 'suggested', label: 'Suggestion waiting' },
    { id: 'asked', label: 'Waiting for your agent' },
    { id: 'low-ctr', label: 'Clicked rarely' },
    { id: 'not-indexed', label: 'Not in Google' },
    { id: 'drafts', label: 'Not published' },
  ];

  function PagesView({ show, setShow, review, version }: { show: string; setShow: (show: string) => void; review: () => void; version: number }) {
    const [days, setDays] = React.useState('28');
    const [search, setSearch] = React.useState('');
    const [kind, setKind] = React.useState('all');
    const [selected, setSelected] = React.useState<string[]>([]);
    const [busy, setBusy] = React.useState<string | null>(null);
    const { state, again } = useAnswer<{ pages: readonly PageRow[]; google: { status: string; message?: string }; writer: Writer }>('/pages', days, version);
    if (state.status === 'loading') return h(Card, { children: h(Stack, { gap: 5, children: [0, 1, 2, 3].map((row) => h(Skeleton, { key: row, width: row % 2 === 1 ? '1/2' : '3/4' })) }) });
    if (state.status === 'failed') return h(EmptyState, { title: 'The pages could not be read', description: state.message, action: h(Button, { variant: 'secondary', onPress: again, children: 'Try again' }) });
    const { pages, writer, google } = state.answer;
    const types = [...new Set(pages.map((page) => page.typeLabel))].sort();
    const words = search.trim().toLowerCase();
    const isLow = (page: PageRow) => page.search !== undefined && page.search.impressions >= 20 && page.search.position <= 20 && page.search.ctr < (USUAL[Math.max(1, Math.round(page.search.position)) - 1] ?? 0.01) * 0.5;
    const shown = pages.filter(
      (page) =>
        (kind === 'all' || page.typeLabel === kind) &&
        (words === '' || `${page.name} ${page.path ?? ''} ${page.title}`.toLowerCase().includes(words)) &&
        (show === 'all' ||
          (show === 'fix' && page.problems.length > 0) ||
          (show === 'suggested' && page.suggestion !== undefined) ||
          (show === 'asked' && page.asked !== undefined) ||
          (show === 'low-ctr' && isLow(page)) ||
          (show === 'not-indexed' && page.index !== undefined && page.index.verdict !== 'PASS') ||
          (show === 'drafts' && !page.isPublished)),
    );
    const ticked = selected.filter((id) => shown.some((page) => page.id === id));
    const waiting = pages.filter((page) => page.suggestion !== undefined).length;
    const act = (key: string, work: () => Promise<unknown>) => {
      setBusy(key);
      void work().finally(() => {
        setBusy(null);
        setSelected([]);
        again();
      });
    };
    const statusOf = (page: PageRow) => {
      const tags: unknown[] = page.problems.map((problem) => h(Tag, { key: problem, tone: 'warning', children: WORDS[problem as SeoProblem] ?? problem }));
      if (page.suggestion) tags.push(h(Tag, { key: 'suggested', tone: 'info', children: 'Suggestion waiting' }));
      if (page.asked) tags.push(h(Tag, { key: 'asked', tone: 'neutral', children: 'Waiting for your agent' }));
      if (page.index) tags.push(h(Tag, { key: 'index', tone: page.index.verdict === 'PASS' ? 'success' : 'danger', children: page.index.verdict === 'PASS' ? 'In Google' : page.index.coverage }));
      if (!page.isPublished) tags.push(h(Tag, { key: 'draft', children: 'Not published' }));
      if (page.written.hidden) tags.push(h(Tag, { key: 'hidden', tone: 'warning', children: 'Hidden from search' }));
      return tags.length === 0 ? h(Tag, { tone: 'success', children: 'Fine' }) : h(Inline, { gap: 1, wrap: true, children: tags as never });
    };
    return h(Stack, {
      gap: 4,
      children: [
        h(Grid, {
          key: 'filters',
          columns: 3,
          children: [
            h(SearchField, { key: 'search', label: 'Search pages', placeholder: 'Search by name or address', value: search, onChange: setSearch, clearLabel: 'Clear search' }),
            h(Select, { key: 'show', label: 'Show', isLabelHidden: true, value: show, onChange: setShow, options: SHOWS }),
            h(Select, { key: 'kind', label: 'Kind', isLabelHidden: true, value: kind, onChange: setKind, options: [{ id: 'all', label: 'Every kind of page' }, ...types.map((type) => ({ id: type, label: type }))] }),
          ],
        }),
        google.status !== 'done' && h(Text, { key: 'google', size: 'sm', tone: 'muted', children: `${google.message ?? ''} Clicks and the index show here once it is.` }),
        h(Inline, {
          key: 'bar',
          justify: 'between',
          gap: 3,
          wrap: true,
          children: [
            h(Inline, { key: 'count', gap: 3, wrap: true, children: [h(Segmented, { key: 'range', label: 'Period', selected: days, onChange: setDays, options: RANGES }), h(Text, { key: 'count', size: 'sm', tone: 'muted', children: ticked.length > 0 ? `${whole.format(ticked.length)} ticked` : `${whole.format(shown.length)} of ${whole.format(pages.length)} pages` })] }),
            h(Inline, {
              key: 'actions',
              gap: 2,
              wrap: true,
              children:
                ticked.length > 0
                  ? [
                      h(Button, { key: 'write', size: 'sm', isPending: busy === 'write', isDisabled: busy !== null, onPress: () => act('write', async () => (await askToWrite(ticked, 'fix')) && review()), children: writeLabel(writer, 'write titles and descriptions') }),
                      google.status === 'done' &&
                        h(Button, {
                          key: 'index',
                          variant: 'secondary',
                          size: 'sm',
                          isPending: busy === 'index',
                          isDisabled: busy !== null,
                          onPress: () =>
                            act('index', () =>
                              client.post('/index/check', { ids: ticked.slice(0, AT_ONCE) }).then(
                                (answer) => ui.toast({ title: `Asked Google about ${whole.format((answer as { checked: number }).checked)} pages`, tone: 'success' }),
                                (error: unknown) => ui.toast({ title: 'Google could not be asked', description: messageOf(error), tone: 'danger' }),
                              ),
                            ),
                          children: 'Ask Google',
                        }),
                      h(Button, { key: 'clear', variant: 'ghost', size: 'sm', onPress: () => setSelected([]), children: 'Clear' }),
                    ]
                  : [waiting > 0 && h(Button, { key: 'review', size: 'sm', onPress: review, children: `Review ${whole.format(waiting)} suggestions` }), h(Button, { key: 'again', variant: 'secondary', size: 'sm', onPress: again, children: 'Check again' })],
            }),
          ],
        }),
        h(Table, {
          key: 'table',
          label: 'Pages',
          selected: ticked,
          onSelectionChange: setSelected,
          empty: 'No page matches.',
          columns: [
            { id: 'page', label: 'Page' },
            { id: 'search', label: 'In search', isSecondary: true },
            { id: 'state', label: 'State' },
            { id: 'clicks', label: 'Clicks', align: 'end', isSecondary: true },
            { id: 'place', label: 'Place', align: 'end', isSecondary: true },
          ],
          rows: shown.map((page) => ({
            id: page.id,
            cells: {
              page: h(Stack, { gap: 0, children: [h(Link, { key: 'link', href: links.entry(page.typeKey, page.id), children: page.name }), h(Text, { key: 'where', size: 'xs', tone: 'muted', children: `${page.typeLabel}${page.path !== undefined ? ` · ${page.path}` : ''}` })] }),
              search: h(Stack, { gap: 0, children: [h(Text, { key: 'title', size: 'sm', weight: 'medium', truncate: true, children: page.title === '' ? 'No title' : page.title }), h(Text, { key: 'description', size: 'xs', tone: 'muted', truncate: true, children: page.description === '' ? 'No description' : page.description })] }),
              state: statusOf(page),
              clicks: h(Text, { size: 'sm', children: page.search ? whole.format(page.search.clicks) : '–' }),
              place: h(Text, { size: 'sm', children: page.search && page.search.position > 0 ? place.format(page.search.position) : '–' }),
            },
          })),
        }),
      ],
    });
  }

  function SeoScreen() {
    const [tab, setTab] = React.useState('overview');
    const [show, setShow] = React.useState('all');
    const [isReviewing, setReviewing] = React.useState(false);
    // Changed whenever suggestions are used, so every tab reads afresh.
    const [version, setVersion] = React.useState(0);
    const go = (to: string, filter?: string) => {
      if (filter !== undefined) setShow(filter);
      setTab(to);
    };
    const review = () => setReviewing(true);
    return h(Stack, {
      gap: 0,
      children: [
        h(Tabs, {
          key: 'tabs',
          label: 'SEO',
          selected: tab,
          onChange: setTab,
          tabs: [
            { id: 'overview', label: 'Overview', content: h(OverviewView, { go, review, version }) },
            { id: 'pages', label: 'Pages', content: h(PagesView, { show, setShow, review, version }) },
            { id: 'opportunities', label: 'Opportunities', content: h(OpportunitiesView) },
          ],
        }),
        h(ReviewDialog, { key: 'review', isOpen: isReviewing, onClose: () => setReviewing(false), onDone: () => setVersion((count) => count + 1) }),
      ],
    });
  }

  register.entryPanel({ id: 'preview', title: 'Search preview', pagesOnly: true, Component: SearchPreview });
  register.entryPanel({ id: 'search', title: 'Google Search', pagesOnly: true, Component: SearchPanel });
  register.screen({ id: 'review', label: 'SEO', description: 'How the site does in Google Search, what to do next, and every page\'s title and description, with suggestions to review and use.', place: 'main', icon: 'trending-up', Component: SeoScreen });
}
