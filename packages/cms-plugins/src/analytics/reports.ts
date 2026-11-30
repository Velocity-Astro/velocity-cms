/**
 * The reports the Analytics plugin shows, as plain data: what is asked of Google Analytics and
 * Search Console for a period, and what their answers become. No requests here, so every part
 * is tested with Google's answers as they come.
 */

/** The periods a person can choose, in days, each ending yesterday: today is not over yet. */
export const RANGES = [7, 28, 90] as const;
export type RangeDays = (typeof RANGES)[number];

export const isRange = (value: unknown): value is RangeDays => RANGES.some((range) => String(range) === String(value));

/** A day as Google writes it in a request: `2026-11-29`. */
export type Day = string;

export interface Period {
  readonly start: Day;
  readonly end: Day;
}

export interface Periods {
  readonly days: RangeDays;
  readonly now: Period;
  /** The same number of days just before. */
  readonly before: Period;
}

const dayOf = (at: Date) => at.toISOString().slice(0, 10);
const back = (day: Day, days: number) => dayOf(new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000));

/** The period ending yesterday, and the one before it, as of `now`. */
export function periodsOf(days: RangeDays, now: Date): Periods {
  const end = back(dayOf(now), 1);
  const start = back(end, days - 1);
  const beforeEnd = back(start, 1);
  return { days, now: { start, end }, before: { start: back(beforeEnd, days - 1), end: beforeEnd } };
}

/** Every day of a period, oldest first. */
export function daysOf(period: Period): Day[] {
  const all: Day[] = [];
  for (let day = period.start; day <= period.end; day = back(day, -1)) all.push(day);
  return all;
}

/* --- Google Analytics -------------------------------------------------------- */

export interface TrafficTotals {
  /** Active users: people who came, each counted once. */
  readonly visitors: number;
  readonly sessions: number;
  readonly views: number;
  /** Of the sessions, how many were engaged (longer than ten seconds, or more than one page): 0 to 1. */
  readonly engagementRate: number;
  /** How long each visitor spent on the site, on average, in seconds. */
  readonly engagedSeconds: number;
}

export interface TrafficDay {
  readonly day: Day;
  readonly visitors: number;
  readonly sessions: number;
}

export interface Ranked {
  readonly name: string;
  readonly value: number;
}

export interface TopPage {
  /** The page's path, written one way: `/premium` and `/premium/` are one page. */
  readonly path: string;
  /** What the page was called when it was seen most, or empty when Google has none. */
  readonly title: string;
  readonly views: number;
  /** Visitors who saw it. A person who saw it under two of its addresses is counted under each. */
  readonly visitors: number;
}

export interface TrafficReport {
  readonly totals: TrafficTotals;
  readonly before: TrafficTotals;
  readonly days: readonly TrafficDay[];
  /** Visitors on each day of the period before, oldest first. */
  readonly daysBefore: readonly number[];
  readonly pages: readonly TopPage[];
  /** Sessions by kind of source: Organic Search, Direct, Referral… */
  readonly channels: readonly Ranked[];
  /** Sessions by where they came from: google, bing.com, a newsletter… */
  readonly sources: readonly Ranked[];
  /** Visitors by country, by the country's English name as Google gives it. */
  readonly countries: readonly Ranked[];
  /** Visitors by kind of device: desktop, mobile, tablet. */
  readonly devices: readonly Ranked[];
}

const TOP_PAGES = 10;
/** Rows asked for to find the top pages: one page may be several rows (two addresses, two titles). */
const PAGE_ROWS = 100;
const TOP_SOURCES = 8;
const TOP_COUNTRIES = 8;
const TOTALS = ['activeUsers', 'sessions', 'screenPageViews', 'engagementRate', 'userEngagementDuration'] as const;

/** The seven reports one look at the traffic takes. Google takes five at a time, so they go in two batches. */
export function analyticsRequests(periods: Periods): unknown[] {
  const now = { startDate: periods.now.start, endDate: periods.now.end, name: 'now' };
  const before = { startDate: periods.before.start, endDate: periods.before.end, name: 'before' };
  const top = (metricName: string) => [{ metric: { metricName }, desc: true }];
  return [
    { dateRanges: [now, before], metrics: TOTALS.map((name) => ({ name })) },
    { dateRanges: [now, before], dimensions: [{ name: 'date' }], metrics: [{ name: 'activeUsers' }, { name: 'sessions' }], limit: 400 },
    { dateRanges: [now], dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }], metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }], orderBys: top('screenPageViews'), limit: PAGE_ROWS },
    { dateRanges: [now], dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }], orderBys: top('sessions'), limit: TOP_SOURCES },
    { dateRanges: [now], dimensions: [{ name: 'sessionSource' }], metrics: [{ name: 'sessions' }], orderBys: top('sessions'), limit: TOP_SOURCES },
    { dateRanges: [now], dimensions: [{ name: 'country' }], metrics: [{ name: 'activeUsers' }], orderBys: top('activeUsers'), limit: TOP_COUNTRIES },
    { dateRanges: [now], dimensions: [{ name: 'deviceCategory' }], metrics: [{ name: 'activeUsers' }], orderBys: top('activeUsers'), limit: TOP_SOURCES },
  ];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const number = (value: unknown) => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
};
/** Text from Google, kept short and plain: it is shown, never trusted. */
const text = (value: unknown, longest = 300) => (typeof value === 'string' ? value.slice(0, longest) : '');

interface Row {
  readonly dimensions: string[];
  readonly metrics: number[];
}

function rowsOf(report: unknown): Row[] {
  return list(isRecord(report) ? report['rows'] : undefined).flatMap((row) =>
    isRecord(row)
      ? [
          {
            dimensions: list(row['dimensionValues']).map((one) => text(isRecord(one) ? one['value'] : undefined)),
            metrics: list(row['metricValues']).map((one) => number(isRecord(one) ? one['value'] : undefined)),
          },
        ]
      : [],
  );
}

const NO_TRAFFIC: TrafficTotals = { visitors: 0, sessions: 0, views: 0, engagementRate: 0, engagedSeconds: 0 };

function totalsOf(row: Row | undefined): TrafficTotals {
  if (!row) return NO_TRAFFIC;
  const [visitors = 0, sessions = 0, views = 0, engagementRate = 0, engaged = 0] = row.metrics;
  return { visitors, sessions, views, engagementRate, engagedSeconds: visitors > 0 ? engaged / visitors : 0 };
}

/**
 * A page's path written one way: without a slash at the end (but `/` itself), so `/premium` and
 * `/premium/` are one page. What follows a `?` or `#` is part of another page and is kept.
 */
export function pagePath(path: string): string {
  const at = path.search(/[?#]/);
  const [bare, rest] = at === -1 ? [path, ''] : [path.slice(0, at), path.slice(at)];
  const trimmed = bare.length > 1 ? bare.replace(/\/+$/, '') : bare;
  return `${trimmed || '/'}${rest}`;
}

/** The top pages from rows of path, title, views and visitors: each path once, under the title it was seen most by. */
function topPagesOf(rows: readonly Row[]): TopPage[] {
  const pages = new Map<string, { views: number; visitors: number; title: string; titleViews: number }>();
  for (const row of rows) {
    const path = pagePath(row.dimensions[0] ?? '');
    const title = row.dimensions[1] ?? '';
    const [views = 0, visitors = 0] = row.metrics;
    const page = pages.get(path) ?? { views: 0, visitors: 0, title: '', titleViews: -1 };
    const named = title !== '' && title !== '(not set)' && views > page.titleViews;
    pages.set(path, { views: page.views + views, visitors: page.visitors + visitors, title: named ? title : page.title, titleViews: named ? views : page.titleViews });
  }
  return [...pages]
    .map(([path, page]) => ({ path, title: page.title, views: page.views, visitors: page.visitors }))
    .sort((a, b) => b.views - a.views)
    .slice(0, TOP_PAGES);
}

/** `20261129` as `2026-11-29`. */
const dayFrom = (value: string) => (/^\d{8}$/.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : value);

/** What Google Analytics answered to `analyticsRequests`, as the traffic report. A day with nothing counts as nothing. */
export function trafficFrom(answer: unknown, periods: Periods): TrafficReport {
  const reports = list(isRecord(answer) ? answer['reports'] : undefined);
  const [totals, daily, pages, channels, sources, countries, devices] = [0, 1, 2, 3, 4, 5, 6].map((index) => rowsOf(reports[index]));
  // With two periods, Google adds which one a row is for as the last dimension.
  const inRange = (rows: Row[] | undefined, name: string) => (rows ?? []).filter((row) => row.dimensions[row.dimensions.length - 1] === name);
  const byDay = (name: string) => new Map(inRange(daily, name).map((row) => [dayFrom(row.dimensions[0] ?? ''), row.metrics]));
  const nowDays = byDay('now');
  const beforeDays = byDay('before');
  const ranked = (rows: Row[] | undefined): Ranked[] => (rows ?? []).map((row) => ({ name: row.dimensions[0] || '(not set)', value: row.metrics[0] ?? 0 }));
  return {
    totals: totalsOf(inRange(totals, 'now')[0]),
    before: totalsOf(inRange(totals, 'before')[0]),
    days: daysOf(periods.now).map((day) => ({ day, visitors: nowDays.get(day)?.[0] ?? 0, sessions: nowDays.get(day)?.[1] ?? 0 })),
    daysBefore: daysOf(periods.before).map((day) => beforeDays.get(day)?.[0] ?? 0),
    pages: topPagesOf(pages ?? []),
    channels: ranked(channels),
    sources: ranked(sources),
    countries: ranked(countries),
    devices: ranked(devices),
  };
}

/* --- Search Console ------------------------------------------------------------ */

export interface SearchTotals {
  readonly clicks: number;
  readonly impressions: number;
  /** Clicks for each time the site was shown: 0 to 1. */
  readonly ctr: number;
  /** Where the site stood in results, on average: 1 is the top. 0 when it was never shown. */
  readonly position: number;
}

export interface SearchDay {
  readonly day: Day;
  readonly clicks: number;
  readonly impressions: number;
}

export interface SearchRow extends SearchTotals {
  /** What was searched for, or the page that was shown. */
  readonly key: string;
}

export interface SearchReport {
  readonly totals: SearchTotals;
  readonly before: SearchTotals;
  readonly days: readonly SearchDay[];
  /** Clicks on each day of the period before, oldest first. */
  readonly daysBefore: readonly number[];
  readonly queries: readonly SearchRow[];
  readonly pages: readonly SearchRow[];
}

const TOP_SEARCHES = 25;
const TOP_SEARCH_PAGES = 10;

/** The four questions one look at search takes. `dataState: 'all'` includes the last days, which Google is still counting. */
export function searchQueries(periods: Periods): { readonly now: object; readonly before: object; readonly queries: object; readonly pages: object } {
  const of = (period: Period) => ({ startDate: period.start, endDate: period.end, dataState: 'all' });
  return {
    now: { ...of(periods.now), dimensions: ['date'], rowLimit: 500 },
    before: { ...of(periods.before), dimensions: ['date'], rowLimit: 500 },
    queries: { ...of(periods.now), dimensions: ['query'], rowLimit: TOP_SEARCHES },
    pages: { ...of(periods.now), dimensions: ['page'], rowLimit: TOP_SEARCHES * 2 },
  };
}

function searchRowsOf(answer: unknown): SearchRow[] {
  return list(isRecord(answer) ? answer['rows'] : undefined).flatMap((row) =>
    isRecord(row)
      ? [{ key: text(list(row['keys'])[0]), clicks: number(row['clicks']), impressions: number(row['impressions']), ctr: number(row['ctr']), position: number(row['position']) }]
      : [],
  );
}

/** The whole of a run of days: clicks and impressions added up, the position weighed by how often each day was shown. */
function summed(rows: readonly SearchRow[]): SearchTotals {
  const clicks = rows.reduce((sum, row) => sum + row.clicks, 0);
  const impressions = rows.reduce((sum, row) => sum + row.impressions, 0);
  const placed = rows.reduce((sum, row) => sum + row.position * row.impressions, 0);
  return { clicks, impressions, ctr: impressions > 0 ? clicks / impressions : 0, position: impressions > 0 ? placed / impressions : 0 };
}

/** Pages Search Console names by their whole address, each once whichever way its path was written. */
function searchPagesOf(rows: readonly SearchRow[]): SearchRow[] {
  const byPage = new Map<string, SearchRow[]>();
  for (const row of rows) {
    let key = row.key;
    try {
      const url = new URL(row.key);
      key = `${url.origin}${pagePath(`${url.pathname}${url.search}`)}`;
    } catch {
      // Not an address: kept as it came.
    }
    byPage.set(key, [...(byPage.get(key) ?? []), row]);
  }
  return [...byPage]
    .map(([key, same]) => ({ key, ...summed(same) }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, TOP_SEARCH_PAGES);
}

/** What Search Console answered to `searchQueries`, as the search report. */
export function searchFrom(answers: { readonly now: unknown; readonly before: unknown; readonly queries: unknown; readonly pages: unknown }, periods: Periods): SearchReport {
  const now = searchRowsOf(answers.now);
  const before = searchRowsOf(answers.before);
  const nowByDay = new Map(now.map((row) => [row.key, row]));
  const beforeByDay = new Map(before.map((row) => [row.key, row]));
  return {
    totals: summed(now),
    before: summed(before),
    days: daysOf(periods.now).map((day) => ({ day, clicks: nowByDay.get(day)?.clicks ?? 0, impressions: nowByDay.get(day)?.impressions ?? 0 })),
    daysBefore: daysOf(periods.before).map((day) => beforeByDay.get(day)?.clicks ?? 0),
    queries: searchRowsOf(answers.queries),
    pages: searchPagesOf(searchRowsOf(answers.pages)),
  };
}
