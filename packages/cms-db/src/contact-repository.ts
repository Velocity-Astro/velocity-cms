import { sql, type Expression, type ExpressionBuilder, type Selectable, type SqlBool } from 'kysely';
import { ConflictError, type Contact, type ContactNote, type ContactQuery, type ContactRepository, type EntryData, type Page } from '@velocity-astro/cms-core';
import { byText, inTransaction, json, lockedFor, parsedOrNull, whole, type Db } from './dialect.js';
import type { ContactsTable, Tables } from './schema.js';
import { containing } from './like.js';

const toContact = (row: Selectable<ContactsTable>): Contact => {
  const data = parsedOrNull<EntryData>(row.data);
  return {
    id: row.id,
    email: row.email,
    stage: row.stage,
    revision: whole(row.revision),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.name !== null && { name: row.name }),
    ...(row.phone !== null && { phone: row.phone }),
    ...(row.source_form_id !== null && { source: { formId: row.source_form_id, ...(row.source_page !== null && { page: row.source_page }) } }),
    ...(row.owner_id !== null && { ownerId: row.owner_id }),
    ...(row.follow_up_at !== null && { followUpAt: row.follow_up_at }),
    ...(data !== null && { data }),
  };
};

const toRow = (contact: Contact) => ({
  id: contact.id,
  email: contact.email,
  name: contact.name ?? null,
  phone: contact.phone ?? null,
  source_form_id: contact.source?.formId ?? null,
  source_page: contact.source?.page ?? null,
  stage: contact.stage,
  owner_id: contact.ownerId ?? null,
  follow_up_at: contact.followUpAt ?? null,
  data: contact.data === undefined ? null : json(contact.data),
  revision: contact.revision,
  created_at: contact.createdAt,
  updated_at: contact.updatedAt,
});

export class SqlContactRepository implements ContactRepository {
  constructor(private readonly db: Db) {}

  async get(id: string): Promise<Contact | null> {
    const row = await this.db.kysely.selectFrom('contacts').selectAll().where('id', '=', id).limit(1).executeTakeFirst();
    return row ? toContact(row) : null;
  }

  async getByEmail(email: string): Promise<Contact | null> {
    const row = await this.db.kysely.selectFrom('contacts').selectAll().where('email', '=', email).limit(1).executeTakeFirst();
    return row ? toContact(row) : null;
  }

  async find(query: ContactQuery = {}): Promise<Page<Contact>> {
    const words = (query.search ?? '').trim();
    const where = (eb: ExpressionBuilder<Tables, 'contacts'>) => {
      const conditions: Array<Expression<SqlBool>> = [];
      if (words !== '') {
        const pattern = containing(words);
        const like = (column: 'name' | 'email' | 'phone') => sql<SqlBool>`lower(${sql.ref(column)}) like ${pattern} escape '\\'`;
        conditions.push(eb.or([like('name'), like('email'), like('phone')]));
      }
      if (query.stage !== undefined) conditions.push(eb('stage', '=', query.stage));
      if (query.ownerId !== undefined) conditions.push(query.ownerId === null ? eb('owner_id', 'is', null) : eb('owner_id', '=', query.ownerId));
      if (query.followUpBy !== undefined) conditions.push(eb('follow_up_at', '<=', query.followUpBy));
      return eb.and(conditions);
    };
    let rows = this.db.kysely.selectFrom('contacts').selectAll().where(where);
    rows = query.followUpBy === undefined ? rows.orderBy(byText(this.db, 'created_at'), 'desc') : rows.orderBy(byText(this.db, 'follow_up_at'), 'asc');
    const items = await rows
      .orderBy(byText(this.db, 'id'), 'asc')
      .limit(query.limit ?? 50)
      .offset(query.offset ?? 0)
      .execute();
    const counted = await this.db.kysely
      .selectFrom('contacts')
      .select((eb) => eb.fn.countAll<number>().as('total'))
      .where(where)
      .executeTakeFirst();
    return { items: items.map(toContact), total: whole(counted?.total ?? 0) };
  }

  async save(contact: Contact, expectedRevision: number | null): Promise<Contact> {
    const changed = `Contact "${contact.id}" changed since it was read.`;
    // The revision check, the email check and the write happen together or not at all.
    await inTransaction(
      this.db,
      async (tx) => {
        const stored = await lockedFor(this.db, tx.selectFrom('contacts').select('revision').where('id', '=', contact.id).limit(1)).executeTakeFirst();
        if ((stored === undefined ? null : whole(stored.revision)) !== expectedRevision) throw new ConflictError(changed);
        const other = await tx
          .selectFrom('contacts')
          .select('id')
          .where('email', '=', contact.email)
          .where('id', '!=', contact.id)
          .limit(1)
          .executeTakeFirst();
        if (other) throw new ConflictError(`Another contact has the email "${contact.email}".`);
        const { id, ...changes } = toRow(contact);
        await tx
          .insertInto('contacts')
          .values({ id, ...changes })
          .onConflict((conflict) => conflict.column('id').doUpdateSet(changes))
          .execute();
      },
      // Two saves at the same moment: either the same contact, or two contacts given one email.
      `Contact "${contact.id}" changed since it was read, or another contact has the email "${contact.email}".`,
    );
    return contact;
  }

  async moveStage(from: string, to: string): Promise<number> {
    const moved = await this.db.kysely.updateTable('contacts').set({ stage: to }).where('stage', '=', from).executeTakeFirst();
    return Number(moved.numUpdatedRows);
  }

  async remove(id: string): Promise<void> {
    await this.db.kysely.transaction().execute(async (tx) => {
      await tx.deleteFrom('contact_notes').where('contact_id', '=', id).execute();
      await tx.deleteFrom('contacts').where('id', '=', id).execute();
    });
  }

  async notes(contactId: string): Promise<ContactNote[]> {
    const rows = await this.db.kysely
      .selectFrom('contact_notes')
      .selectAll()
      .where('contact_id', '=', contactId)
      .orderBy(byText(this.db, 'created_at'), 'desc')
      .orderBy(byText(this.db, 'id'), 'asc')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      contactId: row.contact_id,
      text: row.text,
      createdBy: row.created_by,
      createdAt: row.created_at,
      ...(row.moved_from !== null && row.moved_to !== null && { moved: { from: row.moved_from, to: row.moved_to } }),
    }));
  }

  async addNote(note: ContactNote): Promise<ContactNote> {
    const added = await this.db.kysely
      .insertInto('contact_notes')
      .values({
        id: note.id,
        contact_id: note.contactId,
        text: note.text,
        moved_from: note.moved?.from ?? null,
        moved_to: note.moved?.to ?? null,
        created_by: note.createdBy,
        created_at: note.createdAt,
      })
      .onConflict((conflict) => conflict.doNothing())
      .executeTakeFirst();
    if (Number(added.numInsertedOrUpdatedRows ?? 0) === 0) throw new ConflictError(`Note "${note.id}" already exists.`);
    return note;
  }

  async removeNote(contactId: string, noteId: string): Promise<void> {
    await this.db.kysely.deleteFrom('contact_notes').where('id', '=', noteId).where('contact_id', '=', contactId).execute();
  }
}
