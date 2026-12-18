import type { Expression, ExpressionBuilder, Selectable, SqlBool } from 'kysely';
import { ConflictError, type Deal, type DealQuery, type DealRepository, type EntryData, type Page, type StageTotal } from '@velocity-astro/cms-core';
import { byText, inTransaction, json, lockedFor, parsedOrNull, whole, type Db } from './dialect.js';
import type { DealsTable, Tables } from './schema.js';

const toDeal = (row: Selectable<DealsTable>): Deal => {
  const data = parsedOrNull<EntryData>(row.data);
  return {
    id: row.id,
    contactId: row.contact_id,
    title: row.title,
    value: whole(row.value),
    stage: row.stage,
    revision: whole(row.revision),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.about_type !== null && row.about_entry !== null && { about: { typeId: row.about_type, entry: row.about_entry } }),
    ...(row.owner_id !== null && { ownerId: row.owner_id }),
    ...(row.close_on !== null && { closeOn: row.close_on }),
    ...(row.closed_at !== null && { closedAt: row.closed_at }),
    ...(data !== null && { data }),
  };
};

const toRow = (deal: Deal) => ({
  id: deal.id,
  contact_id: deal.contactId,
  title: deal.title,
  about_type: deal.about?.typeId ?? null,
  about_entry: deal.about?.entry ?? null,
  value: deal.value,
  stage: deal.stage,
  owner_id: deal.ownerId ?? null,
  close_on: deal.closeOn ?? null,
  closed_at: deal.closedAt ?? null,
  data: deal.data === undefined ? null : json(deal.data),
  revision: deal.revision,
  created_at: deal.createdAt,
  updated_at: deal.updatedAt,
});

export class SqlDealRepository implements DealRepository {
  constructor(private readonly db: Db) {}

  async get(id: string): Promise<Deal | null> {
    const row = await this.db.kysely.selectFrom('deals').selectAll().where('id', '=', id).limit(1).executeTakeFirst();
    return row ? toDeal(row) : null;
  }

  async find(query: DealQuery = {}): Promise<Page<Deal>> {
    const where = (eb: ExpressionBuilder<Tables, 'deals'>) => {
      const conditions: Array<Expression<SqlBool>> = [];
      if (query.contactId !== undefined) conditions.push(eb('contact_id', '=', query.contactId));
      if (query.stage !== undefined) conditions.push(eb('stage', '=', query.stage));
      if (query.ownerId !== undefined) conditions.push(query.ownerId === null ? eb('owner_id', 'is', null) : eb('owner_id', '=', query.ownerId));
      if (query.about !== undefined) conditions.push(eb('about_type', '=', query.about.typeId), eb('about_entry', '=', query.about.entry));
      return eb.and(conditions);
    };
    const rows = await this.db.kysely
      .selectFrom('deals')
      .selectAll()
      .where(where)
      .orderBy(byText(this.db, 'created_at'), 'desc')
      .orderBy(byText(this.db, 'id'), 'asc')
      .limit(query.limit ?? 50)
      .offset(query.offset ?? 0)
      .execute();
    const counted = await this.db.kysely
      .selectFrom('deals')
      .select((eb) => eb.fn.countAll<number>().as('total'))
      .where(where)
      .executeTakeFirst();
    return { items: rows.map(toDeal), total: whole(counted?.total ?? 0) };
  }

  async totals(): Promise<StageTotal[]> {
    const rows = await this.db.kysely
      .selectFrom('deals')
      .select((eb) => ['stage', eb.fn.countAll<number>().as('count'), eb.fn.sum<number | string | null>('value').as('value')])
      .groupBy('stage')
      .execute();
    return rows.map((row) => ({ stage: row.stage, count: whole(row.count), value: Number(row.value ?? 0) }));
  }

  async save(deal: Deal, expectedRevision: number | null): Promise<Deal> {
    const changed = `Deal "${deal.id}" changed since it was read.`;
    // The revision check and the write happen together or not at all.
    await inTransaction(
      this.db,
      async (tx) => {
        const stored = await lockedFor(this.db, tx.selectFrom('deals').select('revision').where('id', '=', deal.id).limit(1)).executeTakeFirst();
        if ((stored === undefined ? null : whole(stored.revision)) !== expectedRevision) throw new ConflictError(changed);
        const { id, ...changes } = toRow(deal);
        await tx
          .insertInto('deals')
          .values({ id, ...changes })
          .onConflict((conflict) => conflict.column('id').doUpdateSet(changes))
          .execute();
      },
      changed,
    );
    return deal;
  }

  async moveStage(from: string, to: string): Promise<number> {
    const moved = await this.db.kysely.updateTable('deals').set({ stage: to }).where('stage', '=', from).executeTakeFirst();
    return Number(moved.numUpdatedRows);
  }

  async remove(id: string): Promise<void> {
    await this.db.kysely.deleteFrom('deals').where('id', '=', id).execute();
  }

  async removeOfContact(contactId: string): Promise<number> {
    const gone = await this.db.kysely.deleteFrom('deals').where('contact_id', '=', contactId).executeTakeFirst();
    return Number(gone.numDeletedRows);
  }
}
