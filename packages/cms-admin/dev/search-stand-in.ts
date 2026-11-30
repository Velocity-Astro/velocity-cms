import { definePlugin } from '@velocity-astro/cms-core';

/**
 * With `?search`, a stand-in for the Analytics plugin's Google connection: it answers
 * `GET /search`, `/status`, `/inspect`, `/inspected` and `/sitemaps` as the real one does, with
 * figures made up for the sample listings, so the SEO plugin's panels and screen can be worked on
 * without Google.
 */
const SITE = 'https://lakeshore.example';
const DAY = 86_400_000;
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

/** Path, clicks, times shown and place now; clicks and place in the period before. */
const PAGES: readonly [string, number, number, number, number, number][] = [
  ['/listings/6214-lakeshore-drive/', 9, 2140, 4.3, 12, 4.6],
  ['/listings/907-mesa-verde-lane/', 41, 1310, 8.2, 38, 9.1],
  ['/listings/1800-main-street/', 18, 640, 11.6, 21, 12.4],
  ['/listings/3021-willow-bend-court/', 12, 380, 3.4, 47, 2.8],
  ['/why-list-with-us/', 64, 1720, 2.6, 58, 2.9],
  ['/listings/512-cole-street/', 22, 560, 6.7, 25, 7.4],
  ['/about/', 30, 410, 1.8, 26, 2.1],
];
const QUERIES: readonly [string, number, number, number][] = [
  ['lakeshore drive homes for sale', 6, 940, 4.1],
  ['austin lake house', 2, 610, 5.2],
  ['homes with boat dock austin', 0, 420, 27.5],
  ['santa fe adobe homes', 0, 380, 31.2],
  ['first time home buyer austin', 1, 260, 24.8],
  ['mesa verde lane', 18, 210, 1.4],
  ['sell my house fast round rock', 0, 190, 38.6],
];

const figures = (clicks: number, impressions: number, position: number) => ({ clicks, impressions, ctr: impressions > 0 ? clicks / impressions : 0, position });

export const searchStandIn = definePlugin({
  name: 'analytics',
  apiVersion: 1,
  label: { en: 'Analytics' },
  description: { en: 'A stand-in for the preview: Search Console figures made up for the sample listings.' },
  setup(cms) {
    cms.routes.add('GET', '/search', ({ query }) => {
      const days = Number(query['days'] ?? 28) || 28;
      const scale = days / 28;
      const end = Date.now() - DAY;
      const periods = { days, now: { start: dayOf(end - (days - 1) * DAY), end: dayOf(end) }, before: { start: dayOf(end - (2 * days - 1) * DAY), end: dayOf(end - days * DAY) } };
      const at = new Date().toISOString();
      const site = 'sc-domain:lakeshore.example';
      if (query['view'] === 'site') {
        const total = PAGES.reduce((sum, [, clicks, impressions]) => ({ clicks: sum.clicks + clicks, impressions: sum.impressions + impressions }), { clicks: 0, impressions: 0 });
        const before = PAGES.reduce((sum, [, , impressions, , clicks]) => ({ clicks: sum.clicks + clicks, impressions: sum.impressions + Math.round(impressions * 0.92) }), { clicks: 0, impressions: 0 });
        const run = (clicks: number, impressions: number, from: number, shift: number) =>
          Array.from({ length: days }, (_, index) => {
            const wave = 1 + 0.3 * Math.sin((index + shift) / 2.2) + 0.12 * Math.cos((index + shift) / 5);
            return { day: dayOf(from - (days - 1 - index) * DAY), clicks: Math.max(0, Math.round(((clicks * scale) / days) * wave)), impressions: Math.round(((impressions * scale) / days) * wave) };
          });
        return {
          view: 'site',
          site,
          periods,
          at,
          totals: figures(Math.round(total.clicks * scale), Math.round(total.impressions * scale), 5.4),
          before: figures(Math.round(before.clicks * scale), Math.round(before.impressions * scale), 5.9),
          days: run(total.clicks, total.impressions, end, 0),
          daysBefore: run(before.clicks, before.impressions, end - days * DAY, 3),
        };
      }
      if (query['view'] === 'queries') {
        return { view: 'queries', site, periods, at, lines: QUERIES.map(([key, clicks, impressions, position]) => ({ key, ...figures(Math.round(clicks * scale), Math.round(impressions * scale), position), before: figures(0, 0, 0) })) };
      }
      if (query['view'] === 'page') {
        const path = new URL(query['page'] ?? SITE).pathname;
        const page = PAGES.find(([one]) => one === path) ?? PAGES[0];
        const [, clicks, impressions, position, beforeClicks, beforePosition] = page ?? ['', 0, 0, 0, 0, 0];
        const daily = Array.from({ length: days }, (_, index) => {
          const wave = 1 + 0.35 * Math.sin(index / 2.2) + 0.15 * Math.cos(index / 5);
          return { day: dayOf(end - (days - 1 - index) * DAY), clicks: Math.max(0, Math.round(((clicks * scale) / days) * wave)), impressions: Math.round(((impressions * scale) / days) * wave) };
        });
        return {
          view: 'page',
          site,
          periods,
          at,
          page: query['page'],
          totals: figures(Math.round(clicks * scale), Math.round(impressions * scale), position),
          before: figures(Math.round(beforeClicks * scale), Math.round(impressions * 0.92 * scale), beforePosition),
          days: daily,
          queries: [
            { key: 'lakeshore drive homes for sale', ...figures(Math.round(4 * scale), Math.round(940 * scale), 4.1), before: figures(5, 820, 4.4) },
            { key: 'waterfront homes austin', ...figures(Math.round(2 * scale), Math.round(520 * scale), 6.3), before: figures(3, 480, 6.9) },
            { key: '6214 lakeshore drive', ...figures(Math.round(3 * scale), Math.round(41 * scale), 1.1), before: figures(4, 38, 1.2) },
            { key: 'lake austin real estate', ...figures(0, Math.round(310 * scale), 9.8), before: figures(0, 260, 11.2) },
          ],
        };
      }
      return {
        view: 'pages',
        site,
        periods,
        at,
        lines: PAGES.map(([path, clicks, impressions, position, beforeClicks, beforePosition]) => ({
          key: `${SITE}${path}`,
          ...figures(Math.round(clicks * scale), Math.round(impressions * scale), position),
          before: figures(Math.round(beforeClicks * scale), Math.round(impressions * 0.92 * scale), beforePosition),
        })),
      };
    });

    // What Google says of each page's place in its index: one page is left out, as Google does.
    const inspected = new Map<string, unknown>();
    const inspection = (page: string) => {
      const out = page.includes('1800-main-street');
      return { page, verdict: out ? 'NEUTRAL' : 'PASS', coverage: out ? 'Discovered - currently not indexed' : 'Submitted and indexed', ...(!out && { lastCrawl: new Date(Date.now() - 3 * DAY).toISOString() }), richResults: [], at: new Date().toISOString() };
    };
    cms.routes.add('GET', '/inspect', ({ query }) => {
      const page = query['page'] ?? '';
      if (query['kept'] === '1' && !inspected.has(page)) return { inspection: null };
      const answer = inspection(page);
      inspected.set(page, answer);
      return { inspection: answer };
    });
    cms.routes.add('GET', '/inspected', () => ({ inspections: [...inspected.values()] }));
    cms.routes.add('GET', '/sitemaps', () => ({
      at: new Date().toISOString(),
      sitemaps: [{ path: `${SITE}/sitemap-index.xml`, lastRead: new Date(Date.now() - DAY).toISOString(), isPending: false, errors: 0, warnings: 0, addresses: 24 }],
    }));
    cms.routes.add('GET', '/status', () => ({ canManage: true, hasClient: true, isConnected: true, email: 'owner@lakeshore.example', site: { url: 'sc-domain:lakeshore.example', permission: 'siteOwner' }, missing: [] }));
  },
});
