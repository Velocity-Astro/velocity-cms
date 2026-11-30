/**
 * What the SEO plugin's Overview is made of, as plain data and plain functions: what a page says
 * in words (for whoever writes its search text), the dots of the place and click chart, and what
 * to do next. Every rule is tested with figures as they come.
 */
import type { SeoProblem } from './analyse.js';
import { expectedCtr, shownEnough, type PageLine, type SearchRange } from './search.js';

/** Keys whose text is never a page's words: the kind of a part, a link's address, an id. */
const NOT_WORDS = new Set(['type', 'id', 'href', 'url', 'src', 'block', 'key', 'slug', 'image', 'icon', 'look', 'variant', 'theme']);

/**
 * The words an entry's values hold, in order, as one plain text: what a page says, for whoever
 * writes its title and description. Text of formatted fields is found where it is kept; names of
 * kinds, addresses and ids are left out.
 */
export function plainWords(data: unknown, most = 4000): string {
  const found: string[] = [];
  let length = 0;
  const visit = (value: unknown, key: string | undefined, depth: number) => {
    if (length >= most || depth > 12) return;
    if (typeof value === 'string') {
      const text = value.replace(/\s+/g, ' ').trim();
      if (text === '' || (key !== undefined && NOT_WORDS.has(key)) || /^(https?:|\/|#|data:|mailto:|tel:)/i.test(text)) return;
      // A word with no space is a name, a choice or a key unless formatted text holds it.
      if (key !== 'text' && !text.includes(' ')) return;
      found.push(text);
      length += text.length + 1;
      return;
    }
    if (Array.isArray(value)) for (const item of value) visit(item, key, depth + 1);
    else if (typeof value === 'object' && value !== null) for (const [name, inner] of Object.entries(value)) visit(inner, name, depth + 1);
  };
  visit(data, undefined, 0);
  return found.join(' ').slice(0, most);
}

/** One dot of the chart of place against click-through: a page Google showed often enough to judge. */
export interface SeoPoint {
  readonly path: string;
  readonly name: string;
  readonly id?: string;
  readonly position: number;
  /** 0 to 1. */
  readonly ctr: number;
  readonly impressions: number;
  readonly clicks: number;
  /** Clicked less than half as often as a result at its place usually is. */
  readonly isLow: boolean;
}

/** The pages shown often enough to judge, as dots: the most shown first, at most `most`. */
export function pointsOf(days: SearchRange, pages: readonly (PageLine & { readonly entry?: { readonly id: string; readonly name: string } })[], most = 150): SeoPoint[] {
  const enough = Math.max(5, Math.round(shownEnough(days) / 2));
  return pages
    .filter((page) => page.impressions >= enough && page.position > 0 && page.position <= 50)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, most)
    .map((page) => ({
      path: page.path,
      name: page.entry?.name ?? page.path,
      ...(page.entry && { id: page.entry.id }),
      position: Math.round(page.position * 10) / 10,
      ctr: page.ctr,
      impressions: page.impressions,
      clicks: page.clicks,
      isLow: page.impressions >= shownEnough(days) && page.position <= 20 && page.ctr < expectedCtr(page.position) * 0.5,
    }));
}

/** What a person can do next, most worth it first. The editor words each one and gives it its button. */
export type SeoActionKind =
  | 'connect-google'
  | 'review-suggestions'
  | 'shorten-descriptions'
  | 'write-descriptions'
  | 'write-titles'
  | 'rewrite-low-ctr'
  | 'not-indexed'
  | 'check-index'
  | 'submit-sitemap'
  | 'sitemap-errors'
  | 'missing-pages'
  | 'agent-waiting';

export interface SeoAction {
  readonly kind: SeoActionKind;
  readonly count: number;
  /** The entries it is about, for a button that acts on them at once. */
  readonly ids?: readonly string[];
}

/** One entry's text problems, by id. */
export interface TextFinding {
  readonly id: string;
  readonly problems: readonly SeoProblem[];
}

export interface ActionsInput {
  readonly findings: readonly TextFinding[];
  readonly suggestions: number;
  /** Entries waiting for the connected agent to write for them. */
  readonly asked: number;
  readonly search?: { readonly lowCtrIds: readonly string[]; readonly missingPages: number };
  readonly index?: { readonly notIndexed: number; readonly unchecked: number };
  readonly sitemaps?: { readonly count: number; readonly errors: number };
  /** Google is not connected under Analytics, or its Search Console site is not chosen. */
  readonly googleOff: boolean;
}

/** What to do next, in the order it is worth doing. */
export function actionsFor(input: ActionsInput): SeoAction[] {
  const ids = (problem: SeoProblem | readonly SeoProblem[]) => input.findings.filter((finding) => finding.problems.some((one) => (typeof problem === 'string' ? one === problem : problem.includes(one)))).map((finding) => finding.id);
  const actions: SeoAction[] = [];
  const add = (kind: SeoActionKind, count: number, of?: readonly string[]) => {
    if (count > 0) actions.push({ kind, count, ...(of && { ids: of }) });
  };
  add('review-suggestions', input.suggestions);
  add('agent-waiting', input.asked);
  const long = ids('long-description');
  add('shorten-descriptions', long.length, long);
  const missing = ids('no-description');
  add('write-descriptions', missing.length, missing);
  const titles = ids(['no-title', 'long-title']);
  add('write-titles', titles.length, titles);
  if (input.search) add('rewrite-low-ctr', input.search.lowCtrIds.length, input.search.lowCtrIds);
  if (input.index) {
    add('not-indexed', input.index.notIndexed);
    add('check-index', input.index.unchecked);
  }
  if (input.sitemaps) {
    if (input.sitemaps.count === 0) actions.push({ kind: 'submit-sitemap', count: 1 });
    add('sitemap-errors', input.sitemaps.errors);
  }
  if (input.search) add('missing-pages', input.search.missingPages);
  if (input.googleOff) actions.push({ kind: 'connect-google', count: 1 });
  return actions;
}
