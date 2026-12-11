import type { LiveLoader } from 'astro/loaders';
import { isLiveType, type ContentTypeDef, type Entry } from '@velocity-astro/cms-core';
import { sharedConnection, SITE, type ConnectionOptions } from './connection.js';
import { siteCacheTag } from './hosted.js';
import { isPreview, withPreviewDraft } from './preview.js';
import { withRichText } from './rich-text.js';
import { cmsDescriptors } from './collection-descriptors.js';

export interface CmsLiveLoaderOptions extends ConnectionOptions {
  /** The key of the content type to load, e.g. `listings`. */
  readonly type: string;
}

export interface CmsEntryFilter {
  /** `<locale>/<slug>`, the same id the build-time loader gives an entry. */
  readonly id: string;
}

export interface CmsCollectionFilter {
  readonly locale?: string;
}

/**
 * The cache tag every page showing entries of a type carries, for a site that clears pages of one
 * type itself. A publish clears the site's own tag (`siteCacheTag`), which every hint carries too.
 */
export const typeTag = (typeKey: string): string => `cms:${typeKey}`;

/** The cache tag for one entry, for pages that show only that entry. Like `typeTag`, for a site's own use. */
export const entryTag = (typeKey: string, id: string): string => `cms:${typeKey}:${id}`;

const PAGE_SIZE = 500;

let contentVersion = 0;

/**
 * A number that goes up every time published content changes. Anything a site derives from live
 * content and keeps in memory can be stored beside this number and thrown away when it moves.
 */
export const liveContentVersion = (): number => contentVersion;

/** Tells this server that published content changed. Called on publish, before clearing the page cache. */
export function invalidateLiveContent(): void {
  contentVersion++;
}

/**
 * A live loader: pages rendered on demand read published entries straight from the CMS, so a
 * change shows as soon as the page's cache is cleared instead of after a rebuild.
 *
 * Each entry comes back with cache tags. Pass an entry to `Astro.cache.set()` and the page is
 * cached under those tags: the site's own (`siteCacheTag`), which every publish clears, so the page
 * is fresh at once, and the type's and the entry's, for a site that clears them itself.
 *
 * ```ts
 * // src/live.config.ts
 * export const collections = {
 *   listings: defineLiveCollection({ loader: cmsLiveLoader({ type: 'listings' }), schema }),
 * };
 * ```
 */
export function cmsLiveLoader(
  options: CmsLiveLoaderOptions,
): LiveLoader<Record<string, unknown>, CmsEntryFilter, CmsCollectionFilter> {
  const tag = typeTag(options.type);

  const toLive = (cms: Awaited<ReturnType<typeof sharedConnection>>['cms'], type: ContentTypeDef, entry: Entry) => {
    // A preview reads the version being worked on. Everyone else reads the published one.
    const shown = cms.content.toPublic(type, withPreviewDraft(entry), isPreview() ? 'working' : 'published');
    const id = `${shown.locale}/${shown.slug}`;
    return {
      id,
      data: { ...shown.data, slug: shown.slug, locale: shown.locale },
      // The site's tag first: a publish clears it, on a server of one site or of many.
      cacheHint: { tags: [siteCacheTag(), tag, entryTag(options.type, id)], lastModified: new Date(entry.updatedAt) },
    };
  };

  return {
    name: 'velocity-cms-live',
    // Found by `getCollectionsMetadata()` where a site turns collection metadata on.
    descriptors: { ...cmsDescriptors(options.type, 'live') },

    async loadCollection({ filter }) {
      try {
        const { cms } = await sharedConnection(options);
        const type = await cms.schema.getByKey(options.type);
        // An archived type has no pages: its entries are kept, and shown to nobody.
        if (!isLiveType(type)) return { entries: [], cacheHint: { tags: [siteCacheTag(), tag] } };
        const entries = [];
        for (let offset = 0; ; offset += PAGE_SIZE) {
          const page = await cms.content.find(SITE, {
            typeId: type.id,
            ...(!isPreview() && { status: 'published' as const }),
            ...(filter?.locale !== undefined && { locale: filter.locale }),
            limit: PAGE_SIZE,
            offset,
          });
          entries.push(...page.items.map((entry) => toLive(cms, type, entry)));
          if (offset + page.items.length >= page.total || page.items.length === 0) break;
        }
        // Formatted text is drawn for its language, once for all the entries of that language.
        const drawn = new Map<string, Record<string, unknown>>();
        for (const locale of new Set(entries.map((entry) => String(entry.data.locale)))) {
          const shown = entries.filter((entry) => entry.data.locale === locale);
          const datas = await withRichText(cms, shown.map((entry) => entry.data), locale, isPreview());
          shown.forEach((entry, at) => drawn.set(entry.id, datas[at] ?? entry.data));
        }
        return { entries: entries.map((entry) => ({ ...entry, data: drawn.get(entry.id) ?? entry.data })), cacheHint: { tags: [siteCacheTag(), tag] } };
      } catch (error) {
        return { error: error instanceof Error ? error : new Error(String(error)) };
      }
    },

    async loadEntry({ filter }) {
      try {
        const { cms } = await sharedConnection(options);
        const type = await cms.schema.getByKey(options.type);
        if (!isLiveType(type)) return undefined;
        const separator = filter.id.indexOf('/');
        const locale = filter.id.slice(0, separator);
        const slug = filter.id.slice(separator + 1);
        const version = isPreview() ? 'working' : 'published';
        const match = await cms.content.findBySlug(SITE, { typeId: type.id, locale, slug, version });
        if (!match) return undefined;
        const live = toLive(cms, type, match);
        return { ...live, data: await withRichText(cms, live.data, locale, isPreview()) };
      } catch (error) {
        return { error: error instanceof Error ? error : new Error(String(error)) };
      }
    },
  };
}
