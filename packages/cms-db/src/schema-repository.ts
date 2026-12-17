import { ConflictError, type ContentTypeDef, type SchemaRepository } from '@velocity-astro/cms-core';
import { byText, inTransaction, json, lockedFor, parsed, type Db } from './dialect.js';

export class SqlSchemaRepository implements SchemaRepository {
  constructor(private readonly db: Db) {}

  async get(id: string): Promise<ContentTypeDef | null> {
    const row = await this.db.kysely.selectFrom('content_types').select('definition').where('id', '=', id).limit(1).executeTakeFirst();
    return row ? parsed<ContentTypeDef>(row.definition) : null;
  }

  async getByKey(key: string): Promise<ContentTypeDef | null> {
    const row = await this.db.kysely.selectFrom('content_types').select('definition').where('key', '=', key).limit(1).executeTakeFirst();
    return row ? parsed<ContentTypeDef>(row.definition) : null;
  }

  async list(): Promise<ContentTypeDef[]> {
    const rows = await this.db.kysely.selectFrom('content_types').select('definition').orderBy(byText(this.db, 'key'), 'asc').execute();
    return rows.map((row) => parsed<ContentTypeDef>(row.definition));
  }

  async save(type: ContentTypeDef): Promise<ContentTypeDef> {
    const taken = `A content type with the key "${type.key}" already exists.`;
    await inTransaction(
      this.db,
      async (tx) => {
        const sameKey = await lockedFor(this.db, tx.selectFrom('content_types').select('id').where('key', '=', type.key).limit(1)).executeTakeFirst();
        if (sameKey && sameKey.id !== type.id) throw new ConflictError(taken);
        const definition = json(type);
        await tx
          .insertInto('content_types')
          .values({ id: type.id, key: type.key, definition })
          .onConflict((conflict) => conflict.column('id').doUpdateSet({ key: type.key, definition }))
          .execute();
      },
      taken,
    );
    return type;
  }
}
