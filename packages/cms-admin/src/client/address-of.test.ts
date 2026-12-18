import { describe, expect, it } from 'vitest';
import { addressOf } from './queries.js';

const listings = {
  urlPattern: '/listings/[path]',
  localizedUrlPatterns: { es: '/anuncios/[slug]' },
  fields: [{ id: 'f-path', key: 'path' }, { id: 'f-title', key: 'title' }],
} as unknown as Parameters<typeof addressOf>[0];

const entry = (slug: string, data: Record<string, unknown>) => ({ locale: 'en', slug, data });

describe('addressOf', () => {
  it('stays the same over a save that changes only what is on the page', () => {
    expect(addressOf(listings, entry('oak', { 'f-path': 'oak-lane', 'f-title': 'Oak' }))).toBe(addressOf(listings, entry('oak', { 'f-path': 'oak-lane', 'f-title': 'Oak Lane' })));
  });

  it('changes with a field the address is made from, as when the page first gets an address', () => {
    expect(addressOf(listings, entry('oak', { 'f-path': 'oak-lane' }))).not.toBe(addressOf(listings, entry('oak', { 'f-path': 'oak-street' })));
    expect(addressOf(listings, entry('oak', {}))).not.toBe(addressOf(listings, entry('oak', { 'f-path': 'oak-lane' })));
  });

  it('changes with the slug or the language', () => {
    expect(addressOf(listings, entry('oak', {}))).not.toBe(addressOf(listings, entry('elm', {})));
    expect(addressOf(listings, entry('oak', {}))).not.toBe(addressOf(listings, { ...entry('oak', {}), locale: 'es' }));
  });
});
