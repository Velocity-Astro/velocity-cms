import { describe, expect, it } from 'vitest';
import { cmsDescriptors, isCmsCollection } from './collection-descriptors.js';
import { cmsLiveLoader } from './live-loader.js';
import { cmsLoader } from './loader.js';

describe('collection descriptors', () => {
  it('each loader says which content type it reads, and how', () => {
    expect(cmsLiveLoader({ type: 'listings' }).descriptors).toEqual({ velocityCms: { type: 'listings', read: 'live' } });
    expect(cmsLoader({ type: 'posts' }).descriptors).toEqual({ velocityCms: { type: 'posts', read: 'build' } });
  });

  it('is plain JSON', () => {
    const said = cmsDescriptors('pages', 'live');
    expect(JSON.parse(JSON.stringify(said))).toEqual(said);
  });

  it('finds the collections the CMS feeds and no others', () => {
    const collections = [
      { name: 'listings', descriptors: cmsDescriptors('listings', 'live') },
      { name: 'docs', descriptors: { myDocs: 'docs' } },
      { name: 'odd', descriptors: { velocityCms: { type: 3, read: 'live' } } },
      { name: 'bare', descriptors: {} },
      { name: 'none' },
    ];
    expect(collections.filter(isCmsCollection).map((c) => c.name)).toEqual(['listings']);
  });
});
