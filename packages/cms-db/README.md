# @velocity-astro/cms-db

Storage for Velocity CMS on SQLite, libSQL (Turso), Cloudflare D1 and Postgres: migrations and the repositories cms-core asks for, written once on Kysely.

A site chooses its database with `VELOCITY_CMS_DATABASE_URL`: `file:./cms/data.db` (the default), `libsql://…` with `VELOCITY_CMS_DATABASE_TOKEN`, `d1:<binding>` on Cloudflare Workers, or `postgres://…`, where the tables live in the schema `VELOCITY_CMS_DATABASE_SCHEMA` names (`velocity_cms` unless set). Search works on all of them. `npx velocity-cms load <address> --move` copies a whole site from one to another.

Part of [Velocity CMS](https://github.com/Velocity-Astro/velocity-cms), a content management system for Astro sites. A site installs `@velocity-astro/cms-astro`, which brings the rest:

```sh
npx velocity-cms init
```

Docs: https://docs.deployvelocity.com/cms/

MIT
