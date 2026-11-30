import { ConflictError } from '@velocity-astro/cms-core';

/**
 * Google, as the Analytics plugin speaks to it: signing in with the owner's own OAuth client, and
 * reading Google Analytics and Search Console. Every address is fixed here; nothing an owner
 * types chooses where a request goes. An error says which step failed and what to do, and never
 * repeats what Google answered, since an answer may hold a token.
 */

export const GOOGLE_AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE = 'https://oauth2.googleapis.com/revoke';
export const ANALYTICS_ACCOUNTS = 'https://analyticsadmin.googleapis.com/v1beta/accountSummaries';
export const ANALYTICS_DATA = 'https://analyticsdata.googleapis.com/v1beta';
export const SEARCH_CONSOLE = 'https://www.googleapis.com/webmasters/v3';

export const SCOPE_ANALYTICS = 'https://www.googleapis.com/auth/analytics.readonly';
export const SCOPE_SEARCH_CONSOLE = 'https://www.googleapis.com/auth/webmasters.readonly';
/** Read only, and the account's email so the editor can say who connected. */
export const GOOGLE_SCOPES = ['openid', 'email', SCOPE_ANALYTICS, SCOPE_SEARCH_CONSOLE] as const;

/** How long Google has to answer before a request counts as failed. */
const ANSWER_WITHIN_MS = 10_000;

/** Which of Google's services a request was for, so a refusal can name it. */
export type GoogleService = 'sign-in' | 'analytics-admin' | 'analytics-data' | 'search-console';

const SERVICE_NAMES: Readonly<Record<GoogleService, string>> = {
  'sign-in': 'Google sign-in',
  'analytics-admin': 'the Google Analytics Admin API',
  'analytics-data': 'the Google Analytics Data API',
  'search-console': 'the Google Search Console API',
};

/** Google refused, in words an owner can act on. */
export class GoogleError extends ConflictError {
  constructor(
    message: string,
    /** The connection itself was ended: the owner must connect again. */
    readonly isRevoked = false,
  ) {
    super(message);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The reasons Google gives for a refusal, read from its answer's codes alone. */
function reasonsIn(body: unknown): string[] {
  if (!isRecord(body)) return [];
  const error = body['error'];
  const reasons: string[] = [];
  if (typeof error === 'string') reasons.push(error);
  if (isRecord(error)) {
    if (typeof error['status'] === 'string') reasons.push(error['status']);
    for (const list of [error['details'], error['errors']]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) if (isRecord(item) && typeof item['reason'] === 'string') reasons.push(item['reason']);
    }
  }
  return reasons;
}

/** What a refusal from Google means, for the owner. */
export function refusal(service: GoogleService, status: number, body: unknown): GoogleError {
  const reasons = reasonsIn(body);
  const name = SERVICE_NAMES[service];
  if (reasons.includes('invalid_grant')) return new GoogleError('Google ended this connection: it was taken away, or it expired. Connect Google again.', true);
  if (reasons.includes('invalid_client') || reasons.includes('unauthorized_client')) {
    return new GoogleError('Google does not know this OAuth client, or its secret is wrong. Check the client ID and secret under Analytics, Connection.');
  }
  if (reasons.includes('SERVICE_DISABLED') || reasons.includes('accessNotConfigured')) {
    return new GoogleError(`${name[0]?.toUpperCase()}${name.slice(1)} is not switched on in your Google Cloud project. In Google Cloud, open APIs & Services, Library, find it, press Enable, wait a minute and try again.`);
  }
  if (status === 401) return new GoogleError('Google did not accept the connection. Connect Google again.', true);
  if (status === 403) {
    return service === 'search-console'
      ? new GoogleError('The Google account you connected cannot read this Search Console site. Choose another site, or connect an account that can.')
      : new GoogleError('The Google account you connected cannot read this Analytics property. Choose another property, or connect an account that can.');
  }
  if (status === 404) return new GoogleError(`${name[0]?.toUpperCase()}${name.slice(1)} could not find what was asked for. Choose the property or site again.`);
  if (status === 429) return new GoogleError('Google says this site asked too often. Try again in a few minutes.');
  return new GoogleError(`${name[0]?.toUpperCase()}${name.slice(1)} answered ${status}. Try again in a few minutes.`);
}

/** One request to Google, answered as JSON, or a `GoogleError` that says what to do. */
async function ask(service: GoogleService, url: string, init: RequestInit): Promise<unknown> {
  let answer: Response;
  try {
    answer = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
  } catch {
    throw new GoogleError(`${SERVICE_NAMES[service]} could not be reached within ${ANSWER_WITHIN_MS / 1000} seconds. Try again in a moment.`);
  }
  let body: unknown;
  try {
    body = await answer.json();
  } catch {
    body = null;
  }
  if (!answer.ok) throw refusal(service, answer.status, body);
  return body;
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A random string Google cannot guess, for the `state` and the PKCE verifier. */
export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** The PKCE challenge for a verifier (S256). */
export async function challengeOf(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

/** Where the owner is sent to allow the site to read their Analytics and Search Console. */
export function authorizeUrl(input: { readonly clientId: string; readonly redirectUri: string; readonly state: string; readonly challenge: string }): string {
  const url = new URL(GOOGLE_AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    // A refresh token, every time: the site reads reports long after the owner has gone.
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state: input.state,
    code_challenge: input.challenge,
    code_challenge_method: 'S256',
  }).toString();
  return url.toString();
}

/**
 * Whether an address can be where Google sends the owner back: the editor's own page on this
 * site, over https, or on this computer while developing. Google checks it against the client's
 * list too.
 */
export function isRedirectAddress(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  return (url.protocol === 'https:' || (url.protocol === 'http:' && local)) && url.username === '' && url.password === '' && url.search === '' && url.hash === '' && url.pathname.endsWith('/plugins/analytics/overview');
}

export interface GoogleClient {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** What Google hands over when the owner allows the site. */
export interface Granted {
  readonly refreshToken: string;
  readonly accessToken: string;
  /** The Google account's email, when Google said it. */
  readonly email?: string;
  /** What was allowed, since a person may untick a part on Google's page. */
  readonly scopes: readonly string[];
}

/** The email in an ID token Google just handed over. It came straight from Google over TLS, so it is read, not verified. */
function emailOf(idToken: unknown): string | undefined {
  if (typeof idToken !== 'string') return undefined;
  const payload = idToken.split('.')[1];
  if (payload === undefined) return undefined;
  try {
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return isRecord(claims) && typeof claims['email'] === 'string' ? claims['email'] : undefined;
  } catch {
    return undefined;
  }
}

/** Trades the code Google sent the owner back with for the tokens the site keeps. */
export async function exchangeCode(client: GoogleClient, input: { readonly code: string; readonly verifier: string; readonly redirectUri: string }): Promise<Granted> {
  const body = await ask('sign-in', GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.verifier,
      redirect_uri: input.redirectUri,
      client_id: client.clientId,
      client_secret: client.clientSecret,
    }).toString(),
  });
  const answer = isRecord(body) ? body : {};
  const refreshToken = answer['refresh_token'];
  const accessToken = answer['access_token'];
  if (typeof accessToken !== 'string') throw new GoogleError('Google did not hand over a connection. Press Connect Google again.');
  if (typeof refreshToken !== 'string') {
    throw new GoogleError('Google did not hand over a lasting connection. Remove this site under your Google account\'s third-party access, then press Connect Google again.');
  }
  const email = emailOf(answer['id_token']);
  return { refreshToken, accessToken, scopes: typeof answer['scope'] === 'string' ? answer['scope'].split(/\s+/) : [], ...(email !== undefined && { email }) };
}

/** A short-lived access token, from the refresh token the site keeps. */
export async function accessTokenFor(client: GoogleClient, refreshToken: string): Promise<string> {
  const body = await ask('sign-in', GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: client.clientId, client_secret: client.clientSecret }).toString(),
  });
  const token = isRecord(body) ? body['access_token'] : undefined;
  if (typeof token !== 'string') throw new GoogleError('Google did not hand over an access token. Connect Google again.', true);
  return token;
}

/** Tells Google the site no longer holds the connection. A failure is not the owner's problem: the site forgets it either way. */
export async function revoke(refreshToken: string): Promise<void> {
  try {
    await fetch(GOOGLE_REVOKE, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refreshToken }).toString(),
      redirect: 'manual',
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    });
  } catch {
    // Forgotten here all the same; the owner can remove it under their Google account too.
  }
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}`, 'user-agent': 'Velocity-CMS-Analytics/2' });

/** A Google Analytics property the connected account can read. */
export interface AnalyticsProperty {
  /** `properties/123456789`. */
  readonly id: string;
  readonly name: string;
  readonly account: string;
}

/** A Search Console site the connected account can read: `sc-domain:example.com` or `https://example.com/`. */
export interface SearchConsoleSite {
  readonly url: string;
  readonly permission: string;
}

const PROPERTY_ID = /^properties\/\d{1,20}$/;
/** How many pages of accounts are read at most: 200 accounts each. */
const MOST_ACCOUNT_PAGES = 5;

export async function listProperties(token: string): Promise<AnalyticsProperty[]> {
  const found: AnalyticsProperty[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MOST_ACCOUNT_PAGES; page += 1) {
    const url = new URL(ANALYTICS_ACCOUNTS);
    url.searchParams.set('pageSize', '200');
    if (pageToken !== undefined) url.searchParams.set('pageToken', pageToken);
    const body = await ask('analytics-admin', url.toString(), { headers: bearer(token) });
    const answer = isRecord(body) ? body : {};
    for (const account of Array.isArray(answer['accountSummaries']) ? answer['accountSummaries'] : []) {
      if (!isRecord(account)) continue;
      const accountName = typeof account['displayName'] === 'string' ? account['displayName'] : '';
      for (const property of Array.isArray(account['propertySummaries']) ? account['propertySummaries'] : []) {
        if (!isRecord(property) || typeof property['property'] !== 'string' || !PROPERTY_ID.test(property['property'])) continue;
        found.push({ id: property['property'], name: typeof property['displayName'] === 'string' ? property['displayName'] : property['property'], account: accountName });
      }
    }
    pageToken = typeof answer['nextPageToken'] === 'string' && answer['nextPageToken'] !== '' ? answer['nextPageToken'] : undefined;
    if (pageToken === undefined) break;
  }
  return found;
}

export async function listSites(token: string): Promise<SearchConsoleSite[]> {
  const body = await ask('search-console', `${SEARCH_CONSOLE}/sites`, { headers: bearer(token) });
  const entries = isRecord(body) && Array.isArray(body['siteEntry']) ? body['siteEntry'] : [];
  return entries
    .flatMap((entry) => (isRecord(entry) && typeof entry['siteUrl'] === 'string' && isSearchConsoleSite(entry['siteUrl']) ? [{ url: entry['siteUrl'], permission: typeof entry['permissionLevel'] === 'string' ? entry['permissionLevel'] : '' }] : []))
    .filter((site) => site.permission !== 'siteUnverifiedUser')
    .sort((a, b) => a.url.localeCompare(b.url));
}

/** A Search Console site's name as Google writes it: a domain property, or an address prefix over http or https. */
export function isSearchConsoleSite(value: string): boolean {
  if (/^sc-domain:[a-z0-9.-]{1,253}$/i.test(value)) return true;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.username === '' && url.password === '' && url.search === '' && url.hash === '' && value.endsWith('/');
  } catch {
    return false;
  }
}

export function isAnalyticsProperty(value: string): boolean {
  return PROPERTY_ID.test(value);
}

/** How many reports Google Analytics takes in one batch. */
const REPORTS_PER_BATCH = 5;

/** Runs several Google Analytics reports at once. */
export async function runAnalyticsReports(token: string, property: string, requests: readonly unknown[]): Promise<unknown> {
  if (!isAnalyticsProperty(property)) throw new GoogleError('No Analytics property is chosen. Choose one under Analytics, Connection.');
  // Google takes five reports in one batch: more are asked in batches side by side, and answered as one.
  const batches: unknown[][] = [];
  for (let at = 0; at < requests.length; at += REPORTS_PER_BATCH) batches.push(requests.slice(at, at + REPORTS_PER_BATCH));
  const answers = await Promise.all(
    batches.map((batch) =>
      ask('analytics-data', `${ANALYTICS_DATA}/${property}:batchRunReports`, {
        method: 'POST',
        headers: { ...bearer(token), 'content-type': 'application/json' },
        body: JSON.stringify({ requests: batch }),
      }),
    ),
  );
  return { reports: answers.flatMap((answer) => (typeof answer === 'object' && answer !== null && Array.isArray((answer as { reports?: unknown }).reports) ? (answer as { reports: unknown[] }).reports : [])) };
}

/** Asks Search Console one question about a site's search traffic. */
export async function querySearchConsole(token: string, site: string, query: Record<string, unknown>): Promise<unknown> {
  if (!isSearchConsoleSite(site)) throw new GoogleError('No Search Console site is chosen. Choose one under Analytics, Connection.');
  return ask('search-console', `${SEARCH_CONSOLE}/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { ...bearer(token), 'content-type': 'application/json' },
    body: JSON.stringify(query),
  });
}

/** Where Search Console answers what Google knows of one page. */
export const URL_INSPECTION = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';

/** Google's word on one page: whether it is in the index, and why not. */
export interface PageInspection {
  /** The page as it was asked about. */
  readonly page: string;
  /** PASS: in the index. PARTIAL and FAIL: in with problems, or out. NEUTRAL: out, as it was told to be or not yet seen. */
  readonly verdict: 'PASS' | 'PARTIAL' | 'FAIL' | 'NEUTRAL' | 'UNKNOWN';
  /** Google's own sentence, such as "Submitted and indexed" or "Discovered - currently not indexed". */
  readonly coverage: string;
  readonly lastCrawl?: string;
  /** The address Google chose as the page's own, when it is not the page. */
  readonly googleCanonical?: string;
  /** Rich results Google found on the page, by kind, such as "FAQ" or "Breadcrumbs". */
  readonly richResults: readonly string[];
  readonly at: string;
}

const VERDICTS = ['PASS', 'PARTIAL', 'FAIL', 'NEUTRAL'] as const;
/** Text from Google, kept short: it is shown as text, never trusted. */
const short = (value: unknown, most = 300) => (typeof value === 'string' ? value.slice(0, most) : '');

/** What Search Console's URL Inspection answered, read with nothing taken on trust. */
export function inspectionFrom(page: string, body: unknown, at: string): PageInspection {
  const result = isRecord(body) && isRecord(body['inspectionResult']) ? body['inspectionResult'] : {};
  const index = isRecord(result['indexStatusResult']) ? result['indexStatusResult'] : {};
  const rich = isRecord(result['richResultsResult']) ? result['richResultsResult'] : {};
  const verdict = VERDICTS.find((one) => one === index['verdict']) ?? 'UNKNOWN';
  const canonical = short(index['googleCanonical'], 2000);
  const crawled = short(index['lastCrawlTime'], 40);
  const kinds = (Array.isArray(rich['detectedItems']) ? rich['detectedItems'] : []).flatMap((item) => (isRecord(item) && typeof item['richResultType'] === 'string' ? [short(item['richResultType'], 80)] : []));
  return {
    page,
    verdict,
    coverage: short(index['coverageState']) || (verdict === 'PASS' ? 'Indexed' : 'Not known to Google yet'),
    ...(crawled !== '' && !crawled.startsWith('1970') && { lastCrawl: crawled }),
    ...(canonical !== '' && canonical !== page && { googleCanonical: canonical }),
    richResults: [...new Set(kinds)],
    at,
  };
}

/** Asks Search Console what Google knows of one page of the site. Read only; 2,000 a day for each site. */
export async function inspectPage(token: string, site: string, page: string): Promise<PageInspection> {
  if (!isSearchConsoleSite(site)) throw new GoogleError('No Search Console site is chosen. Choose one under Analytics, Connection.');
  const body = await ask('search-console', URL_INSPECTION, {
    method: 'POST',
    headers: { ...bearer(token), 'content-type': 'application/json' },
    body: JSON.stringify({ inspectionUrl: page, siteUrl: site, languageCode: 'en' }),
  });
  return inspectionFrom(page, body, new Date().toISOString());
}

/** One sitemap Google has for the site, and how it last went. */
export interface SitemapState {
  readonly path: string;
  readonly lastSubmitted?: string;
  readonly lastRead?: string;
  readonly isPending: boolean;
  readonly errors: number;
  readonly warnings: number;
  /** How many addresses it lists, as Google counted them. */
  readonly addresses: number;
}

/** The sitemaps Google has for a site, read with nothing taken on trust. */
export function sitemapsFrom(body: unknown): SitemapState[] {
  const list = isRecord(body) && Array.isArray(body['sitemap']) ? body['sitemap'] : [];
  const count = (value: unknown) => {
    const number = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : 0;
    return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
  };
  return list.flatMap((item) => {
    if (!isRecord(item) || typeof item['path'] !== 'string') return [];
    const submitted = short(item['lastSubmitted'], 40);
    const read = short(item['lastDownloaded'], 40);
    const contents = Array.isArray(item['contents']) ? item['contents'] : [];
    return [
      {
        path: short(item['path'], 2000),
        ...(submitted !== '' && { lastSubmitted: submitted }),
        ...(read !== '' && { lastRead: read }),
        isPending: item['isPending'] === true,
        errors: count(item['errors']),
        warnings: count(item['warnings']),
        addresses: contents.reduce((sum: number, one) => sum + (isRecord(one) ? count(one['submitted']) : 0), 0),
      },
    ];
  });
}

/** The sitemaps Google has for a site. Read only. */
export async function listSitemaps(token: string, site: string): Promise<SitemapState[]> {
  if (!isSearchConsoleSite(site)) throw new GoogleError('No Search Console site is chosen. Choose one under Analytics, Connection.');
  return sitemapsFrom(await ask('search-console', `${SEARCH_CONSOLE}/sites/${encodeURIComponent(site)}/sitemaps`, { headers: bearer(token) }));
}

/** Whether a page belongs to a Search Console site: under its address, or on its domain. */
export function isPageOfSite(page: string, site: string): boolean {
  let url: URL;
  try {
    url = new URL(page);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (site.startsWith('sc-domain:')) {
    const domain = site.slice('sc-domain:'.length).toLowerCase();
    return url.hostname === domain || url.hostname.endsWith(`.${domain}`);
  }
  return page.startsWith(site);
}
