import { afterEach, describe, expect, it, vi } from 'vitest';
import { inSite, siteKey, useSiteRegistry, type HostedSite } from './hosted.js';
import { invalidateLiveContent } from './live-loader.js';
import { LIVE_KEPT_MS, liveAddresses, liveCollections, matchLocalizedPage, matchParams } from './live-pages.js';
import { toSearchDocument } from './site-search.js';

const about = { default: 'About', getStaticPaths: () => [{ params: { lang: 'es', about: 'sobre-nosotros' }, props: { locale: 'es' } }] };
const home = { default: 'Home', getStaticPaths: () => [{ params: { lang: 'es', home: undefined } }] };
const listing = {
  default: 'Listing',
  getStaticPaths: async () => [{ params: { lang: 'es', listing: 'propiedades/casa-del-lago' }, props: { id: 1 } }],
};
const pages = { '/a.astro': about, '/b.astro': home, '/c.astro': listing };

it('finds the path a request asks for, treating a missing param as empty', () => {
  const paths = [{ params: { slug: 'a' }, props: { n: 1 } }, { params: { slug: undefined }, props: { n: 2 } }];
  expect(matchParams(paths, { slug: 'a' })?.props).toEqual({ n: 1 });
  expect(matchParams(paths, {})?.props).toEqual({ n: 2 });
  expect(matchParams(paths, { slug: 'zzz' })).toBeUndefined();
});

it('picks the translated page that owns an address, and none when nobody does', async () => {
  expect(await matchLocalizedPage(pages, 'es', 'sobre-nosotros')).toEqual({ Page: 'About', props: { locale: 'es' } });
  expect(await matchLocalizedPage(pages, 'es', undefined)).toEqual({ Page: 'Home', props: {} });
  expect((await matchLocalizedPage(pages, 'es', 'propiedades/casa-del-lago'))?.Page).toBe('Listing');
  expect(await matchLocalizedPage(pages, 'es', 'nope')).toBeUndefined();
  expect(await matchLocalizedPage(pages, 'fr', 'sobre-nosotros')).toBeUndefined();
  expect(await matchLocalizedPage(pages, undefined, undefined)).toBeUndefined();
});

it('lists every live address once, in order, and marks fixed and unlisted ones', async () => {
  const addresses = await liveAddresses({
    fixed: ['/src/pages/index.astro', '/src/pages/about.astro', '/src/pages/search.astro', '/src/pages/404.astro'],
    detail: { '/src/pages/listings/[slug].astro': { default: 0, livePaths: () => [{ params: { slug: 'lake-house' } }] } },
    localized: pages,
    unlisted: ['/search/'],
  });
  expect(addresses).toEqual([
    { path: '/', fixed: true, listed: true },
    { path: '/about/', fixed: true, listed: true },
    { path: '/es/', fixed: false, listed: true },
    { path: '/es/propiedades/casa-del-lago/', fixed: false, listed: true },
    { path: '/es/sobre-nosotros/', fixed: false, listed: true },
    { path: '/listings/lake-house/', fixed: false, listed: true },
    { path: '/search/', fixed: true, listed: false },
  ]);
});

it('reads the searchable part of a page as plain text', () => {
  const html = `<html lang="es-ES"><head><title>Tab title</title><style>h1{}</style></head><body><nav>Menu</nav>
    <main><div data-pagefind-body><h1>Casa <em>del</em> Lago</h1><p>Jard&#xed;n &amp; p&#233;rgola</p>
    <script>ignored()</script><svg><title>icon</title></svg></div></main><footer>Footer</footer></body></html>`;
  expect(toSearchDocument('/es/casa/', html)).toEqual({
    id: 'page:/es/casa/',
    locale: 'es-ES',
    url: '/es/casa/',
    title: 'Casa del Lago',
    body: 'Casa del Lago Jardín & pérgola',
  });
  expect(toSearchDocument('/search/', '<html lang="en"><main><h1>Search</h1></main></html>')).toBeNull();
});

describe('a live collection kept in memory', () => {
  const schemas = { posts: { parse: (data: unknown) => data } };
  /** A CMS whose one post is called whatever `title` holds when it is read, counting the reads. */
  const reading = () => {
    const read = { title: 'First', times: 0 };
    const getLiveCollection = vi.fn(async () => {
      read.times++;
      return { entries: [{ id: 'en/post', data: { title: read.title } }] };
    });
    return { read, getLiveCollection };
  };
  const titles = async (collection: ReturnType<typeof liveCollections<typeof schemas>>) =>
    (await collection('posts')).map((entry) => (entry.data as { title: string }).title);

  afterEach(() => {
    vi.useRealTimers();
    useSiteRegistry(undefined);
  });

  it('is read again when this copy hears of a publish', async () => {
    const { read, getLiveCollection } = reading();
    const collection = liveCollections(getLiveCollection, schemas);
    expect(await titles(collection)).toEqual(['First']);
    read.title = 'Second';
    expect(await titles(collection)).toEqual(['First']);
    invalidateLiveContent();
    expect(await titles(collection)).toEqual(['Second']);
  });

  it('is read again after a few seconds, for a publish another copy of the site saved', async () => {
    vi.useFakeTimers();
    const { read, getLiveCollection } = reading();
    const collection = liveCollections(getLiveCollection, schemas);
    expect(await titles(collection)).toEqual(['First']);
    read.title = 'Taken down';
    vi.advanceTimersByTime(LIVE_KEPT_MS - 1);
    expect(await titles(collection)).toEqual(['First']);
    vi.advanceTimersByTime(1);
    expect(await titles(collection)).toEqual(['Taken down']);
    expect(read.times).toBe(2);
  });

  it("keeps each site's entries apart on a server of many sites", async () => {
    const site = (id: string): HostedSite => ({ id, origin: `https://${id}.example`, database: { url: 'file:unused.db' }, secret: `${id}-secret-that-is-long-enough-0123456789`, name: id });
    const harbor = site('harbor');
    const orchard = site('orchard');
    useSiteRegistry({ find: () => null });
    const getLiveCollection = vi.fn(async () => ({ entries: [{ id: 'en/post', data: { title: siteKey() } }] }));
    const collection = liveCollections(getLiveCollection, schemas);
    expect(await inSite(harbor, () => titles(collection))).toEqual(['harbor']);
    expect(await inSite(orchard, () => titles(collection))).toEqual(['orchard']);
  });

  it('forgets a read that failed', async () => {
    let fails = true;
    const getLiveCollection = vi.fn(async () => (fails ? { error: new Error('The database is away.') } : { entries: [] }));
    const collection = liveCollections(getLiveCollection, schemas);
    await expect(collection('posts')).rejects.toThrow('The database is away.');
    fails = false;
    expect(await collection('posts')).toEqual([]);
  });
});
