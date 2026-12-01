/**
 * What the SEO plugin makes of Search Console: which entry a page Google showed belongs to, and
 * the advice it gives about a page and about the whole site. Plain data and plain functions, so
 * every rule is tested with figures as Google gives them. The figures come from the Analytics
 * plugin, which holds the connection (`analytics/search.ts`).
 */

/** The periods a person can choose, in days, as the Analytics plugin offers them. */
export const SEARCH_RANGES = [7, 28, 90] as const;
export type SearchRange = (typeof SEARCH_RANGES)[number];

/** The range nearest to what was asked, for an agent that names any number of days. */
export function rangeOf(value: unknown): SearchRange {
  const days = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(days)) return 28;
  return SEARCH_RANGES.reduce((best, range) => (Math.abs(range - days) < Math.abs(best - days) ? range : best), 28 as SearchRange);
}

export interface Figures {
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: number;
  readonly position: number;
}

export interface Line extends Figures {
  readonly key: string;
  readonly before: Figures;
}

/**
 * Of every hundred times a result is shown at a place, about how many are clicked: a rough curve
 * from public studies of Google's results. Advice compares a page with it, never with a promise.
 */
const CLICKS_AT = [0.28, 0.15, 0.11, 0.08, 0.07, 0.05, 0.04, 0.03, 0.03, 0.025] as const;

/** About how often a result at this place is clicked: 0 to 1. */
export function expectedCtr(position: number): number {
  if (position <= 0) return 0;
  const place = Math.max(1, Math.round(position));
  return CLICKS_AT[place - 1] ?? (place <= 20 ? 0.01 : 0.005);
}

/** How often a page must have been shown in a period before its rate of clicks says anything. */
export const shownEnough = (days: SearchRange) => Math.max(20, Math.round((100 * days) / 28));

/** A page's path as the site's addresses are written: no host, no query, no fragment, ending in a slash unless it names a file. */
export function pathOf(address: string): string | null {
  let path: string;
  try {
    path = new URL(address).pathname;
  } catch {
    return null;
  }
  try {
    path = decodeURI(path);
  } catch {
    // Kept as Google wrote it.
  }
  if (!path.endsWith('/') && !/\.[a-z0-9]{1,5}$/i.test(path)) path = `${path}/`;
  return path;
}

/** Figures of several lines as one: clicks and impressions added, the place weighed by how often each was shown. */
export function together(lines: readonly Figures[]): Figures {
  const clicks = lines.reduce((sum, line) => sum + line.clicks, 0);
  const impressions = lines.reduce((sum, line) => sum + line.impressions, 0);
  const placed = lines.reduce((sum, line) => sum + line.position * line.impressions, 0);
  return { clicks, impressions, ctr: impressions > 0 ? clicks / impressions : 0, position: impressions > 0 ? placed / impressions : 0 };
}

/** One page of the site in search: every address Google knows it by, as one. */
export interface PageLine extends Figures {
  readonly path: string;
  /** The address Google showed most, which is the one to ask about. */
  readonly address: string;
  readonly before: Figures;
}

/** A page's host as the site is known by it: lower case, without a leading "www.". */
export function hostOf(address: string): string | null {
  try {
    return new URL(address).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * The host the site's own pages are shown at. A Search Console site may cover other hosts too (a
 * domain property holds every subdomain: a demo, the docs), whose paths are not this site's: the
 * host at whose paths the most entries have a page is taken, and pages of any other host are left out.
 */
export function ownHost(lines: readonly Line[], paths: { has(path: string): boolean }): string | null {
  const matched = new Map<string, Set<string>>();
  for (const line of lines) {
    const host = hostOf(line.key);
    const path = pathOf(line.key);
    if (host === null || path === null || !paths.has(path)) continue;
    matched.set(host, (matched.get(host) ?? new Set()).add(path));
  }
  let best: string | null = null;
  let most = 0;
  for (const [host, found] of matched) {
    if (found.size > most) {
      best = host;
      most = found.size;
    }
  }
  return best;
}

/** Google's lines by page, joined where several addresses (http and https, www or not, a #part) lead to one path; with a host, only that host's pages. */
export function byPath(lines: readonly Line[], host?: string | null): PageLine[] {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    if (host && hostOf(line.key) !== host) continue;
    const path = pathOf(line.key);
    if (path === null) continue;
    groups.set(path, [...(groups.get(path) ?? []), line]);
  }
  return [...groups].map(([path, group]) => {
    const top = [...group].sort((a, b) => b.impressions - a.impressions)[0];
    return { path, address: top?.key ?? '', ...together(group), before: together(group.map((line) => line.before)) };
  });
}

/** The words of a search or a title, as they are compared: lower case, with what is only a joining word left out. */
const JOINING = new Set(['a', 'an', 'and', 'the', 'of', 'for', 'to', 'in', 'on', 'at', 'by', 'with', 'is', 'are', 'how', 'what', 'my', 'your', 'de', 'la', 'le', 'el', 'y', 'et', 'en']);
export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1 && !JOINING.has(word));
}

/** The words of a search a title does not hold, near enough: "homes" is held by "home". */
export function missingWords(search: string, title: string): string[] {
  const held = wordsOf(title);
  const has = (word: string) => held.some((one) => one === word || (word.length > 3 && (one.startsWith(word.slice(0, -1)) || word.startsWith(one.slice(0, Math.max(3, one.length - 1))))));
  return [...new Set(wordsOf(search))].filter((word) => !has(word));
}

export type TipKind = 'low-ctr' | 'missing-words' | 'almost-page-one' | 'losing-clicks' | 'not-shown';

/** One piece of advice about a page, in words a person acts on. */
export interface Tip {
  readonly kind: TipKind;
  readonly text: string;
}

const percent = (share: number) => `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
const place = (position: number) => position.toFixed(1);
const count = (value: number) => Math.round(value).toLocaleString('en');

/** What one page's figures say to do, most useful first. */
export function tipsFor(input: { readonly days: SearchRange; readonly figures: Figures; readonly before: Figures; readonly title: string; readonly queries: readonly Line[] }): Tip[] {
  const { days, figures, before, title, queries } = input;
  const tips: Tip[] = [];
  if (figures.impressions === 0) {
    return [{ kind: 'not-shown', text: `Google did not show this page in the last ${days} days. If it is new, give it time; otherwise check that it is published and linked from other pages.` }];
  }
  const expected = expectedCtr(figures.position);
  if (figures.impressions >= shownEnough(days) && figures.position <= 20 && figures.ctr < expected * 0.5) {
    tips.push({
      kind: 'low-ctr',
      text: `Shown ${count(figures.impressions)} times, but only ${percent(figures.ctr)} clicked. Results at place ${place(figures.position)} are usually clicked about ${percent(expected)} of the time. A title and description that answer the search more plainly would earn more of those clicks.`,
    });
  }
  const top = [...queries].sort((a, b) => b.impressions - a.impressions)[0];
  if (top && top.impressions >= Math.max(5, shownEnough(days) / 5)) {
    const missing = missingWords(top.key, title);
    if (missing.length > 0) {
      tips.push({
        kind: 'missing-words',
        text: `People find this page most by searching "${top.key}", and the title does not say ${missing.map((word) => `"${word}"`).join(' or ')}. Put the words people search for in the title.`,
      });
    }
  }
  if (figures.position >= 5 && figures.position <= 15 && figures.impressions >= shownEnough(days) / 2) {
    tips.push({
      kind: 'almost-page-one',
      text: `On average this page is at place ${place(figures.position)}: ${figures.position <= 10 ? 'low on the first page' : 'on the second page'}. A little more (a fuller answer, a few links to it from your other pages) could move it up, where most clicks are.`,
    });
  }
  const lost = before.clicks - figures.clicks;
  if (before.clicks >= Math.max(5, Math.round((10 * days) / 28)) && figures.clicks <= before.clicks * 0.7) {
    tips.push({
      kind: 'losing-clicks',
      text: `${count(lost)} fewer clicks than the ${days} days before (${count(before.clicks)} then, ${count(figures.clicks)} now)${figures.position > before.position + 0.5 ? `, and it slipped from place ${place(before.position)} to ${place(figures.position)}` : ''}. Check that it is still up to date and says what people search for.`,
    });
  }
  return tips;
}

/** A page of the site in a list of opportunities, with the entry it belongs to when one does. */
export interface Opportunity extends PageLine {
  readonly entry?: { readonly id: string; readonly typeKey: string; readonly name: string };
  /** What makes it one, in a few words. */
  readonly why: string;
}

/** A search the site was shown for, far down, that no page of the site answers. */
export interface MissingPage {
  readonly search: string;
  readonly impressions: number;
  readonly position: number;
}

export interface Opportunities {
  /** Shown often, clicked rarely for their place: their titles and descriptions are worth rewriting. */
  readonly lowCtr: readonly Opportunity[];
  /** At places 5 to 15: one push from the top of the first page. */
  readonly almostPageOne: readonly Opportunity[];
  /** Fewer clicks than the period before. */
  readonly losingClicks: readonly Opportunity[];
  /** Searches with no page of their own: ideas for new content. */
  readonly missingPages: readonly MissingPage[];
}

/** How many of each kind are listed. */
export const LISTED = 15;

type Found = PageLine & Pick<Opportunity, 'entry'>;

/** The pages worth working on across the site, from every page Google showed in a period. */
export function opportunitiesIn(days: SearchRange, pages: readonly Found[]): Omit<Opportunities, 'missingPages'> {
  const enough = shownEnough(days);
  const lowCtr = pages
    .filter((page) => page.impressions >= enough && page.position <= 20 && page.ctr < expectedCtr(page.position) * 0.5)
    .map((page) => ({ page, missed: page.impressions * expectedCtr(page.position) - page.clicks }))
    .sort((a, b) => b.missed - a.missed)
    .slice(0, LISTED)
    .map(({ page }) => ({ ...page, why: `${percent(page.ctr)} clicked at place ${place(page.position)}, where about ${percent(expectedCtr(page.position))} is usual.` }));
  const almostPageOne = pages
    .filter((page) => page.position >= 5 && page.position <= 15 && page.impressions >= enough / 2)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, LISTED)
    .map((page) => ({ ...page, why: `Place ${place(page.position)}, shown ${count(page.impressions)} times.` }));
  const losingClicks = pages
    .filter((page) => page.before.clicks >= Math.max(5, Math.round((10 * days) / 28)) && page.clicks <= page.before.clicks * 0.7)
    .sort((a, b) => b.before.clicks - b.clicks - (a.before.clicks - a.clicks))
    .slice(0, LISTED)
    .map((page) => ({ ...page, why: `${count(page.before.clicks - page.clicks)} fewer clicks: ${count(page.before.clicks)} the ${days} days before, ${count(page.clicks)} now.` }));
  return { lowCtr, almostPageOne, losingClicks };
}

/** Searches worth a page of their own: shown often enough, but far down. Whether a page answers each is the plugin's to ask. */
export function candidateSearches(days: SearchRange, queries: readonly Line[]): MissingPage[] {
  const enough = Math.max(10, Math.round(shownEnough(days) / 4));
  return queries
    .filter((query) => query.impressions >= enough && query.position > 15 && wordsOf(query.key).length > 0)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, LISTED * 2)
    .map((query) => ({ search: query.key, impressions: query.impressions, position: query.position }));
}
