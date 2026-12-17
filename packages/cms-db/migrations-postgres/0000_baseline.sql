-- Every table the SQLite migrations 0000 to 0020 make, as one migration for Postgres. From here on
-- a change is a migration in both folders under the same name (`pnpm migrations:new <name>`), and
-- `schema.test.ts` checks the two databases end up with the same columns, keys and indexes.
--
-- Values are kept as SQLite keeps them, so a site moves between the two with nothing converted:
-- ids, words and times as text (ISO 8601, UTC), JSON as text, sign-in times as milliseconds.
CREATE TABLE "content_types" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"definition" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "content_types_key" ON "content_types" ("key");
--> statement-breakpoint
CREATE TABLE "entries" (
	"id" text PRIMARY KEY NOT NULL,
	"type_id" text NOT NULL,
	"locale" text NOT NULL,
	"translation_group" text NOT NULL,
	"slug" text NOT NULL,
	"status" text NOT NULL,
	"data" text NOT NULL,
	"revision" integer NOT NULL,
	"publish_at" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	"published_slug" text,
	"published_data" text,
	"published_revision" integer,
	"published_at" text,
	"deleted_at" text,
	"publish_problem" text
);
--> statement-breakpoint
CREATE INDEX "entries_type_status" ON "entries" ("type_id", "status");
--> statement-breakpoint
CREATE INDEX "entries_translation_group" ON "entries" ("translation_group");
--> statement-breakpoint
CREATE UNIQUE INDEX "entries_type_locale_published_slug" ON "entries" ("type_id", "locale", "published_slug");
--> statement-breakpoint
CREATE UNIQUE INDEX "entries_type_locale_slug" ON "entries" ("type_id", "locale", "slug") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "revisions" (
	"entry_id" text NOT NULL,
	"revision" integer NOT NULL,
	"status" text NOT NULL,
	"data" text NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" text NOT NULL,
	PRIMARY KEY ("entry_id", "revision")
);
--> statement-breakpoint
-- Search: the words of a page, and beside them what Postgres searches (`words`), written by the
-- search index from the title (weighted A) and the body (weighted D).
CREATE TABLE "search_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"locale" text NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"words" tsvector NOT NULL
);
--> statement-breakpoint
CREATE INDEX "search_documents_words" ON "search_documents" USING gin ("words");
--> statement-breakpoint
CREATE INDEX "search_documents_locale" ON "search_documents" ("locale");
--> statement-breakpoint
CREATE TABLE "auth_user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL,
	"updated_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL,
	"role" text DEFAULT 'author' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "auth_user_email_unique" ON "auth_user" ("email");
--> statement-breakpoint
CREATE TABLE "auth_session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" bigint NOT NULL,
	"token" text NOT NULL,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL,
	"updated_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX "auth_session_token_unique" ON "auth_session" ("token");
--> statement-breakpoint
CREATE INDEX "auth_session_user_id" ON "auth_session" ("user_id");
--> statement-breakpoint
CREATE TABLE "auth_account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" bigint,
	"refresh_token_expires_at" bigint,
	"scope" text,
	"password" text,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL,
	"updated_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "auth_account_user_id" ON "auth_account" ("user_id");
--> statement-breakpoint
CREATE TABLE "auth_verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL,
	"updated_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "auth_verification_identifier" ON "auth_verification" ("identifier");
--> statement-breakpoint
CREATE TABLE "auth_passkey" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"public_key" text NOT NULL,
	"user_id" text NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE,
	"credential_id" text NOT NULL,
	"counter" bigint NOT NULL,
	"device_type" text NOT NULL,
	"backed_up" boolean NOT NULL,
	"transports" text,
	"created_at" bigint,
	"aaguid" text
);
--> statement-breakpoint
CREATE INDEX "auth_passkey_user_id" ON "auth_passkey" ("user_id");
--> statement-breakpoint
CREATE INDEX "auth_passkey_credential_id" ON "auth_passkey" ("credential_id");
--> statement-breakpoint
CREATE TABLE "media" (
	"name" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"content_type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"size" bigint NOT NULL,
	"created_at" text NOT NULL,
	"created_by" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "media_key" ON "media" ("key");
--> statement-breakpoint
CREATE TABLE "plugin_data" (
	"plugin" text NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"updated_at" text NOT NULL,
	PRIMARY KEY ("plugin", "key")
);
--> statement-breakpoint
CREATE TABLE "forms" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"revision" integer NOT NULL,
	"definition" text NOT NULL,
	"deleted_at" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "forms_key" ON "forms" ("key") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "form_submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"form_id" text NOT NULL,
	"status" text NOT NULL,
	"data" text NOT NULL,
	"email" text,
	"locale" text,
	"page" text,
	"created_at" text NOT NULL,
	"handled_at" text,
	"handled_by" text,
	"about_type" text,
	"about_entry" text
);
--> statement-breakpoint
CREATE INDEX "form_submissions_form_created" ON "form_submissions" ("form_id", "created_at");
--> statement-breakpoint
CREATE INDEX "form_submissions_email" ON "form_submissions" ("email");
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text,
	"phone" text,
	"source_form_id" text,
	"source_page" text,
	"revision" integer NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	"stage" text DEFAULT 'new' NOT NULL,
	"owner_id" text,
	"follow_up_at" text,
	"data" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_email" ON "contacts" ("email");
--> statement-breakpoint
CREATE INDEX "contacts_created" ON "contacts" ("created_at");
--> statement-breakpoint
CREATE INDEX "contacts_stage" ON "contacts" ("stage", "created_at");
--> statement-breakpoint
CREATE INDEX "contacts_follow_up" ON "contacts" ("follow_up_at");
--> statement-breakpoint
CREATE TABLE "contact_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"text" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" text NOT NULL,
	"moved_from" text,
	"moved_to" text
);
--> statement-breakpoint
CREATE INDEX "contact_notes_contact" ON "contact_notes" ("contact_id", "created_at");
--> statement-breakpoint
CREATE TABLE "site_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"revision" integer NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"title" text NOT NULL,
	"value" bigint NOT NULL,
	"stage" text NOT NULL,
	"owner_id" text,
	"close_on" text,
	"closed_at" text,
	"revision" integer NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL,
	"data" text,
	"about_type" text,
	"about_entry" text
);
--> statement-breakpoint
CREATE INDEX "deals_contact" ON "deals" ("contact_id");
--> statement-breakpoint
CREATE INDEX "deals_stage" ON "deals" ("stage", "created_at");
--> statement-breakpoint
CREATE INDEX "deals_about" ON "deals" ("about_entry");
--> statement-breakpoint
CREATE TABLE "auth_token" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"hash" text NOT NULL,
	"hint" text NOT NULL,
	"role" text NOT NULL,
	"can_publish" boolean DEFAULT false NOT NULL,
	"personal_data" boolean DEFAULT false NOT NULL,
	"user_id" text REFERENCES "auth_user" ("id") ON DELETE CASCADE,
	"expires_at" bigint NOT NULL,
	"last_used_at" bigint,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "auth_token_hash_unique" ON "auth_token" ("hash");
--> statement-breakpoint
CREATE INDEX "auth_token_user_id" ON "auth_token" ("user_id");
--> statement-breakpoint
CREATE TABLE "auth_app" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"redirect_uris" text NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_connection" (
	"id" text PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL REFERENCES "auth_app" ("id") ON DELETE CASCADE,
	"user_id" text NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE,
	"role" text NOT NULL,
	"can_publish" boolean DEFAULT false NOT NULL,
	"personal_data" boolean DEFAULT false NOT NULL,
	"expires_at" bigint NOT NULL,
	"last_used_at" bigint,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "auth_connection_app_id" ON "auth_connection" ("app_id");
--> statement-breakpoint
CREATE INDEX "auth_connection_user_id" ON "auth_connection" ("user_id");
--> statement-breakpoint
CREATE TABLE "auth_connection_secret" (
	"hash" text PRIMARY KEY NOT NULL,
	"connection_id" text NOT NULL REFERENCES "auth_connection" ("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"used_at" bigint,
	"redirect_uri" text,
	"challenge" text,
	"created_at" bigint DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000))::bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "auth_connection_secret_connection_id" ON "auth_connection_secret" ("connection_id");
--> statement-breakpoint
CREATE TABLE "entry_presence" (
	"entry_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"until" text NOT NULL,
	"at" text,
	"of" text,
	PRIMARY KEY ("entry_id", "actor_id")
);
--> statement-breakpoint
CREATE INDEX "entry_presence_until" ON "entry_presence" ("until");
--> statement-breakpoint
CREATE TABLE "entry_like" (
	"type_id" text NOT NULL,
	"entry" text NOT NULL,
	"visitor" text NOT NULL,
	"at" text NOT NULL,
	PRIMARY KEY ("type_id", "entry", "visitor")
);
--> statement-breakpoint
CREATE INDEX "entry_like_at" ON "entry_like" ("at");
