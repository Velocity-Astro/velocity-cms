import { ConflictError, type SettingsStore } from '@velocity-astro/cms-core';
import { inTransaction, json, lockedFor, parsed, whole, type Db } from './dialect.js';

/** Each part sits beside the pipeline in `site_settings`, under a name of its own. */
const keyOf = (area: string) => `settings:${area}`;

export class SqlSettingsStore implements SettingsStore {
  constructor(private readonly db: Db) {}

  async get(area: string): Promise<{ value: unknown; revision: number } | null> {
    const row = await this.db.kysely.selectFrom('site_settings').selectAll().where('key', '=', keyOf(area)).limit(1).executeTakeFirst();
    return row ? { value: parsed<unknown>(row.value), revision: whole(row.revision) } : null;
  }

  async save(area: string, value: unknown, revision: number, expectedRevision: number | null): Promise<void> {
    const key = keyOf(area);
    const changed = 'These settings changed since they were read.';
    // The revision check and the write happen together or not at all.
    await inTransaction(
      this.db,
      async (tx) => {
        const stored = await lockedFor(this.db, tx.selectFrom('site_settings').select('revision').where('key', '=', key).limit(1)).executeTakeFirst();
        if ((stored === undefined ? null : whole(stored.revision)) !== expectedRevision) throw new ConflictError(changed);
        const text = json(value);
        await tx
          .insertInto('site_settings')
          .values({ key, revision, value: text })
          .onConflict((conflict) => conflict.column('key').doUpdateSet({ revision, value: text }))
          .execute();
      },
      changed,
    );
  }
}
