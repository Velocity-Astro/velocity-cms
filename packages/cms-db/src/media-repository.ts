import type { Selectable } from 'kysely';
import { ConflictError, type MediaFile, type MediaRepository } from '@velocity-astro/cms-core';
import { byText, whole, type Db } from './dialect.js';
import type { MediaTable } from './schema.js';

const toFile = (row: Selectable<MediaTable>): MediaFile => ({
  name: row.name,
  key: row.key,
  contentType: row.content_type,
  width: whole(row.width),
  height: whole(row.height),
  size: whole(row.size),
  createdAt: row.created_at,
  createdBy: row.created_by,
});

export class SqlMediaRepository implements MediaRepository {
  constructor(private readonly db: Db) {}

  async list(): Promise<MediaFile[]> {
    const rows = await this.db.kysely.selectFrom('media').selectAll().orderBy(byText(this.db, 'name')).execute();
    return rows.map(toFile);
  }

  async get(name: string): Promise<MediaFile | null> {
    const row = await this.db.kysely.selectFrom('media').selectAll().where('name', '=', name).limit(1).executeTakeFirst();
    return row ? toFile(row) : null;
  }

  async add(file: MediaFile): Promise<MediaFile> {
    // The table's own rules decide, so two uploads at the same moment cannot both win.
    const added = await this.db.kysely
      .insertInto('media')
      .values({
        name: file.name,
        key: file.key,
        content_type: file.contentType,
        width: file.width,
        height: file.height,
        size: file.size,
        created_at: file.createdAt,
        created_by: file.createdBy,
      })
      .onConflict((conflict) => conflict.doNothing())
      .executeTakeFirst();
    if (Number(added.numInsertedOrUpdatedRows ?? 0) === 0) {
      const other = await this.db.kysely
        .selectFrom('media')
        .select('name')
        .where((eb) => eb.or([eb('name', '=', file.name), eb('key', '=', file.key)]))
        .limit(1)
        .executeTakeFirst();
      throw new ConflictError(`Another image is already called "${other?.name ?? file.name}".`);
    }
    return file;
  }

  async remove(name: string): Promise<void> {
    await this.db.kysely.deleteFrom('media').where('name', '=', name).execute();
  }
}
