import { CmsError, ConflictError, NotFoundError, ValidationError, definePlugin, hasOwnPages, liveFields, pageAddress, type Actor, type ContentTypeDef, type Entry, type PageHead, type PluginContext, type PluginSettingNote } from '@velocity-astro/cms-core';
import { analyse, type SeoAnalysis, type SeoConfig, type SeoOverrides } from './analyse.js';
import { seoEditor, type SeoFinding } from './editor.js';
import { healthOf, type Health } from './health.js';
import { actionsFor, plainWords, pointsOf, type SeoAction, type SeoPoint } from './overview.js';
import { byPath, candidateSearches, ownHost, expectedCtr, LISTED, opportunitiesIn, pathOf, rangeOf, shownEnough, tipsFor, wordsOf, type Figures, type Line, type MissingPage, type Opportunities, type Opportunity, type PageLine, type SearchRange, type Tip } from './search.js';
import { shortenDescription } from './shorten.js';
import { DEFAULT_MODELS, isModelName, isWriter, PAGES_PER_REQUEST, write, WRITER_NAMES, WriterError, WRITERS, type Writer, type WritingPage } from './writer.js';

/** What search engines show before they cut a title or a description short, near enough. */
const MAX_TITLE = 60;
const MAX_DESCRIPTION = 160;
/** The keys a description field usually has, when the owner names none. */
const DESCRIPTION_KEYS = ['description', 'summary', 'excerpt', 'intro'];
/** How many entries of one type the review reads. More than this and the list says so by its count. */
const REVIEWED_PER_TYPE = 500;

const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Where what was written for one entry is kept in the plugin's store: what its page on the site shows. */
const WRITTEN = 'written:';
/**
 * Where what was written for one entry waits with its draft. It goes on the site when the entry is
 * published, as the rest of the draft does, so saving a draft never changes the live page.
 */
const HELD = 'held:';
const LONGEST_TITLE = 200;
const LONGEST_DESCRIPTION = 500;
const LONGEST_ALT = 300;

/** What is kept for an entry, read back with nothing taken on trust. */
function writtenOf(stored: unknown): SeoOverrides {
  if (typeof stored !== 'object' || stored === null) return {};
  const { title, description, hidden, imageAlt } = stored as Record<string, unknown>;
  return {
    ...(textOf(title) !== '' && { title: textOf(title) }),
    ...(textOf(description) !== '' && { description: textOf(description) }),
    ...(hidden === true && { hidden: true }),
    ...(textOf(imageAlt) !== '' && { imageAlt: textOf(imageAlt) }),
  };
}

/** Whether two sets of what was written say the same. */
function sameWritten(a: SeoOverrides, b: SeoOverrides): boolean {
  return a.title === b.title && a.description === b.description && a.hidden === b.hidden && a.imageAlt === b.imageAlt;
}

/** Checks what the editor sent for an entry, and says which part is wrong. */
function checked(body: unknown): SeoOverrides {
  const given = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const issues = [
    ...(given['title'] !== undefined && typeof given['title'] !== 'string' ? [{ path: ['title'], message: 'The search title must be text.' }] : []),
    ...(textOf(given['title']).length > LONGEST_TITLE ? [{ path: ['title'], message: `The search title can be at most ${LONGEST_TITLE} characters.` }] : []),
    ...(given['description'] !== undefined && typeof given['description'] !== 'string' ? [{ path: ['description'], message: 'The search description must be text.' }] : []),
    ...(textOf(given['description']).length > LONGEST_DESCRIPTION ? [{ path: ['description'], message: `The search description can be at most ${LONGEST_DESCRIPTION} characters.` }] : []),
    ...(given['hidden'] !== undefined && typeof given['hidden'] !== 'boolean' ? [{ path: ['hidden'], message: 'Hiding from search engines is a yes or a no.' }] : []),
    ...(given['imageAlt'] !== undefined && typeof given['imageAlt'] !== 'string' ? [{ path: ['imageAlt'], message: 'What the share image shows must be text.' }] : []),
    ...(textOf(given['imageAlt']).length > LONGEST_ALT ? [{ path: ['imageAlt'], message: `What the share image shows can be at most ${LONGEST_ALT} characters.` }] : []),
  ];
  if (issues.length > 0) throw new ValidationError(`This could not be saved: ${issues[0]?.message ?? ''}`, issues);
  return writtenOf(given);
}

/** The owner's settings, with what the plugin goes by where one is left empty. */
async function configOf(cms: PluginContext): Promise<SeoConfig> {
  const set = await cms.settings.get();
  const key = textOf(set['descriptionField']);
  const longest = set['maxDescription'];
  return {
    titleSuffix: typeof set['titleSuffix'] === 'string' ? set['titleSuffix'] : '',
    descriptionKeys: key === '' ? DESCRIPTION_KEYS : [key],
    maxTitle: MAX_TITLE,
    maxDescription: typeof longest === 'number' && longest > 0 ? longest : MAX_DESCRIPTION,
    requireDescription: set['requireDescription'] === true,
  };
}

/** What the owner set for the whole site: the codes search engines ask for, and the share image for a page with none. */
async function siteWideOf(cms: PluginContext, head: PageHead): Promise<PageHead> {
  const set = await cms.settings.get();
  const google = textOf(set['googleVerification']);
  const bing = textOf(set['bingVerification']);
  const image = textOf(set['shareImage']);
  return {
    ...((google !== '' || bing !== '') && { verification: { ...(google !== '' && { google }), ...(bing !== '' && { bing }) } }),
    ...(image !== '' && head.image === undefined && { image }),
  };
}

/** An entry's name for a list: its title, or its slug when it has none yet. */
function nameOf(type: ContentTypeDef, entry: Entry): string {
  const fields = liveFields(type.fields);
  const field = fields.find((candidate) => candidate.id === type.titlePath?.[0]) ?? fields.find((candidate) => candidate.type === 'text');
  return textOf(field ? entry.data[field.id] : undefined) || entry.slug;
}


/** Where an agent's suggestion for an entry is kept, until a person uses it or puts it away. */
const SUGGESTED = 'suggested:';

/** A title and description an agent suggested for an entry, for a person to use or not. */
export interface SeoSuggestion {
  readonly title?: string;
  readonly description?: string;
  /** Why, in the agent's words: shown as text. */
  readonly reason?: string;
  /** Who wrote it: a rule that only shortened, an AI service with the owner's key, or the connected agent. */
  readonly by?: SuggestedBy;
  readonly at: string;
}

export type SuggestedBy = 'rules' | 'agent' | Writer;
const SUGGESTED_BY: readonly SuggestedBy[] = ['rules', 'agent', ...WRITERS];

function suggestionOf(stored: unknown): SeoSuggestion | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { title, description, reason, at, by } = stored as Record<string, unknown>;
  if (typeof at !== 'string' || (textOf(title) === '' && textOf(description) === '')) return null;
  const who = SUGGESTED_BY.find((one) => one === by);
  return {
    ...(textOf(title) !== '' && { title: textOf(title).slice(0, LONGEST_TITLE) }),
    ...(textOf(description) !== '' && { description: textOf(description).slice(0, LONGEST_DESCRIPTION) }),
    ...(textOf(reason) !== '' && { reason: textOf(reason).slice(0, 500) }),
    ...(who !== undefined && { by: who }),
    at,
  };
}

/** Where a person's ask for the connected agent to write an entry's search text waits, until it does. */
const ASKED = 'asked:';
export type WritingWhat = 'title' | 'description' | 'both';
const WHATS: readonly WritingWhat[] = ['title', 'description', 'both'];
interface AskedFor {
  readonly what: WritingWhat;
  readonly at: string;
}
function askedOf(stored: unknown): AskedFor | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { what, at } = stored as Record<string, unknown>;
  const which = WHATS.find((one) => one === what);
  return which !== undefined && typeof at === 'string' ? { what: which, at } : null;
}
/** How many entries one ask to write for may name: a few requests to an AI service at most. */
const MOST_AT_ONCE = PAGES_PER_REQUEST * 3;
/** The key an owner saves for an AI service to write suggestions with. */
const AI_KEY = 'aiKey';

/** Where an entry's page is: the published version's address, or the draft's when it has not been published. */
function addressOf(type: ContentTypeDef, entry: Entry): string | null {
  const version = entry.published ? { locale: entry.locale, slug: entry.published.slug, data: entry.published.data } : entry;
  // The plugin does not know the site's first language: a language with a pattern of its own uses it, any other the type's.
  return pageAddress(type, version, type.localizedUrlPatterns?.[entry.locale] !== undefined ? '' : entry.locale);
}

/** How Search Console answered, or why it could not be asked. */
type Asked<T> = { readonly ok: true; readonly answer: T } | { readonly ok: false; readonly message: string };

interface ViewOfPages {
  readonly periods: { readonly now: { readonly start: string; readonly end: string }; readonly before: { readonly start: string; readonly end: string } };
  readonly at: string;
  readonly lines: readonly Line[];
}
interface ViewOfPage {
  readonly at: string;
  readonly totals: Figures;
  readonly before: Figures;
  readonly days: readonly { readonly day: string; readonly clicks: number; readonly impressions: number }[];
  readonly queries: readonly Line[];
}

/** What the editor and agents are told about one entry in search. */
export type EntrySearch =
  | { readonly status: 'off'; readonly message: string }
  | { readonly status: 'no-page' }
  | {
      readonly status: 'done';
      readonly days: SearchRange;
      readonly path: string;
      readonly at: string;
      readonly periods: ViewOfPages['periods'];
      readonly totals: Figures;
      readonly before: Figures;
      readonly daily: ViewOfPage['days'];
      readonly queries: readonly Line[];
      readonly tips: readonly Tip[];
      /** The title and description as search engines show them now. */
      readonly title: string;
      readonly description: string;
    };

/** A page Google showed, with the entry it belongs to when one does. */
type EntryLine = PageLine & { readonly entry?: { readonly id: string; readonly typeKey: string; readonly name: string } };

export type SiteSearch = { readonly status: 'off'; readonly message: string } | ({ readonly status: 'done'; readonly days: SearchRange; readonly at: string; readonly periods: ViewOfPages['periods']; readonly pages: number } & Opportunities);

/** Google's word on a page, as the lists show it. */
interface Inspection {
  readonly verdict: string;
  readonly coverage: string;
  readonly at: string;
  readonly lastCrawl?: string;
  readonly googleCanonical?: string;
}

/**
 * The one level of access Search Console gives an account that has not verified a site. Any
 * other can read the site's figures, which Search Console allows only once it is verified; a
 * site chosen before its level was kept says none, and is read the same way.
 */
const UNVERIFIED = 'siteUnverifiedUser';
/** How many pages one press asks Google about. */
const INSPECTED_AT_ONCE = 10;

type GoogleState = { readonly ok: true; readonly site: string; readonly verified: boolean; readonly email?: string } | { readonly ok: false; readonly message: string };

/** One entry with a page of its own, judged. */
interface Looked {
  readonly type: ContentTypeDef;
  readonly entry: Entry;
  readonly written: SeoOverrides;
  readonly found: SeoAnalysis;
  readonly path: string | null;
}

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const numberOf = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** The ids a request names, checked. */
function idsIn(body: unknown, required: boolean, most = MOST_AT_ONCE): string[] {
  const given = record(body)['ids'];
  const ids = Array.isArray(given) ? [...new Set(given.filter((id): id is string => typeof id === 'string' && id.trim() !== '').map((id) => id.trim()))] : [];
  if ((required && ids.length === 0) || ids.length > most || (given !== undefined && !Array.isArray(given))) {
    throw new ValidationError(`Name the entries by id, ${most} at most at once.`, [{ path: ['ids'], message: `A list of 1 to ${most} entry ids.` }]);
  }
  return ids;
}

/** A path of the site as a whole address under a Search Console site, or `null` when the site names no host. */
function addressIn(site: string, path: string): string | null {
  try {
    if (site.startsWith('sc-domain:')) return new URL(path, `https://${site.slice('sc-domain:'.length)}`).href;
    return new URL(path, site).href;
  } catch {
    return null;
  }
}

/** The site's name as the title ending says it: " | Lakeshore Realty" is Lakeshore Realty. */
const siteNameIn = (suffix: string) => suffix.replace(/^[\s|:·•–—-]+/, '').trim();

interface ViewOfSite {
  readonly at: string;
  readonly periods: ViewOfPages['periods'];
  readonly totals: Figures;
  readonly before: Figures;
  readonly days: readonly { readonly day: string; readonly clicks: number; readonly impressions: number }[];
  readonly daysBefore: readonly { readonly day: string; readonly clicks: number; readonly impressions: number }[];
}

export type OverviewSearch =
  | { readonly status: 'off'; readonly message: string }
  | {
      readonly status: 'done';
      readonly at: string;
      readonly periods: ViewOfPages['periods'];
      readonly totals: Figures;
      readonly before: Figures;
      readonly daily: ViewOfSite['days'];
      readonly dailyBefore: ViewOfSite['days'];
      readonly points: readonly SeoPoint[];
      readonly counts: { readonly lowCtr: number; readonly almostPageOne: number; readonly losingClicks: number; readonly missingPages: number };
    };
export type OverviewIndex =
  | { readonly status: 'off' }
  | { readonly status: 'done'; readonly pages: number; readonly checked: number; readonly indexed: number; readonly notIndexed: readonly { readonly id: string; readonly typeKey: string; readonly name: string; readonly path: string; readonly coverage: string }[] };
export type OverviewSitemaps =
  | { readonly status: 'off'; readonly message?: string }
  | { readonly status: 'done'; readonly at: string; readonly sitemaps: readonly { readonly path: string; readonly lastRead?: string; readonly isPending: boolean; readonly errors: number; readonly warnings: number; readonly addresses: number }[] };

/** The SEO screen's Overview. */
export interface Overview {
  readonly days: SearchRange;
  readonly health: Health;
  readonly text: { readonly checked: number; readonly right: number; readonly problems: { readonly noTitle: number; readonly longTitle: number; readonly noDescription: number; readonly longDescription: number } };
  readonly search: OverviewSearch;
  readonly index: OverviewIndex;
  readonly sitemaps: OverviewSitemaps;
  readonly actions: readonly SeoAction[];
  /** Who writes suggestions when a person asks. */
  readonly writer: Writer | 'agent';
  readonly suggestions: number;
  readonly asked: number;
}

/** One row of the Pages tab. */
export interface PageRow {
  readonly id: string;
  readonly typeKey: string;
  readonly typeLabel: string;
  readonly name: string;
  readonly status: string;
  readonly isPublished: boolean;
  readonly path?: string;
  readonly title: string;
  readonly description: string;
  readonly problems: readonly string[];
  readonly written: { readonly title: boolean; readonly description: boolean; readonly hidden: boolean };
  readonly search?: { readonly clicks: number; readonly impressions: number; readonly ctr: number; readonly position: number; readonly clicksBefore: number };
  readonly index?: Inspection;
  readonly suggestion?: SeoSuggestion;
  readonly asked?: WritingWhat;
}

interface WaitingSuggestion {
  readonly id: string;
  readonly name: string;
  readonly typeLabel: string;
  readonly path?: string;
  /** The title now, without the site's ending, and the description now. */
  readonly title: string;
  readonly description: string;
  readonly titleSuffix: string;
  readonly suggestion: SeoSuggestion;
}

interface WaitingForAgent {
  readonly id: string;
  readonly name: string;
  readonly typeKey: string;
  readonly path?: string;
  readonly what: WritingWhat;
  readonly title: string;
  readonly description: string;
  readonly problems: readonly string[];
  readonly at: string;
}

/**
 * SEO: how each entry will read in search results. It shows a preview beside every entry, lists
 * the entries that still need a title or a description, and can hold a publish back until the
 * description is written. Built on the plugin surface alone, as any plugin is.
 */
export const seo = definePlugin({
  name: 'seo',
  apiVersion: 1,
  label: { en: 'SEO' },
  description: { en: 'Titles and descriptions for search engines: write them per entry with a live preview, review the whole site, and check before publishing. Also the site\'s share image and its Search Console and Bing codes. With Google connected under Analytics, how each page does in search, tips for titles people skip, and the pages worth working on.' },
  version: '1.4.0',
  permissions: ['entry:read'],
  // It comes with the CMS, so it waits for an owner to activate it.
  enabledByDefault: false,
  settings: [
    {
      key: 'titleSuffix',
      type: 'text',
      label: { en: 'Title ending' },
      help: { en: 'Put after the title of every entry\'s page in place of the site\'s own ending, such as " | Lakeshore Realty". Leave empty to keep the site\'s.' },
    },
    {
      key: 'descriptionField',
      type: 'text',
      label: { en: 'Description field' },
      help: { en: 'Only if the description is kept in a field with another name. Leave empty and each content type uses its field called description, summary, excerpt or intro, as listed below.' },
    },
    { key: 'maxDescription', type: 'number', label: { en: 'Longest description' }, help: { en: 'In characters. Search engines cut longer ones short. Leave empty for 160.' }, options: { min: 50, integer: true } },
    { key: 'requireDescription', type: 'boolean', label: { en: 'Require a description before publishing' } },
    {
      key: 'shareImage',
      type: 'image',
      label: { en: 'Share image' },
      help: { en: 'Shown where a page is shared, when the page has no picture of its own. Leave empty to keep what the site draws.' },
    },
    {
      key: 'googleVerification',
      type: 'text',
      label: { en: 'Search Console code' },
      help: { en: 'From Search Console, "HTML tag": only what is inside content="…". Every page then carries it, so Google knows the site is yours.' },
      options: { maxLength: 200 },
    },
    {
      key: 'bingVerification',
      type: 'text',
      label: { en: 'Bing code' },
      help: { en: 'From Bing Webmaster Tools, "HTML Meta Tag": only what is inside content="…".' },
      options: { maxLength: 200 },
    },
    {
      key: 'aiProvider',
      type: 'select',
      label: { en: 'Write suggestions with' },
      help: { en: 'With a key for this service saved below, suggested titles and descriptions are written at once. Without one, long descriptions are shortened and the rest wait for the agent you connected. Nothing goes on the site until a person presses Use.' },
      options: { choices: [...WRITERS], labels: { anthropic: { en: 'Anthropic (Claude)' }, openai: { en: 'OpenAI (ChatGPT)' } } },
    },
    {
      key: 'aiModel',
      type: 'text',
      label: { en: 'Model' },
      help: { en: 'Leave empty for the one named below.' },
      options: { maxLength: 80 },
    },
  ],
  settingsSections: [
    { key: 'search', label: { en: 'Search results' }, fields: ['titleSuffix', 'descriptionField', 'maxDescription', 'requireDescription'] },
    { key: 'sharing', label: { en: 'Sharing' }, fields: ['shareImage'] },
    { key: 'ownership', label: { en: 'Ownership' }, caption: { en: 'Proves to Google and Bing that the site is yours.' }, fields: ['googleVerification', 'bingVerification'] },
    { key: 'suggestions', label: { en: 'Suggestions' }, caption: { en: 'Titles and descriptions that wait for a person to use them.' }, fields: ['aiProvider', 'aiModel'] },
  ],
  secrets: [
    {
      key: AI_KEY,
      optional: true,
      label: { en: 'AI service key' },
      help: { en: 'An API key for the service chosen above: from console.anthropic.com or platform.openai.com. Only the SEO plugin reads it, and only to write suggestions.' },
    },
  ],
  // Two functions that stand alone, sent as the text of one module: the editor's part, and the
  // analysis it shares with the server, so both always judge an entry the same way.
  editor: `const analyse = ${analyse.toString()};\nconst editor = ${seoEditor.toString()};\nexport default (api) => editor(api, analyse);\n`,
  setup(cms) {
    /** What waits with an entry's draft, or undefined when nothing does. An empty one clears what the page shows. */
    const heldOf = async (entryId: string): Promise<SeoOverrides | undefined> => (await heldWithRevision(entryId))?.written;
    /** What waits with an entry's draft, and the revision of the draft it was saved with, when that is known. */
    const heldWithRevision = async (entryId: string): Promise<{ written: SeoOverrides; revision?: number } | undefined> => {
      const stored = await cms.store.get(`${HELD}${entryId}`);
      if (stored === undefined || stored === null) return undefined;
      const revision = (stored as { revision?: unknown }).revision;
      return { written: writtenOf(stored), ...(typeof revision === 'number' && { revision }) };
    };
    /** Keeps what was written with the entry's draft, as of the draft's revision. */
    const hold = (entryId: string, written: SeoOverrides, revision: number) => cms.store.set(`${HELD}${entryId}`, { ...written, held: true, revision });
    /** What the entry's page will show once it is published. */
    const forPublish = async (entryId: string): Promise<SeoOverrides> => (await heldOf(entryId)) ?? writtenOf(await cms.store.get(`${WRITTEN}${entryId}`));
    /**
     * Puts what waited with the draft on the site, when a publish took that draft: the published
     * revision is newer than the one it was saved with. What was saved after that publish waits on.
     */
    const goLive = async (entryId: string, publishedRevision: number): Promise<boolean> => {
      const held = await heldWithRevision(entryId);
      if (held === undefined || (held.revision !== undefined && held.revision >= publishedRevision)) return false;
      if (Object.keys(held.written).length === 0) await cms.store.remove(`${WRITTEN}${entryId}`);
      else await cms.store.set(`${WRITTEN}${entryId}`, held.written);
      await cms.store.remove(`${HELD}${entryId}`);
      await cms.pages.changed();
      return true;
    };
    // Heard after the publish is answered where the host allows it. Until then, or if that work
    // is cut short, what reads the entry's search text moves it over itself (see `liveOf`).
    cms.events.on('entry.published', async ({ entry }) => {
      await goLive(entry.id, entry.published?.revision ?? entry.revision);
    });
    /** What the entry's page shows: what is on the site, or what waited with a draft that has since been published. */
    const liveOf = async (entryId: string, publishedRevision: number | undefined): Promise<SeoOverrides> => {
      if (publishedRevision !== undefined) await goLive(entryId, publishedRevision);
      return writtenOf(await cms.store.get(`${WRITTEN}${entryId}`));
    };

    cms.checks.add('publish', async ({ entry, type }) => {
      const config = await configOf(cms);
      if (!config.requireDescription) return [];
      const fields = liveFields(type.fields);
      const field = config.descriptionKeys.map((key) => fields.find((candidate) => candidate.key === key && candidate.type === 'text')).find((candidate) => candidate !== undefined);
      // A type with no description field has nothing to fill in.
      if (!field || textOf(entry.data[field.key]) !== '') return [];
      // One written for search engines counts: one waiting with this draft goes on the site with it.
      if ((await forPublish(entry.id)).description !== undefined) return [];
      return [{ path: [field.key], message: 'Write a description before publishing. Search engines show it under the page\'s title.' }];
    });

    cms.routes.add('GET', '/config', () => configOf(cms));

    // What the page of an entry says about itself: what was written for it here, and the
    // owner's title ending. A page that is not an entry's own is left as the template made it.
    // Every page, an entry's or not, carries the site's codes and, when it has no picture of its own, the share image.
    cms.pages.head(async ({ entry }, head) => {
      const site = await siteWideOf(cms, head);
      if (!entry) return site;
      // Only an entry with something held is read again, for its published revision.
      const published = (await heldOf(entry.id)) === undefined ? undefined : (await cms.content.get(cms.actor, entry.id).catch(() => null))?.published?.revision;
      const written = await liveOf(entry.id, published);
      const { titleSuffix } = await configOf(cms);
      const title = written.title ?? head.title;
      return {
        ...site,
        ...(written.title !== undefined && { title: written.title }),
        ...(titleSuffix !== '' && title !== undefined && { fullTitle: `${title}${titleSuffix}` }),
        ...(written.description !== undefined && { description: written.description }),
        ...(written.hidden === true && { noindex: true }),
        ...(written.imageAlt !== undefined && { imageAlt: written.imageAlt }),
      };
    });

    // What the editor shows: what waits with the draft, if anything does, and whether it waits.
    cms.routes.add('GET', '/entries/:id', async ({ actor, params }) => {
      // Asked as the person, so what is written for an entry is shown only to someone who may open it.
      const entry = await cms.content.get(actor, params['id'] ?? '');
      const live = await liveOf(entry.id, entry.published?.revision);
      const held = await heldOf(entry.id);
      return held === undefined ? live : { ...held, waits: true };
    });

    // It is kept with the entry's draft, and goes on the site when the entry is published, so it
    // takes what saving a draft takes. What says the same as the live page waits for nothing.
    cms.routes.add(
      'PUT',
      '/entries/:id',
      async ({ actor, params, body }) => {
        const entry = await cms.content.get(actor, params['id'] ?? '');
        const written = checked(body);
        if (sameWritten(written, await liveOf(entry.id, entry.published?.revision))) {
          await cms.store.remove(`${HELD}${entry.id}`);
          return written;
        }
        await hold(entry.id, written, entry.revision);
        return { ...written, waits: true };
      },
      { requires: 'entry:write' },
    );

    /* --- Search Console, through the Analytics plugin's connection ----------------------- */

    /** One view of Search Console, read as `actor` from the Analytics plugin, or why it cannot be. */
    const searchOf = async <T>(actor: Actor, query: Record<string, string>): Promise<Asked<T>> => {
      if (!(await cms.plugins.isOn('analytics'))) return { ok: false, message: 'Activate the Analytics plugin under Plugins and connect Google there: this panel then shows how the page does in Google Search.' };
      try {
        return { ok: true, answer: (await cms.plugins.read(actor, 'analytics', '/search', query)) as T };
      } catch (error) {
        if (error instanceof ConflictError || error instanceof NotFoundError) return { ok: false, message: error.message };
        throw error;
      }
    };

    /** Every page of the site that is an entry's, by path, for whoever asks. */
    const entriesByPath = async (actor: Actor) => {
      const found = new Map<string, { readonly type: ContentTypeDef; readonly entry: Entry }>();
      for (const type of (await cms.schema.list()).filter(hasOwnPages)) {
        const { items } = await cms.content.find(actor, { typeId: type.id, status: 'published', limit: REVIEWED_PER_TYPE });
        for (const entry of items) {
          const path = addressOf(type, entry);
          if (path !== null && !found.has(path)) found.set(path, { type, entry });
        }
      }
      return found;
    };

    const entrySearch = async (actor: Actor, id: string, days: SearchRange): Promise<EntrySearch> => {
      const entry = await cms.content.get(actor, id);
      const type = await cms.schema.get(entry.typeId);
      const path = hasOwnPages(type) ? addressOf(type, entry) : null;
      if (path === null) return { status: 'no-page' };
      const pages = await searchOf<ViewOfPages>(actor, { view: 'pages', days: String(days) });
      if (!pages.ok) return { status: 'off', message: pages.message };
      const line = byPath(pages.answer.lines, ownHost(pages.answer.lines, await entriesByPath(actor))).find((one) => one.path === path);
      const page = line && line.address !== '' ? await searchOf<ViewOfPage>(actor, { view: 'page', days: String(days), page: line.address }) : null;
      if (page && !page.ok) return { status: 'off', message: page.message };
      const found = analyse(type, entry.published?.data ?? entry.data, await configOf(cms), writtenOf(await cms.store.get(`${WRITTEN}${entry.id}`)));
      const totals = page?.answer.totals ?? line ?? { clicks: 0, impressions: 0, ctr: 0, position: 0 };
      const before = page?.answer.before ?? line?.before ?? { clicks: 0, impressions: 0, ctr: 0, position: 0 };
      const queries = page?.answer.queries ?? [];
      return {
        status: 'done',
        days,
        path,
        at: page?.answer.at ?? pages.answer.at,
        periods: pages.answer.periods,
        totals,
        before,
        daily: page?.answer.days ?? [],
        queries,
        tips: tipsFor({ days, figures: totals, before, title: found.title, queries }),
        title: found.title,
        description: found.description,
      };
    };

    /** Every page Google showed in a period, by path, with the entry each belongs to. */
    const linesOf = async (actor: Actor, days: SearchRange): Promise<Asked<{ readonly view: ViewOfPages; readonly lines: readonly EntryLine[] }>> => {
      const pages = await searchOf<ViewOfPages>(actor, { view: 'pages', days: String(days) });
      if (!pages.ok) return pages;
      const entries = await entriesByPath(actor);
      const lines = byPath(pages.answer.lines, ownHost(pages.answer.lines, entries)).map((line) => {
        const own = entries.get(line.path);
        return own ? { ...line, entry: { id: own.entry.id, typeKey: own.type.key, name: nameOf(own.type, own.entry) } } : line;
      });
      return { ok: true, answer: { view: pages.answer, lines } };
    };

    const siteSearch = async (actor: Actor, days: SearchRange): Promise<SiteSearch> => {
      const found = await linesOf(actor, days);
      if (!found.ok) return { status: 'off', message: found.message };
      const pages = { answer: found.answer.view };
      const lines = found.answer.lines;
      const queries = await searchOf<ViewOfPages>(actor, { view: 'queries', days: String(days) });
      if (!queries.ok) return { status: 'off', message: queries.message };
      // A search no page answers: no published entry holds its words, and no page's address names them.
      const paths = lines.map((line) => wordsOf(line.path.replace(/[/-]+/g, ' ')));
      const missingPages: MissingPage[] = [];
      for (const candidate of candidateSearches(days, queries.answer.lines)) {
        if (missingPages.length >= LISTED) break;
        const words = wordsOf(candidate.search);
        if (paths.some((path) => words.every((word) => path.some((part) => part.startsWith(word.slice(0, Math.max(3, word.length - 1))))))) continue;
        const { items } = await cms.content.find(actor, { search: candidate.search, status: 'published', limit: 1 });
        if (items.length === 0) missingPages.push(candidate);
      }
      return { status: 'done', days, at: pages.answer.at, periods: pages.answer.periods, pages: lines.length, ...opportunitiesIn(days, lines), missingPages };
    };

    cms.routes.add('GET', '/entries/:id/search', ({ actor, params, query }) => entrySearch(actor, params['id'] ?? '', rangeOf(query['days'] ?? 28)));
    cms.routes.add('GET', '/search', ({ actor, query }) => siteSearch(actor, rangeOf(query['days'] ?? 28)));

    cms.routes.add('GET', '/entries/:id/suggestion', async ({ actor, params }) => {
      const entry = await cms.content.get(actor, params['id'] ?? '');
      return { suggestion: suggestionOf(await cms.store.get(`${SUGGESTED}${entry.id}`)) };
    });
    cms.routes.add(
      'DELETE',
      '/entries/:id/suggestion',
      async ({ actor, params }) => {
        const entry = await cms.content.get(actor, params['id'] ?? '');
        await cms.store.remove(`${SUGGESTED}${entry.id}`);
        return { suggestion: null };
      },
      { requires: 'entry:write' },
    );

    /* --- Tools for agents ------------------------------------------------------------ */

    const days = { type: 'number', description: 'How many days to look back: 7, 28 or 90. Each is compared with the same number of days before. 28 when left out.', min: 1, max: 90 } as const;
    /** An entry in an opportunity, as an agent reads it: with what search engines show for it now, so it can suggest better. */
    const forAgent = async (opportunity: Opportunity) => {
      if (!opportunity.entry) return opportunity;
      const entry = await cms.content.get(cms.actor, opportunity.entry.id).catch(() => null);
      if (!entry) return opportunity;
      const type = await cms.schema.get(entry.typeId);
      const found = analyse(type, entry.published?.data ?? entry.data, await configOf(cms), writtenOf(await cms.store.get(`${WRITTEN}${entry.id}`)));
      return { ...opportunity, entry: { ...opportunity.entry, searchTitle: found.title, searchDescription: found.description } };
    };

    cms.tools.add({
      name: 'search_opportunities',
      title: 'Find search opportunities',
      description:
        'From Google Search Console: the pages worth working on. lowCtr are shown often but clicked rarely for their place (rewrite their search title and description), almostPageOne sit at places 5 to 15, losingClicks lost clicks since the period before, and missingPages are searches the site shows up for far down that no page answers (ideas for new content). A page that is an entry names it, with its search title and description now. Needs Google connected in the Analytics plugin.',
      input: { days },
      readOnly: true,
      run: async (input, { actor }) => {
        const found = await siteSearch(actor, rangeOf(input['days'] ?? 28));
        if (found.status === 'off') throw new ConflictError(found.message);
        return { ...found, lowCtr: await Promise.all(found.lowCtr.map(forAgent)) };
      },
    });

    cms.tools.add({
      name: 'entry_search',
      title: 'How an entry does in search',
      description:
        'From Google Search Console: clicks, times shown, click-through rate and average place for one entry\'s page, the searches it is found by, and tips. Also its search title and description now. Read it before suggesting a new title and description with seo_suggest_search_text.',
      input: { id: { type: 'string', description: 'The entry\'s id, from list_entries, get_entry or seo_search_opportunities.', required: true }, days },
      readOnly: true,
      run: (input, { actor }) => entrySearch(actor, String(input['id']), rangeOf(input['days'] ?? 28)),
    });

    cms.tools.add({
      name: 'suggest_search_text',
      title: 'Suggest a search title and description',
      description:
        `Suggests a title and description for search engines for one entry, with why. Nothing changes on the site: the person sees the suggestion beside the entry and uses it or not. Write for the searches the page is found by (entry_search), keep the title under ${MAX_TITLE} characters with the site's ending and the description under ${MAX_DESCRIPTION}, and say what the page offers plainly. A new suggestion replaces the one before.`,
      input: {
        id: { type: 'string', description: 'The entry\'s id.', required: true },
        title: { type: 'string', description: 'The suggested search title, without the site\'s ending.', maxLength: LONGEST_TITLE },
        description: { type: 'string', description: 'The suggested search description.', maxLength: LONGEST_DESCRIPTION },
        reason: { type: 'string', description: 'Why, in a sentence the person reads: which searches it answers better.', maxLength: 500 },
      },
      requires: 'entry:write',
      run: async (input, { actor }) => {
        const entry = await cms.content.get(actor, String(input['id']));
        const type = await cms.schema.get(entry.typeId);
        if (!hasOwnPages(type)) throw new ConflictError(`Entries of "${type.key}" have no page of their own, so search engines never show them.`);
        const suggestion = suggestionOf({ title: input['title'], description: input['description'], reason: input['reason'], at: new Date().toISOString() });
        if (suggestion === null) throw new ValidationError('Suggest a title, a description or both.', [{ path: ['title'], message: 'Send a title or a description.' }]);
        await cms.store.set(`${SUGGESTED}${entry.id}`, { ...suggestion, by: 'agent' });
        await cms.store.remove(`${ASKED}${entry.id}`);
        return { suggestion, note: 'The person sees it beside the entry, under Search preview, and in the SEO screen\'s review list, and can use it there.' };
      },
    });

    /* --- Every entry with a page, judged --------------------------------------------- */

    /** Every entry with a page of its own that `actor` may open, judged. Read as the person who asked. */
    const lookAll = async (actor: Actor) => {
      const config = await configOf(cms);
      const written = await cms.store.list(WRITTEN);
      const all: Looked[] = [];
      // Only what has a page of its own is found by a search engine: menus and settings are left out.
      for (const type of (await cms.schema.list()).filter(hasOwnPages)) {
        const { items } = await cms.content.find(actor, { typeId: type.id, order: 'updated', limit: REVIEWED_PER_TYPE });
        for (const entry of items) {
          const kept = writtenOf(written[`${WRITTEN}${entry.id}`]);
          all.push({ type, entry, written: kept, found: analyse(type, entry.data, config, kept), path: addressOf(type, entry) });
        }
      }
      return { all, config };
    };

    cms.routes.add('GET', '/review', async ({ actor }) => {
      const { all } = await lookAll(actor);
      const items: SeoFinding[] = all
        .filter((one) => one.found.problems.length > 0)
        .map(({ type, entry, found }) => ({ id: entry.id, typeKey: type.key, typeLabel: type.label['en'] ?? type.key, name: nameOf(type, entry), status: entry.status, problems: found.problems }));
      return { items, checked: all.length };
    });

    /* --- Google: the connection, the index and the sitemaps ---------------------------- */

    /** Whether Google is connected under Analytics with a Search Console site, as `actor` may know it. */
    const googleOf = async (actor: Actor): Promise<GoogleState> => {
      if (!(await cms.plugins.isOn('analytics'))) return { ok: false, message: 'Activate the Analytics plugin under Plugins and connect Google there.' };
      try {
        const status = record(await cms.plugins.read(actor, 'analytics', '/status'));
        const site = record(status['site']);
        const missing = Array.isArray(status['missing']) ? status['missing'] : [];
        if (status['isConnected'] !== true) return { ok: false, message: 'Connect Google under Analytics to see how the site does in Google Search.' };
        if (typeof site['url'] !== 'string' || missing.includes('search-console')) return { ok: false, message: 'Google is connected under Analytics, but no Search Console site is chosen there yet.' };
        return { ok: true, site: site['url'], verified: site['permission'] !== UNVERIFIED, ...(typeof status['email'] === 'string' && { email: status['email'] }) };
      } catch (error) {
        if (error instanceof CmsError) return { ok: false, message: error.message };
        throw error;
      }
    };

    /** What Google said in the last day about each page, by path. */
    const inspectedOf = async (actor: Actor): Promise<Map<string, Inspection>> => {
      const found = new Map<string, Inspection>();
      try {
        const answer = record(await cms.plugins.read(actor, 'analytics', '/inspected'));
        for (const one of Array.isArray(answer['inspections']) ? answer['inspections'] : []) {
          const inspection = record(one);
          const path = typeof inspection['page'] === 'string' ? pathOf(inspection['page']) : null;
          if (path === null || typeof inspection['verdict'] !== 'string') continue;
          found.set(path, {
            verdict: inspection['verdict'],
            coverage: textOf(inspection['coverage']),
            at: textOf(inspection['at']),
            ...(textOf(inspection['lastCrawl']) !== '' && { lastCrawl: textOf(inspection['lastCrawl']) }),
            ...(textOf(inspection['googleCanonical']) !== '' && { googleCanonical: textOf(inspection['googleCanonical']) }),
          });
        }
      } catch (error) {
        if (!(error instanceof CmsError)) throw error;
      }
      return found;
    };

    /** Asks Google about pages it has said nothing of in the last day, a few at a time: it answers 2,000 a day for a site. */
    cms.routes.add('POST', '/index/check', async ({ actor, body }) => {
      const google = await googleOf(actor);
      if (!google.ok) throw new ConflictError(google.message);
      const wanted = idsIn(body, false);
      const kept = await inspectedOf(actor);
      const { all } = await lookAll(actor);
      const waiting = all.filter((one) => one.entry.published && one.path !== null && !kept.has(one.path) && (wanted.length === 0 || wanted.includes(one.entry.id)));
      let checked = 0;
      for (const one of waiting.slice(0, INSPECTED_AT_ONCE)) {
        const page = addressIn(google.site, one.path ?? '/');
        if (page === null) continue;
        try {
          await cms.plugins.read(actor, 'analytics', '/inspect', { page });
          checked += 1;
        } catch (error) {
          if (error instanceof CmsError && checked === 0) throw error;
          break;
        }
      }
      return { checked, waiting: Math.max(0, waiting.length - checked) };
    });

    /* --- The Overview and the Pages tab -------------------------------------------- */

    const overviewOf = async (actor: Actor, days: SearchRange): Promise<Overview> => {
      const { all } = await lookAll(actor);
      const ids = new Set(all.map((one) => one.entry.id));
      const findings = all.filter((one) => one.found.problems.length > 0).map((one) => ({ id: one.entry.id, problems: one.found.problems }));
      const suggestions = Object.entries(await cms.store.list(SUGGESTED)).filter(([key, value]) => ids.has(key.slice(SUGGESTED.length)) && suggestionOf(value) !== null).length;
      const asked = Object.entries(await cms.store.list(ASKED)).filter(([key, value]) => ids.has(key.slice(ASKED.length)) && askedOf(value) !== null).length;
      const problems = { noTitle: 0, longTitle: 0, noDescription: 0, longDescription: 0 };
      for (const finding of findings) {
        if (finding.problems.includes('no-title')) problems.noTitle += 1;
        if (finding.problems.includes('long-title')) problems.longTitle += 1;
        if (finding.problems.includes('no-description')) problems.noDescription += 1;
        if (finding.problems.includes('long-description')) problems.longDescription += 1;
      }
      const text = { checked: all.length, right: all.length - findings.length, problems };

      const google = await googleOf(actor);
      let search: OverviewSearch = { status: 'off', message: google.ok ? '' : google.message };
      let index: OverviewIndex = { status: 'off' };
      let sitemaps: OverviewSitemaps = { status: 'off' };
      let lowCtrIds: string[] = [];
      let missingPages = 0;
      let judged = 0;
      let clickedWell = 0;
      if (google.ok) {
        const site = await searchOf<ViewOfSite>(actor, { view: 'site', days: String(days) });
        const found = await siteSearch(actor, days);
        const lines = await linesOf(actor, days);
        if (!site.ok || found.status === 'off' || !lines.ok) {
          search = { status: 'off', message: !site.ok ? site.message : found.status === 'off' ? found.message : lines.ok ? '' : lines.message };
        } else {
          lowCtrIds = found.lowCtr.flatMap((one) => (one.entry ? [one.entry.id] : []));
          missingPages = found.missingPages.length;
          for (const line of lines.answer.lines) {
            if (line.impressions < shownEnough(days) || line.position > 20) continue;
            judged += 1;
            if (line.ctr >= expectedCtr(line.position) * 0.5) clickedWell += 1;
          }
          search = {
            status: 'done',
            at: site.answer.at,
            periods: site.answer.periods,
            totals: site.answer.totals,
            before: site.answer.before,
            daily: site.answer.days,
            dailyBefore: site.answer.daysBefore,
            points: pointsOf(days, lines.answer.lines),
            counts: { lowCtr: found.lowCtr.length, almostPageOne: found.almostPageOne.length, losingClicks: found.losingClicks.length, missingPages },
          };
        }
        const kept = await inspectedOf(actor);
        const pages = all.filter((one) => one.entry.published && one.path !== null);
        const inspected = pages.flatMap((one) => {
          const inspection = kept.get(one.path ?? '');
          return inspection ? [{ one, inspection }] : [];
        });
        const notIndexed = inspected.filter(({ inspection }) => inspection.verdict !== 'PASS');
        index = {
          status: 'done',
          pages: pages.length,
          checked: inspected.length,
          indexed: inspected.length - notIndexed.length,
          notIndexed: notIndexed.slice(0, LISTED).map(({ one, inspection }) => ({ id: one.entry.id, typeKey: one.type.key, name: nameOf(one.type, one.entry), path: one.path ?? '', coverage: inspection.coverage })),
        };
        try {
          const answer = record(await cms.plugins.read(actor, 'analytics', '/sitemaps'));
          const list = (Array.isArray(answer['sitemaps']) ? answer['sitemaps'] : []).map(record);
          sitemaps = {
            status: 'done',
            at: textOf(answer['at']),
            sitemaps: list.map((one) => ({
              path: textOf(one['path']),
              ...(textOf(one['lastRead']) !== '' && { lastRead: textOf(one['lastRead']) }),
              isPending: one['isPending'] === true,
              errors: numberOf(one['errors']),
              warnings: numberOf(one['warnings']),
              addresses: numberOf(one['addresses']),
            })),
          };
        } catch (error) {
          if (!(error instanceof CmsError)) throw error;
          sitemaps = { status: 'off', message: error.message };
        }
      }

      const health = healthOf({
        text,
        ...(index.status === 'done' && { index: { checked: index.checked, indexed: index.indexed } }),
        ...(search.status === 'done' && { search: { judged, clickedWell, clicks: search.totals.clicks, clicksBefore: search.before.clicks, gaps: missingPages } }),
      });
      const actions = actionsFor({
        findings,
        suggestions,
        asked,
        ...(search.status === 'done' && { search: { lowCtrIds, missingPages } }),
        ...(index.status === 'done' && { index: { notIndexed: index.checked - index.indexed, unchecked: index.pages - index.checked } }),
        ...(sitemaps.status === 'done' && { sitemaps: { count: sitemaps.sitemaps.length, errors: sitemaps.sitemaps.reduce((sum, one) => sum + one.errors, 0) } }),
        googleOff: !google.ok,
      });
      return { days, health, text, search, index, sitemaps, actions, writer: await writerNameOf(), suggestions, asked };
    };

    cms.routes.add('GET', '/overview', ({ actor, query }) => overviewOf(actor, rangeOf(query['days'] ?? 28)));

    cms.routes.add('GET', '/pages', async ({ actor, query }) => {
      const days = rangeOf(query['days'] ?? 28);
      const { all } = await lookAll(actor);
      const google = await googleOf(actor);
      const lines = google.ok ? await linesOf(actor, days) : null;
      const byPage = new Map(lines?.ok ? lines.answer.lines.map((line) => [line.path, line]) : []);
      const kept = google.ok ? await inspectedOf(actor) : new Map<string, Inspection>();
      const suggested = await cms.store.list(SUGGESTED);
      const asked = await cms.store.list(ASKED);
      const pages: PageRow[] = all.map(({ type, entry, found, written, path }) => {
        const line = path === null ? undefined : byPage.get(path);
        const inspection = path === null ? undefined : kept.get(path);
        const suggestion = suggestionOf(suggested[`${SUGGESTED}${entry.id}`]);
        const waiting = askedOf(asked[`${ASKED}${entry.id}`]);
        return {
          id: entry.id,
          typeKey: type.key,
          typeLabel: type.label['en'] ?? type.key,
          name: nameOf(type, entry),
          status: entry.status,
          isPublished: entry.published !== undefined,
          ...(path !== null && { path }),
          title: found.title,
          description: found.description,
          problems: found.problems,
          written: { title: written.title !== undefined, description: written.description !== undefined, hidden: written.hidden === true },
          ...(line && { search: { clicks: line.clicks, impressions: line.impressions, ctr: line.ctr, position: line.position, clicksBefore: line.before.clicks } }),
          ...(inspection && { index: inspection }),
          ...(suggestion && { suggestion }),
          ...(waiting && { asked: waiting.what }),
        };
      });
      return { days, pages, google: google.ok ? { status: 'done' } : { status: 'off', message: google.message }, writer: await writerNameOf() };
    });

    /* --- Suggestions: written by rule, by an AI service, or by the connected agent ------ */

    /** The AI service the owner saved a key for, or `null`. */
    const writerOf = async (): Promise<{ readonly by: Writer; readonly key: string; readonly model: string } | null> => {
      const key = await cms.secrets.get(AI_KEY);
      if (key === undefined || key.trim() === '') return null;
      const set = await cms.settings.get();
      const by = isWriter(set['aiProvider']) ? set['aiProvider'] : 'anthropic';
      const named = textOf(set['aiModel']);
      return { by, key: key.trim(), model: named !== '' && isModelName(named) ? named : DEFAULT_MODELS[by] };
    };
    /** Who writes when a person asks: the AI service with a saved key, or the connected agent. */
    const writerNameOf = async (): Promise<Writer | 'agent'> => (await writerOf())?.by ?? 'agent';

    /** Writes suggestions for entries, as `actor`, and says how many each way. */
    const suggestFor = async (actor: Actor, ids: readonly string[], what: WritingWhat | 'fix') => {
      const config = await configOf(cms);
      const looked: { readonly one: Looked; readonly what: WritingWhat }[] = [];
      for (const id of ids) {
        const entry = await cms.content.get(actor, id);
        const type = await cms.schema.get(entry.typeId);
        if (!hasOwnPages(type)) continue;
        const written = writtenOf(await cms.store.get(`${WRITTEN}${entry.id}`));
        const found = analyse(type, entry.data, config, written);
        // "fix" writes what is wrong: the title, the description, or both.
        const wrongTitle = found.problems.some((problem) => problem === 'no-title' || problem === 'long-title');
        const wrongDescription = found.problems.some((problem) => problem === 'no-description' || problem === 'long-description');
        const which: WritingWhat = what !== 'fix' ? what : wrongTitle && !wrongDescription ? 'title' : wrongDescription && !wrongTitle ? 'description' : 'both';
        looked.push({ one: { type, entry, written, found, path: addressOf(type, entry) }, what: which });
      }
      const at = new Date().toISOString();
      const writer = await writerOf();
      if (writer) {
        const google = await googleOf(actor);
        let written = 0;
        for (const which of WHATS) {
          const part = looked.filter((one) => one.what === which);
          if (part.length === 0) continue;
          const pages: WritingPage[] = [];
          for (const { one } of part) pages.push({ id: one.entry.id, name: nameOf(one.type, one.entry), address: one.path ?? '', title: one.found.title, description: one.found.description, text: plainWords(one.entry.data), searches: google.ok ? await searchesOf(actor, google.site, one.path) : [] });
          let answer;
          try {
            answer = await write(writer.by, writer.key, writer.model, { what: which, siteName: siteNameIn(config.titleSuffix), titleSuffix: config.titleSuffix, maxTitle: config.maxTitle, maxDescription: config.maxDescription, pages });
          } catch (error) {
            if (error instanceof WriterError) throw new ConflictError(error.message);
            throw error;
          }
          for (const one of answer) {
            await cms.store.set(`${SUGGESTED}${one.id}`, { ...(one.title !== undefined && { title: one.title }), ...(one.description !== undefined && { description: one.description }), ...(one.reason !== undefined && { reason: one.reason }), by: writer.by, at });
            await cms.store.remove(`${ASKED}${one.id}`);
            written += 1;
          }
        }
        return { by: writer.by, written, shortened: 0, asked: 0 };
      }
      // No key: a long description is shortened by rule, and the rest waits for the connected agent.
      let shortened = 0;
      let asked = 0;
      for (const { one, what: which } of looked) {
        const short = which !== 'title' && one.found.problems.includes('long-description') ? shortenDescription(one.found.description, config.maxDescription) : null;
        if (short !== null) {
          await cms.store.set(`${SUGGESTED}${one.entry.id}`, { description: short, reason: 'Cut at the last whole sentence that fits. Nothing was reworded.', by: 'rules', at });
          shortened += 1;
        }
        const left: WritingWhat | null = short === null ? which : which === 'both' ? 'title' : null;
        if (left !== null) {
          await cms.store.set(`${ASKED}${one.entry.id}`, { what: left, at });
          asked += 1;
        }
      }
      return { by: 'agent' as const, written: 0, shortened, asked };
    };

    /** The searches a page is found by most, for whoever writes its text. Nothing when Google cannot be asked. */
    const searchesOf = async (actor: Actor, site: string, path: string | null): Promise<string[]> => {
      const page = path === null ? null : addressIn(site, path);
      if (page === null) return [];
      try {
        const answer = record(await cms.plugins.read(actor, 'analytics', '/search', { view: 'page', days: '28', page }));
        const queries = Array.isArray(answer['queries']) ? answer['queries'].map(record) : [];
        return queries.flatMap((one) => (typeof one['key'] === 'string' ? [one['key']] : [])).slice(0, 8);
      } catch (error) {
        if (error instanceof CmsError) return [];
        throw error;
      }
    };

    // Writing a suggestion changes nothing on the site, so it takes someone who may write.
    cms.routes.add(
      'POST',
      '/suggest',
      async ({ actor, body }) => {
        const given = record(body);
        const what = given['what'] === undefined ? 'fix' : WHATS.find((one) => one === given['what']);
        if (what === undefined) throw new ValidationError('Say what to write: title, description or both.', [{ path: ['what'], message: 'title, description or both.' }]);
        return suggestFor(actor, idsIn(body, true), what);
      },
      { requires: 'entry:write' },
    );

    /** Every suggestion waiting, and every page waiting for the agent, with what search engines show now. */
    const waitingOf = async (actor: Actor) => {
      const config = await configOf(cms);
      const suggested = await cms.store.list(SUGGESTED);
      const asked = await cms.store.list(ASKED);
      const read = async (id: string) => {
        const entry = await cms.content.get(actor, id).catch((error: unknown) => {
          if (error instanceof CmsError) return null;
          throw error;
        });
        if (!entry) return null;
        const type = await cms.schema.get(entry.typeId);
        const written = writtenOf(await cms.store.get(`${WRITTEN}${entry.id}`));
        return { type, entry, written, found: analyse(type, entry.data, config, written), path: addressOf(type, entry) };
      };
      const suggestions: WaitingSuggestion[] = [];
      for (const [key, value] of Object.entries(suggested)) {
        const suggestion = suggestionOf(value);
        const one = suggestion ? await read(key.slice(SUGGESTED.length)) : null;
        if (!suggestion || !one) continue;
        suggestions.push({ id: one.entry.id, name: nameOf(one.type, one.entry), typeLabel: one.type.label['en'] ?? one.type.key, ...(one.path !== null && { path: one.path }), title: one.written.title ?? one.found.ownTitle, description: one.found.description, titleSuffix: config.titleSuffix, suggestion });
      }
      const waiting: WaitingForAgent[] = [];
      for (const [key, value] of Object.entries(asked)) {
        const ask = askedOf(value);
        const one = ask ? await read(key.slice(ASKED.length)) : null;
        if (!ask || !one) continue;
        waiting.push({ id: one.entry.id, name: nameOf(one.type, one.entry), typeKey: one.type.key, ...(one.path !== null && { path: one.path }), what: ask.what, title: one.found.title, description: one.found.description, problems: one.found.problems, at: ask.at });
      }
      return { suggestions: suggestions.sort((a, b) => b.suggestion.at.localeCompare(a.suggestion.at)), asked: waiting, maxTitle: config.maxTitle, maxDescription: config.maxDescription };
    };

    cms.routes.add('GET', '/suggestions', ({ actor }) => waitingOf(actor));

    // Using a suggestion from the review shows on the live page at once, so it takes someone who may publish.
    // One written in the page's editor waits with its draft instead (see PUT /entries/:id).
    cms.routes.add(
      'POST',
      '/suggestions/use',
      async ({ actor, body }) => {
        const given = record(body);
        const items = Array.isArray(given['items']) ? given['items'] : [];
        if (items.length === 0 || items.length > 200) throw new ValidationError('Send the suggestions to use, 200 at most.', [{ path: ['items'], message: 'A list of suggestions.' }]);
        let used = 0;
        for (const item of items) {
          const one = record(item);
          const entry = await cms.content.get(actor, textOf(one['id']));
          const kept = suggestionOf(await cms.store.get(`${SUGGESTED}${entry.id}`));
          // What the person sent wins: they may have changed the words before pressing Use.
          const chosen = checked({ ...(one['title'] !== undefined && { title: one['title'] }), ...(one['description'] !== undefined && { description: one['description'] }) });
          const title = chosen.title ?? (one['title'] === undefined ? kept?.title : undefined);
          const description = chosen.description ?? (one['description'] === undefined ? kept?.description : undefined);
          if (title === undefined && description === undefined) continue;
          const chosenNow = { ...(title !== undefined && { title }), ...(description !== undefined && { description }) };
          const before = writtenOf(await cms.store.get(`${WRITTEN}${entry.id}`));
          await cms.store.set(`${WRITTEN}${entry.id}`, { ...before, ...chosenNow });
          // What waits with a draft takes it too, so the next publish does not take it back.
          const held = await heldWithRevision(entry.id);
          if (held !== undefined) await cms.store.set(`${HELD}${entry.id}`, { ...held.written, ...chosenNow, held: true, ...(held.revision !== undefined && { revision: held.revision }) });
          await cms.store.remove(`${SUGGESTED}${entry.id}`);
          await cms.store.remove(`${ASKED}${entry.id}`);
          used += 1;
        }
        if (used > 0) await cms.pages.changed();
        return { used };
      },
      { requires: 'entry:publish' },
    );

    cms.routes.add(
      'POST',
      '/suggestions/dismiss',
      async ({ actor, body }) => {
        let dismissed = 0;
        for (const id of idsIn(body, true, 200)) {
          const entry = await cms.content.get(actor, id);
          await cms.store.remove(`${SUGGESTED}${entry.id}`);
          await cms.store.remove(`${ASKED}${entry.id}`);
          dismissed += 1;
        }
        return { dismissed };
      },
      { requires: 'entry:write' },
    );

    /* --- Tools for the connected agent ---------------------------------------------- */

    cms.tools.add({
      name: 'audit',
      title: 'Audit the site for search',
      description:
        'The state of the site in search, and the work waiting: a health score out of 100 and what it is made of, the pages a person asked you to write a search title or description for (asked: do these first, with seo_suggest_many), every entry whose title or description is missing or too long, pages Google has not indexed, and how many search opportunities there are (seo_search_opportunities lists them). Suggestions you make wait for a person to use them.',
      input: { days },
      readOnly: true,
      run: async (input, { actor }) => {
        const range = rangeOf(input['days'] ?? 28);
        const overview = await overviewOf(actor, range);
        const waiting = await waitingOf(actor);
        const { all } = await lookAll(actor);
        const problems = all
          .filter((one) => one.found.problems.length > 0)
          .slice(0, 100)
          .map(({ type, entry, found, path }) => ({ id: entry.id, name: nameOf(type, entry), typeKey: type.key, ...(path !== null && { path }), problems: found.problems, title: found.title, description: found.description }));
        return {
          health: overview.health,
          limits: { title: waiting.maxTitle, description: waiting.maxDescription },
          asked: waiting.asked,
          suggestionsWaiting: waiting.suggestions.length,
          problems,
          index: overview.index,
          search: overview.search.status === 'done' ? { totals: overview.search.totals, before: overview.search.before, opportunities: overview.search.counts } : overview.search,
          next: overview.actions,
        };
      },
    });

    cms.tools.add({
      name: 'suggest_many',
      title: 'Suggest search titles and descriptions for many entries',
      description: `Suggests a search title, a description or both for up to 50 entries at once, each with why. Nothing changes on the site: a person reviews them in the SEO screen and uses each or not. Read seo_audit first: write for the pages in "asked", and for what is missing or too long. Keep a title under ${MAX_TITLE} characters with the site's ending and a description under the limit seo_audit gives, in the page's language, from what the page says (get_entry).`,
      input: {
        items: {
          type: 'list',
          description: 'One item for each entry.',
          required: true,
          maxItems: 50,
          items: {
            id: { type: 'string', description: 'The entry\'s id.', required: true },
            title: { type: 'string', description: 'The suggested search title, without the site\'s ending.', maxLength: LONGEST_TITLE },
            description: { type: 'string', description: 'The suggested search description.', maxLength: LONGEST_DESCRIPTION },
            reason: { type: 'string', description: 'Why, in a sentence the person reads.', maxLength: 500 },
          },
        },
      },
      requires: 'entry:write',
      run: async (input, { actor }) => {
        const items = Array.isArray(input['items']) ? input['items'].map(record) : [];
        const at = new Date().toISOString();
        const suggested: string[] = [];
        const refused: { id: string; message: string }[] = [];
        for (const item of items) {
          const id = textOf(item['id']);
          try {
            const entry = await cms.content.get(actor, id);
            const type = await cms.schema.get(entry.typeId);
            if (!hasOwnPages(type)) throw new ConflictError(`Entries of "${type.key}" have no page of their own, so search engines never show them.`);
            const suggestion = suggestionOf({ title: item['title'], description: item['description'], reason: item['reason'], at });
            if (suggestion === null) throw new ValidationError('Suggest a title, a description or both.', [{ path: ['title'], message: 'Send a title or a description.' }]);
            await cms.store.set(`${SUGGESTED}${entry.id}`, { ...suggestion, by: 'agent' });
            await cms.store.remove(`${ASKED}${entry.id}`);
            suggested.push(entry.id);
          } catch (error) {
            if (!(error instanceof CmsError)) throw error;
            refused.push({ id, message: error.message });
          }
        }
        return { suggested: suggested.length, refused, note: 'The person reviews them in the SEO screen, under Pages, and uses each or not.' };
      },
    });

    /* --- What the settings say now --------------------------------------------------- */

    cms.settings.explain(async (actor) => {
      const set = await cms.settings.get();
      const notes: Record<string, PluginSettingNote> = {};
      const google = await googleOf(actor);
      if (google.ok && google.verified) {
        const hasCode = textOf(set['googleVerification']) !== '';
        notes['googleVerification'] = {
          note: hasCode
            ? `Search Console lists ${google.site} as verified. Keep the code: removing it can undo that.`
            : `Not needed: Search Console lists ${google.site} as verified.`,
          folded: true,
        };
        if (textOf(set['bingVerification']) === '') {
          notes['bingVerification'] = { note: 'Not needed: Bing Webmaster Tools can import the site from Search Console.', folded: true };
        }
      } else if (google.ok) {
        notes['googleVerification'] = { note: `Not verified in Search Console yet. Paste its code here, then verify there.` };
      }
      const keys = textOf(set['descriptionField']);
      const used: string[] = [];
      const none: string[] = [];
      for (const type of (await cms.schema.list()).filter(hasOwnPages)) {
        const fields = liveFields(type.fields);
        const field = (keys === '' ? DESCRIPTION_KEYS : [keys]).map((key) => fields.find((candidate) => candidate.key === key && candidate.type === 'text')).find((candidate) => candidate !== undefined);
        const name = type.label['en'] ?? type.key;
        if (field) used.push(`${name} use “${field.label['en'] ?? field.key}”`);
        else none.push(name);
      }
      // Who has none writes in the SEO panel only.
      if (none.length > 0) used.push(`${none.join(' and ')} ${none.length === 1 ? 'has' : 'have'} none`);
      if (used.length > 0) notes['descriptionField'] = { note: `${used.join('. ')}.` };
      const by = isWriter(set['aiProvider']) ? set['aiProvider'] : 'anthropic';
      const model = textOf(set['aiModel']);
      notes['aiModel'] = {
        note: model !== '' && !isModelName(model) ? `"${model}" is not a model's name, so ${DEFAULT_MODELS[by]} is used.` : model === '' ? `Left empty, ${WRITER_NAMES[by]} writes with ${DEFAULT_MODELS[by]}.` : `${WRITER_NAMES[by]} writes with ${model}.`,
      };
      const key = await cms.secrets.get(AI_KEY);
      notes['aiProvider'] = {
        note: key !== undefined && key.trim() !== '' ? `A key is saved: ${WRITER_NAMES[by]} writes suggestions.` : 'No key saved: suggestions wait for your connected agent.',
      };
      if (key === undefined || key.trim() === '') notes['aiModel'] = { ...notes['aiModel'], folded: true };
      return notes;
    });
  },
});
