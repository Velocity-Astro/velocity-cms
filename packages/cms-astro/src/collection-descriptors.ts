/**
 * What a collection fed by the CMS says about itself to `getCollectionsMetadata()` (Astro 7.5,
 * `experimental.collectionMetadata`): the content type it reads, and whether it is read live or at
 * the build. A site, a library or an integration finds the CMS's collections by it without knowing
 * their names. It is plain JSON and grants nothing. Without the flag, or before Astro 7.5, nothing
 * reads it.
 */
export interface CmsCollectionDescriptors {
  readonly velocityCms: {
    /** The key of the content type the collection reads, e.g. `listings`. */
    readonly type: string;
    /** `live` for `cmsLiveLoader`, `build` for `cmsLoader`. */
    readonly read: 'live' | 'build';
  };
}

/** The descriptors a CMS loader for `type` declares. */
export const cmsDescriptors = (type: string, read: 'live' | 'build'): CmsCollectionDescriptors => ({
  velocityCms: { type, read },
});

/**
 * Whether a collection's metadata says the CMS feeds it, and with which content type: for a site
 * that lists its collections with `getCollectionsMetadata()`.
 *
 * ```ts
 * const cms = (await getCollectionsMetadata()).filter(isCmsCollection);
 * ```
 */
export function isCmsCollection<T extends { readonly descriptors?: unknown }>(
  collection: T,
): collection is T & { readonly descriptors: CmsCollectionDescriptors } {
  const said = (collection.descriptors as { velocityCms?: unknown } | undefined)?.velocityCms;
  if (typeof said !== 'object' || said === null) return false;
  const { type, read } = said as { type?: unknown; read?: unknown };
  return typeof type === 'string' && (read === 'live' || read === 'build');
}
