import { ConflictError, type FormDef, type FormRepository } from '@velocity-astro/cms-core';
import { byText, inTransaction, json, lockedFor, parsed, whole, type Db } from './dialect.js';

export class SqlFormRepository implements FormRepository {
  constructor(private readonly db: Db) {}

  async get(id: string): Promise<FormDef | null> {
    const row = await this.db.kysely.selectFrom('forms').select('definition').where('id', '=', id).limit(1).executeTakeFirst();
    return row ? parsed<FormDef>(row.definition) : null;
  }

  async getByKey(key: string): Promise<FormDef | null> {
    const row = await this.db.kysely
      .selectFrom('forms')
      .select('definition')
      .where('key', '=', key)
      .where('deleted_at', 'is', null)
      .limit(1)
      .executeTakeFirst();
    return row ? parsed<FormDef>(row.definition) : null;
  }

  async list(options: { readonly trashed?: boolean } = {}): Promise<FormDef[]> {
    const rows = await this.db.kysely
      .selectFrom('forms')
      .select('definition')
      .where('deleted_at', options.trashed === true ? 'is not' : 'is', null)
      .orderBy(byText(this.db, 'key'), 'asc')
      .orderBy(byText(this.db, 'id'), 'asc')
      .execute();
    return rows.map((row) => parsed<FormDef>(row.definition));
  }

  async save(form: FormDef, expectedRevision: number | null): Promise<FormDef> {
    const changed = `Form "${form.id}" changed since it was read.`;
    // The revision check, the key check and the write happen together or not at all.
    await inTransaction(
      this.db,
      async (tx) => {
        const stored = await lockedFor(this.db, tx.selectFrom('forms').select('revision').where('id', '=', form.id).limit(1)).executeTakeFirst();
        if ((stored === undefined ? null : whole(stored.revision)) !== expectedRevision) throw new ConflictError(changed);
        if (form.deletedAt === undefined) {
          const other = await tx
            .selectFrom('forms')
            .select('id')
            .where('key', '=', form.key)
            .where('deleted_at', 'is', null)
            .where('id', '!=', form.id)
            .limit(1)
            .executeTakeFirst();
          if (other) throw new ConflictError(`Another form already uses the key "${form.key}".`);
        }
        const changes = { key: form.key, revision: form.revision, definition: json(form), deleted_at: form.deletedAt ?? null };
        await tx
          .insertInto('forms')
          .values({ id: form.id, ...changes })
          .onConflict((conflict) => conflict.column('id').doUpdateSet(changes))
          .execute();
      },
      changed,
    );
    return form;
  }

  async remove(id: string): Promise<void> {
    await this.db.kysely.deleteFrom('forms').where('id', '=', id).execute();
  }
}
