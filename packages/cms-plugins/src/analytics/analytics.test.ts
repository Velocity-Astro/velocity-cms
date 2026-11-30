import { ConflictError, createCms, ForbiddenError, ValidationError, type Actor, type Cms } from '@velocity-astro/cms-core';
import { FakeClock, InMemoryEntryRepository, InMemoryPluginStore, InMemorySchemaRepository, SequentialIds } from '@velocity-astro/cms-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalogue } from '../index.js';
import { ANALYTICS_ACCOUNTS, ANALYTICS_DATA, GOOGLE_AUTHORIZE, GOOGLE_REVOKE, GOOGLE_TOKEN, isRedirectAddress, SCOPE_ANALYTICS, SCOPE_SEARCH_CONSOLE, SEARCH_CONSOLE } from './google.js';
import { analyticsFrom, type AnalyticsReport, type AnalyticsStatus } from './plugin.js';
import { analyticsRequests, pagePath, daysOf, periodsOf, searchFrom, trafficFrom } from './reports.js';

const owner: Actor = { kind: 'user', id: 'maya', role: 'owner' };
let cms: Cms;

beforeEach(async () => {
  cms = createCms({ pluginStore: new InMemoryPluginStore(), entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), clock: new FakeClock(), ids: new SequentialIds() });
  await cms.plugins.load(catalogue);
});

const settings = async (values: Record<string, unknown>) => {
  const { fields } = await cms.plugins.settings(owner, 'analytics');
  await cms.plugins.saveSettings(owner, 'analytics', Object.fromEntries(Object.entries(values).map(([key, value]) => [fields.find((field) => field.key === key)?.id ?? key, value])));
};

describe('the ids a page is measured with', () => {
  it('takes only real ids and an address a page can hold', () => {
    expect(analyticsFrom({ googleAnalytics: ' g-abc1234 ', tagManager: 'GTM-XYZ12', consent: 'strict', privacyUrl: '/privacy/' })).toEqual({ googleAnalytics: 'G-ABC1234', tagManager: 'GTM-XYZ12', consent: 'strict', privacyUrl: '/privacy/' });
    expect(analyticsFrom({ googleAnalytics: 'UA-1"><script>', tagManager: 'G-NOTGTM', consent: 'always', privacyUrl: 'javascript:alert(1)' })).toEqual({});
    expect(analyticsFrom({ privacyUrl: '//elsewhere.example/' })).toEqual({});
  });
});

describe('the Analytics plugin', () => {
  it('comes switched off, then tells every page the ids an owner set', async () => {
    expect((await cms.plugins.list(owner)).find((plugin) => plugin.name === 'analytics')?.status).toBe('off');
    await settings({ googleAnalytics: 'G-XSXKTE2W15', consent: 'consent_mode_v2' });
    const page = { path: '/', locale: 'en' };
    expect(await cms.pages.run(page, { title: 'Home' })).toEqual({ title: 'Home' });

    await cms.plugins.setEnabled(owner, 'analytics', true);
    expect(await cms.pages.run(page, { title: 'Home' })).toEqual({ title: 'Home', analytics: { googleAnalytics: 'G-XSXKTE2W15', consent: 'consent_mode_v2' } });

    await cms.plugins.setEnabled(owner, 'analytics', false);
    expect(await cms.pages.run(page, { title: 'Home' })).toEqual({ title: 'Home' });
  });
});

describe('reports, from what Google answers', () => {
  const periods = periodsOf(7, new Date('2026-11-30T15:00:00Z'));

  it('ends a period yesterday, with the same number of days just before it', () => {
    expect(periods).toEqual({ days: 7, now: { start: '2026-11-23', end: '2026-11-29' }, before: { start: '2026-11-16', end: '2026-11-22' } });
    expect(daysOf(periods.now)).toHaveLength(7);
    expect(periodsOf(28, new Date('2026-03-01T00:30:00Z')).now).toEqual({ start: '2026-02-01', end: '2026-02-28' });
  });

  it('turns Google Analytics\' rows into the traffic report, a quiet day as nothing', () => {
    const row = (dimensions: string[], metrics: number[]) => ({ dimensionValues: dimensions.map((value) => ({ value })), metricValues: metrics.map((value) => ({ value: String(value) })) });
    const report = trafficFrom(
      {
        reports: [
          { rows: [row(['now'], [120, 150, 400, 0.6, 7200]), row(['before'], [100, 140, 380, 0.5, 6000])] },
          { rows: [row(['20261123', 'now'], [20, 25]), row(['20261129', 'now'], [30, 31]), row(['20261116', 'before'], [12, 15])] },
          { rows: [row(['/', 'Home'], [200, 90]), row(['/pricing/', 'Pricing'], [60, 30]), row(['/pricing', '(not set)'], [20, 10]), row(['/pricing/?plan=team', 'Pricing'], [5, 5])] },
          { rows: [row(['Organic Search'], [90]), row([''], [3])] },
          {},
          { rows: [row(['United States'], [70]), row(['Germany'], [12])] },
          { rows: [row(['desktop'], [80]), row(['mobile'], [40])] },
        ],
      },
      periods,
    );
    expect(report.totals).toEqual({ visitors: 120, sessions: 150, views: 400, engagementRate: 0.6, engagedSeconds: 60 });
    expect(report.before.visitors).toBe(100);
    expect(report.days.map((day) => day.visitors)).toEqual([20, 0, 0, 0, 0, 0, 30]);
    expect(report.daysBefore).toEqual([12, 0, 0, 0, 0, 0, 0]);
    // `/pricing/` and `/pricing` are one page, under the title it was seen most by; a query makes another.
    expect(report.pages).toEqual([
      { path: '/', title: 'Home', views: 200, visitors: 90 },
      { path: '/pricing', title: 'Pricing', views: 80, visitors: 40 },
      { path: '/pricing?plan=team', title: 'Pricing', views: 5, visitors: 5 },
    ]);
    expect(report.countries).toEqual([{ name: 'United States', value: 70 }, { name: 'Germany', value: 12 }]);
    expect(report.devices).toEqual([{ name: 'desktop', value: 80 }, { name: 'mobile', value: 40 }]);
    expect(report.channels).toEqual([{ name: 'Organic Search', value: 90 }, { name: '(not set)', value: 3 }]);
    expect(report.sources).toEqual([]);
    // Nothing at all from Google is a report of nothing, not a failure.
    expect(trafficFrom(null, periods).totals.visitors).toBe(0);
  });

  it('writes a page\'s path one way', () => {
    expect(['/', '/premium', '/premium/', '/premium//', '/blog/?page=2', ''].map(pagePath)).toEqual(['/', '/premium', '/premium', '/premium', '/blog?page=2', '/']);
  });

  it('asks for seven reports, for both periods where it compares them', () => {
    const requests = analyticsRequests(periods) as { dateRanges: unknown[] }[];
    expect(requests).toHaveLength(7);
    expect(requests[0]?.dateRanges).toEqual([
      { startDate: '2026-11-23', endDate: '2026-11-29', name: 'now' },
      { startDate: '2026-11-16', endDate: '2026-11-22', name: 'before' },
    ]);
  });

  it('adds up Search Console\'s days, its position weighed by how often the site was shown', () => {
    const report = searchFrom(
      {
        now: { rows: [{ keys: ['2026-11-23'], clicks: 10, impressions: 100, ctr: 0.1, position: 4 }, { keys: ['2026-11-24'], clicks: 0, impressions: 300, ctr: 0, position: 12 }] },
        before: { rows: [{ keys: ['2026-11-22'], clicks: 5, impressions: 50, ctr: 0.1, position: 9 }] },
        queries: { rows: [{ keys: ['velocity cms'], clicks: 8, impressions: 40, ctr: 0.2, position: 1.5 }] },
        pages: {
          rows: [
            { keys: ['https://example.com/premium/'], clicks: 6, impressions: 60, ctr: 0.1, position: 2 },
            { keys: ['https://example.com/premium'], clicks: 2, impressions: 20, ctr: 0.1, position: 6 },
            { keys: ['https://example.com/'], clicks: 3, impressions: 10, ctr: 0.3, position: 1 },
          ],
        },
      },
      periods,
    );
    expect(report.pages).toEqual([
      { key: 'https://example.com/premium', clicks: 8, impressions: 80, ctr: 0.1, position: 3 },
      { key: 'https://example.com/', clicks: 3, impressions: 10, ctr: 0.3, position: 1 },
    ]);
    expect(report.totals).toEqual({ clicks: 10, impressions: 400, ctr: 10 / 400, position: 10 });
    expect(report.before).toEqual({ clicks: 5, impressions: 50, ctr: 0.1, position: 9 });
    expect(report.days.map((day) => day.clicks)).toEqual([10, 0, 0, 0, 0, 0, 0]);
    expect(report.daysBefore).toEqual([0, 0, 0, 0, 0, 0, 5]);
    expect(report.queries).toEqual([{ key: 'velocity cms', clicks: 8, impressions: 40, ctr: 0.2, position: 1.5 }]);
    expect(searchFrom({ now: null, before: null, queries: null, pages: null }, periods).totals).toEqual({ clicks: 0, impressions: 0, ctr: 0, position: 0 });
  });
});

describe('connecting Google', () => {
  const CLIENT_ID = '1234567890-abcdefghij.apps.googleusercontent.com';
  const CLIENT_SECRET = 'GOCSPX-client-secret';
  const REFRESH = '1//refresh-token-that-is-secret';
  const REDIRECT = 'https://example.com/admin/plugins/analytics/overview';
  const editor: Actor = { kind: 'user', id: 'daniel', role: 'editor' };
  const none = { query: {}, body: undefined };
  const call = (actor: Actor, method: string, path: string, input: { query?: Record<string, string>; body?: unknown } = {}) => cms.plugins.call(actor, 'analytics', method, path, { query: input.query ?? {}, body: input.body });
  let store: InMemoryPluginStore;
  let asked: { url: string; body: string; headers: Record<string, string> }[];
  let refreshAnswer: { status: number; body: unknown };
  let reportsAnswer: { status: number; body: unknown };

  const idToken = `x.${btoa(JSON.stringify({ email: 'maya@example.com' })).replace(/=+$/, '')}.y`;

  beforeEach(async () => {
    asked = [];
    refreshAnswer = { status: 200, body: { access_token: 'ya29.access' } };
    reportsAnswer = { status: 200, body: { reports: [] } };
    vi.stubGlobal('fetch', async (url: string, init: { body?: string; headers?: Record<string, string>; redirect?: string }) => {
      expect(init.redirect).toBe('manual');
      const body = init.body ?? '';
      asked.push({ url: String(url), body, headers: init.headers ?? {} });
      const json = (status: number, answer: unknown) => new Response(JSON.stringify(answer), { status });
      if (url === GOOGLE_TOKEN) {
        const form = new URLSearchParams(body);
        if (form.get('grant_type') === 'authorization_code') {
          return json(200, { access_token: 'ya29.first', refresh_token: REFRESH, scope: `openid email ${SCOPE_ANALYTICS} ${SCOPE_SEARCH_CONSOLE}`, id_token: idToken });
        }
        return json(refreshAnswer.status, refreshAnswer.body);
      }
      if (url === GOOGLE_REVOKE) return json(200, {});
      if (String(url).startsWith(ANALYTICS_ACCOUNTS)) {
        return json(200, { accountSummaries: [{ account: 'accounts/1', displayName: 'Southwell', propertySummaries: [{ property: 'properties/42', displayName: 'deployvelocity.com' }, { property: 'not a property', displayName: 'x' }] }] });
      }
      if (url === `${SEARCH_CONSOLE}/sites`) {
        return json(200, { siteEntry: [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }, { siteUrl: 'https://other.example/', permissionLevel: 'siteUnverifiedUser' }] });
      }
      if (String(url).endsWith(':batchRunReports')) return json(reportsAnswer.status, reportsAnswer.body);
      if (String(url).includes('/searchAnalytics/query')) return json(200, { rows: [] });
      return json(404, {});
    });
    store = new InMemoryPluginStore();
    cms = createCms({ pluginStore: store, secret: 'a-test-secret-that-is-long-enough-0123456789', entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), clock: new FakeClock(), ids: new SequentialIds() });
    await cms.plugins.load(catalogue);
    await cms.plugins.setEnabled(owner, 'analytics', true);
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Saves the client, signs in with Google and comes back, as the screen does. */
  async function connect() {
    await call(owner, 'PUT', '/client', { body: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET } });
    const { url } = (await call(owner, 'POST', '/connect', { body: { redirectUri: REDIRECT } })) as { url: string };
    const state = new URL(url).searchParams.get('state') ?? '';
    return call(owner, 'POST', '/connect/finish', { body: { state, code: '4/code-from-google' } }) as Promise<AnalyticsStatus>;
  }

  it('tells everyone whether it is connected, and only an owner what to set up', async () => {
    expect(await call(editor, 'GET', '/status')).toEqual({ canManage: false, hasClient: false, isConnected: false, missing: [] });
    expect(await call(owner, 'GET', '/status')).toMatchObject({ canManage: true, hasClient: false });
    await expect(call(editor, 'PUT', '/client', { body: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET } })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a client that is not one, naming the field', async () => {
    await expect(call(owner, 'PUT', '/client', { body: { clientId: 'my-client', clientSecret: '' } })).rejects.toMatchObject({ issues: [{ path: ['clientId'] }, { path: ['clientSecret'] }] });
  });

  it('sends the owner to Google with PKCE, read-only scopes and this screen to come back to', async () => {
    await call(owner, 'PUT', '/client', { body: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET } });
    const { url } = (await call(owner, 'POST', '/connect', { body: { redirectUri: REDIRECT } })) as { url: string };
    const sent = new URL(url);
    expect(`${sent.origin}${sent.pathname}`).toBe(GOOGLE_AUTHORIZE);
    expect(Object.fromEntries(sent.searchParams)).toMatchObject({ client_id: CLIENT_ID, redirect_uri: REDIRECT, access_type: 'offline', prompt: 'consent', code_challenge_method: 'S256', scope: `openid email ${SCOPE_ANALYTICS} ${SCOPE_SEARCH_CONSOLE}` });
    // Only this screen of the editor, over https.
    for (const redirectUri of ['http://example.com/admin/plugins/analytics/overview', 'https://example.com/elsewhere', 'https://example.com/admin/plugins/analytics/overview?next=x']) {
      await expect(call(owner, 'POST', '/connect', { body: { redirectUri } })).rejects.toBeInstanceOf(ValidationError);
    }
    expect(isRedirectAddress('http://localhost:4321/admin/plugins/analytics/overview')).toBe(true);
  });

  it('keeps the client secret and Google\'s token sealed, and says who connected', async () => {
    const status = await connect();
    expect(status).toMatchObject({ isConnected: true, email: 'maya@example.com', missing: [], clientId: CLIENT_ID });
    const exchange = new URLSearchParams(asked.find((one) => one.url === GOOGLE_TOKEN)?.body);
    expect(exchange.get('code_verifier')?.length).toBeGreaterThan(40);
    expect(exchange.get('redirect_uri')).toBe(REDIRECT);
    const kept = JSON.stringify(await store.list('analytics', ''));
    expect(kept).not.toContain(REFRESH);
    expect(kept).not.toContain(CLIENT_SECRET);
    expect(JSON.stringify(status)).not.toContain(REFRESH);
  });

  it('finishes only a sign-in this person started here, and only once', async () => {
    await call(owner, 'PUT', '/client', { body: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET } });
    const { url } = (await call(owner, 'POST', '/connect', { body: { redirectUri: REDIRECT } })) as { url: string };
    const state = new URL(url).searchParams.get('state') ?? '';
    const other: Actor = { kind: 'user', id: 'someone-else', role: 'owner' };
    await expect(call(other, 'POST', '/connect/finish', { body: { state, code: 'x' } })).rejects.toBeInstanceOf(ConflictError);
    // The state is spent whoever used it.
    await expect(call(owner, 'POST', '/connect/finish', { body: { state, code: 'x' } })).rejects.toBeInstanceOf(ConflictError);
    await expect(call(owner, 'POST', '/connect/finish', { body: { state: 'made-up', code: 'x' } })).rejects.toBeInstanceOf(ConflictError);
  });

  it('lists only what the account can read, and keeps only a choice from those lists', async () => {
    await connect();
    const choices = (await call(owner, 'GET', '/choices')) as { properties: { report: unknown[] }; sites: { report: unknown[] } };
    expect(choices.properties.report).toEqual([{ id: 'properties/42', name: 'deployvelocity.com', account: 'Southwell' }]);
    expect(choices.sites.report).toEqual([{ url: 'sc-domain:example.com', permission: 'siteOwner' }]);
    await expect(call(owner, 'PUT', '/sources', { body: { property: 'properties/99', site: '' } })).rejects.toBeInstanceOf(ValidationError);
    await expect(call(owner, 'PUT', '/sources', { body: { property: '', site: 'https://other.example/' } })).rejects.toBeInstanceOf(ValidationError);
    expect(await call(owner, 'PUT', '/sources', { body: { property: 'properties/42', site: 'sc-domain:example.com' } })).toMatchObject({ property: { id: 'properties/42', name: 'deployvelocity.com' }, site: { url: 'sc-domain:example.com' } });
  });

  it('reads the reports for anyone signed in, and keeps them a while', async () => {
    await connect();
    await call(owner, 'PUT', '/sources', { body: { property: 'properties/42', site: 'sc-domain:example.com' } });
    asked = [];
    const report = (await call(editor, 'GET', '/report', { query: { days: '7' } })) as AnalyticsReport;
    expect(report.days).toBe(7);
    expect(report.traffic.status).toBe('done');
    expect(report.search.status).toBe('done');
    expect(asked.find((one) => one.url.endsWith(':batchRunReports'))?.url).toBe(`${ANALYTICS_DATA}/properties/42:batchRunReports`);
    // Seven reports, and Google takes five at a time: two batches.
    expect(asked.filter((one) => one.url.endsWith(':batchRunReports')).map((one) => (JSON.parse(one.body) as { requests: unknown[] }).requests.length)).toEqual([5, 2]);
    expect(asked.filter((one) => one.url.includes('/searchAnalytics/query'))).toHaveLength(4);
    expect(asked.find((one) => one.url.endsWith(':batchRunReports'))?.headers['authorization']).toBe('Bearer ya29.access');

    asked = [];
    await call(editor, 'GET', '/report', { query: { days: '7' } });
    expect(asked).toEqual([]);
  });

  it('says why one half failed and still shows the other, and does not keep a failure', async () => {
    await connect();
    await call(owner, 'PUT', '/sources', { body: { property: 'properties/42', site: 'sc-domain:example.com' } });
    reportsAnswer = { status: 403, body: { error: { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } } };
    const report = (await call(editor, 'GET', '/report', none.query)) as AnalyticsReport;
    expect(report.traffic).toEqual({ status: 'failed', message: expect.stringContaining('Google Analytics Data API is not switched on') });
    expect(report.search.status).toBe('done');
    reportsAnswer = { status: 200, body: { reports: [] } };
    expect(((await call(editor, 'GET', '/report')) as AnalyticsReport).traffic.status).toBe('done');
  });

  it('asks the owner to connect again when Google ended the connection', async () => {
    await connect();
    await call(owner, 'PUT', '/sources', { body: { property: 'properties/42', site: '' } });
    refreshAnswer = { status: 400, body: { error: 'invalid_grant' } };
    const report = (await call(editor, 'GET', '/report')) as AnalyticsReport;
    expect(report.traffic).toMatchObject({ status: 'failed', message: expect.stringContaining('Connect Google again') });
    expect(await call(owner, 'GET', '/status')).toMatchObject({ isConnected: false, problem: expect.stringContaining('ended this connection') });
    // Connecting again puts it right.
    expect(await connect()).toMatchObject({ isConnected: true });
  });

  it('disconnects by telling Google and forgetting the token, keeping the client', async () => {
    await connect();
    const status = (await call(owner, 'DELETE', '/connection')) as AnalyticsStatus;
    expect(status).toMatchObject({ isConnected: false, hasClient: true });
    expect(new URLSearchParams(asked.find((one) => one.url === GOOGLE_REVOKE)?.body).get('token')).toBe(REFRESH);
  });

  it('shows nothing to report until a property or a site is chosen', async () => {
    await connect();
    expect(await call(editor, 'GET', '/report')).toMatchObject({ traffic: { status: 'off' }, search: { status: 'off' } });
  });

  it('adds the Analytics screen and the Home card to the editor', async () => {
    expect(await cms.plugins.editorFile('analytics')).toContain('register.homeCard');
  });
});
