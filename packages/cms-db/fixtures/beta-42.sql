-- A database made by @velocity-astro/cms-db 0.1.0-beta.42 (Drizzle), the last release before Kysely.
-- Made by a throwaway script; used by legacy.test.ts to prove such a database opens unchanged.
PRAGMA foreign_keys=OFF;
CREATE TABLE "__drizzle_migrations" (
			id SERIAL PRIMARY KEY,
			hash text NOT NULL,
			created_at numeric
		);
CREATE TABLE `content_types` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`definition` text NOT NULL
);
CREATE UNIQUE INDEX `content_types_key` ON `content_types` (`key`);
CREATE TABLE `entries` (
	`id` text PRIMARY KEY NOT NULL,
	`type_id` text NOT NULL,
	`locale` text NOT NULL,
	`translation_group` text NOT NULL,
	`slug` text NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	`revision` integer NOT NULL,
	`publish_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
, `published_slug` text, `published_data` text, `published_revision` integer, `published_at` text, `deleted_at` text, `publish_problem` text);
CREATE INDEX `entries_type_status` ON `entries` (`type_id`,`status`);
CREATE INDEX `entries_translation_group` ON `entries` (`translation_group`);
CREATE TABLE `revisions` (
	`entry_id` text NOT NULL,
	`revision` integer NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	`actor_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`entry_id`, `revision`)
);
CREATE VIRTUAL TABLE `search_documents` USING fts5(
  `id` UNINDEXED,
  `locale` UNINDEXED,
  `url` UNINDEXED,
  `title`,
  `body`,
  tokenize = 'unicode61 remove_diacritics 2'
);
CREATE UNIQUE INDEX `entries_type_locale_published_slug` ON `entries` (`type_id`,`locale`,`published_slug`);
CREATE TABLE `auth_account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `auth_account_user_id` ON `auth_account` (`user_id`);
CREATE TABLE `auth_passkey` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`public_key` text NOT NULL,
	`user_id` text NOT NULL,
	`credential_id` text NOT NULL,
	`counter` integer NOT NULL,
	`device_type` text NOT NULL,
	`backed_up` integer NOT NULL,
	`transports` text,
	`created_at` integer,
	`aaguid` text,
	FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `auth_passkey_user_id` ON `auth_passkey` (`user_id`);
CREATE INDEX `auth_passkey_credential_id` ON `auth_passkey` (`credential_id`);
CREATE TABLE `auth_session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `auth_session_token_unique` ON `auth_session` (`token`);
CREATE INDEX `auth_session_user_id` ON `auth_session` (`user_id`);
CREATE TABLE `auth_user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`role` text DEFAULT 'author' NOT NULL
);
CREATE UNIQUE INDEX `auth_user_email_unique` ON `auth_user` (`email`);
CREATE TABLE `auth_verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
CREATE INDEX `auth_verification_identifier` ON `auth_verification` (`identifier`);
CREATE TABLE `media` (
	`name` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`content_type` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`size` integer NOT NULL,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL
);
CREATE UNIQUE INDEX `media_key` ON `media` (`key`);
CREATE TABLE `plugin_data` (
	`plugin` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`plugin`, `key`)
);
CREATE UNIQUE INDEX `entries_type_locale_slug` ON `entries` (`type_id`,`locale`,`slug`) WHERE "entries"."deleted_at" is null;
CREATE TABLE `form_submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	`email` text,
	`locale` text,
	`page` text,
	`created_at` text NOT NULL,
	`handled_at` text,
	`handled_by` text
, `about_type` text, `about_entry` text);
CREATE INDEX `form_submissions_form_created` ON `form_submissions` (`form_id`,`created_at`);
CREATE INDEX `form_submissions_email` ON `form_submissions` (`email`);
CREATE TABLE `forms` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`revision` integer NOT NULL,
	`definition` text NOT NULL,
	`deleted_at` text
);
CREATE UNIQUE INDEX `forms_key` ON `forms` (`key`) WHERE "forms"."deleted_at" is null;
CREATE TABLE `contact_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`text` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
, `moved_from` text, `moved_to` text);
CREATE INDEX `contact_notes_contact` ON `contact_notes` (`contact_id`,`created_at`);
CREATE TABLE `contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text,
	`phone` text,
	`source_form_id` text,
	`source_page` text,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
, `stage` text DEFAULT 'new' NOT NULL, `owner_id` text, `follow_up_at` text, `data` text);
CREATE UNIQUE INDEX `contacts_email` ON `contacts` (`email`);
CREATE INDEX `contacts_created` ON `contacts` (`created_at`);
CREATE TABLE `site_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`value` text NOT NULL
);
CREATE INDEX `contacts_stage` ON `contacts` (`stage`,`created_at`);
CREATE INDEX `contacts_follow_up` ON `contacts` (`follow_up_at`);
CREATE TABLE `deals` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`title` text NOT NULL,
	`value` integer NOT NULL,
	`stage` text NOT NULL,
	`owner_id` text,
	`close_on` text,
	`closed_at` text,
	`revision` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
, `data` text, `about_type` text, `about_entry` text);
CREATE INDEX `deals_contact` ON `deals` (`contact_id`);
CREATE INDEX `deals_stage` ON `deals` (`stage`,`created_at`);
CREATE INDEX `deals_about` ON `deals` (`about_entry`);
CREATE TABLE `auth_token` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`hash` text NOT NULL,
	`hint` text NOT NULL,
	`role` text NOT NULL,
	`can_publish` integer DEFAULT false NOT NULL,
	`personal_data` integer DEFAULT false NOT NULL,
	`user_id` text,
	`expires_at` integer NOT NULL,
	`last_used_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `auth_token_hash_unique` ON `auth_token` (`hash`);
CREATE INDEX `auth_token_user_id` ON `auth_token` (`user_id`);
CREATE TABLE `auth_app` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`redirect_uris` text NOT NULL,
	`approved` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
CREATE TABLE `auth_connection` (
	`id` text PRIMARY KEY NOT NULL,
	`app_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`can_publish` integer DEFAULT false NOT NULL,
	`personal_data` integer DEFAULT false NOT NULL,
	`expires_at` integer NOT NULL,
	`last_used_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `auth_app`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `auth_connection_app_id` ON `auth_connection` (`app_id`);
CREATE INDEX `auth_connection_user_id` ON `auth_connection` (`user_id`);
CREATE TABLE `auth_connection_secret` (
	`hash` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`kind` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`redirect_uri` text,
	`challenge` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `auth_connection`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `auth_connection_secret_connection_id` ON `auth_connection_secret` (`connection_id`);
CREATE TABLE `entry_presence` (
	`entry_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`until` text NOT NULL, `at` text, `of` text,
	PRIMARY KEY(`entry_id`, `actor_id`)
);
CREATE INDEX `entry_presence_until` ON `entry_presence` (`until`);
CREATE TABLE `entry_like` (
	`type_id` text NOT NULL,
	`entry` text NOT NULL,
	`visitor` text NOT NULL,
	`at` text NOT NULL,
	PRIMARY KEY(`type_id`, `entry`, `visitor`)
);
CREATE INDEX `entry_like_at` ON `entry_like` (`at`);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '3729256dbf58fb7e8c785f7a18c43092f1337ca3d822403f4cf32dd00e1d5723', 1794943294836);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, 'eee217e6ba8306e2d1668d31c6cbf011df5361a490cb02f3c1a47e68ef19e2b3', 1794946280652);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, 'dc4fa2e281658924153243c3ce0df31898cd8a879b72598eee55544cb335d022', 1794946692846);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, 'c261c4244754b347c1b37358ecc281e26fdbe2ed6aeb1a94fe1cce0efdebd039', 1794953860836);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '6643957f1d2759e02550b39bb78c3db8894787c7b9c0f907623462f3bd0b09b6', 1794964579999);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, 'bbc55c819231b0b4e1270bab17b3ea9438d2e5c034ba782cace6c37a76ebe857', 1794976271107);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '8198942f217deb81a7b8053a6b6c902804a8f0aa8d7c234ef046d97eadbaeefb', 1795014331750);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '40773360dea56bee90b6ed3580082337ce2024473ec926d55775e124f2a53450', 1795015466418);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '72fd950fecbb45d69bf08dd8b9c84a1aeb681a5d7c4cfc36d59c77e4a40a5a7f', 1795019883888);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '49045d1d0d0a6d4932a6ebfca26d0e4ba55d8e44eaabe55558af4ddca38e43b4', 1795021154948);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '8a1e0d10403f7b88d7c435579ea8d1c768affa473d0bdfa81cd992fc20ed0f3c', 1795022516658);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '5d5f274d96ae8d5f9ed4e0e5a90cb2a0d3e3d22322d4b371ae686a5a13a73686', 1795024824218);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, 'a274554a5c7b858be3e5c5989db274995c5961456a65bf7aad4f4aad7d43ba6d', 1795025663132);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '5773ef120a3db9bb93ae0e3044452e0b32e555a623787d14dc4e8cd095d065e4', 1795028560314);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '3ce21525aab07840acd0dee6f1e5231b1ddf0d58d9636de949e461847dca2a9f', 1795029813190);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, 'b02edaba2cc46846fa2811d8f31f9ed1e0340de5f587caec27bcb5dac726e7c0', 1795031893944);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '6c457ba194b7acda00e5cd738681cbd283119c7f81e8151420f3f4417c1fe28e', 1795320836667);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, 'e1a86479096cbfcb59cb40bf84f69eb03c4ae11dd816a34f1857240af227b26b', 1795538291106);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '0e885a1e62ca66bf69de20c4378e8c15f0bbc5d33093998116536960de46b23a', 1795550502521);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, '69d9f2ca3f0998c0a5b4503efc6a3ed66ddef56500360db45f70b736b8e19d5f', 1795625161899);
INSERT INTO "__drizzle_migrations" ("id", "hash", "created_at") VALUES (NULL, 'adb53d7f16cc7d2a3fe03b22c3a78d2aac4e2d684d263976847dc0881cd8f6df', 1795805349625);
INSERT INTO "content_types" ("id", "key", "definition") VALUES ('t1', 'posts', '{"id":"t1","key":"posts","kind":"collection","label":{"en":"Posts"},"urlPattern":"/blog/[slug]","fields":[{"id":"f1","key":"title","type":"text","label":{"en":"Title"},"translated":true,"required":true,"options":{}}],"revision":1,"createdAt":"2026-11-20T10:00:00.000Z","updatedAt":"2026-11-20T10:00:00.000Z","likes":{"showCount":true}}');
INSERT INTO "entries" ("id", "type_id", "locale", "translation_group", "slug", "status", "data", "revision", "publish_at", "created_at", "updated_at", "published_slug", "published_data", "published_revision", "published_at", "deleted_at", "publish_problem") VALUES ('e1', 't1', 'en', 'e1', 'hello', 'published', '{"f1":"Hello again"}', 2, NULL, '2026-11-20T10:00:00.000Z', '2026-11-20T10:00:00.000Z', 'hello', '{"f1":"Héllo wörld"}', 1, '2026-11-20T10:00:00.000Z', NULL, NULL);
INSERT INTO "revisions" ("entry_id", "revision", "status", "data", "actor_id", "created_at") VALUES ('e1', 1, 'published', '{"f1":"Héllo wörld","blocks":[{"id":"s1","block":"b1","data":{"words":"Kitchen garden"}}]}', 'u1', '2026-11-20T10:00:00.000Z');
INSERT INTO "revisions" ("entry_id", "revision", "status", "data", "actor_id", "created_at") VALUES ('e1', 2, 'published', '{"f1":"Hello again"}', 'u1', '2026-11-20T10:00:00.000Z');
INSERT INTO "search_documents" ("id", "locale", "url", "title", "body") VALUES ('en:/blog/hello/', 'en', '/blog/hello/', 'Héllo wörld', 'A kitchen garden by the sea.');
INSERT INTO "auth_session" ("id", "expires_at", "token", "created_at", "updated_at", "ip_address", "user_agent", "user_id") VALUES ('ss1', 1895600000000, 'tok', 1795600000000, 1795600000000, NULL, NULL, 'u1');
INSERT INTO "auth_user" ("id", "name", "email", "email_verified", "image", "created_at", "updated_at", "role") VALUES ('u1', 'Owner', 'owner@example.com', 1, NULL, 1795600000000, 1795600000000, 'owner');
INSERT INTO "media" ("name", "key", "content_type", "width", "height", "size", "created_at", "created_by") VALUES ('kitchen', 'kitchen.webp', 'image/webp', 1600, 900, 123456, '2026-11-20T10:00:00.000Z', 'u1');
INSERT INTO "plugin_data" ("plugin", "key", "value", "updated_at") VALUES ('seo', 'enabled', 'true', '2026-12-17T14:40:29.046Z');
INSERT INTO "form_submissions" ("id", "form_id", "status", "data", "email", "locale", "page", "created_at", "handled_at", "handled_by", "about_type", "about_entry") VALUES ('s1', 'm1', 'new', '{"f1":"ana@example.com"}', 'ana@example.com', NULL, NULL, '2026-11-20T10:00:00.000Z', NULL, NULL, NULL, NULL);
INSERT INTO "forms" ("id", "key", "revision", "definition", "deleted_at") VALUES ('m1', 'contact', 1, '{"id":"m1","key":"contact","label":{"en":"Contact"},"fields":[{"id":"f1","key":"email","type":"email","label":{"en":"Email"},"translated":false,"required":true,"options":{}}],"notify":["office@example.com"],"contact":{"email":"f1"},"open":true,"revision":1,"createdAt":"2026-11-20T10:00:00.000Z","updatedAt":"2026-11-20T10:00:00.000Z"}', NULL);
INSERT INTO "contact_notes" ("id", "contact_id", "text", "created_by", "created_at", "moved_from", "moved_to") VALUES ('n1', 'c1', 'Called back.', 'u1', '2026-11-20T10:00:00.000Z', NULL, NULL);
INSERT INTO "contacts" ("id", "email", "name", "phone", "source_form_id", "source_page", "revision", "created_at", "updated_at", "stage", "owner_id", "follow_up_at", "data") VALUES ('c1', 'ana@example.com', 'Ana Ruiz', '512 555 0142', 'm1', '/contact/', 1, '2026-11-20T10:00:00.000Z', '2026-11-20T10:00:00.000Z', 'new', NULL, NULL, NULL);
INSERT INTO "site_settings" ("key", "revision", "value") VALUES ('settings:mail', 1, '{"from":"site@example.com"}');
INSERT INTO "deals" ("id", "contact_id", "title", "value", "stage", "owner_id", "close_on", "closed_at", "revision", "created_at", "updated_at", "data", "about_type", "about_entry") VALUES ('d1', 'c1', 'Sale of 18 Alder Court', 450000, 'new', NULL, NULL, NULL, 1, '2026-11-20T10:00:00.000Z', '2026-11-20T10:00:00.000Z', NULL, NULL, NULL);
INSERT INTO "entry_like" ("type_id", "entry", "visitor", "at") VALUES ('t1', 'e1', 'v1', '2026-11-20T10:00:00.000Z');
