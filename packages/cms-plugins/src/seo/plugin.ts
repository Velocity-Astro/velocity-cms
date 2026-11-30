import { ConflictError, NotFoundError, ValidationError, definePlugin, hasOwnPages, liveFields, pageAddress, type Actor, type ContentTypeDef, type Entry, type PageHead, type PluginContext } from '@velocity-astro/cms-core';
import { analyse, type SeoConfig, type SeoOverrides } from './analyse.js';
import { seoEditor, type SeoFinding } from './editor.js';
import { byPath, candidateSearches, LISTED, opportunitiesIn, rangeOf, tipsFor, wordsOf, type Figures, type Line, type MissingPage, type Opportunities, type Opportunity, type SearchRange, type Tip } from './search.js';

/** What search engines show before they cut a title or a description short, near enough. */
const MAX_TITLE = 60;
const MAX_DESCRIPTION = 160;
/** The keys a description field usually has, when the owner names none. */
const DESCRIPTION_KEYS = ['description', 'summary', 'excerpt', 'intro'];
/** How many entries of one type the review reads. More than this and the list says so by its count. */
const REVIEWED_PER_TYPE = 500;

const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Where what was written for one entry is kept in the plugin's store. */
const WRITTEN = 'written:';
const LONGEST_TITLE = 200;
const LONGEST_DESCRIPTION = 500;

/** What is kept for an entry, read back with nothing taken on trust. */
function writtenOf(stored: unknown): SeoOverrides {
  if (typeof stored !== 'object' || stored === null) return {};
  const { title, description, hidden } = stored as Record<string, unknown>;
  return { ...(textOf(title) !== '' && { title: textOf(title) }), ...(textOf(description) !== '' && { description: textOf(description) }), ...(hidden === true && { hidden: true }) };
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
  readonly at: string;
}

function suggestionOf(stored: unknown): SeoSuggestion | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { title, description, reason, at } = stored as Record<string, unknown>;
  if (typeof at !== 'string' || (textOf(title) === '' && textOf(description) === '')) return null;
  return { ...(textOf(title) !== '' && { title: textOf(title) }), ...(textOf(description) !== '' && { description: textOf(description) }), ...(textOf(reason) !== '' && { reason: textOf(reason) }), at };
}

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

export type SiteSearch = { readonly status: 'off'; readonly message: string } | ({ readonly status: 'done'; readonly days: SearchRange; readonly at: string; readonly periods: ViewOfPages['periods']; readonly pages: number } & Opportunities);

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
  version: '1.3.0',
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
      help: { en: 'The key of the field that holds a page\'s description. Leave empty to use "description", "summary", "excerpt" or "intro", whichever a content type has.' },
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
      label: { en: 'Google Search Console code' },
      help: { en: 'From Search Console, "HTML tag": only what is inside content="…". Every page then carries it, so Google knows the site is yours.' },
      options: { maxLength: 200 },
    },
    {
      key: 'bingVerification',
      type: 'text',
      label: { en: 'Bing Webmaster Tools code' },
      help: { en: 'From Bing Webmaster Tools, "HTML Meta Tag": only what is inside content="…".' },
      options: { maxLength: 200 },
    },
  ],
  // Two functions that stand alone, sent as the text of one module: the editor's part, and the
  // analysis it shares with the server, so both always judge an entry the same way.
  editor: `const analyse = ${analyse.toString()};\nconst editor = ${seoEditor.toString()};\nexport default (api) => editor(api, analyse);\n`,
  setup(cms) {
    cms.checks.add('publish', async ({ entry, type }) => {
      const config = await configOf(cms);
      if (!config.requireDescription) return [];
      const fields = liveFields(type.fields);
      const field = config.descriptionKeys.map((key) => fields.find((candidate) => candidate.key === key && candidate.type === 'text')).find((candidate) => candidate !== undefined);
      // A type with no description field has nothing to fill in.
      if (!field || textOf(entry.data[field.key]) !== '') return [];
      // One written for search engines counts.
      if (writtenOf(await cms.store.get(`${WRITTEN}${entry.id}`)).description !== undefined) return [];
      return [{ path: [field.key], message: 'Write a description before publishing. Search engines show it under the page\'s title.' }];
    });

    cms.routes.add('GET', '/config', () => configOf(cms));

    // What the page of an entry says about itself: what was written for it here, and the
    // owner's title ending. A page that is not an entry's own is left as the template made it.
    // Every page, an entry's or not, carries the site's codes and, when it has no picture of its own, the share image.
    cms.pages.head(async ({ entry }, head) => {
      const site = await siteWideOf(cms, head);
      if (!entry) return site;
      const written = writtenOf(await cms.store.get(`${WRITTEN}${entry.id}`));
      const { titleSuffix } = await configOf(cms);
      const title = written.title ?? head.title;
      return {
        ...site,
        ...(written.title !== undefined && { title: written.title }),
        ...(titleSuffix !== '' && title !== undefined && { fullTitle: `${title}${titleSuffix}` }),
        ...(written.description !== undefined && { description: written.description }),
        ...(written.hidden === true && { noindex: true }),
      };
    });

    cms.routes.add('GET', '/entries/:id', async ({ actor, params }) => {
      // Asked as the person, so what is written for an entry is shown only to someone who may open it.
      const entry = await cms.content.get(actor, params['id'] ?? '');
      return writtenOf(await cms.store.get(`${WRITTEN}${entry.id}`));
    });

    // It shows on the live page at once, with no draft, so it takes someone who may publish.
    cms.routes.add(
      'PUT',
      '/entries/:id',
      async ({ actor, params, body }) => {
        const entry = await cms.content.get(actor, params['id'] ?? '');
        const written = checked(body);
        if (Object.keys(written).length === 0) await cms.store.remove(`${WRITTEN}${entry.id}`);
        else await cms.store.set(`${WRITTEN}${entry.id}`, written);
        await cms.pages.changed();
        return written;
      },
      { requires: 'entry:publish' },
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
      const line = byPath(pages.answer.lines).find((one) => one.path === path);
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

    const siteSearch = async (actor: Actor, days: SearchRange): Promise<SiteSearch> => {
      const pages = await searchOf<ViewOfPages>(actor, { view: 'pages', days: String(days) });
      if (!pages.ok) return { status: 'off', message: pages.message };
      const queries = await searchOf<ViewOfPages>(actor, { view: 'queries', days: String(days) });
      if (!queries.ok) return { status: 'off', message: queries.message };
      const entries = await entriesByPath(actor);
      const lines = byPath(pages.answer.lines).map((line) => {
        const own = entries.get(line.path);
        return own ? { ...line, entry: { id: own.entry.id, typeKey: own.type.key, name: nameOf(own.type, own.entry) } } : line;
      });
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
        await cms.store.set(`${SUGGESTED}${entry.id}`, suggestion);
        return { suggestion, note: 'The person sees it beside the entry, under Search preview, and can use it there.' };
      },
    });

    // Read as the person who asked, so nobody is shown an entry they could not open.
    cms.routes.add('GET', '/review', async ({ actor }) => {
      const config = await configOf(cms);
      const items: SeoFinding[] = [];
      const written = await cms.store.list(WRITTEN);
      let checked = 0;
      // Only what has a page of its own is found by a search engine: menus and settings are left out.
      for (const type of (await cms.schema.list()).filter(hasOwnPages)) {
        const { items: entries } = await cms.content.find(actor, { typeId: type.id, order: 'updated', limit: REVIEWED_PER_TYPE });
        for (const entry of entries) {
          checked += 1;
          const { problems } = analyse(type, entry.data, config, writtenOf(written[`${WRITTEN}${entry.id}`]));
          if (problems.length > 0) items.push({ id: entry.id, typeKey: type.key, typeLabel: type.label['en'] ?? type.key, name: nameOf(type, entry), status: entry.status, problems });
        }
      }
      return { items, checked };
    });
  },
});
