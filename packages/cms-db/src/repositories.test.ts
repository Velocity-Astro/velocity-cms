import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createCms } from '@velocity-astro/cms-core';
import { contactRepositoryContract, dealRepositoryContract, pipelineStoreContract, presenceStoreContract, likeStoreContract, settingsStoreContract, customFieldsStoreContract, entryRepositoryContract, formRepositoryContract, submissionRepositoryContract, mediaRepositoryContract, pluginStoreContract, schemaRepositoryContract, searchIndexContract } from '@velocity-astro/cms-core/testing';
import { openDatabase, SqlEntryRepository, SqlFormRepository, SqlSubmissionRepository, SqlContactRepository, SqlDealRepository, SqlPipelineStore, SqlPresenceStore, SqlLikeStore, SqlSettingsStore, SqlCustomFieldsStore, SqlMediaRepository, SqlPluginStore, SqlSchemaRepository, SqlSearchIndex } from './index.js';
import { testDatabases } from './testing.js';

for (const database of testDatabases()) {
  describe(database.name, () => {
    afterAll(() => database.close());
    const fresh = () => database.fresh();
    entryRepositoryContract('SqlEntryRepository', async () => new SqlEntryRepository(await fresh()));
    formRepositoryContract('SqlFormRepository', async () => new SqlFormRepository(await fresh()));
    submissionRepositoryContract('SqlSubmissionRepository', async () => new SqlSubmissionRepository(await fresh()));
    contactRepositoryContract('SqlContactRepository', async () => new SqlContactRepository(await fresh()));
    dealRepositoryContract('SqlDealRepository', async () => new SqlDealRepository(await fresh()));
    pipelineStoreContract('SqlPipelineStore', async () => new SqlPipelineStore(await fresh()));
    presenceStoreContract('SqlPresenceStore', async () => new SqlPresenceStore(await fresh()));
    likeStoreContract('SqlLikeStore', async () => new SqlLikeStore(await fresh()));
    settingsStoreContract('SqlSettingsStore', async () => new SqlSettingsStore(await fresh()));
    customFieldsStoreContract('SqlCustomFieldsStore', async () => new SqlCustomFieldsStore(await fresh()));
    schemaRepositoryContract('SqlSchemaRepository', async () => new SqlSchemaRepository(await fresh()));
    mediaRepositoryContract('SqlMediaRepository', async () => new SqlMediaRepository(await fresh()));
    pluginStoreContract('SqlPluginStore', async () => new SqlPluginStore(await fresh()));
    searchIndexContract('SqlSearchIndex', async () => new SqlSearchIndex(await fresh()));
  });
}

it('keeps content in a file between connections, and re-running migrations is harmless', async () => {
  const url = `file:${join(mkdtempSync(join(tmpdir(), 'cms-db-')), 'data.db')}`;
  const owner = { kind: 'cli', id: 'test', role: 'owner' } as const;

  const first = await openDatabase({ url });
  const cms = createCms({ entries: new SqlEntryRepository(first.db), types: new SqlSchemaRepository(first.db) });
  const type = await cms.schema.create(owner, {
    key: 'posts',
    kind: 'collection',
    label: { en: 'Posts' },
    fields: [{ key: 'title', type: 'text', label: { en: 'Title' }, required: true }],
  });
  const titleId = type.fields[0]?.id ?? '';
  const draft = await cms.content.create(owner, { typeId: type.id, locale: 'en', slug: 'hello', data: { [titleId]: 'Hello' } });
  await cms.content.publish(owner, draft.id);
  await first.close();

  const second = await openDatabase({ url });
  const reopened = createCms({
    entries: new SqlEntryRepository(second.db),
    types: new SqlSchemaRepository(second.db),
  });
  const posts = await reopened.schema.getByKey('posts');
  const found = await reopened.content.find(owner, { typeId: posts.id, status: 'published' });
  expect(found.items.map((entry) => reopened.content.toPublic(posts, entry).data)).toEqual([{ title: 'Hello' }]);
  await second.close();
});
