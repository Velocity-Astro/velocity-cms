import { ConflictError, type Pipeline, type PipelineStage, type PipelineStore } from '@velocity-astro/cms-core';
import { inTransaction, json, lockedFor, parsed, whole, type Db } from './dialect.js';

const KEY = 'pipeline';

export class SqlPipelineStore implements PipelineStore {
  constructor(private readonly db: Db) {}

  async get(): Promise<Pipeline | null> {
    const row = await this.db.kysely.selectFrom('site_settings').selectAll().where('key', '=', KEY).limit(1).executeTakeFirst();
    if (!row) return null;
    const value = parsed<unknown>(row.value);
    // The first version kept the stages alone, as a list.
    const kept = Array.isArray(value) ? { stages: value as PipelineStage[] } : (value as Omit<Pipeline, 'revision'>);
    return { ...kept, revision: whole(row.revision) };
  }

  async save(pipeline: Pipeline, expectedRevision: number | null): Promise<Pipeline> {
    const changed = 'The stages changed since they were read.';
    // The revision check and the write happen together or not at all.
    await inTransaction(
      this.db,
      async (tx) => {
        const stored = await lockedFor(this.db, tx.selectFrom('site_settings').select('revision').where('key', '=', KEY).limit(1)).executeTakeFirst();
        if ((stored === undefined ? null : whole(stored.revision)) !== expectedRevision) throw new ConflictError(changed);
        const { revision, ...kept } = pipeline;
        const value = json(kept);
        await tx
          .insertInto('site_settings')
          .values({ key: KEY, revision, value })
          .onConflict((conflict) => conflict.column('key').doUpdateSet({ revision, value }))
          .execute();
      },
      changed,
    );
    return pipeline;
  }
}
