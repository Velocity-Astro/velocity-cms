import type { Expression, ExpressionBuilder, Selectable, SqlBool } from 'kysely';
import { ConflictError, type EntryData, type Page, type Submission, type SubmissionQuery, type SubmissionRepository, type SubmissionStatus } from '@velocity-astro/cms-core';
import { byText, json, parsed, whole, type Db } from './dialect.js';
import type { FormSubmissionsTable, Tables } from './schema.js';

const toSubmission = (row: Selectable<FormSubmissionsTable>): Submission => ({
  id: row.id,
  formId: row.form_id,
  status: row.status as SubmissionStatus,
  data: parsed<EntryData>(row.data),
  createdAt: row.created_at,
  ...(row.email !== null && { email: row.email }),
  ...(row.locale !== null && { locale: row.locale }),
  ...(row.page !== null && { page: row.page }),
  ...(row.about_type !== null && row.about_entry !== null && { about: { typeId: row.about_type, entry: row.about_entry } }),
  ...(row.handled_at !== null && { handledAt: row.handled_at }),
  ...(row.handled_by !== null && { handledBy: row.handled_by }),
});

const toRow = (submission: Submission) => ({
  id: submission.id,
  form_id: submission.formId,
  status: submission.status,
  data: json(submission.data),
  email: submission.email ?? null,
  locale: submission.locale ?? null,
  page: submission.page ?? null,
  about_type: submission.about?.typeId ?? null,
  about_entry: submission.about?.entry ?? null,
  created_at: submission.createdAt,
  handled_at: submission.handledAt ?? null,
  handled_by: submission.handledBy ?? null,
});

export class SqlSubmissionRepository implements SubmissionRepository {
  constructor(private readonly db: Db) {}

  async get(id: string): Promise<Submission | null> {
    const row = await this.db.kysely.selectFrom('form_submissions').selectAll().where('id', '=', id).limit(1).executeTakeFirst();
    return row ? toSubmission(row) : null;
  }

  async find(query: SubmissionQuery = {}): Promise<Page<Submission>> {
    const where = (eb: ExpressionBuilder<Tables, 'form_submissions'>) => {
      const filters: Array<Expression<SqlBool>> = [];
      if (query.formId !== undefined) filters.push(eb('form_id', '=', query.formId));
      if (query.status !== undefined) filters.push(eb('status', '=', query.status));
      if (query.email !== undefined) filters.push(eb('email', '=', query.email));
      if (query.before !== undefined) filters.push(eb('created_at', '<', query.before));
      return eb.and(filters);
    };
    const rows = await this.db.kysely
      .selectFrom('form_submissions')
      .selectAll()
      .where(where)
      .orderBy(byText(this.db, 'created_at'), 'desc')
      .orderBy(byText(this.db, 'id'), 'asc')
      .limit(query.limit ?? 50)
      .offset(query.offset ?? 0)
      .execute();
    const counted = await this.db.kysely
      .selectFrom('form_submissions')
      .select((eb) => eb.fn.countAll<number>().as('total'))
      .where(where)
      .executeTakeFirst();
    return { items: rows.map(toSubmission), total: whole(counted?.total ?? 0) };
  }

  async counts(formId: string): Promise<Readonly<Record<SubmissionStatus, number>>> {
    const rows = await this.db.kysely
      .selectFrom('form_submissions')
      .select((eb) => ['status', eb.fn.countAll<number>().as('total')])
      .where('form_id', '=', formId)
      .groupBy('status')
      .execute();
    const counts = { new: 0, handled: 0, spam: 0 };
    for (const row of rows) counts[row.status as SubmissionStatus] = whole(row.total);
    return counts;
  }

  async add(submission: Submission): Promise<Submission> {
    const added = await this.db.kysely
      .insertInto('form_submissions')
      .values(toRow(submission))
      .onConflict((conflict) => conflict.doNothing())
      .executeTakeFirst();
    if (Number(added.numInsertedOrUpdatedRows ?? 0) === 0) throw new ConflictError(`Submission "${submission.id}" already exists.`);
    return submission;
  }

  async update(submission: Submission): Promise<void> {
    const { id, ...changes } = toRow(submission);
    await this.db.kysely.updateTable('form_submissions').set(changes).where('id', '=', id).execute();
  }

  async remove(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db.kysely.deleteFrom('form_submissions').where('id', 'in', [...ids]).execute();
  }

  async removeOfForm(formId: string): Promise<void> {
    await this.db.kysely.deleteFrom('form_submissions').where('form_id', '=', formId).execute();
  }
}
