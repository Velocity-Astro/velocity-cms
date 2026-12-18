import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DemoRefusedError, type Actor } from './access.js';
import { createCms, type Cms } from './cms.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from './errors.js';
import { FieldType } from './field-type.js';
import { definePlugin, type PluginContext } from './plugin.js';
import { FakeClock, InMemoryEntryRepository, InMemoryPluginStore, InMemorySchemaRepository, SequentialIds, pluginStoreContract } from './testing/index.js';

pluginStoreContract('InMemoryPluginStore', async () => new InMemoryPluginStore());

const owner: Actor = { kind: 'user', id: 'maya', role: 'owner' };
const editor: Actor = { kind: 'user', id: 'daniel', role: 'editor' };

class RatingField extends FieldType<number> {
  readonly type = 'rating';
  readonly editor = 'rating-input';
  readonly options = z.object({});
  schema() {
    return z.number().int().min(1).max(5);
  }
}

let cms: Cms;
let logged: [string, string][];
let store: InMemoryPluginStore;

beforeEach(() => {
  logged = [];
  store = new InMemoryPluginStore();
  cms = createCms({
    pluginStore: store,
    secret: 'a-test-secret-that-is-long-enough-0123456789',
    entries: new InMemoryEntryRepository(),
    types: new InMemorySchemaRepository(),
    clock: new FakeClock(),
    ids: new SequentialIds(),
    onPluginFault: (plugin, error) => logged.push([plugin, error instanceof Error ? error.message : String(error)]),
  });
});

const state = async () => (await cms.plugins.list(owner)).map(({ name, status }) => [name, status]);

describe('starting plugins', () => {
  it('runs each plugin once, and a field type it adds works like a built-in', async () => {
    await cms.plugins.load([
      definePlugin({
        name: 'ratings',
        apiVersion: 1,
        label: { en: 'Ratings' },
        description: { en: 'Stars for reviews.' },
        version: '1.2.0',
        setup: (plugin) => plugin.fields.register(new RatingField()),
      }),
    ]);
    expect(await cms.plugins.list(owner)).toEqual([
      { name: 'ratings', label: { en: 'Ratings' }, description: { en: 'Stars for reviews.' }, version: '1.2.0', permissions: [], status: 'on', hasSettings: false, hasEditor: false, adds: { fieldTypes: ['rating'], checks: 0, pageHead: false, redirects: false, events: [], tasks: [] }, faults: 0 },
    ]);
    const reviews = await cms.schema.create(owner, { key: 'reviews', kind: 'collection', label: { en: 'Reviews' }, fields: [{ key: 'stars', type: 'rating', label: { en: 'Stars' } }] });
    expect(reviews.fields[0]?.type).toBe('rating');
  });

  it('switches off a plugin whose setup fails, undoes what it listened to, and starts the rest', async () => {
    const heard: string[] = [];
    await cms.plugins.load([
      definePlugin({
        name: 'broken',
        apiVersion: 1,
        label: { en: 'Broken' },
        setup(plugin) {
          plugin.events.on('type.saved', () => void heard.push('broken'));
          throw new Error('No API key.');
        },
      }),
      definePlugin({ name: 'fine', apiVersion: 1, label: { en: 'Fine' }, setup: (plugin) => void plugin.events.on('type.saved', () => void heard.push('fine')) }),
    ]);
    expect(await state()).toEqual([
      ['broken', 'failed'],
      ['fine', 'on'],
    ]);
    expect((await cms.plugins.list(owner))[0]?.problem).toBe('The plugin "broken" could not start, so it is switched off: No API key.');
    expect(logged).toEqual([['broken', 'No API key.']]);
    await cms.schema.create(owner, { key: 'notes', kind: 'collection', label: { en: 'Notes' }, fields: [] });
    expect(heard).toEqual(['fine']);
  });

  it('leaves out a plugin written for another version of the plugin API, and says which', async () => {
    await cms.plugins.load([{ name: 'future', apiVersion: 2, label: { en: 'Future' }, setup: () => undefined }]);
    expect((await cms.plugins.list(owner))[0]).toMatchObject({
      status: 'unsupported',
      problem: 'The plugin "future" was written for plugin API version 2, and this CMS offers version 1. Install a version of the plugin made for it.',
    });
  });

  it('gives a row to whatever is not a plugin, so the owner sees it was left out', async () => {
    await cms.plugins.load([
      undefined,
      { name: 'Bad Name', apiVersion: 1, label: { en: 'Bad' }, setup: () => undefined },
      { name: 'twice', apiVersion: 1, label: { en: 'Twice' }, setup: () => undefined },
      { name: 'twice', apiVersion: 1, label: { en: 'Twice' }, setup: () => undefined },
      { name: 'no-setup', apiVersion: 1, label: { en: 'No setup' } },
    ]);
    expect(await state()).toEqual([
      ['no-setup', 'invalid'],
      ['plugin-1', 'invalid'],
      ['plugin-2', 'invalid'],
      ['twice', 'on'],
      ['twice-4', 'invalid'],
    ]);
  });
});

describe('what a plugin may do', () => {
  it('acts as itself with exactly the permissions it declared', async () => {
    let plugin: PluginContext | undefined;
    await cms.plugins.load([definePlugin({ name: 'importer', apiVersion: 1, label: { en: 'Importer' }, permissions: ['entry:read', 'entry:write'], setup: (context) => void (plugin = context) })]);
    const notes = await cms.schema.create(owner, { key: 'notes', kind: 'collection', label: { en: 'Notes' }, fields: [] });
    if (!plugin) throw new Error('The plugin did not start.');

    const entry = await plugin.content.create(plugin.actor, { typeId: notes.id, locale: 'en', slug: 'first', data: {} });
    expect(entry.slug).toBe('first');
    // Publishing and changing content types were not asked for.
    await expect(plugin.content.publish(plugin.actor, entry.id, entry.revision)).rejects.toThrow('The plugin "importer" was not given "entry:publish".');
    await expect(plugin.schema.create(plugin.actor, { key: 'more', kind: 'collection', label: { en: 'More' }, fields: [] })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a plugin that asks to manage people or other plugins', async () => {
    await cms.plugins.load([{ name: 'greedy', apiVersion: 1, label: { en: 'Greedy' }, permissions: ['user:manage'], setup: () => undefined }]);
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ status: 'invalid', permissions: [] });
    expect((await cms.plugins.list(owner))[0]?.problem).toContain('asks for "user:manage", which no plugin may have');
  });
});

describe('a running plugin that fails', () => {
  it('is caught and counted, and the change it heard of stands', async () => {
    await cms.plugins.load([
      definePlugin({
        name: 'flaky',
        apiVersion: 1,
        label: { en: 'Flaky' },
        setup: (plugin) =>
          void plugin.events.on('type.saved', () => {
            throw new Error('The score service is down.');
          }),
      }),
    ]);
    const notes = await cms.schema.create(owner, { key: 'notes', kind: 'collection', label: { en: 'Notes' }, fields: [] });
    expect(notes.key).toBe('notes');
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ status: 'on', faults: 1, lastFault: { where: 'type.saved', message: 'The score service is down.' } });
    expect(logged).toEqual([['flaky', 'The score service is down.']]);
  });
});

describe('a check before publish', () => {
  const withCheck = (check: Parameters<PluginContext['checks']['add']>[1]) =>
    cms.plugins.load([definePlugin({ name: 'seo', apiVersion: 1, label: { en: 'SEO' }, setup: (plugin) => void plugin.checks.add('publish', check) })]);
  const draft = async () => {
    const notes = await cms.schema.create(owner, { key: 'notes', kind: 'collection', label: { en: 'Notes' }, fields: [{ key: 'summary', type: 'text', label: { en: 'Summary' } }] });
    return cms.content.create(owner, { typeId: notes.id, locale: 'en', slug: 'first', data: {} });
  };

  it('holds an entry back with what is wrong, by field key, and lets it out once fixed', async () => {
    await withCheck(({ entry }) => (entry.data['summary'] ? [] : [{ path: ['summary'], message: 'Write a summary before publishing.' }]));
    const entry = await draft();
    await expect(cms.content.publish(owner, entry.id)).rejects.toMatchObject({
      code: 'validation_failed',
      message: 'Write a summary before publishing.',
      issues: [{ path: ['summary'], message: 'Write a summary before publishing.' }],
    });
    expect((await cms.content.get(owner, entry.id)).status).toBe('draft');

    const type = await cms.schema.get(entry.typeId);
    const summary = type.fields[0]?.id ?? '';
    const fixed = await cms.content.update(owner, entry.id, { data: { [summary]: 'A short note.' }, expectedRevision: entry.revision });
    expect((await cms.content.publish(owner, fixed.id)).status).toBe('published');
  });

  it('does not hold a publish back when the check itself breaks', async () => {
    await withCheck(() => {
      throw new Error('The score service is down.');
    });
    const entry = await draft();
    expect((await cms.content.publish(owner, entry.id)).status).toBe('published');
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ status: 'on', faults: 1, lastFault: { where: 'check before publish' } });
  });
});

describe('switching a plugin on and off', () => {
  const counter = (heard: string[], extra: object = {}) =>
    definePlugin({ name: 'counter', apiVersion: 1, label: { en: 'Counter' }, ...extra, setup: (plugin) => void plugin.events.on('type.saved', ({ type }) => void heard.push(type.key)) });
  const save = (key: string) => cms.schema.create(owner, { key, kind: 'collection', label: { en: key }, fields: [] });

  it('stops a plugin at once when an owner switches it off, and starts it again when switched on', async () => {
    const heard: string[] = [];
    await cms.plugins.load([counter(heard)]);
    await save('one');
    expect(await cms.plugins.setEnabled(owner, 'counter', false)).toMatchObject({ status: 'off' });
    await save('two');
    expect(await cms.plugins.setEnabled(owner, 'counter', true)).toMatchObject({ status: 'on' });
    await save('three');
    expect(heard).toEqual(['one', 'three']);
  });

  it('leaves a plugin that ships switched off until an owner activates it, and remembers the choice', async () => {
    const heard: string[] = [];
    await cms.plugins.load([counter(heard, { enabledByDefault: false })]);
    expect(await state()).toEqual([['counter', 'off']]);
    await save('one');
    expect(heard).toEqual([]);
    await cms.plugins.setEnabled(owner, 'counter', true);

    // The site starts again: the choice is in the database, not in the code.
    const again: string[] = [];
    const restarted = createCms({ entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), pluginStore: store });
    await restarted.plugins.load([counter(again, { enabledByDefault: false })]);
    expect((await restarted.plugins.list(owner))[0]?.status).toBe('on');
  });

  it('is for owners, and refuses a plugin that could never run', async () => {
    await cms.plugins.load([counter([]), { name: 'future', apiVersion: 2, label: { en: 'Future' }, setup: () => undefined }]);
    await expect(cms.plugins.setEnabled(editor, 'counter', false)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cms.plugins.setEnabled(owner, 'future', true)).rejects.toBeInstanceOf(ConflictError);
    await expect(cms.plugins.setEnabled(owner, 'missing', true)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('a plugin\'s settings', () => {
  let plugin: PluginContext | undefined;
  const seo = () =>
    definePlugin({
      name: 'seo',
      apiVersion: 1,
      label: { en: 'SEO' },
      settings: [
        { key: 'titleSuffix', type: 'text', label: { en: 'Title ending' }, required: true },
        { key: 'maxLength', type: 'number', label: { en: 'Longest description' } },
      ],
      setup: (context) => void (plugin = context),
    });

  it('are described as fields, saved by an owner and read by the plugin by key', async () => {
    await cms.plugins.load([seo()]);
    expect((await cms.plugins.list(owner))[0]?.hasSettings).toBe(true);
    const { fields, values } = await cms.plugins.settings(owner, 'seo');
    expect(fields.map((field) => field.key)).toEqual(['titleSuffix', 'maxLength']);
    expect(values).toEqual({});

    const [suffix, length] = fields.map((field) => field.id) as [string, string];
    await cms.plugins.saveSettings(owner, 'seo', { [suffix]: ' | Lakeshore', [length]: 160 });
    expect(await plugin?.settings.get()).toEqual({ titleSuffix: ' | Lakeshore', maxLength: 160 });
    expect((await cms.plugins.settings(owner, 'seo')).values).toEqual({ [suffix]: ' | Lakeshore', [length]: 160 });
  });

  it('hands the editor the groups a plugin puts its settings in, holding only settings it has', async () => {
    await cms.plugins.load([
      definePlugin({
        name: 'seo',
        apiVersion: 1,
        label: { en: 'SEO' },
        settings: [
          { key: 'titleSuffix', type: 'text', label: { en: 'Title ending' } },
          { key: 'maxLength', type: 'number', label: { en: 'Longest description' } },
        ],
        settingsSections: [{ key: 'search', label: { en: 'In search results' }, caption: { en: 'What a listing says.' }, fields: ['titleSuffix', 'gone'] }],
        setup: () => undefined,
      }),
    ]);
    const { sections, fields } = await cms.plugins.settings(owner, 'seo');
    expect(sections).toEqual([{ key: 'search', label: { en: 'In search results' }, caption: { en: 'What a listing says.' }, fields: ['titleSuffix'] }]);
    const [suffix] = fields.map((field) => field.id) as [string];
    expect((await cms.plugins.saveSettings(owner, 'seo', { [suffix]: ' | Lakeshore' })).sections?.[0]?.fields).toEqual(['titleSuffix']);
  });

  it('refuses settings that are not filled in correctly, naming the setting by key', async () => {
    await cms.plugins.load([seo()]);
    const { fields } = await cms.plugins.settings(owner, 'seo');
    const length = fields[1]?.id ?? '';
    const refused = await cms.plugins.saveSettings(owner, 'seo', { [length]: 'long' }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ValidationError);
    expect((refused as ValidationError).issues.map((issue) => issue.path)).toEqual([['titleSuffix'], ['maxLength']]);
    expect((refused as ValidationError).issues[0]?.message).toBe('Fill this in.');
    await expect(cms.plugins.settings(editor, 'seo')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('keeps a setting\'s id, and so its value, when the site starts again', async () => {
    await cms.plugins.load([seo()]);
    const before = (await cms.plugins.settings(owner, 'seo')).fields.map((field) => field.id);
    const restarted = createCms({ entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), pluginStore: store });
    await restarted.plugins.load([seo()]);
    expect((await restarted.plugins.settings(owner, 'seo')).fields.map((field) => field.id)).toEqual(before);
  });
});

describe('a plugin\'s own addresses and store', () => {
  const notes = () =>
    definePlugin({
      name: 'notes',
      apiVersion: 1,
      label: { en: 'Notes' },
      setup(plugin) {
        plugin.routes.add('GET', '/items/:id', async ({ params, query }) => ({ id: params['id'], shout: query['shout'] === 'yes', value: await plugin.store.get(params['id'] ?? '') }));
        plugin.routes.add('PUT', '/items/:id', async ({ params, body }) => plugin.store.set(params['id'] ?? '', body), { requires: 'entry:publish' });
        plugin.routes.add('GET', '/may', ({ can }) => ({ manage: can('plugin:manage'), read: can('entry:read') }));
        plugin.routes.add('GET', '/broken', () => {
          throw new Error('Out of memory.');
        });
        plugin.routes.add('GET', '/refuses', () => {
          throw new ConflictError('Nothing to report yet.');
        });
      },
    });
  const author: Actor = { kind: 'user', id: 'priya', role: 'author' };
  const none = { query: {}, body: undefined };

  it('answers as the plugin wrote it, with what the address and the request carry', async () => {
    await cms.plugins.load([notes()]);
    await cms.plugins.call(editor, 'notes', 'PUT', '/items/a', { query: {}, body: { text: 'hello' } });
    expect(await cms.plugins.call(author, 'notes', 'GET', '/items/a', { query: { shout: 'yes' }, body: undefined })).toEqual({ id: 'a', shout: true, value: { text: 'hello' } });
    // What a plugin keeps is its own: the host's notes about it are out of its reach.
    expect(await store.get('notes', 'data:a')).toEqual({ text: 'hello' });
  });

  it('tells the plugin what the person who asked may do', async () => {
    await cms.plugins.load([notes()]);
    expect(await cms.plugins.call(owner, 'notes', 'GET', '/may', none)).toEqual({ manage: true, read: true });
    expect(await cms.plugins.call(editor, 'notes', 'GET', '/may', none)).toEqual({ manage: false, read: true });
  });

  it('asks the person for what the address requires, and has nothing at an address nobody added', async () => {
    await cms.plugins.load([notes()]);
    await expect(cms.plugins.call(author, 'notes', 'PUT', '/items/a', none)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(cms.plugins.call(editor, 'notes', 'GET', '/nowhere', none)).rejects.toBeInstanceOf(NotFoundError);
    await expect(cms.plugins.call(editor, 'missing', 'GET', '/items/a', none)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('keeps a refusal\'s own words, and says nothing of what broke inside', async () => {
    await cms.plugins.load([notes()]);
    await expect(cms.plugins.call(editor, 'notes', 'GET', '/refuses', none)).rejects.toThrow('Nothing to report yet.');
    await expect(cms.plugins.call(editor, 'notes', 'GET', '/broken', none)).rejects.toThrow('The plugin "notes" could not answer. An owner can see what went wrong under Plugins.');
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ faults: 1, lastFault: { where: 'GET /broken', message: 'Out of memory.' } });
  });

  it('has no addresses while it is switched off', async () => {
    await cms.plugins.load([notes()]);
    await cms.plugins.setEnabled(owner, 'notes', false);
    await expect(cms.plugins.call(editor, 'notes', 'GET', '/items/a', none)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('what plugins offer each other', () => {
  const source = definePlugin({
    name: 'source',
    apiVersion: 1,
    label: { en: 'Source' },
    enabledByDefault: false,
    setup(plugin) {
      plugin.routes.add('GET', '/figures', ({ query, actor }) => ({ asked: query['days'], by: actor.id }));
      plugin.routes.add('GET', '/owners', () => 'secret things', { requires: 'plugin:manage' });
    },
  });
  let reader: PluginContext | undefined;
  const user = definePlugin({
    name: 'user',
    apiVersion: 1,
    label: { en: 'User' },
    setup(plugin) {
      reader = plugin;
    },
  });

  it('reads another running plugin\'s address as whoever asked, with its rules', async () => {
    await cms.plugins.load([source, user]);
    expect(await reader?.plugins.isOn('source')).toBe(false);
    await expect(reader?.plugins.read(editor, 'source', '/figures')).rejects.toBeInstanceOf(NotFoundError);
    await cms.plugins.setEnabled(owner, 'source', true);
    expect(await reader?.plugins.isOn('source')).toBe(true);
    expect(await reader?.plugins.read(editor, 'source', '/figures', { days: '28' })).toEqual({ asked: '28', by: 'daniel' });
    await expect(reader?.plugins.read(editor, 'source', '/owners')).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('tools for agents', () => {
  const author: Actor = { kind: 'user', id: 'priya', role: 'author' };
  const ranked = (tools: Parameters<PluginContext['tools']['add']>[0][]) =>
    definePlugin({
      name: 'site-notes',
      apiVersion: 1,
      label: { en: 'Notes' },
      setup(plugin) {
        for (const one of tools) plugin.tools.add(one);
      },
    });
  const count = {
    name: 'count_words',
    title: 'Count words',
    description: 'Counts the words of a text.',
    input: { text: { type: 'string', description: 'The text.', required: true }, least: { type: 'number', description: 'Words to count at least.', min: 0, max: 10 }, loud: { type: 'boolean', description: 'Shout.' } },
    readOnly: true,
    run: (input: Readonly<Record<string, unknown>>, call: { actor: Actor }) => ({ words: String(input['text']).split(' ').length, loud: input['loud'] === true, by: call.actor.id }),
  } as const;
  const publish = { name: 'publish_note', title: 'Publish a note', description: 'Publishes.', requires: 'entry:publish', run: () => ({ done: true }) } as const;
  const broken = { name: 'broken', title: 'Broken', description: 'Breaks.', run: () => { throw new Error('Out of memory.'); } };

  it('lists a running plugin\'s tools under its name, with their input, for those who may call them', async () => {
    await cms.plugins.load([ranked([count, publish])]);
    const listed = await cms.plugins.tools(editor);
    expect(listed.map((one) => one.name)).toEqual(['site_notes_count_words', 'site_notes_publish_note']);
    expect(listed[0]).toMatchObject({
      plugin: 'site-notes',
      readOnly: true,
      inputSchema: { type: 'object', required: ['text'], additionalProperties: false, properties: { text: { type: 'string' }, least: { type: 'number', minimum: 0, maximum: 10 }, loud: { type: 'boolean' } } },
    });
    expect((await cms.plugins.tools(author)).map((one) => one.name)).toEqual(['site_notes_count_words']);
  });

  it('checks what an agent sends before the tool sees it', async () => {
    await cms.plugins.load([ranked([count, publish])]);
    expect(await cms.plugins.callTool(editor, 'site_notes_count_words', { text: 'one two three', loud: true })).toEqual({ result: { words: 3, loud: true, by: 'daniel' } });
    await expect(cms.plugins.callTool(editor, 'site_notes_count_words', {})).rejects.toThrow('Send "text"');
    await expect(cms.plugins.callTool(editor, 'site_notes_count_words', { text: 'a', least: 11 })).rejects.toThrow('"least" must be between 0 and 10.');
    await expect(cms.plugins.callTool(editor, 'site_notes_count_words', { text: 'a', colour: 'red' })).rejects.toThrow('takes no "colour"');
    await expect(cms.plugins.callTool(author, 'site_notes_publish_note', {})).rejects.toBeInstanceOf(ForbiddenError);
    expect(await cms.plugins.callTool(editor, 'site_notes_nothing', {})).toBeNull();
  });

  it('says nothing of what broke inside a tool, and notes it for the owner', async () => {
    await cms.plugins.load([ranked([broken])]);
    await expect(cms.plugins.callTool(editor, 'site_notes_broken', {})).rejects.toThrow('The plugin "site-notes" could not answer.');
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ faults: 1, lastFault: { where: 'tool broken' } });
  });

  it('takes a list of objects, each checked against what its items hold, up to its limit', async () => {
    const many = {
      name: 'tag_many',
      title: 'Tag many',
      description: 'Tags many entries.',
      input: { items: { type: 'list', description: 'One for each.', required: true, maxItems: 2, items: { id: { type: 'string', description: 'The id.', required: true }, tag: { type: 'string', description: 'The tag.', maxLength: 5 } } } },
      run: (input: Readonly<Record<string, unknown>>) => ({ count: (input['items'] as unknown[]).length }),
    } as const;
    await cms.plugins.load([ranked([many])]);
    expect((await cms.plugins.tools(editor))[0]?.inputSchema).toMatchObject({
      properties: { items: { type: 'array', maxItems: 2, items: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string' }, tag: { type: 'string', maxLength: 5 } } } } },
    });
    expect(await cms.plugins.callTool(editor, 'site_notes_tag_many', { items: [{ id: 'a' }, { id: 'b', tag: 'new' }] })).toEqual({ result: { count: 2 } });
    await expect(cms.plugins.callTool(editor, 'site_notes_tag_many', { items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] })).rejects.toThrow('at most 2');
    await expect(cms.plugins.callTool(editor, 'site_notes_tag_many', { items: [{ tag: 'x' }] })).rejects.toThrow('Send "items.0.id"');
    await expect(cms.plugins.callTool(editor, 'site_notes_tag_many', { items: [{ id: 'a', tag: 'too long' }] })).rejects.toThrow('"items.0.tag" can be at most 5 characters');
    await expect(cms.plugins.callTool(editor, 'site_notes_tag_many', { items: 'a' })).rejects.toThrow('"items"');
  });

  it('has no tools while it is switched off, and refuses a tool it cannot describe', async () => {
    await cms.plugins.load([ranked([count]), definePlugin({ name: 'bad', apiVersion: 1, label: { en: 'Bad' }, setup: (plugin) => plugin.tools.add({ ...count, name: 'Bad Name' }) })]);
    expect((await cms.plugins.list(owner)).find((one) => one.name === 'bad')?.status).toBe('failed');
    await cms.plugins.setEnabled(owner, 'site-notes', false);
    expect(await cms.plugins.tools(editor)).toEqual([]);
    expect(await cms.plugins.callTool(editor, 'site_notes_count_words', { text: 'a' })).toBeNull();
  });
});

it('shows the plugins to owners only', async () => {
  expect(await cms.plugins.list(owner)).toEqual([]);
  await expect(cms.plugins.list(editor)).rejects.toBeInstanceOf(ForbiddenError);
});

describe('what a plugin adds to the editor', () => {
  const seo = () =>
    definePlugin({
      name: 'seo',
      apiVersion: 1,
      label: { en: 'SEO' },
      editor: 'export default () => {};',
      setup(plugin) {
        plugin.fields.register(new RatingField());
        plugin.events.on('entry.published', () => undefined);
        plugin.checks.add('publish', () => []);
        plugin.checks.add('publish', () => []);
      },
    });
  const quiet = definePlugin({ name: 'quiet', apiVersion: 1, label: { en: 'Quiet' }, setup: () => undefined });

  it('lists the running plugins that have an editor file, for anyone signed in, and hands over the file', async () => {
    await cms.plugins.load([seo(), quiet]);
    expect(await cms.plugins.editors(editor)).toEqual([{ name: 'seo', label: { en: 'SEO' } }]);
    expect(await cms.plugins.editorFile('seo')).toBe('export default () => {};');
    expect(await cms.plugins.editorFile('quiet')).toBeNull();
    expect(await cms.plugins.editorFile('nothing')).toBeNull();
  });

  it('has no editor file to hand over while the plugin is switched off', async () => {
    await cms.plugins.load([seo()]);
    await cms.plugins.setEnabled(owner, 'seo', false);
    expect(await cms.plugins.editors(owner)).toEqual([]);
    expect(await cms.plugins.editorFile('seo')).toBeNull();
    await cms.plugins.setEnabled(owner, 'seo', true);
    expect(await cms.plugins.editorFile('seo')).toBe('export default () => {};');
  });

  it('says what a running plugin does on the server, and nothing for one that is off', async () => {
    await cms.plugins.load([seo(), quiet]);
    const [, first] = await cms.plugins.list(owner);
    expect(first).toMatchObject({ name: 'seo', hasEditor: true, adds: { fieldTypes: ['rating'], checks: 2, events: ['entry.published'] } });
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ name: 'quiet', hasEditor: false, adds: { fieldTypes: [], checks: 0, events: [] } });
    expect(await cms.plugins.setEnabled(owner, 'seo', false)).toMatchObject({ adds: { fieldTypes: [], checks: 0, events: [] } });
    // Switched on again, it is counted once, not twice.
    expect(await cms.plugins.setEnabled(owner, 'seo', true)).toMatchObject({ adds: { fieldTypes: ['rating'], checks: 2, events: ['entry.published'] } });
  });
});

describe('what a plugin adds to the site\'s pages', () => {
  const page = { path: '/listings/oak-lane/', locale: 'en' };

  it('changes what a page says about itself, each rule seeing what the one before left', async () => {
    await cms.plugins.load([
      definePlugin({ name: 'first', apiVersion: 1, label: { en: 'First' }, setup: (plugin) => void plugin.pages.head((_page, head) => ({ title: `${head.title ?? ''} for sale`, noindex: true })) }),
      definePlugin({ name: 'second', apiVersion: 1, label: { en: 'Second' }, setup: (plugin) => void plugin.pages.head((_page, head) => ({ fullTitle: `${head.title ?? ''} | Lakeshore` })) }),
    ]);
    expect(await cms.pages.run(page, { title: 'Oak Lane', description: 'A house.' })).toEqual({ title: 'Oak Lane for sale', fullTitle: 'Oak Lane for sale | Lakeshore', description: 'A house.', noindex: true });
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ adds: { pageHead: true } });
  });

  it('takes only plain text and a yes or no from a rule, so nothing it answers becomes markup or breaks a line', async () => {
    const answer = { title: ' Two\nlines ', description: 42, noindex: 'yes', fullTitle: '', script: '<script>', imageAlt: ' A porch\nat dusk ' };
    await cms.plugins.load([definePlugin({ name: 'odd', apiVersion: 1, label: { en: 'Odd' }, setup: (plugin) => void plugin.pages.head(() => answer as never) })]);
    expect(await cms.pages.run(page, { description: 'Kept.' })).toEqual({ title: 'Two lines', description: 'Kept.', imageAlt: 'A porch at dusk' });
  });

  it('draws the page without a rule that fails, or one whose plugin is switched off', async () => {
    await cms.plugins.load([
      definePlugin({
        name: 'broken',
        apiVersion: 1,
        label: { en: 'Broken' },
        setup: (plugin) =>
          void plugin.pages.head(() => {
            throw new Error('No API key.');
          }),
      }),
      definePlugin({ name: 'titles', apiVersion: 1, label: { en: 'Titles' }, setup: (plugin) => void plugin.pages.head(() => ({ title: 'Changed' })) }),
    ]);
    expect(await cms.pages.run(page, { title: 'Oak Lane' })).toEqual({ title: 'Changed' });
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ name: 'broken', faults: 1, lastFault: { where: 'page head', message: 'No API key.' } });
    await cms.plugins.setEnabled(owner, 'titles', false);
    expect(await cms.pages.run(page, { title: 'Oak Lane' })).toEqual({ title: 'Oak Lane' });
  });

  it('moves a visitor from an address with no page only while the plugin is on, and keeps a fault to itself', async () => {
    await cms.plugins.load([
      definePlugin({
        name: 'broken',
        apiVersion: 1,
        label: { en: 'Broken' },
        setup: (plugin) =>
          void plugin.pages.redirect(() => {
            throw new Error('No list.');
          }),
      }),
      definePlugin({ name: 'moves', apiVersion: 1, label: { en: 'Moves' }, setup: (plugin) => void plugin.pages.redirect((path) => (path === '/old/' ? { to: '/new/', permanent: true } : undefined)) }),
    ]);
    expect(await cms.pages.redirect('/old/')).toEqual({ to: '/new/', permanent: true });
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ name: 'broken', faults: 1, lastFault: { where: 'redirect', message: 'No list.' } });
    expect((await cms.plugins.list(owner))[1]).toMatchObject({ name: 'moves', adds: { redirects: true, pageHead: false } });
    await cms.plugins.setEnabled(owner, 'moves', false);
    expect(await cms.pages.redirect('/old/')).toBeUndefined();
  });

  it('lists a plugin\'s own values under a prefix, and tells the site when pages changed', async () => {
    const heard: string[] = [];
    cms.events.on('pages.changed', ({ plugin }) => void heard.push(plugin));
    let context: PluginContext | undefined;
    await cms.plugins.load([definePlugin({ name: 'seo', apiVersion: 1, label: { en: 'SEO' }, setup: (plugin) => void (context = plugin) })]);
    await context?.store.set('written:e1', { title: 'One' });
    await context?.store.set('written:e2', { title: 'Two' });
    await context?.store.set('other', true);
    expect(await context?.store.list('written:')).toEqual({ 'written:e1': { title: 'One' }, 'written:e2': { title: 'Two' } });
    await context?.pages.changed();
    expect(heard).toEqual(['seo']);
  });
});

describe('secrets', () => {
  const mail = (use: (plugin: PluginContext) => void = () => undefined) =>
    definePlugin({ name: 'mail', apiVersion: 1, label: { en: 'Mail' }, secrets: [{ key: 'apiKey', label: { en: 'API key' } }], setup: use });

  it('keeps a secret sealed, hands it to the plugin and never back to the editor', async () => {
    let context: PluginContext | undefined;
    await cms.plugins.load([mail((plugin) => void (context = plugin))]);
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ hasSettings: true });
    expect((await cms.plugins.settings(owner, 'mail')).secrets).toEqual([{ key: 'apiKey', label: { en: 'API key' }, isSet: false }]);
    expect(await context?.secrets.get('apiKey')).toBeUndefined();

    const saved = await cms.plugins.setSecret(owner, 'mail', 'apiKey', '  sk-12345  ');
    expect(saved.secrets).toEqual([{ key: 'apiKey', label: { en: 'API key' }, isSet: true }]);
    expect(JSON.stringify(saved)).not.toContain('sk-12345');
    expect(JSON.stringify(await store.list('mail', ''))).not.toContain('sk-12345');
    expect(await context?.secrets.get('apiKey')).toBe('sk-12345');

    await cms.plugins.setSecret(owner, 'mail', 'apiKey', null);
    expect(await context?.secrets.get('apiKey')).toBeUndefined();
    expect((await cms.plugins.settings(owner, 'mail')).secrets[0]?.isSet).toBe(false);
  });

  it('lets the plugin keep one of its own, sealed and never listed for the editor', async () => {
    let context: PluginContext | undefined;
    await cms.plugins.load([mail((plugin) => void (context = plugin))]);
    await context?.secrets.set('refreshToken', 'rt-secret-1');
    expect(await context?.secrets.get('refreshToken')).toBe('rt-secret-1');
    expect(JSON.stringify(await store.list('mail', ''))).not.toContain('rt-secret-1');
    expect((await cms.plugins.settings(owner, 'mail')).secrets.map((secret) => secret.key)).toEqual(['apiKey']);
    // An owner cannot write over it from the editor: it is not one the plugin asks them for.
    await expect(cms.plugins.setSecret(owner, 'mail', 'refreshToken', 'x')).rejects.toBeInstanceOf(NotFoundError);
    await expect(context?.secrets.set('refreshToken', '')).rejects.toBeInstanceOf(ValidationError);
    await context?.secrets.remove('refreshToken');
    expect(await context?.secrets.get('refreshToken')).toBeUndefined();
  });

  it('refuses an empty one, one the plugin did not name, and anyone but an owner', async () => {
    await cms.plugins.load([mail()]);
    await expect(cms.plugins.setSecret(owner, 'mail', 'apiKey', '   ')).rejects.toBeInstanceOf(ValidationError);
    await expect(cms.plugins.setSecret(owner, 'mail', 'other', 'x')).rejects.toBeInstanceOf(NotFoundError);
    await expect(cms.plugins.setSecret(editor, 'mail', 'apiKey', 'x')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('on a public demo, keeps none from the shared person or the plugin, and sends nothing to a typed address', async () => {
    const demo = createCms({ entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), clock: new FakeClock(), ids: new SequentialIds(), secret: 'a-test-secret-that-is-long-enough-0123456789', lookup: async () => ['93.184.216.34'], demo: true });
    let context: PluginContext | undefined;
    await demo.plugins.load([mail((plugin) => void (context = plugin))]);
    const visitor: Actor = { ...owner, demo: true };
    // The shared person sees the settings and may switch the plugin, but saves no key.
    expect((await demo.plugins.settings(visitor, 'mail')).secrets[0]?.isSet).toBe(false);
    await expect(demo.plugins.setSecret(visitor, 'mail', 'apiKey', 'sk-1')).rejects.toBeInstanceOf(DemoRefusedError);
    await expect(demo.plugins.setSecret(visitor, 'mail', 'apiKey', 'sk-1')).rejects.toThrow(/Turned off in the demo/);
    await expect(context?.secrets.set('refreshToken', 'rt-1')).rejects.toBeInstanceOf(DemoRefusedError);
    expect(await context?.net.isPublic('example.com')).toBe(false);
    // An owner of the demo still keeps what they save.
    await demo.plugins.setSecret(owner, 'mail', 'apiKey', 'sk-2');
    expect(await context?.secrets.get('apiKey')).toBe('sk-2');
  });

  it('saves none on a site with no secret to seal with', async () => {
    const bare = createCms({ entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository(), clock: new FakeClock(), ids: new SequentialIds() });
    await bare.plugins.load([mail()]);
    await expect(bare.plugins.setSecret(owner, 'mail', 'apiKey', 'sk-1')).rejects.toThrow(/VELOCITY_CMS_SECRET/);
  });
});

describe('work that is tried again', () => {
  /** A plugin whose work fails until `failures` runs out. */
  const sender = (failures: { left: number }, sent: unknown[], hold: { context?: PluginContext } = {}) =>
    definePlugin({
      name: 'sender',
      apiVersion: 1,
      label: { en: 'Sender' },
      setup(plugin) {
        hold.context = plugin;
        plugin.tasks.define('send', (payload) => {
          if (failures.left > 0) {
            failures.left -= 1;
            throw new Error('The other side answered 500.');
          }
          sent.push(payload);
        });
      },
    });

  it('does the work at once, and keeps what it carried no longer', async () => {
    const sent: unknown[] = [];
    const hold: { context?: PluginContext } = {};
    await cms.plugins.load([sender({ left: 0 }, sent, hold)]);
    expect((await cms.plugins.list(owner))[0]?.adds.tasks).toEqual(['send']);
    await hold.context?.tasks.add('send', { email: 'ana@example.com' }, { label: 'https://example.com/hook' });
    expect(sent).toEqual([{ email: 'ana@example.com' }]);
    expect(await cms.plugins.tasks(owner, 'sender')).toMatchObject([{ kind: 'send', label: 'https://example.com/hook', status: 'done', attempts: 1, canRetry: false }]);
    expect(JSON.stringify(await store.list('sender', ''))).not.toContain('ana@example.com');
    await expect(cms.plugins.tasks(editor, 'sender')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('tries failed work again later, and says why it failed meanwhile', async () => {
    const sent: unknown[] = [];
    const hold: { context?: PluginContext } = {};
    await cms.plugins.load([sender({ left: 2 }, sent, hold)]);
    await hold.context?.tasks.add('send', 'hello');
    expect(await cms.plugins.tasks(owner, 'sender')).toMatchObject([{ status: 'waiting', attempts: 1, lastError: 'The other side answered 500.' }]);
    // The fake clock moves a second each time it is read: the waits pass as work is looked for.
    for (let looks = 0; looks < 400 && sent.length === 0; looks += 1) await cms.plugins.work({ now: true });
    expect(sent).toEqual(['hello']);
    const [task] = await cms.plugins.tasks(owner, 'sender');
    expect(task).toMatchObject({ status: 'done', attempts: 3 });
    expect(task?.lastError).toBeUndefined();
  });

  it('gives up after the last try, notes the fault, and lets an owner have it tried again', async () => {
    const sent: unknown[] = [];
    const failures = { left: 1000 };
    const hold: { context?: PluginContext } = {};
    await cms.plugins.load([sender(failures, sent, hold)]);
    await hold.context?.tasks.add('send', 'hello');
    const [waiting] = await cms.plugins.tasks(owner, 'sender');
    if (!waiting) throw new Error('No task.');
    // Tried again by hand until it is given up on, as the waits would.
    let task = waiting;
    for (let tries = 0; task.status === 'waiting' && tries < 10; tries += 1) {
      await store.set('sender', `task:${task.id}`, { ...(await store.get('sender', `task:${task.id}`) as object), nextAt: '2000-01-01T00:00:00.000Z' });
      await cms.plugins.work({ now: true });
      task = (await cms.plugins.tasks(owner, 'sender'))[0] ?? task;
    }
    expect(task).toMatchObject({ status: 'failed', attempts: 6, canRetry: true });
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ faults: 1, lastFault: { where: 'task send' } });

    failures.left = 0;
    await expect(cms.plugins.retryTask(editor, 'sender', task.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await cms.plugins.retryTask(owner, 'sender', task.id)).toMatchObject({ status: 'done', attempts: 1, canRetry: false });
    expect(sent).toEqual(['hello']);
    await expect(cms.plugins.retryTask(owner, 'sender', task.id)).rejects.toBeInstanceOf(ConflictError);
  });

  it('keeps work asked for before the answer, so it is still done when what runs after is cut short', async () => {
    const sent: unknown[] = [];
    const hold: { context?: PluginContext } = {};
    // A host that was meant to run the work after the answer, and stopped before it did.
    cms.plugins.useLater(async () => {});
    await cms.plugins.load([sender({ left: 0 }, sent, hold)]);
    await hold.context?.tasks.add('send', 'hello');
    expect(sent).toEqual([]);
    expect(await cms.plugins.tasks(owner, 'sender')).toMatchObject([{ kind: 'send', status: 'waiting', attempts: 0 }]);
    // The fake clock moves a second each time it is read: the next looks for work, a minute on, do it.
    for (let looks = 0; looks < 200 && sent.length === 0; looks += 1) await cms.plugins.work({ now: true });
    expect(sent).toEqual(['hello']);
    expect(await cms.plugins.tasks(owner, 'sender')).toMatchObject([{ status: 'done', attempts: 1 }]);
  });

  it('does the work, and tells listeners, after the answer where the host allows it', async () => {
    const sent: unknown[] = [];
    const heard: string[] = [];
    const hold: { context?: PluginContext } = {};
    const after: (() => Promise<void>)[] = [];
    // A host that keeps work going once the request is answered, as a Worker's waitUntil does.
    cms.plugins.useLater(async (work) => void after.push(work));
    await cms.plugins.load([
      sender({ left: 0 }, sent, hold),
      definePlugin({ name: 'listener', apiVersion: 1, label: { en: 'Listener' }, setup: (plugin) => void plugin.events.on('type.saved', () => void heard.push('saved')) }),
    ]);
    await hold.context?.tasks.add('send', 'hello');
    await cms.schema.create(owner, { key: 'notes', kind: 'collection', label: { en: 'Notes' }, fields: [] });
    // Both calls were answered before the plugins' work ran.
    expect(sent).toEqual([]);
    expect(heard).toEqual([]);
    while (after.length > 0) await after.shift()?.();
    expect(sent).toEqual(['hello']);
    expect(heard).toEqual(['saved']);
    expect(await cms.plugins.tasks(owner, 'sender')).toMatchObject([{ kind: 'send', status: 'done', attempts: 1 }]);
  });

  it('refuses work of a kind the plugin never defined', async () => {
    const hold: { context?: PluginContext } = {};
    await cms.plugins.load([sender({ left: 0 }, [], hold)]);
    await expect(hold.context?.tasks.add('other', 1)).rejects.toBeInstanceOf(ConflictError);
  });

  it('lets a plugin that declared it hear of contacts, and no other', async () => {
    await cms.plugins.load([
      definePlugin({ name: 'crm', apiVersion: 1, label: { en: 'CRM' }, permissions: ['contact:read'], setup: (plugin) => void plugin.events.on('contact.saved', () => undefined) }),
      definePlugin({ name: 'nosy', apiVersion: 1, label: { en: 'Nosy' }, setup: (plugin) => void plugin.events.on('contact.saved', () => undefined) }),
    ]);
    expect(await state()).toEqual([
      ['crm', 'on'],
      ['nosy', 'failed'],
    ]);
  });
});

describe('what a plugin says about its settings', () => {
  const explained = (explain: () => Promise<Record<string, { note?: string; folded?: boolean }>>) =>
    definePlugin({
      name: 'explained',
      apiVersion: 1,
      label: { en: 'Explained' },
      enabledByDefault: false,
      settings: [
        { key: 'code', type: 'text', label: { en: 'Code' } },
        { key: 'name', type: 'text', label: { en: 'Name' } },
      ],
      setup: (plugin) => plugin.settings.explain(explain),
    });

  it('hands the editor a note and a fold for known settings only, cut short, while the plugin runs', async () => {
    await cms.plugins.load([explained(async () => ({ code: { note: 'Not needed: verified.', folded: true }, nothing: { note: 'Ignored.' }, name: { note: 'x'.repeat(900) } }))]);
    expect((await cms.plugins.settings(owner, 'explained')).notes).toBeUndefined();
    await cms.plugins.setEnabled(owner, 'explained', true);
    const { notes } = await cms.plugins.settings(owner, 'explained');
    expect(notes?.['code']).toEqual({ note: 'Not needed: verified.', folded: true });
    expect(notes?.['nothing']).toBeUndefined();
    expect(notes?.['name']?.note).toHaveLength(500);
  });

  it('leaves the settings as they are when the plugin cannot say, and notes the fault', async () => {
    await cms.plugins.load([explained(() => Promise.reject(new Error('Out of memory.')))]);
    await cms.plugins.setEnabled(owner, 'explained', true);
    expect((await cms.plugins.settings(owner, 'explained')).notes).toBeUndefined();
    expect((await cms.plugins.list(owner))[0]).toMatchObject({ faults: 1, lastFault: { where: 'settings' } });
  });
});

describe('a part that moved from one plugin to another', () => {
  const site = 'https://site.example';
  const plain = { query: {}, headers: {}, body: new Uint8Array(), address: '203.0.113.9', site };
  const move = { from: 'old', to: 'new', secrets: { apiKey: 'key' }, forget: ['config', 'kept:*'], callbacks: { '/hooks/pay': '/pay' } };
  const seen: (string | undefined)[] = [];
  const old = (keep?: (plugin: PluginContext) => Promise<void>) =>
    definePlugin({
      name: 'old',
      apiVersion: 1,
      label: { en: 'Old' },
      secrets: [{ key: 'apiKey', label: { en: 'API key' } }],
      setup: async (plugin) => {
        await keep?.(plugin);
      },
    });
  const fresh = definePlugin({
    name: 'new',
    apiVersion: 1,
    label: { en: 'New' },
    enabledByDefault: false,
    secrets: [{ key: 'key', label: { en: 'Key' } }],
    setup: (plugin) => {
      plugin.callbacks.add('POST', '/pay', async () => {
        seen.push(await plugin.secrets.get('key'));
        return { status: 200 };
      });
    },
  });

  it('carries the saved secret over once, switches the new plugin on and keeps the old address working', async () => {
    await cms.plugins.load([
      old(async (plugin) => {
        await plugin.store.set('config', { provider: 'polar' });
        await plugin.store.set('kept:1', 1);
        await plugin.store.set('other', 2);
      }),
    ]);
    await cms.plugins.setSecret(owner, 'old', 'apiKey', 'sk-moved');
    await cms.plugins.load([old(), fresh], { moves: [move] });
    expect((await cms.plugins.list(owner)).find((one) => one.name === 'new')?.status).toBe('on');
    expect((await cms.plugins.settings(owner, 'old')).secrets).toEqual([expect.objectContaining({ key: 'apiKey', isSet: false })]);
    expect((await cms.plugins.settings(owner, 'new')).secrets).toEqual([expect.objectContaining({ key: 'key', isSet: true })]);
    expect(await store.list('old', 'data:')).toEqual([['data:other', 2]]);
    expect(await cms.plugins.callback('old', 'POST', '/hooks/pay', plain)).toEqual({ status: 200 });
    expect(seen.at(-1)).toBe('sk-moved');

    // Done once: an owner who switches it off, or a secret saved again in the old place, is left alone.
    await cms.plugins.setEnabled(owner, 'new', false);
    await cms.plugins.load([old(), fresh], { moves: [move] });
    expect((await cms.plugins.list(owner)).find((one) => one.name === 'new')?.status).toBe('off');
  });

  it('switches nothing on when there was nothing to carry', async () => {
    await cms.plugins.load([old(), fresh], { moves: [move] });
    expect((await cms.plugins.list(owner)).find((one) => one.name === 'new')?.status).toBe('off');
    await expect(cms.plugins.callback('old', 'POST', '/hooks/pay', plain)).rejects.toThrow(NotFoundError);
  });
});

describe('addresses others call, and a step after a form', () => {
  const site = 'https://site.example';
  const plain = { query: {}, headers: {}, body: new Uint8Array(), address: '203.0.113.9', site };

  async function load(setup: (cms: PluginContext) => void, permissions: ('submission:read' | 'contact:read')[] = ['submission:read']) {
    await cms.plugins.load([definePlugin({ name: 'pay', apiVersion: 1, label: { en: 'Pay' }, version: '1.0.0', permissions, setup })]);
    await cms.plugins.setEnabled(owner, 'pay', true);
  }

  it('hands a callback the raw body and headers, and keeps its answer to a status or a path of the site', async () => {
    let heard: { body: string; header: string | undefined; id: string | undefined } | undefined;
    await load((plugin) => {
      plugin.callbacks.add('POST', '/hooks/:id', (request) => {
        heard = { body: new TextDecoder().decode(request.body), header: request.headers['x-sign'], id: request.params['id'] };
        return { status: 202 };
      });
      plugin.callbacks.add('GET', '/back', (request) => ({ redirect: request.query['to'] ?? '/' }));
      plugin.callbacks.add('GET', '/broken', () => {
        throw new Error('down');
      });
    });
    expect(await cms.plugins.callback('pay', 'POST', '/hooks/7', { ...plain, headers: { 'x-sign': 'abc' }, body: new TextEncoder().encode('{"a":1}') })).toEqual({ status: 202 });
    expect(heard).toEqual({ body: '{"a":1}', header: 'abc', id: '7' });
    expect(await cms.plugins.callback('pay', 'GET', '/back', { ...plain, query: { to: '/booked/?ok=1' } })).toEqual({ redirect: '/booked/?ok=1' });
    // Never off the site.
    for (const to of ['https://evil.example/', '//evil.example', '/\\evil.example']) expect(await cms.plugins.callback('pay', 'GET', '/back', { ...plain, query: { to } })).toEqual({ status: 500 });
    expect(await cms.plugins.callback('pay', 'GET', '/broken', plain)).toEqual({ status: 500 });
    expect((await cms.plugins.list(owner)).find((one) => one.name === 'pay')?.faults).toBeGreaterThan(0);
    await expect(cms.plugins.callback('pay', 'GET', '/missing', plain)).rejects.toThrow(NotFoundError);
    await cms.plugins.setEnabled(owner, 'pay', false);
    await expect(cms.plugins.callback('pay', 'POST', '/hooks/7', plain)).rejects.toThrow(NotFoundError);
  });

  it('sends a visitor on only to an https address by name, after a post that is not spam', async () => {
    const answers: unknown[] = [];
    let given: { callbacks: string; site: string } | undefined;
    await load((plugin) => {
      plugin.formSteps.add(({ callbacks, site: from }) => {
        given = { callbacks, site: from };
        return answers.shift() as { next: string } | undefined;
      });
    });
    const form = await cms.forms.create(editor, { key: 'book', label: { en: 'Book' }, fields: [{ key: 'email', type: 'email', label: { en: 'Email' } }] });
    const sent = await cms.submissions.submit('book', { email: 'a@example.com' });
    answers.push({ next: 'https://checkout.example.com/pay/1' });
    expect(await cms.plugins.nextAfter(form, sent, site)).toBe('https://checkout.example.com/pay/1');
    expect(given).toEqual({ callbacks: `${site}/api/cms/plugins/pay/callbacks`, site });
    for (const next of ['http://checkout.example.com/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://user:pw@pay.example.com/', 'javascript:alert(1)']) {
      answers.push({ next });
      expect(await cms.plugins.nextAfter(form, sent, site)).toBeUndefined();
    }
    answers.push(undefined);
    expect(await cms.plugins.nextAfter(form, sent, site)).toBeUndefined();
    const spam = await cms.submissions.submit('book', { email: 'b@example.com' }, { suspected: true });
    answers.push({ next: 'https://checkout.example.com/pay/2' });
    expect(await cms.plugins.nextAfter(form, spam, site)).toBeUndefined();
  });

  it('gives a step only to a plugin that may read what visitors send', async () => {
    await load((plugin) => {
      plugin.formSteps.add(() => undefined);
    }, ['contact:read']);
    expect((await cms.plugins.list(owner)).find((one) => one.name === 'pay')?.status).not.toBe('on');
  });
});
