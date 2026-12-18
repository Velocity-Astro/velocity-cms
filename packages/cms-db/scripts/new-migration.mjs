// Starts a migration for both databases: `pnpm migrations:new <name>` writes
// migrations/NNNN_<name>.sql (SQLite, libSQL, D1) and migrations-postgres/NNNN_<name>.sql with the
// same tag, and records the SQLite one in migrations/meta/_journal.json. Write the change in each,
// then run `pnpm migrations:bundle`. Migrations only move forward: never edit one that has shipped.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const name = process.argv[2];
if (!name || !/^[a-z][a-z0-9_]*$/.test(name)) {
  console.error('Name the migration in lower case with underscores, such as: pnpm migrations:new entry_notes');
  process.exit(1);
}
const journalFile = new URL('../migrations/meta/_journal.json', import.meta.url);
const journal = JSON.parse(readFileSync(journalFile, 'utf8'));
const idx = journal.entries.length;
const tag = `${String(idx).padStart(4, '0')}_${name}`;
const files = [new URL(`../migrations/${tag}.sql`, import.meta.url), new URL(`../migrations-postgres/${tag}.sql`, import.meta.url)];
if (files.some((file) => existsSync(file))) {
  console.error(`${tag} is already there.`);
  process.exit(1);
}
writeFileSync(files[0], `-- ${tag}: SQLite, libSQL and D1. Separate statements with a line that says --> statement-breakpoint\n`);
writeFileSync(files[1], `-- ${tag}: Postgres. Tables are in the site's schema: name them without one. Separate statements with a line that says --> statement-breakpoint\n`);
journal.entries.push({ idx, version: '6', when: Date.now(), tag, breakpoints: true });
writeFileSync(journalFile, `${JSON.stringify(journal, null, 2)}\n`);
console.log(`Wrote migrations/${tag}.sql and migrations-postgres/${tag}.sql. Write the change in both, then run pnpm migrations:bundle.`);
