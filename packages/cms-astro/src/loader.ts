import type { Loader } from 'astro/loaders';
import { isLiveType } from '@velocity-astro/cms-core';
import { connect, SITE, type ConnectionOptions } from './connection.js';
import { withRichText } from './rich-text.js';
import { cmsDescriptors } from './collection-descriptors.js';

export interface CmsLoaderOptions extends ConnectionOptions {
  /** The key of the content type to load, e.g. `listings`. */
  readonly type: string;
}

const PAGE_SIZE = 500;

/**
 * A Content Layer loader that feeds a collection from Velocity CMS.
 *
 * It replaces the `file()` or `glob()` loader in a collection and nothing else: the collection's
 * Zod schema, its pages and its queries stay exactly as they are. Only published entries are
 * loaded, and each gets the id `<locale>/<slug>`, the convention Velocity's templates already use.
 *
 * ```ts
 * const listings = defineCollection({
 *   loader: cmsLoader({ type: 'listings' }),
 *   schema: z.object({ ... }),
 * });
 * ```
 */
export function cmsLoader(options: CmsLoaderOptions): Loader {
  return {
    name: 'velocity-cms',
    // Found by `getCollectionsMetadata()` where a site turns collection metadata on.
    descriptors: { ...cmsDescriptors(options.type, 'build') },
    async load({ store, parseData, generateDigest, logger }) {
      const { cms, close } = await connect(options);
      try {
        const type = await cms.schema.getByKey(options.type);

        const seen = new Set<string>();
        let changed = 0;
        // An archived type has no pages: nothing of it is read, so what the store held is taken out below.
        for (let offset = 0; isLiveType(type); offset += PAGE_SIZE) {
          const page = await cms.content.find(SITE, {
            typeId: type.id,
            status: 'published',
            limit: PAGE_SIZE,
            offset,
          });
          for (const entry of page.items) {
            const live = cms.content.toPublic(type, entry);
            const id = `${live.locale}/${live.slug}`;
            seen.add(id);
            // Formatted text links to entries and shows pictures as they are at the build.
            const data = await withRichText(cms, { ...live.data, slug: live.slug, locale: live.locale }, live.locale);
            // The digest lets Astro skip an entry that has not changed since the last build.
            const digest = generateDigest({ revision: entry.published?.revision, data });
            if (store.get(id)?.digest === digest) continue;
            store.set({ id, data: await parseData({ id, data }), digest });
            changed++;
          }
          if (offset + page.items.length >= page.total || page.items.length === 0) break;
        }

        for (const id of store.keys()) {
          if (!seen.has(id)) store.delete(id);
        }
        logger.info(`${options.type}: ${seen.size} published, ${changed} changed since the last build`);
      } finally {
        await close();
      }
    },
  };
}
