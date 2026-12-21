import { describe, expect, it } from 'vitest';
import { ConflictError, DemoRefusedError, ForbiddenError, ValidationError, createCms, type Actor, type HomeWidgetPlace } from './index.js';
import { InMemoryEntryRepository, InMemorySchemaRepository, InMemorySettingsStore } from './testing/index.js';

const owner: Actor = { kind: 'user', id: 'u1', role: 'owner' };
const editor: Actor = { kind: 'user', id: 'u2', role: 'editor' };
const site = (settings = new InMemorySettingsStore()) => createCms({ entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), settings });
const layout: HomeWidgetPlace[] = [
  { id: 'recent', size: 'full', hidden: false },
  { id: 'analytics/visitors', size: 'half', hidden: true },
];

describe('HomeService', () => {
  it('starts with nothing saved: each person follows the site, and the site the CMS', async () => {
    const cms = site();
    expect(await cms.home.layouts(owner)).toEqual({ mine: { widgets: null, revision: 0 }, site: { widgets: null, revision: 0 }, canSetDefault: true });
    expect((await cms.home.layouts(editor)).canSetDefault).toBe(false);
  });

  it("keeps each person's layout to themselves", async () => {
    const cms = site();
    const heard: string[] = [];
    cms.events.on('home.saved', ({ scope }) => void heard.push(scope));
    expect((await cms.home.saveMine(editor, { widgets: layout, expectedRevision: 0 })).mine).toEqual({ widgets: layout, revision: 1 });
    expect((await cms.home.layouts(owner)).mine.widgets).toBeNull();
    // Following the site again is a save too, so a stale tab cannot undo it.
    expect((await cms.home.saveMine(editor, { widgets: null, expectedRevision: 1 })).mine).toEqual({ widgets: null, revision: 2 });
    await expect(cms.home.saveMine(editor, { widgets: layout, expectedRevision: 1 })).rejects.toBeInstanceOf(ConflictError);
    expect(heard).toEqual(['mine', 'mine']);
  });

  it("lets only an owner set the team's layout, and never the demo's shared person", async () => {
    const cms = site();
    await expect(cms.home.saveSite(editor, { widgets: layout, expectedRevision: 0 })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cms.home.saveSite({ ...owner, demo: true }, { widgets: layout, expectedRevision: 0 })).rejects.toBeInstanceOf(DemoRefusedError);
    expect((await cms.home.layouts({ ...owner, demo: true })).canSetDefault).toBe(false);
    expect((await cms.home.saveSite(owner, { widgets: layout, expectedRevision: 0 })).site).toEqual({ widgets: layout, revision: 1 });
    expect((await cms.home.layouts(editor)).site.widgets).toEqual(layout);
    // The demo's person still lays out their own Home.
    expect((await cms.home.saveMine({ ...editor, demo: true }, { widgets: layout, expectedRevision: 0 })).mine.revision).toBe(1);
  });

  it('is for people: an agent or a plugin has no Home', async () => {
    const cms = site();
    await expect(cms.home.layouts({ kind: 'agent', id: 't1', role: 'editor' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cms.home.saveMine({ kind: 'plugin', id: 'seo', role: 'editor', permissions: [] }, { widgets: null, expectedRevision: 0 })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a layout it could not draw, naming each widget that is wrong', async () => {
    const cms = site();
    const wrong = [
      { id: 'Recent!', size: 'full', hidden: false },
      { id: 'inbox', size: 'quarter', hidden: false },
      { id: 'inbox', size: 'third', hidden: 'no' },
    ] as unknown as HomeWidgetPlace[];
    const refused = await cms.home.saveMine(owner, { widgets: wrong, expectedRevision: 0 }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ValidationError);
    expect((refused as ValidationError).issues.map((issue) => issue.path)).toEqual([
      ['widgets', 0, 'id'],
      ['widgets', 1, 'size'],
      ['widgets', 2, 'id'],
      ['widgets', 2, 'hidden'],
    ]);
    const many = Array.from({ length: 101 }, (_, index) => ({ id: `w${index}`, size: 'full' as const, hidden: false }));
    await expect(cms.home.saveMine(owner, { widgets: many, expectedRevision: 0 })).rejects.toBeInstanceOf(ValidationError);
  });

  it('keeps only what a layout is, and reads a broken one as none', async () => {
    const store = new InMemorySettingsStore();
    const cms = site(store);
    await cms.home.saveMine(owner, { widgets: [{ id: 'recent', size: 'half', hidden: false, extra: 'x' } as HomeWidgetPlace], expectedRevision: 0 });
    expect(await store.get('home:u1')).toEqual({ value: { widgets: [{ id: 'recent', size: 'half', hidden: false }] }, revision: 1 });
    await store.save('home', { widgets: [{ id: 'recent', size: 'huge' }] }, 1, null);
    expect((await cms.home.layouts(owner)).site).toEqual({ widgets: null, revision: 1 });
  });
});
