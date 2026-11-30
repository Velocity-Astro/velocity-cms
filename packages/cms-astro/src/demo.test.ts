import { afterEach, describe, expect, it } from 'vitest';
import { demoVisitor } from './demo.js';
import { useSiteRegistry } from './hosted.js';

afterEach(() => {
  delete process.env.VELOCITY_CMS_DEMO_VISITOR;
  useSiteRegistry(undefined);
});

describe('a public demo', () => {
  it('is the person the server names, and nobody when it names none', () => {
    expect(demoVisitor()).toBeUndefined();
    process.env.VELOCITY_CMS_DEMO_VISITOR = '  ';
    expect(demoVisitor()).toBeUndefined();
    process.env.VELOCITY_CMS_DEMO_VISITOR = ' editor@demo.invalid ';
    expect(demoVisitor()).toBe('editor@demo.invalid');
  });

  it('is never a site of a server that runs many: one setting of the server would be every site\'s', () => {
    process.env.VELOCITY_CMS_DEMO_VISITOR = 'editor@demo.invalid';
    useSiteRegistry({ find: () => null });
    expect(demoVisitor()).toBeUndefined();
  });
});
