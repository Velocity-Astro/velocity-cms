/**
 * Every table of the CMS, as it is stored, for the query builder (Kysely). One description serves
 * SQLite, libSQL, Cloudflare D1 and Postgres: the columns hold the same values on each.
 *
 * - Ids, words and times are text. A time is an ISO 8601 string in UTC, which sorts as it reads.
 * - JSON is text on every database, written and read by the repositories, so what is stored is the
 *   same everywhere, key order included. A Postgres query casts it to `jsonb` where it looks inside.
 * - Sign-in times (`auth_*`) are whole milliseconds since 1970, as the sign-in library keeps them.
 * - A yes or no is `0` or `1` on SQLite and a boolean on Postgres: written as a boolean, read with
 *   `Boolean()` (`flag` in `dialect.ts`).
 *
 * The tables themselves are made by the migrations (`migrations/` for SQLite, `migrations-postgres/`
 * for Postgres); `schema.test.ts` checks the two describe the same columns and keys.
 */
import type { ColumnType } from 'kysely';

/** A whole number. Postgres hands a `bigint` over as text, so the repositories read it with `Number()`. */
type WholeNumber = ColumnType<number, number, number>;
/** A yes or no: `0` or `1` from SQLite, a boolean from Postgres. Always written as a boolean. */
type Flag = ColumnType<boolean | number, boolean, boolean>;
/** Milliseconds since 1970, which the database fills in when nothing is given. */
type MillisecondsDefault = ColumnType<number | string, number | undefined, number>;
/** Milliseconds since 1970. */
type Milliseconds = ColumnType<number | string, number, number>;

export interface ContentTypesTable {
  id: string;
  key: string;
  /** `ContentTypeDef` as JSON. */
  definition: string;
}

export interface EntriesTable {
  id: string;
  type_id: string;
  locale: string;
  translation_group: string;
  slug: string;
  status: string;
  /** `EntryData` as JSON. */
  data: string;
  revision: WholeNumber;
  publish_at: string | null;
  publish_problem: string | null;
  published_slug: string | null;
  published_data: string | null;
  published_revision: WholeNumber | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface RevisionsTable {
  entry_id: string;
  revision: WholeNumber;
  status: string;
  data: string;
  actor_id: string;
  created_at: string;
}

export interface MediaTable {
  name: string;
  key: string;
  content_type: string;
  width: WholeNumber;
  height: WholeNumber;
  size: WholeNumber;
  created_at: string;
  created_by: string;
}

export interface PluginDataTable {
  plugin: string;
  key: string;
  /** Any JSON value as text, so `null` and `false` are values like any other. */
  value: string;
  updated_at: string;
}

export interface FormsTable {
  id: string;
  key: string;
  revision: WholeNumber;
  /** `FormDef` as JSON. */
  definition: string;
  deleted_at: string | null;
}

export interface FormSubmissionsTable {
  id: string;
  form_id: string;
  status: string;
  data: string;
  email: string | null;
  locale: string | null;
  page: string | null;
  about_type: string | null;
  about_entry: string | null;
  created_at: string;
  handled_at: string | null;
  handled_by: string | null;
}

export interface ContactsTable {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  source_form_id: string | null;
  source_page: string | null;
  stage: ColumnType<string, string | undefined, string>;
  owner_id: string | null;
  follow_up_at: string | null;
  data: string | null;
  revision: WholeNumber;
  created_at: string;
  updated_at: string;
}

export interface ContactNotesTable {
  id: string;
  contact_id: string;
  text: string;
  moved_from: string | null;
  moved_to: string | null;
  created_by: string;
  created_at: string;
}

export interface DealsTable {
  id: string;
  contact_id: string;
  title: string;
  about_type: string | null;
  about_entry: string | null;
  value: WholeNumber;
  stage: string;
  owner_id: string | null;
  close_on: string | null;
  closed_at: string | null;
  data: string | null;
  revision: WholeNumber;
  created_at: string;
  updated_at: string;
}

export interface EntryPresenceTable {
  entry_id: string;
  actor_id: string;
  kind: string;
  name: string;
  until: string;
  at: string | null;
  of: string | null;
}

export interface EntryLikeTable {
  type_id: string;
  entry: string;
  visitor: string;
  at: string;
}

export interface SiteSettingsTable {
  key: string;
  revision: WholeNumber;
  /** Any JSON value as text. */
  value: string;
}

export interface AuthUserTable {
  id: string;
  name: string;
  email: string;
  email_verified: ColumnType<boolean | number, boolean | undefined, boolean>;
  image: string | null;
  created_at: MillisecondsDefault;
  updated_at: MillisecondsDefault;
  role: ColumnType<string, string | undefined, string>;
}

export interface AuthSessionTable {
  id: string;
  expires_at: Milliseconds;
  token: string;
  created_at: MillisecondsDefault;
  updated_at: MillisecondsDefault;
  ip_address: string | null;
  user_agent: string | null;
  user_id: string;
}

export interface AuthAccountTable {
  id: string;
  account_id: string;
  provider_id: string;
  user_id: string;
  access_token: string | null;
  refresh_token: string | null;
  id_token: string | null;
  access_token_expires_at: Milliseconds | null;
  refresh_token_expires_at: Milliseconds | null;
  scope: string | null;
  password: string | null;
  created_at: MillisecondsDefault;
  updated_at: MillisecondsDefault;
}

export interface AuthVerificationTable {
  id: string;
  identifier: string;
  value: string;
  expires_at: Milliseconds;
  created_at: MillisecondsDefault;
  updated_at: MillisecondsDefault;
}

export interface AuthPasskeyTable {
  id: string;
  name: string | null;
  public_key: string;
  user_id: string;
  credential_id: string;
  counter: WholeNumber;
  device_type: string;
  backed_up: Flag;
  transports: string | null;
  created_at: Milliseconds | null;
  aaguid: string | null;
}

export interface AuthTokenTable {
  id: string;
  name: string;
  hash: string;
  hint: string;
  role: string;
  can_publish: ColumnType<boolean | number, boolean | undefined, boolean>;
  personal_data: ColumnType<boolean | number, boolean | undefined, boolean>;
  user_id: string | null;
  expires_at: Milliseconds;
  last_used_at: Milliseconds | null;
  created_at: MillisecondsDefault;
}

export interface AuthAppTable {
  id: string;
  name: string;
  redirect_uris: string;
  approved: ColumnType<boolean | number, boolean | undefined, boolean>;
  created_at: MillisecondsDefault;
}

export interface AuthConnectionTable {
  id: string;
  app_id: string;
  user_id: string;
  role: string;
  can_publish: ColumnType<boolean | number, boolean | undefined, boolean>;
  personal_data: ColumnType<boolean | number, boolean | undefined, boolean>;
  expires_at: Milliseconds;
  last_used_at: Milliseconds | null;
  created_at: MillisecondsDefault;
}

export interface AuthConnectionSecretTable {
  hash: string;
  connection_id: string;
  kind: string;
  expires_at: Milliseconds;
  used_at: Milliseconds | null;
  redirect_uri: string | null;
  challenge: string | null;
  created_at: MillisecondsDefault;
}

/** Search documents. On SQLite an FTS5 table; on Postgres a table with a `tsvector` beside the words. */
export interface SearchDocumentsTable {
  id: string;
  locale: string;
  url: string;
  title: string;
  body: string;
  /** Postgres only: what is searched (a `tsvector`), written from the title and the body. */
  words: ColumnType<unknown, unknown, unknown>;
}

export interface Tables {
  content_types: ContentTypesTable;
  entries: EntriesTable;
  revisions: RevisionsTable;
  media: MediaTable;
  plugin_data: PluginDataTable;
  forms: FormsTable;
  form_submissions: FormSubmissionsTable;
  contacts: ContactsTable;
  contact_notes: ContactNotesTable;
  deals: DealsTable;
  entry_presence: EntryPresenceTable;
  entry_like: EntryLikeTable;
  site_settings: SiteSettingsTable;
  search_documents: SearchDocumentsTable;
  auth_user: AuthUserTable;
  auth_session: AuthSessionTable;
  auth_account: AuthAccountTable;
  auth_verification: AuthVerificationTable;
  auth_passkey: AuthPasskeyTable;
  auth_token: AuthTokenTable;
  auth_app: AuthAppTable;
  auth_connection: AuthConnectionTable;
  auth_connection_secret: AuthConnectionSecretTable;
}
