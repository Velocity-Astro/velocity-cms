import type { Period, Periods } from './reports.js';

/**
 * Search Console as other plugins read it (`GET /api/cms/plugins/analytics/search`): every page
 * and every search the site was shown for, and one page in detail. The SEO plugin builds its
 * advice on it with the connection an owner made here, so nobody connects Google twice. Plain
 * data, like `reports.ts`: what is asked, and what the answers become.
 */

export const SEARCH_VIEWS = ['pages', 'queries', 'page', 'site'] as const;
export type SearchView = (typeof SEARCH_VIEWS)[number];
export const isSearchView = (value: unknown): value is SearchView => SEARCH_VIEWS.some((view) => view === value);

/** How many rows of pages or searches are asked for. Enough for a site of a few thousand pages. */
export const SEARCH_ROWS = 1000;
/** How many searches are listed for one page. */
export const PAGE_QUERIES = 25;
/** The longest page address asked about. */
export const LONGEST_PAGE = 2000;

export interface SearchFigures {
  readonly clicks: number;
  readonly impressions: number;
  /** Clicks for each time it was shown: 0 to 1. */
  readonly ctr: number;
  /** Where it stood in results, on average: 1 is the top. 0 when it was never shown. */
  readonly position: number;
}

/** One page or one search, now and in the period before. */
export interface SearchLine extends SearchFigures {
  /** The page's whole address, or what was searched for. */
  readonly key: string;
  readonly before: SearchFigures;
}

export interface SearchDayClicks {
  readonly day: string;
  readonly clicks: number;
  readonly impressions: number;
}

export type SearchAnswer =
  | {
      readonly view: 'site';
      readonly site: string;
      readonly periods: Periods;
      readonly at: string;
      readonly totals: SearchFigures;
      readonly before: SearchFigures;
      readonly days: readonly SearchDayClicks[];
      readonly daysBefore: readonly SearchDayClicks[];
    }
  | { readonly view: 'pages' | 'queries'; readonly site: string; readonly periods: Periods; readonly at: string; readonly lines: readonly SearchLine[] }
  | {
      readonly view: 'page';
      readonly site: string;
      readonly periods: Periods;
      readonly at: string;
      readonly page: string;
      readonly totals: SearchFigures;
      readonly before: SearchFigures;
      readonly days: readonly SearchDayClicks[];
      readonly queries: readonly SearchLine[];
    };

const NONE: SearchFigures = { clicks: 0, impressions: 0, ctr: 0, position: 0 };
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
/** Text from Google, kept short and plain: it is shown, never trusted. */
const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, LONGEST_PAGE) : '');

interface Row extends SearchFigures {
  readonly keys: readonly string[];
}

function rowsOf(answer: unknown): Row[] {
  return list(isRecord(answer) ? answer['rows'] : undefined).flatMap((row) =>
    isRecord(row) ? [{ keys: list(row['keys']).map(text), clicks: number(row['clicks']), impressions: number(row['impressions']), ctr: number(row['ctr']), position: number(row['position']) }] : [],
  );
}

const figures = (row: Row | undefined): SearchFigures => (row ? { clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position } : NONE);

function summed(rows: readonly Row[]): SearchFigures {
  const clicks = rows.reduce((sum, row) => sum + row.clicks, 0);
  const impressions = rows.reduce((sum, row) => sum + row.impressions, 0);
  const placed = rows.reduce((sum, row) => sum + row.position * row.impressions, 0);
  return { clicks, impressions, ctr: impressions > 0 ? clicks / impressions : 0, position: impressions > 0 ? placed / impressions : 0 };
}

/** Lines of now, each beside the same key in the period before; a key only shown before is kept too, with nothing now. */
function lined(now: readonly Row[], before: readonly Row[]): SearchLine[] {
  const earlier = new Map(before.map((row) => [row.keys[0] ?? '', row]));
  const seen = new Set<string>();
  const lines: SearchLine[] = now.map((row) => {
    const key = row.keys[0] ?? '';
    seen.add(key);
    return { key, ...figures(row), before: figures(earlier.get(key)) };
  });
  for (const row of before) {
    const key = row.keys[0] ?? '';
    if (!seen.has(key)) lines.push({ key, ...NONE, before: figures(row) });
  }
  return lines;
}

const of = (period: Period) => ({ startDate: period.start, endDate: period.end, dataState: 'all' });

/** The questions one view takes, by name. */
export function searchViewQueries(view: SearchView, periods: Periods, page?: string): Record<string, Record<string, unknown>> {
  if (view === 'site') return { days: { ...of(periods.now), dimensions: ['date'], rowLimit: 500 }, before: { ...of(periods.before), dimensions: ['date'], rowLimit: 500 } };
  if (view === 'page') {
    const only = { dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'equals', expression: page ?? '' }] }] };
    return {
      days: { ...of(periods.now), ...only, dimensions: ['date'], rowLimit: 500 },
      before: { ...of(periods.before), ...only, dimensions: ['date'], rowLimit: 500 },
      queries: { ...of(periods.now), ...only, dimensions: ['query'], rowLimit: PAGE_QUERIES },
      queriesBefore: { ...of(periods.before), ...only, dimensions: ['query'], rowLimit: PAGE_QUERIES * 4 },
    };
  }
  const dimension = view === 'pages' ? 'page' : 'query';
  return { now: { ...of(periods.now), dimensions: [dimension], rowLimit: SEARCH_ROWS }, before: { ...of(periods.before), dimensions: [dimension], rowLimit: SEARCH_ROWS } };
}

/** What Search Console answered to `searchViewQueries`, as one view. */
export function searchViewFrom(view: SearchView, answers: Readonly<Record<string, unknown>>, context: { readonly site: string; readonly periods: Periods; readonly at: string; readonly page?: string }): SearchAnswer {
  const { site, periods, at } = context;
  if (view === 'site') {
    const now = rowsOf(answers['days']);
    const before = rowsOf(answers['before']);
    return { view, site, periods, at, totals: summed(now), before: summed(before), days: everyDay(periods.now, now), daysBefore: everyDay(periods.before, before) };
  }
  if (view !== 'page') return { view, site, periods, at, lines: lined(rowsOf(answers['now']), rowsOf(answers['before'])) };
  const days = rowsOf(answers['days']);
  const byDay = new Map(days.map((row) => [row.keys[0] ?? '', row]));
  const all: string[] = [];
  for (let day = periods.now.start; day <= periods.now.end; day = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) all.push(day);
  const before = rowsOf(answers['queriesBefore']);
  const now = rowsOf(answers['queries']);
  const earlier = new Map(before.map((row) => [row.keys[0] ?? '', row]));
  return {
    view,
    site,
    periods,
    at,
    page: context.page ?? '',
    totals: summed(days),
    before: summed(rowsOf(answers['before'])),
    days: all.map((day) => ({ day, clicks: byDay.get(day)?.clicks ?? 0, impressions: byDay.get(day)?.impressions ?? 0 })),
    queries: now.map((row) => ({ key: row.keys[0] ?? '', ...figures(row), before: figures(earlier.get(row.keys[0] ?? '')) })),
  };
}

/** Each day of a period with what was found for it, nothing where nothing was. */
function everyDay(period: Period, rows: readonly Row[]): SearchDayClicks[] {
  const byDay = new Map(rows.map((row) => [row.keys[0] ?? '', row]));
  const all: SearchDayClicks[] = [];
  for (let day = period.start; day <= period.end; day = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) all.push({ day, clicks: byDay.get(day)?.clicks ?? 0, impressions: byDay.get(day)?.impressions ?? 0 });
  return all;
}

/** A short, steady name for a page address, for the key a view is kept under. */
export function keyOf(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

