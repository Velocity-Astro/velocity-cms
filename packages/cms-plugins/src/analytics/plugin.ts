import { CONSENT_MODES, ConflictError, definePlugin, isPageAddress, ValidationError, type ConsentMode, type PageAnalytics, type PluginContext } from '@velocity-astro/cms-core';
import { analyticsEditor } from './editor.js';
import {
  accessTokenFor,
  authorizeUrl,
  challengeOf,
  exchangeCode,
  GoogleError,
  isAnalyticsProperty,
  isRedirectAddress,
  inspectPage,
  isPageOfSite,
  isSearchConsoleSite,
  listProperties,
  listSitemaps,
  listSites,
  querySearchConsole,
  randomToken,
  revoke,
  runAnalyticsReports,
  SCOPE_ANALYTICS,
  SCOPE_SEARCH_CONSOLE,
  type AnalyticsProperty,
  type GoogleClient,
  type PageInspection,
  type SearchConsoleSite,
  type SitemapState,
} from './google.js';
import { isSearchView, keyOf, LONGEST_PAGE, searchViewFrom, searchViewQueries, type SearchAnswer } from './search.js';
import { analyticsRequests, isRange, periodsOf, searchFrom, searchQueries, trafficFrom, type Periods, type RangeDays, type SearchReport, type TrafficReport } from './reports.js';

const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const GA_ID = /^G-[A-Z0-9]{4,20}$/;
const GTM_ID = /^GTM-[A-Z0-9]{4,20}$/;

/** What the owner set, as ids a page may carry. Anything that is not one is left out, not guessed at. */
export function analyticsFrom(set: Readonly<Record<string, unknown>>): PageAnalytics {
  const googleAnalytics = textOf(set['googleAnalytics']).toUpperCase();
  const tagManager = textOf(set['tagManager']).toUpperCase();
  const consent = CONSENT_MODES.find((mode): mode is ConsentMode => mode === set['consent']);
  const privacyUrl = textOf(set['privacyUrl']);
  return {
    ...(GA_ID.test(googleAnalytics) && { googleAnalytics }),
    ...(GTM_ID.test(tagManager) && { tagManager }),
    ...(consent !== undefined && { consent }),
    ...(privacyUrl !== '' && isPageAddress(privacyUrl) && { privacyUrl }),
  };
}

/** What the plugin keeps about the site's Google connection. The client's secret and the lasting token are secrets, never here. */
interface Connection {
  readonly clientId?: string;
  readonly email?: string;
  readonly connectedAt?: string;
  /** What the owner allowed on Google's page. */
  readonly scopes?: readonly string[];
  readonly property?: { readonly id: string; readonly name: string };
  readonly site?: { readonly url: string };
  /** Why the connection stopped working, until the owner connects again. */
  readonly problem?: string;
}

/** What the editor is told: whether the site is connected, and to what. Never a secret. */
export interface AnalyticsStatus {
  /** Whether the person asking may set the connection up: owners only. */
  readonly canManage: boolean;
  readonly hasClient: boolean;
  /** The OAuth client's ID, for an owner checking what is saved. */
  readonly clientId?: string;
  readonly isConnected: boolean;
  readonly email?: string;
  readonly connectedAt?: string;
  readonly property?: { readonly id: string; readonly name: string };
  readonly site?: { readonly url: string };
  /** The parts the owner did not allow on Google's page. */
  readonly missing: readonly ('analytics' | 'search-console')[];
  readonly problem?: string;
}

/** One half of a report: what Google answered, why it could not, or that nothing is chosen for it. */
export type ReportPart<T> = { readonly status: 'done'; readonly report: T } | { readonly status: 'failed'; readonly message: string } | { readonly status: 'off' };

export interface AnalyticsReport {
  readonly days: RangeDays;
  readonly periods: Periods;
  /** When Google was asked. A report is kept a while, so asking again soon costs nothing. */
  readonly at: string;
  readonly traffic: ReportPart<TrafficReport>;
  readonly search: ReportPart<SearchReport>;
}

const CONNECTION = 'google';
const CLIENT_SECRET = 'googleClientSecret';
const REFRESH_TOKEN = 'googleRefreshToken';
const SIGN_IN = 'sign-in:';
// The second shape of a report (with titles, countries and devices): one kept in the first is asked again.
const REPORT = 'report2:';
const OLD_REPORT = 'report:';
/** Search Console views other plugins read, kept as reports are. */
const SEARCH = 'search:';
/** What Google said of one page's place in its index, and the site's sitemaps. */
const INSPECTED = 'inspected:';
const SITEMAPS = 'sitemaps';
/** A page's place in the index changes slowly, and Google answers few of these a day. */
const INSPECTION_KEPT_MS = 24 * 60 * 60_000;
const SITEMAPS_KEPT_MS = 60 * 60_000;
/** How long the owner has on Google's page before the site forgets it asked. */
const SIGN_IN_FOR_MS = 15 * 60_000;
/** How long a report is kept before Google is asked again. Google's own figures move slowly. */
const REPORT_KEPT_MS = 15 * 60_000;
/** How soon a person may ask for a kept report afresh. */
const REFRESH_AFTER_MS = 60_000;
const CLIENT_ID = /^[0-9]{3,40}-[a-z0-9]{8,64}\.apps\.googleusercontent\.com$/;
const LONGEST_CLIENT_SECRET = 200;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const field = (body: unknown, key: string) => (isRecord(body) && typeof body[key] === 'string' ? body[key].trim() : '');

/** The Google side of the plugin: the connection an owner makes, and the reports everyone reads. */
function google(cms: PluginContext) {
  const connection = async (): Promise<Connection> => {
    const kept = await cms.store.get(CONNECTION);
    return isRecord(kept) ? (kept as Connection) : {};
  };
  const save = (next: Connection) => cms.store.set(CONNECTION, next);
  const client = async (): Promise<GoogleClient> => {
    const { clientId } = await connection();
    const clientSecret = await cms.secrets.get(CLIENT_SECRET);
    if (clientId === undefined || clientSecret === undefined) throw new ConflictError('No Google OAuth client is saved. An owner adds one under Analytics.');
    return { clientId, clientSecret };
  };
  /** A fresh access token. A connection Google ended is marked, so the editor asks the owner to connect again. */
  const token = async (): Promise<string> => {
    const refreshToken = await cms.secrets.get(REFRESH_TOKEN);
    if (refreshToken === undefined) throw new ConflictError('Google is not connected. An owner connects it under Analytics.');
    try {
      return await accessTokenFor(await client(), refreshToken);
    } catch (error) {
      if (error instanceof GoogleError && error.isRevoked) {
        await save({ ...(await connection()), problem: error.message });
        await clearReports();
      }
      throw error;
    }
  };
  const clearReports = async () => {
    for (const prefix of [REPORT, OLD_REPORT]) for (const key of Object.keys(await cms.store.list(prefix))) await cms.store.remove(key);
  };
  const forget = async () => {
    const refreshToken = await cms.secrets.get(REFRESH_TOKEN);
    if (refreshToken !== undefined) await revoke(refreshToken);
    await cms.secrets.remove(REFRESH_TOKEN);
    await clearReports();
  };

  const status = async (canManage: boolean): Promise<AnalyticsStatus> => {
    const kept = await connection();
    const isConnected = (await cms.secrets.get(REFRESH_TOKEN)) !== undefined && kept.problem === undefined;
    const scopes = kept.scopes ?? [];
    return {
      canManage,
      hasClient: kept.clientId !== undefined && (await cms.secrets.get(CLIENT_SECRET)) !== undefined,
      ...(canManage && kept.clientId !== undefined && { clientId: kept.clientId }),
      isConnected,
      ...(kept.email !== undefined && { email: kept.email }),
      ...(kept.connectedAt !== undefined && { connectedAt: kept.connectedAt }),
      ...(kept.property !== undefined && { property: kept.property }),
      ...(kept.site !== undefined && { site: kept.site }),
      missing: isConnected ? [...(scopes.includes(SCOPE_ANALYTICS) ? [] : ['analytics' as const]), ...(scopes.includes(SCOPE_SEARCH_CONSOLE) ? [] : ['search-console' as const])] : [],
      ...(kept.problem !== undefined && { problem: kept.problem }),
    };
  };

  /** Asks one half of a report, and says why it failed rather than failing the other half. */
  const part = async <T>(ask: () => Promise<T>): Promise<ReportPart<T>> => {
    try {
      return { status: 'done', report: await ask() };
    } catch (error) {
      if (error instanceof GoogleError || error instanceof ConflictError) return { status: 'failed', message: error.message };
      throw error;
    }
  };

  const report = async (days: RangeDays, fresh: boolean): Promise<AnalyticsReport> => {
    const kept = await connection();
    const property = kept.property?.id;
    const site = kept.site?.url;
    const forWhat = `${property ?? ''}|${site ?? ''}`;
    const cached = await cms.store.get(`${REPORT}${days}`);
    if (isRecord(cached) && cached['for'] === forWhat && typeof cached['at'] === 'string') {
      const age = Date.now() - Date.parse(cached['at']);
      if (age < REPORT_KEPT_MS && !(fresh && age > REFRESH_AFTER_MS)) return cached['report'] as AnalyticsReport;
    }
    const periods = periodsOf(days, new Date());
    if (property === undefined && site === undefined) return { days, periods, at: new Date().toISOString(), traffic: { status: 'off' }, search: { status: 'off' } };
    let access: string | null = null;
    let failure: string | null = null;
    try {
      access = await token();
    } catch (error) {
      if (!(error instanceof GoogleError || error instanceof ConflictError)) throw error;
      failure = error.message;
    }
    const failed = { status: 'failed', message: failure ?? '' } as const;
    const traffic: ReportPart<TrafficReport> =
      property === undefined ? { status: 'off' } : access === null ? failed : await part(async () => trafficFrom(await runAnalyticsReports(access, property, analyticsRequests(periods)), periods));
    const search: ReportPart<SearchReport> =
      site === undefined
        ? { status: 'off' }
        : access === null
          ? failed
          : await part(async () => {
              const asked = searchQueries(periods);
              const [now, before, queries, pages] = await Promise.all([asked.now, asked.before, asked.queries, asked.pages].map((query) => querySearchConsole(access, site, query as Record<string, unknown>)));
              return searchFrom({ now, before, queries, pages }, periods);
            });
    const answer: AnalyticsReport = { days, periods, at: new Date().toISOString(), traffic, search };
    // Only what worked is kept: a failure is asked again next time.
    if (traffic.status !== 'failed' && search.status !== 'failed') await cms.store.set(`${REPORT}${days}`, { for: forWhat, at: answer.at, report: answer });
    return answer;
  };

  cms.routes.add('GET', '/status', ({ can }) => status(can('plugin:manage')));

  cms.routes.add('GET', '/report', ({ query }) => {
    const days = isRange(query['days']) ? (Number(query['days']) as RangeDays) : 28;
    return report(days, query['fresh'] === '1');
  });

  cms.routes.add(
    'PUT',
    '/client',
    async ({ body }) => {
      const clientId = field(body, 'clientId');
      const clientSecret = field(body, 'clientSecret');
      const kept = await connection();
      const issues = [
        ...(CLIENT_ID.test(clientId) ? [] : [{ path: ['clientId'], message: 'Paste the Client ID from Google Cloud. It ends with .apps.googleusercontent.com.' }]),
        ...(clientSecret === '' && (kept.clientId === undefined || (await cms.secrets.get(CLIENT_SECRET)) === undefined) ? [{ path: ['clientSecret'], message: 'Paste the client secret from Google Cloud.' }] : []),
        ...(clientSecret.length > LONGEST_CLIENT_SECRET ? [{ path: ['clientSecret'], message: 'This is too long to be a client secret.' }] : []),
      ];
      if (issues.length > 0) throw new ValidationError(`The OAuth client cannot be saved yet: ${issues[0]?.message ?? ''}`, issues);
      // A connection belongs to the client that made it: a new client starts again.
      const changed = kept.clientId !== clientId || clientSecret !== '';
      if (changed && kept.clientId !== undefined) await forget();
      if (clientSecret !== '') await cms.secrets.set(CLIENT_SECRET, clientSecret);
      await save(changed ? { clientId } : { ...kept, clientId });
      return status(true);
    },
    { requires: 'plugin:manage' },
  );

  cms.routes.add(
    'DELETE',
    '/client',
    async () => {
      await forget();
      await cms.secrets.remove(CLIENT_SECRET);
      await cms.store.remove(CONNECTION);
      return status(true);
    },
    { requires: 'plugin:manage' },
  );

  cms.routes.add(
    'POST',
    '/connect',
    async ({ actor, body }) => {
      const redirectUri = field(body, 'redirectUri');
      if (!isRedirectAddress(redirectUri)) throw new ValidationError('Google can only send you back to this screen of the editor, over https.', [{ path: ['redirectUri'], message: 'Not an address of this screen.' }]);
      const { clientId } = await client();
      // Forget sign-ins that were never finished.
      for (const [key, value] of Object.entries(await cms.store.list(SIGN_IN))) {
        if (!isRecord(value) || typeof value['at'] !== 'number' || Date.now() - value['at'] > SIGN_IN_FOR_MS) await cms.store.remove(key);
      }
      const state = randomToken();
      const verifier = randomToken(48);
      await cms.store.set(`${SIGN_IN}${state}`, { verifier, redirectUri, by: actor.id, at: Date.now() });
      return { url: authorizeUrl({ clientId, redirectUri, state, challenge: await challengeOf(verifier) }) };
    },
    { requires: 'plugin:manage' },
  );

  cms.routes.add(
    'POST',
    '/connect/finish',
    async ({ actor, body }) => {
      const state = field(body, 'state');
      const code = field(body, 'code');
      const key = `${SIGN_IN}${state}`;
      const asked = state === '' ? undefined : await cms.store.get(key);
      if (state !== '') await cms.store.remove(key);
      if (!isRecord(asked) || asked['by'] !== actor.id || typeof asked['at'] !== 'number' || Date.now() - asked['at'] > SIGN_IN_FOR_MS || typeof asked['verifier'] !== 'string' || typeof asked['redirectUri'] !== 'string') {
        throw new ConflictError('This sign-in with Google was not started here, or it took too long. Press Connect Google again.');
      }
      if (code === '') throw new ConflictError('Google did not say yes. Press Connect Google to try again.');
      const granted = await exchangeCode(await client(), { code, verifier: asked['verifier'], redirectUri: asked['redirectUri'] });
      const previous = await cms.secrets.get(REFRESH_TOKEN);
      if (previous !== undefined && previous !== granted.refreshToken) await revoke(previous);
      await cms.secrets.set(REFRESH_TOKEN, granted.refreshToken);
      const { problem: _ended, email: _was, ...kept } = await connection();
      await save({ ...kept, ...(granted.email !== undefined && { email: granted.email }), connectedAt: new Date().toISOString(), scopes: granted.scopes });
      await clearReports();
      return status(true);
    },
    { requires: 'plugin:manage' },
  );

  cms.routes.add(
    'DELETE',
    '/connection',
    async () => {
      await forget();
      const { clientId } = await connection();
      await save(clientId === undefined ? {} : { clientId });
      return status(true);
    },
    { requires: 'plugin:manage' },
  );

  cms.routes.add(
    'GET',
    '/choices',
    async () => {
      const access = await token();
      const [properties, sites] = await Promise.all([part(() => listProperties(access)), part(() => listSites(access))]);
      return { properties, sites };
    },
    { requires: 'plugin:manage' },
  );

  cms.routes.add(
    'PUT',
    '/sources',
    async ({ body }) => {
      const property = field(body, 'property');
      const site = field(body, 'site');
      if (property !== '' && !isAnalyticsProperty(property)) throw new ValidationError('Choose an Analytics property from the list.', [{ path: ['property'], message: 'Choose one from the list.' }]);
      if (site !== '' && !isSearchConsoleSite(site)) throw new ValidationError('Choose a Search Console site from the list.', [{ path: ['site'], message: 'Choose one from the list.' }]);
      // Only what the connected account can read, named as Google names it.
      const access = await token();
      let chosenProperty: AnalyticsProperty | undefined;
      let chosenSite: SearchConsoleSite | undefined;
      if (property !== '') {
        chosenProperty = (await listProperties(access)).find((one) => one.id === property);
        if (!chosenProperty) throw new ValidationError('The connected Google account cannot read that Analytics property.', [{ path: ['property'], message: 'Choose one from the list.' }]);
      }
      if (site !== '') {
        chosenSite = (await listSites(access)).find((one) => one.url === site);
        if (!chosenSite) throw new ValidationError('The connected Google account cannot read that Search Console site.', [{ path: ['site'], message: 'Choose one from the list.' }]);
      }
      const { property: _property, site: _site, ...kept } = await connection();
      await save({ ...kept, ...(chosenProperty && { property: { id: chosenProperty.id, name: chosenProperty.name } }), ...(chosenSite && { site: { url: chosenSite.url, ...(chosenSite.permission !== '' && { permission: chosenSite.permission }) } }) });
      await clearReports();
      return status(true);
    },
    { requires: 'plugin:manage' },
  );

  // Search Console for other plugins, such as SEO: every page and search the site was shown for,
  // or one page in detail. Read with the connection made here, so nobody connects twice. Kept a
  // while, like a report, under the site and the connection it was read with.
  cms.routes.add('GET', '/search', async ({ query }) => {
    const view = isSearchView(query['view']) ? query['view'] : 'pages';
    const days = isRange(query['days']) ? (Number(query['days']) as RangeDays) : 28;
    const page = view === 'page' ? (query['page'] ?? '').trim() : '';
    if (view === 'page' && (page === '' || page.length > LONGEST_PAGE || !/^https?:\/\//.test(page))) throw new ValidationError('Name the page by its whole address, starting with https://.', [{ path: ['page'], message: 'A whole address.' }]);
    const kept = await connection();
    const site = kept.site?.url;
    if (site === undefined) throw new ConflictError('No Search Console site is chosen yet. An owner connects Google and chooses the site under Analytics.');
    const cacheKey = `${SEARCH}${view}:${days}:${keyOf(page)}`;
    const forWhat = `${site}|${kept.connectedAt ?? ''}|${page}`;
    const cached = await cms.store.get(cacheKey);
    if (isRecord(cached) && cached['for'] === forWhat && typeof cached['at'] === 'string' && Date.now() - Date.parse(cached['at']) < REPORT_KEPT_MS && !(query['fresh'] === '1' && Date.now() - Date.parse(cached['at']) > REFRESH_AFTER_MS)) {
      return cached['answer'] as SearchAnswer;
    }
    const access = await token();
    const periods = periodsOf(days, new Date());
    const asked = Object.entries(searchViewQueries(view, periods, page));
    const answers = await Promise.all(asked.map(([, one]) => querySearchConsole(access, site, one)));
    const answer = searchViewFrom(view, Object.fromEntries(asked.map(([name], index) => [name, answers[index]])), { site, periods, at: new Date().toISOString(), page });
    // Old pages kept for one view are forgotten as new ones are kept.
    for (const [key, value] of Object.entries(await cms.store.list(SEARCH))) {
      if (!isRecord(value) || typeof value['at'] !== 'string' || Date.now() - Date.parse(value['at']) > REPORT_KEPT_MS) await cms.store.remove(key);
    }
    await cms.store.set(cacheKey, { for: forWhat, at: answer.at, answer });
    return answer;
  });

  /** The chosen Search Console site, or why there is none. */
  const chosenSite = async () => {
    const kept = await connection();
    const site = kept.site?.url;
    if (site === undefined) throw new ConflictError('No Search Console site is chosen yet. An owner connects Google and chooses the site under Analytics.');
    return { site, forWhat: `${site}|${kept.connectedAt ?? ''}` };
  };

  // What Google knows of one page: whether it is in the index, and why not. Google answers 2,000
  // of these a day for a site, so each is kept a day. With `kept=1` only what is kept is answered
  // (`null` when nothing is), so a list of many pages can be shown at once and asked about a few at a time.
  cms.routes.add('GET', '/inspect', async ({ query }) => {
    const page = (query['page'] ?? '').trim();
    if (page === '' || page.length > LONGEST_PAGE || !/^https?:\/\//.test(page)) throw new ValidationError('Name the page by its whole address, starting with https://.', [{ path: ['page'], message: 'A whole address.' }]);
    const { site, forWhat } = await chosenSite();
    if (!isPageOfSite(page, site)) throw new ValidationError(`That page is not part of the Search Console site ${site}.`, [{ path: ['page'], message: 'A page of the chosen site.' }]);
    const cacheKey = `${INSPECTED}${keyOf(page)}`;
    const cached = await cms.store.get(cacheKey);
    const fresh = isRecord(cached) && cached['for'] === `${forWhat}|${page}` && typeof cached['at'] === 'string' && Date.now() - Date.parse(cached['at']) < INSPECTION_KEPT_MS;
    if (fresh && !(query['fresh'] === '1' && Date.now() - Date.parse(String(cached['at'])) > REFRESH_AFTER_MS)) return { inspection: cached['answer'] as PageInspection };
    if (query['kept'] === '1') return { inspection: null };
    const inspection = await inspectPage(await token(), site, page);
    await cms.store.set(cacheKey, { for: `${forWhat}|${page}`, at: inspection.at, answer: inspection });
    return { inspection };
  });

  // Every page asked about in the last day, at once, so a list of many pages reads them in one go.
  cms.routes.add('GET', '/inspected', async () => {
    const { forWhat } = await chosenSite();
    const kept = await cms.store.list(INSPECTED);
    const inspections = Object.values(kept).flatMap((one) =>
      isRecord(one) && typeof one['for'] === 'string' && one['for'].startsWith(`${forWhat}|`) && typeof one['at'] === 'string' && Date.now() - Date.parse(one['at']) < INSPECTION_KEPT_MS ? [one['answer'] as PageInspection] : [],
    );
    return { inspections };
  });

  // The sitemaps Google has for the site, kept an hour.
  cms.routes.add('GET', '/sitemaps', async ({ query }) => {
    const { site, forWhat } = await chosenSite();
    const cached = await cms.store.get(SITEMAPS);
    if (isRecord(cached) && cached['for'] === forWhat && typeof cached['at'] === 'string' && Date.now() - Date.parse(cached['at']) < SITEMAPS_KEPT_MS && query['fresh'] !== '1') {
      return { sitemaps: cached['answer'] as SitemapState[], at: cached['at'] };
    }
    const sitemaps = await listSitemaps(await token(), site);
    const at = new Date().toISOString();
    await cms.store.set(SITEMAPS, { for: forWhat, at, answer: sitemaps });
    return { sitemaps, at };
  });
}

/**
 * Analytics: which Google Analytics property and Tag Manager container the site is measured with,
 * and whether visitors are asked first. Every page is told the ids (`PageHead.analytics`) and the
 * template writes the tags it has, so nothing a plugin answers is ever a script. Changing them
 * here changes every page at once, with no deploy. Built on the plugin surface alone.
 */
export const analytics = definePlugin({
  name: 'analytics',
  apiVersion: 1,
  label: { en: 'Analytics' },
  description: {
    en: 'Measure the site with Google Analytics or Tag Manager, and ask visitors first with a cookie banner. Connect Google to see visitors, top pages, sources and search traffic from Search Console on Home and in an Analytics screen.',
  },
  version: '3.0.0',
  permissions: [],
  enabledByDefault: false,
  settings: [
    {
      key: 'googleAnalytics',
      type: 'text',
      label: { en: 'Measurement ID' },
      help: { en: 'In Google Analytics: Admin, Data streams, your site. It starts with G-.' },
      options: { maxLength: 30 },
    },
    {
      key: 'tagManager',
      type: 'text',
      label: { en: 'Tag Manager container ID' },
      help: { en: 'Only if you use Tag Manager. It starts with GTM-.' },
      options: { maxLength: 30 },
    },
    {
      key: 'consent',
      type: 'select',
      label: { en: 'Cookie banner' },
      help: { en: 'Leave empty to show no cookie banner.' },
      options: {
        choices: [...CONSENT_MODES],
        labels: {
          opt_out: { en: 'Measure until a visitor says no (asked first in Europe)' },
          consent_mode_v2: { en: 'Wait for a yes, with Google\'s cookieless pings' },
          strict: { en: 'Wait for a yes' },
        },
      },
    },
    {
      key: 'privacyUrl',
      type: 'text',
      label: { en: 'Privacy policy' },
      help: { en: 'Linked from the cookie banner: an address on this site, such as /privacy/, or one starting with https://.' },
      options: { maxLength: 500 },
    },
  ],
  settingsSections: [
    { key: 'measure', label: { en: 'Measuring' }, fields: ['googleAnalytics', 'tagManager'] },
    { key: 'consent', label: { en: 'Asking visitors' }, fields: ['consent', 'privacyUrl'] },
  ],
  // The editor's part stands alone, sent as the text of one module.
  editor: `const editor = ${analyticsEditor.toString()};\nexport default (api) => editor(api);\n`,
  setup(cms) {
    google(cms);
    // The measurement ID, which every page carries anyway, for a plugin that sends Google Analytics events of its own (Sales).
    cms.routes.add('GET', '/measurement', async () => {
      const { googleAnalytics } = analyticsFrom(await cms.settings.get());
      return googleAnalytics === undefined ? {} : { measurementId: googleAnalytics };
    });
    cms.pages.head(async () => {
      const ids = analyticsFrom(await cms.settings.get());
      return Object.keys(ids).length === 0 ? undefined : { analytics: ids };
    });
  },
});
