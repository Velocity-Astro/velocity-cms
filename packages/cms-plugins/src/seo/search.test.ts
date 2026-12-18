import { createCms, type Actor, type Cms, type ContentTypeDef } from '@velocity-astro/cms-core';
import { FakeClock, InMemoryEntryRepository, InMemoryPluginStore, InMemorySchemaRepository, SequentialIds } from '@velocity-astro/cms-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalogue } from '../index.js';
import { GOOGLE_REVOKE, GOOGLE_TOKEN, SCOPE_ANALYTICS, SCOPE_SEARCH_CONSOLE, SEARCH_CONSOLE, URL_INSPECTION } from '../analytics/google.js';
import { periodsOf } from '../analytics/reports.js';
import { searchViewFrom, searchViewQueries } from '../analytics/search.js';
import type { EntrySearch, Overview, PageRow, SiteSearch } from './plugin.js';
import { ANTHROPIC_MESSAGES, OPENAI_CHAT } from './writer.js';
import { byPath, candidateSearches, expectedCtr, missingWords, opportunitiesIn, pathOf, rangeOf, tipsFor, type Line } from './search.js';

const owner: Actor = { kind: 'user', id: 'maya', role: 'owner' };
const editor: Actor = { kind: 'user', id: 'daniel', role: 'editor' };
const none = { clicks: 0, impressions: 0, ctr: 0, position: 0 };
const line = (key: string, clicks: number, impressions: number, position: number, before = none): Line => ({ key, clicks, impressions, ctr: impressions > 0 ? clicks / impressions : 0, position, before });

describe('reading Search Console for a page', () => {
  it('knows a page by its path, wherever Google found it', () => {
    expect(pathOf('https://example.com/listings/oak-lane')).toBe('/listings/oak-lane/');
    expect(pathOf('https://www.example.com/listings/oak-lane/#photos')).toBe('/listings/oak-lane/');
    expect(pathOf('https://example.com/caf%C3%A9/')).toBe('/café/');
    expect(pathOf('https://example.com/sitemap.xml')).toBe('/sitemap.xml');
    expect(pathOf('not an address')).toBeNull();
    const [page] = byPath([line('https://example.com/a/', 2, 100, 4), line('https://example.com/a/#top', 1, 50, 7), line('http://example.com/a', 0, 10, 1)]);
    expect(page).toMatchObject({ path: '/a/', address: 'https://example.com/a/', clicks: 3, impressions: 160 });
    expect(page?.position).toBeCloseTo((4 * 100 + 7 * 50 + 1 * 10) / 160);
  });

  it('takes the nearest period an agent asks for', () => {
    expect([rangeOf(3), rangeOf(20), rangeOf(30), rangeOf(60), rangeOf('x')]).toEqual([7, 28, 28, 90, 28]);
  });
});

describe('advice about one page', () => {
  it('says when a page is shown often and clicked rarely for its place, and which searched words its title lacks', () => {
    const tips = tipsFor({ days: 28, figures: line('', 4, 1200, 4.2), before: none, title: 'Oak Lane farmhouse', queries: [line('farmhouse for sale lakeshore', 2, 600, 3.9), line('oak lane', 2, 100, 1.2)] });
    expect(tips.map((tip) => tip.kind)).toEqual(['low-ctr', 'missing-words']);
    expect(tips[0]?.text).toContain('Shown 1,200 times, but only 0.3% clicked');
    expect(tips[1]?.text).toContain('"farmhouse for sale lakeshore"');
    expect(tips[1]?.text).toContain('"sale" or "lakeshore"');
  });

  it('says when a page is almost on page one, and when it lost clicks', () => {
    const tips = tipsFor({ days: 28, figures: line('', 20, 800, 8.5), before: line('', 60, 700, 6.1), title: 'Pine cottage', queries: [] });
    expect(tips.map((tip) => tip.kind)).toEqual(['almost-page-one', 'losing-clicks']);
    expect(tips[1]?.text).toContain('40 fewer clicks');
    expect(tips[1]?.text).toContain('slipped from place 6.1 to 8.5');
  });

  it('says nothing it cannot back: a page shown a few times, or clicked as often as its place suggests', () => {
    expect(tipsFor({ days: 28, figures: line('', 0, 30, 4), before: none, title: 'x', queries: [] })).toEqual([]);
    expect(tipsFor({ days: 28, figures: line('', 100, 1000, 3), before: none, title: 'x', queries: [] })).toEqual([]);
    expect(tipsFor({ days: 28, figures: none, before: none, title: 'x', queries: [] }).map((tip) => tip.kind)).toEqual(['not-shown']);
  });

  it('matches searched words loosely, as people write them', () => {
    expect(missingWords('homes for sale', 'Home sales in Lakeshore')).toEqual([]);
    expect(missingWords('the best pizza in town', 'Our menu')).toEqual(['best', 'pizza', 'town']);
    expect(expectedCtr(1)).toBeGreaterThan(expectedCtr(4));
    expect(expectedCtr(0)).toBe(0);
  });
});

describe('opportunities across the site', () => {
  it('ranks what is worth working on, each with why', () => {
    const pages = byPath([
      line('https://example.com/low/', 4, 1200, 4.2),
      line('https://example.com/near/', 30, 900, 8.5),
      line('https://example.com/lost/', 20, 200, 3, line('', 40, 220, 2.5)),
      line('https://example.com/fine/', 300, 1000, 1.4),
    ]);
    const found = opportunitiesIn(28, pages);
    expect(found.lowCtr.map((page) => page.path)).toEqual(['/low/']);
    expect(found.almostPageOne.map((page) => page.path)).toEqual(['/near/']);
    expect(found.losingClicks.map((page) => page.path)).toEqual(['/lost/']);
    expect(found.losingClicks[0]?.why).toBe('20 fewer clicks: 40 the 28 days before, 20 now.');
    expect(candidateSearches(28, [line('lake house rentals', 0, 300, 32), line('oak lane', 10, 300, 2), line('rare', 0, 3, 40)]).map((one) => one.search)).toEqual(['lake house rentals']);
  });
});

describe('the views other plugins read', () => {
  it('asks Google for one page by its address, and lines each period up', () => {
    const periods = periodsOf(28, new Date('2026-11-30T12:00:00Z'));
    const asked = searchViewQueries('page', periods, 'https://example.com/a/');
    expect(asked['queries']).toMatchObject({ dimensions: ['query'], dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'equals', expression: 'https://example.com/a/' }] }] });
    const pages = searchViewFrom('pages', { now: { rows: [{ keys: ['https://example.com/a/'], clicks: 3, impressions: 30, ctr: 0.1, position: 2 }] }, before: { rows: [{ keys: ['https://example.com/gone/'], clicks: 9, impressions: 90, ctr: 0.1, position: 3 }] } }, { site: 'sc-domain:example.com', periods, at: 'now' });
    expect(pages).toMatchObject({ view: 'pages', lines: [{ key: 'https://example.com/a/', clicks: 3, before: { clicks: 0 } }, { key: 'https://example.com/gone/', clicks: 0, before: { clicks: 9 } }] });
    const page = searchViewFrom('page', { days: { rows: [{ keys: [periods.now.end], clicks: 2, impressions: 20, ctr: 0.1, position: 4 }] }, queries: { rows: [{ keys: ['oak'], clicks: 2, impressions: 20, ctr: 0.1, position: 4 }] } }, { site: 's', periods, at: 'now', page: 'https://example.com/a/' });
    expect(page).toMatchObject({ view: 'page', totals: { clicks: 2, impressions: 20 }, queries: [{ key: 'oak', clicks: 2 }] });
    expect(page.view === 'page' && page.days).toHaveLength(28);
  });
});

describe('the SEO plugin with Google connected under Analytics', () => {
  const CLIENT_ID = '1234567890-abcdefghij.apps.googleusercontent.com';
  const REDIRECT = 'https://example.com/admin/plugins/analytics/overview';
  let cms: Cms;
  let listings: ContentTypeDef;
  let googleCalls: number;
  /** What was sent to an AI service, and what it answers. */
  let aiAsked: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[];
  let aiAnswer: (ids: string[]) => unknown;
  const ids: Record<string, string> = {};
  const call = (plugin: string, actor: Actor, method: string, path: string, input: { query?: Record<string, string>; body?: unknown } = {}) => cms.plugins.call(actor, plugin, method, path, { query: input.query ?? {}, body: input.body });

  /** What Search Console answers, by what was asked: now or the period before, by page, by search, or one page. */
  function searchAnswer(body: Record<string, unknown>): unknown {
    const periods = periodsOf(28, new Date());
    const isNow = body['startDate'] === periods.now.start;
    const dimension = (body['dimensions'] as string[])[0];
    const filter = (body['dimensionFilterGroups'] as { filters: { expression: string }[] }[] | undefined)?.[0]?.filters[0]?.expression;
    const row = (key: string, clicks: number, impressions: number, position: number) => ({ keys: [key], clicks, impressions, ctr: clicks / impressions, position });
    if (filter !== undefined) {
      if (dimension === 'date') return { rows: isNow ? [row(periods.now.end, 4, 1200, 4.2)] : [] };
      return { rows: isNow ? [row('farmhouse for sale lakeshore', 2, 600, 3.9)] : [] };
    }
    if (dimension === 'date') return { rows: isNow ? [row(periods.now.end, 64, 2400, 5)] : [row(periods.before.end, 70, 2300, 4.8)] };
    if (dimension === 'page') {
      return {
        rows: isNow
          ? [row('https://example.com/listings/oak-lane/', 4, 1200, 4.2), row('https://example.com/listings/pine/', 30, 900, 8.5), row('https://example.com/listings/elm/', 20, 200, 3), row('https://example.com/pricing/', 10, 100, 2)]
          : [row('https://example.com/listings/elm/', 40, 220, 2.5)],
      };
    }
    return { rows: isNow ? [row('lake house rentals', 1, 300, 32), row('oak lane farmhouse', 1, 200, 25)] : [] };
  }

  beforeEach(async () => {
    googleCalls = 0;
    aiAsked = [];
    aiAnswer = (asked) => ({ items: asked.map((id) => ({ id, title: 'Written title', description: 'Written description.', reason: 'Says what it is.' })) });
    vi.stubGlobal('fetch', async (url: string, init: { body?: string; headers?: Record<string, string> }) => {
      const json = (answer: unknown) => new Response(JSON.stringify(answer), { status: 200 });
      if (url === GOOGLE_TOKEN) {
        const form = new URLSearchParams(init.body ?? '');
        return form.get('grant_type') === 'authorization_code' ? json({ access_token: 'ya29.first', refresh_token: '1//refresh', scope: `openid email ${SCOPE_ANALYTICS} ${SCOPE_SEARCH_CONSOLE}` }) : json({ access_token: 'ya29.access' });
      }
      if (url === GOOGLE_REVOKE) return json({});
      if (url === URL_INSPECTION) {
        const page = String((JSON.parse(init.body ?? '{}') as { inspectionUrl?: string }).inspectionUrl);
        return json({ inspectionResult: { indexStatusResult: page.includes('pine') ? { verdict: 'NEUTRAL', coverageState: 'Discovered - currently not indexed' } : { verdict: 'PASS', coverageState: 'Submitted and indexed', lastCrawlTime: '2026-11-20T10:00:00Z' } } });
      }
      if (String(url).endsWith('/sitemaps')) return json({ sitemap: [{ path: 'https://example.com/sitemap-index.xml', lastDownloaded: '2026-11-29T00:00:00Z', isPending: false, errors: '0', warnings: '1', contents: [{ type: 'web', submitted: '12' }] }] });
      if (url === ANTHROPIC_MESSAGES || url === OPENAI_CHAT) {
        const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
        aiAsked.push({ url, headers: init.headers ?? {}, body });
        const messages = body['messages'] as { content: string }[];
        const asked = (JSON.parse(messages[messages.length - 1]?.content ?? '{}') as { pages: { id: string }[] }).pages.map((page) => page.id);
        const text = JSON.stringify(aiAnswer(asked));
        return json(url === ANTHROPIC_MESSAGES ? { content: [{ type: 'text', text }], stop_reason: 'end_turn' } : { choices: [{ message: { content: text } }] });
      }
      if (url === `${SEARCH_CONSOLE}/sites`) return json({ siteEntry: [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }] });
      if (String(url).includes('/searchAnalytics/query')) {
        googleCalls += 1;
        return json(searchAnswer(JSON.parse(init.body ?? '{}') as Record<string, unknown>));
      }
      return new Response('{}', { status: 404 });
    });
    cms = createCms({ pluginStore: new InMemoryPluginStore(), secret: 'a-test-secret-that-is-long-enough-0123456789', entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), clock: new FakeClock(), ids: new SequentialIds() });
    listings = await cms.schema.create(owner, {
      key: 'listings',
      kind: 'collection',
      label: { en: 'Listings' },
      urlPattern: '/listings/[slug]',
      fields: [
        { key: 'title', type: 'text', label: { en: 'Title' }, required: true },
        { key: 'description', type: 'text', label: { en: 'Description' } },
      ],
    });
    const title = listings.fields.find((field) => field.key === 'title')?.id ?? '';
    for (const [slug, name] of [['oak-lane', 'Oak Lane farmhouse'], ['pine', 'Pine cottage'], ['elm', 'Elm street loft']] as const) {
      const entry = await cms.content.create(owner, { typeId: listings.id, locale: 'en', slug, data: { [title]: name } });
      await cms.content.publish(owner, entry.id);
      ids[slug] = entry.id;
    }
    await cms.plugins.load(catalogue);
    await cms.plugins.setEnabled(owner, 'seo', true);
  });

  afterEach(() => vi.unstubAllGlobals());

  async function connectGoogle() {
    await cms.plugins.setEnabled(owner, 'analytics', true);
    await call('analytics', owner, 'PUT', '/client', { body: { clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret' } });
    const { url } = (await call('analytics', owner, 'POST', '/connect', { body: { redirectUri: REDIRECT } })) as { url: string };
    await call('analytics', owner, 'POST', '/connect/finish', { body: { state: new URL(url).searchParams.get('state') ?? '', code: '4/code' } });
    await call('analytics', owner, 'PUT', '/sources', { body: { site: 'sc-domain:example.com' } });
  }

  it('says what to do while Analytics is off, or Google is not connected', async () => {
    expect(await call('seo', editor, 'GET', `/entries/${ids['oak-lane'] ?? ''}/search`)).toEqual({ status: 'off', message: expect.stringContaining('Activate the Analytics plugin') });
    await cms.plugins.setEnabled(owner, 'analytics', true);
    expect(await call('seo', editor, 'GET', '/search')).toEqual({ status: 'off', message: expect.stringContaining('No Search Console site is chosen yet') });
  });

  it('shows how one entry\'s page does, with the searches it is found by and tips', async () => {
    await connectGoogle();
    const found = (await call('seo', editor, 'GET', `/entries/${ids['oak-lane'] ?? ''}/search`, { query: { days: '28' } })) as EntrySearch;
    expect(found).toMatchObject({ status: 'done', days: 28, path: '/listings/oak-lane/', totals: { clicks: 4, impressions: 1200 }, queries: [{ key: 'farmhouse for sale lakeshore' }], title: 'Oak Lane farmhouse' });
    expect(found.status === 'done' && found.tips.map((tip) => tip.kind)).toEqual(['low-ctr', 'missing-words']);
    // Asked again soon, Google is not asked again: the views are kept a while.
    const before = googleCalls;
    await call('seo', editor, 'GET', `/entries/${ids['oak-lane'] ?? ''}/search`, { query: { days: '28' } });
    expect(googleCalls).toBe(before);
  });

  it('lists the opportunities across the site, with the entries they belong to', async () => {
    await connectGoogle();
    const found = (await call('seo', editor, 'GET', '/search')) as SiteSearch;
    if (found.status !== 'done') throw new Error(found.message);
    expect(found.pages).toBe(4);
    expect(found.lowCtr.map((page) => page.entry?.name)).toEqual(['Oak Lane farmhouse']);
    expect(found.almostPageOne.map((page) => page.entry?.name)).toEqual(['Pine cottage']);
    expect(found.losingClicks.map((page) => page.entry?.name)).toEqual(['Elm street loft']);
    // "oak lane farmhouse" has a page; "lake house rentals" has none.
    expect(found.missingPages.map((one) => one.search)).toEqual(['lake house rentals']);
  });

  it('gives agents the same, and keeps what they suggest for a person to use', async () => {
    await connectGoogle();
    const agent: Actor = { kind: 'agent', id: 't1', role: 'author', permissions: ['entry:read', 'entry:write'] };
    expect((await cms.plugins.tools(agent)).map((one) => one.name)).toEqual(['seo_audit', 'seo_entry_search', 'seo_search_opportunities', 'seo_suggest_many', 'seo_suggest_search_text']);
    const opportunities = (await cms.plugins.callTool(agent, 'seo_search_opportunities', { days: 30 }))?.result as SiteSearch;
    expect(opportunities.status === 'done' && opportunities.lowCtr[0]?.entry).toMatchObject({ name: 'Oak Lane farmhouse', searchTitle: 'Oak Lane farmhouse' });
    const id = ids['oak-lane'] ?? '';
    await cms.plugins.callTool(agent, 'seo_suggest_search_text', { id, title: 'Oak Lane farmhouse for sale in Lakeshore', reason: 'Answers the search people use most.' });
    expect(await call('seo', editor, 'GET', `/entries/${id}/suggestion`)).toEqual({ suggestion: { title: 'Oak Lane farmhouse for sale in Lakeshore', reason: 'Answers the search people use most.', by: 'agent', at: expect.any(String) } });
    // A suggestion changes nothing on the site until a person uses it.
    expect(await call('seo', editor, 'GET', `/entries/${id}`)).toEqual({});
    await expect(cms.plugins.callTool(agent, 'seo_suggest_search_text', { id, reason: 'Nothing else.' })).rejects.toThrow('Suggest a title, a description or both.');
    await call('seo', editor, 'DELETE', `/entries/${id}/suggestion`);
    expect(await call('seo', editor, 'GET', `/entries/${id}/suggestion`)).toEqual({ suggestion: null });
  });
  const descriptionOf = () => listings.fields.find((field) => field.key === 'description')?.id ?? '';
  const LONG = 'A stone farmhouse on four acres by the lake, with a barn and an orchard. Three bedrooms, two baths and a wide porch that faces the water at sunset. Ten minutes from town.';

  it('sums the site up on the Overview: a score, figures, the index, the sitemap and what to do next', async () => {
    await connectGoogle();
    let overview = (await call('seo', editor, 'GET', '/overview', { query: { days: '28' } })) as Overview;
    expect(overview.search.status).toBe('done');
    if (overview.search.status !== 'done') return;
    expect(overview.search.totals.clicks).toBe(64);
    expect(overview.search.points.find((point) => point.name === 'Oak Lane farmhouse')).toMatchObject({ isLow: true, id: ids['oak-lane'] });
    expect(overview.index).toMatchObject({ status: 'done', pages: 3, checked: 0 });
    expect(overview.sitemaps).toMatchObject({ status: 'done', sitemaps: [{ path: 'https://example.com/sitemap-index.xml', warnings: 1, addresses: 12 }] });
    expect(overview.actions.map((action) => action.kind)).toEqual(['write-descriptions', 'rewrite-low-ctr', 'check-index', 'missing-pages']);
    expect(overview.health.score).toEqual(expect.any(Number));
    expect(overview.writer).toBe('agent');

    // Google is asked about each published page once, and the answers are kept.
    expect(await call('seo', editor, 'POST', '/index/check', { body: {} })).toEqual({ checked: 3, waiting: 0 });
    overview = (await call('seo', editor, 'GET', '/overview', { query: { days: '28' } })) as Overview;
    expect(overview.index).toMatchObject({ status: 'done', checked: 3, indexed: 2, notIndexed: [{ name: 'Pine cottage', coverage: 'Discovered - currently not indexed' }] });
    expect(overview.health.parts.map((part) => part.key)).toEqual(['text', 'index', 'clicks', 'trend', 'gaps']);
    const pages = (await call('seo', editor, 'GET', '/pages')) as { pages: PageRow[] };
    expect(pages.pages.find((page) => page.id === ids['pine'])).toMatchObject({ path: '/listings/pine/', index: { verdict: 'NEUTRAL' }, search: { clicks: 30 } });
  });

  it('shortens a long description by rule and leaves the rest for the connected agent, with no AI key', async () => {
    const elm = ids['elm'] ?? '';
    const pine = ids['pine'] ?? '';
    const before = await cms.content.get(owner, elm);
    await cms.content.update(owner, elm, { data: { ...before.data, [descriptionOf()]: LONG }, expectedRevision: before.revision });
    expect(await call('seo', editor, 'POST', '/suggest', { body: { ids: [elm, pine], what: 'description' } })).toEqual({ by: 'agent', written: 0, shortened: 1, asked: 1 });
    const waiting = (await call('seo', editor, 'GET', '/suggestions')) as { suggestions: { id: string; suggestion: { description: string; by: string } }[]; asked: { id: string; what: string }[] };
    expect(waiting.suggestions).toEqual([expect.objectContaining({ id: elm, suggestion: expect.objectContaining({ by: 'rules', description: 'A stone farmhouse on four acres by the lake, with a barn and an orchard. Three bedrooms, two baths and a wide porch that faces the water at sunset.' }) })]);
    expect(waiting.asked).toEqual([expect.objectContaining({ id: pine, what: 'description' })]);

    // The agent sees what waits for it, and answers many at once.
    const agent: Actor = { kind: 'agent', id: 't1', role: 'author', permissions: ['entry:read', 'entry:write'] };
    const audit = (await cms.plugins.callTool(agent, 'seo_audit', {}))?.result as { asked: { id: string }[]; problems: { id: string }[] };
    expect(audit.asked.map((one) => one.id)).toEqual([pine]);
    const answered = (await cms.plugins.callTool(agent, 'seo_suggest_many', { items: [{ id: pine, description: 'A pine cottage in the woods.', reason: 'Plain.' }, { id: 'nope', title: 'x' }] }))?.result as { suggested: number; refused: { id: string }[] };
    expect(answered).toMatchObject({ suggested: 1, refused: [{ id: 'nope' }] });
    expect(((await call('seo', editor, 'GET', '/suggestions')) as { asked: unknown[] }).asked).toEqual([]);

    // Nothing is on the site until a person uses it; what they changed wins.
    await expect(call('seo', agent, 'POST', '/suggestions/use', { body: { items: [{ id: pine }] } })).rejects.toThrow();
    expect(await call('seo', owner, 'POST', '/suggestions/use', { body: { items: [{ id: pine, description: 'A small pine cottage in the woods.' }, { id: elm }] } })).toEqual({ used: 2 });
    expect(await call('seo', editor, 'GET', `/entries/${pine}`)).toEqual({ description: 'A small pine cottage in the woods.' });
    expect(await call('seo', editor, 'GET', `/entries/${elm}`)).toEqual({ description: 'A stone farmhouse on four acres by the lake, with a barn and an orchard. Three bedrooms, two baths and a wide porch that faces the water at sunset.' });
    expect(((await call('seo', editor, 'GET', '/suggestions')) as { suggestions: unknown[] }).suggestions).toEqual([]);
  });

  it('writes suggestions with the owner\'s Anthropic or OpenAI key, at one fixed address, and keeps only what was asked about', async () => {
    const seoField = async (key: string) => (await cms.plugins.settings(owner, 'seo')).fields.find((field) => field.key === key)?.id ?? key;
    await cms.plugins.setSecret(owner, 'seo', 'aiKey', 'sk-ant-test');
    const oak = ids['oak-lane'] ?? '';
    aiAnswer = () => ({ items: [{ id: oak, title: 'Oak Lane farmhouse by the lake', description: 'Four acres.', reason: 'Names the lake.' }, { id: 'someone-else', title: 'x', description: 'y' }] });
    expect(await call('seo', editor, 'POST', '/suggest', { body: { ids: [oak] } })).toEqual({ by: 'anthropic', written: 1, shortened: 0, asked: 0 });
    expect(aiAsked[0]).toMatchObject({ url: ANTHROPIC_MESSAGES, headers: { 'x-api-key': 'sk-ant-test', 'anthropic-version': '2023-06-01' }, body: { model: 'claude-opus-5-5', output_config: { format: { type: 'json_schema' } } } });
    // The page lacks only a description, so only that is asked for and kept.
    expect(aiAsked[0]?.body['system']).toContain('a search description');
    expect(await call('seo', editor, 'GET', `/entries/${oak}/suggestion`)).toEqual({ suggestion: { description: 'Four acres.', reason: 'Names the lake.', by: 'anthropic', at: expect.any(String) } });

    await cms.plugins.saveSettings(owner, 'seo', { [await seoField('aiProvider')]: 'openai' });
    await call('seo', editor, 'POST', '/suggest', { body: { ids: [oak], what: 'title' } });
    expect(aiAsked[1]).toMatchObject({ url: OPENAI_CHAT, headers: { authorization: 'Bearer sk-ant-test' }, body: { model: 'gpt-5-mini', response_format: { type: 'json_schema' } } });

    // A refusal is said in words an owner can act on, never in the service's own.
    vi.stubGlobal('fetch', async () => new Response('{"error":"secret detail"}', { status: 401 }));
    await expect(call('seo', editor, 'POST', '/suggest', { body: { ids: [oak] } })).rejects.toThrow('OpenAI did not accept the API key saved in the SEO plugin.');
  });

  it('tells the owner in the settings that Google already verified the site, and folds the code away', async () => {
    let settings = await cms.plugins.settings(owner, 'seo');
    expect(settings.notes?.['googleVerification']).toBeUndefined();
    expect(settings.notes?.['descriptionField']?.note).toContain('Listings use “Description”');
    expect(settings.notes?.['aiModel']).toMatchObject({ folded: true, note: expect.stringContaining('claude-opus-5-5') });
    await connectGoogle();
    settings = await cms.plugins.settings(owner, 'seo');
    expect(settings.notes?.['googleVerification']).toEqual({ note: expect.stringContaining('Search Console lists sc-domain:example.com as verified'), folded: true });
    expect(settings.notes?.['bingVerification']).toMatchObject({ folded: true, note: expect.stringContaining('can import the site from Search Console') });
  });

  it('keeps what the share image shows for each page, and puts it in the page\'s head', async () => {
    const oak = ids['oak-lane'] ?? '';
    await call('seo', owner, 'PUT', `/entries/${oak}`, { body: { imageAlt: 'The farmhouse from the lake' } });
    // It waits with the draft, and goes in the head once the page is published.
    const entry = await cms.content.publish(owner, oak);
    const head = await cms.pages.run({ path: '/listings/oak-lane/', locale: 'en', entry: cms.content.toPublic(listings, entry), type: listings }, { title: 'Oak Lane farmhouse' });
    expect(head).toMatchObject({ imageAlt: 'The farmhouse from the lake' });
  });
});
