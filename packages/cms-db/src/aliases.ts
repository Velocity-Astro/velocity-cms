// The names the repositories had while the CMS ran on SQLite alone, kept for sites and tools that
// import them. Each is the same class as its `Sql…` name, and serves every database the CMS runs on.

import { SqlEntryRepository } from './entry-repository.js';
import { SqlFormRepository } from './form-repository.js';
import { SqlSubmissionRepository } from './submission-repository.js';
import { SqlContactRepository } from './contact-repository.js';
import { SqlDealRepository } from './deal-repository.js';
import { SqlPipelineStore } from './pipeline-store.js';
import { SqlPresenceStore } from './presence-store.js';
import { SqlLikeStore } from './like-store.js';
import { SqlSettingsStore } from './settings-store.js';
import { SqlCustomFieldsStore } from './custom-fields-store.js';
import { SqlMediaRepository } from './media-repository.js';
import { SqlPluginStore } from './plugin-store.js';
import { SqlSchemaRepository } from './schema-repository.js';
import { SqlSearchIndex } from './search-index.js';

/** @deprecated Use `SqlEntryRepository`, the same class. */
export const SqliteEntryRepository = SqlEntryRepository;
/** @deprecated Use `SqlEntryRepository`, the same class. */
export type SqliteEntryRepository = SqlEntryRepository;
/** @deprecated Use `SqlFormRepository`, the same class. */
export const SqliteFormRepository = SqlFormRepository;
/** @deprecated Use `SqlFormRepository`, the same class. */
export type SqliteFormRepository = SqlFormRepository;
/** @deprecated Use `SqlSubmissionRepository`, the same class. */
export const SqliteSubmissionRepository = SqlSubmissionRepository;
/** @deprecated Use `SqlSubmissionRepository`, the same class. */
export type SqliteSubmissionRepository = SqlSubmissionRepository;
/** @deprecated Use `SqlContactRepository`, the same class. */
export const SqliteContactRepository = SqlContactRepository;
/** @deprecated Use `SqlContactRepository`, the same class. */
export type SqliteContactRepository = SqlContactRepository;
/** @deprecated Use `SqlDealRepository`, the same class. */
export const SqliteDealRepository = SqlDealRepository;
/** @deprecated Use `SqlDealRepository`, the same class. */
export type SqliteDealRepository = SqlDealRepository;
/** @deprecated Use `SqlPipelineStore`, the same class. */
export const SqlitePipelineStore = SqlPipelineStore;
/** @deprecated Use `SqlPipelineStore`, the same class. */
export type SqlitePipelineStore = SqlPipelineStore;
/** @deprecated Use `SqlPresenceStore`, the same class. */
export const SqlitePresenceStore = SqlPresenceStore;
/** @deprecated Use `SqlPresenceStore`, the same class. */
export type SqlitePresenceStore = SqlPresenceStore;
/** @deprecated Use `SqlLikeStore`, the same class. */
export const SqliteLikeStore = SqlLikeStore;
/** @deprecated Use `SqlLikeStore`, the same class. */
export type SqliteLikeStore = SqlLikeStore;
/** @deprecated Use `SqlSettingsStore`, the same class. */
export const SqliteSettingsStore = SqlSettingsStore;
/** @deprecated Use `SqlSettingsStore`, the same class. */
export type SqliteSettingsStore = SqlSettingsStore;
/** @deprecated Use `SqlCustomFieldsStore`, the same class. */
export const SqliteCustomFieldsStore = SqlCustomFieldsStore;
/** @deprecated Use `SqlCustomFieldsStore`, the same class. */
export type SqliteCustomFieldsStore = SqlCustomFieldsStore;
/** @deprecated Use `SqlMediaRepository`, the same class. */
export const SqliteMediaRepository = SqlMediaRepository;
/** @deprecated Use `SqlMediaRepository`, the same class. */
export type SqliteMediaRepository = SqlMediaRepository;
/** @deprecated Use `SqlPluginStore`, the same class. */
export const SqlitePluginStore = SqlPluginStore;
/** @deprecated Use `SqlPluginStore`, the same class. */
export type SqlitePluginStore = SqlPluginStore;
/** @deprecated Use `SqlSchemaRepository`, the same class. */
export const SqliteSchemaRepository = SqlSchemaRepository;
/** @deprecated Use `SqlSchemaRepository`, the same class. */
export type SqliteSchemaRepository = SqlSchemaRepository;
/** @deprecated Use `SqlSearchIndex`, the same class. */
export const SqliteSearchIndex = SqlSearchIndex;
/** @deprecated Use `SqlSearchIndex`, the same class. */
export type SqliteSearchIndex = SqlSearchIndex;
