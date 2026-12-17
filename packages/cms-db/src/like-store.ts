import type { Like, LikeCount, LikeStore } from '@velocity-astro/cms-core';
import { byText, whole, type Db } from './dialect.js';

/** How many entries one question names at most, well under what SQLite takes in one statement. */
const AT_ONCE = 200;

export class SqlLikeStore implements LikeStore {
  constructor(private readonly db: Db) {}

  async add(like: Like): Promise<boolean> {
    const added = await this.db.kysely
      .insertInto('entry_like')
      .values({ type_id: like.typeId, entry: like.entry, visitor: like.visitor, at: like.at })
      .onConflict((conflict) => conflict.doNothing())
      .executeTakeFirst();
    return Number(added.numInsertedOrUpdatedRows ?? 0) > 0;
  }

  async remove(typeId: string, entry: string, visitor: string): Promise<boolean> {
    const gone = await this.db.kysely
      .deleteFrom('entry_like')
      .where('type_id', '=', typeId)
      .where('entry', '=', entry)
      .where('visitor', '=', visitor)
      .executeTakeFirst();
    return Number(gone.numDeletedRows) > 0;
  }

  async has(typeId: string, entry: string, visitor: string): Promise<boolean> {
    const found = await this.db.kysely
      .selectFrom('entry_like')
      .select('visitor')
      .where('type_id', '=', typeId)
      .where('entry', '=', entry)
      .where('visitor', '=', visitor)
      .limit(1)
      .executeTakeFirst();
    return found !== undefined;
  }

  async counts(typeId: string, entries?: readonly string[]): Promise<Record<string, number>> {
    if (entries !== undefined && entries.length === 0) return {};
    const parts = entries === undefined ? [undefined] : Array.from({ length: Math.ceil(entries.length / AT_ONCE) }, (_, index) => entries.slice(index * AT_ONCE, (index + 1) * AT_ONCE));
    const counts: Record<string, number> = {};
    for (const part of parts) {
      let query = this.db.kysely
        .selectFrom('entry_like')
        .select((eb) => ['entry', eb.fn.countAll<number>().as('count')])
        .where('type_id', '=', typeId);
      if (part !== undefined) query = query.where('entry', 'in', [...part]);
      const rows = await query.groupBy('entry').execute();
      for (const row of rows) counts[row.entry] = whole(row.count);
    }
    return counts;
  }

  async top(limit: number, since?: string): Promise<LikeCount[]> {
    let query = this.db.kysely.selectFrom('entry_like').select((eb) => ['type_id', 'entry', eb.fn.countAll<number>().as('count')]);
    if (since !== undefined) query = query.where('at', '>=', since);
    const rows = await query
      .groupBy(['type_id', 'entry'])
      .orderBy('count', 'desc')
      .orderBy(byText(this.db, 'type_id'))
      .orderBy(byText(this.db, 'entry'))
      .limit(limit)
      .execute();
    return rows.map((row) => ({ typeId: row.type_id, entry: row.entry, count: whole(row.count) }));
  }

  async clear(typeId: string, entry: string): Promise<void> {
    await this.db.kysely.deleteFrom('entry_like').where('type_id', '=', typeId).where('entry', '=', entry).execute();
  }
}
