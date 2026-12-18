import { ConflictError, type CustomFields, type CustomFieldsStore } from '@velocity-astro/cms-core';
import { inTransaction, json, lockedFor, parsed, whole, type Db } from './dialect.js';

const KEY = 'custom-fields';

export class SqlCustomFieldsStore implements CustomFieldsStore {
  constructor(private readonly db: Db) {}

  async get(): Promise<CustomFields | null> {
    const row = await this.db.kysely.selectFrom('site_settings').selectAll().where('key', '=', KEY).limit(1).executeTakeFirst();
    return row ? { ...parsed<Omit<CustomFields, 'revision'>>(row.value), revision: whole(row.revision) } : null;
  }

  async save(fields: CustomFields, expectedRevision: number | null): Promise<CustomFields> {
    const changed = 'These fields changed since they were read.';
    // The revision check and the write happen together or not at all.
    await inTransaction(
      this.db,
      async (tx) => {
        const stored = await lockedFor(this.db, tx.selectFrom('site_settings').select('revision').where('key', '=', KEY).limit(1)).executeTakeFirst();
        if ((stored === undefined ? null : whole(stored.revision)) !== expectedRevision) throw new ConflictError(changed);
        const { revision, ...kept } = fields;
        const value = json(kept);
        await tx
          .insertInto('site_settings')
          .values({ key: KEY, revision, value })
          .onConflict((conflict) => conflict.column('key').doUpdateSet({ revision, value }))
          .execute();
      },
      changed,
    );
    return fields;
  }
}
