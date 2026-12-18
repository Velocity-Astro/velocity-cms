import type { Presence, PresenceStore } from '@velocity-astro/cms-core';
import type { Db } from './dialect.js';

export class SqlPresenceStore implements PresenceStore {
  constructor(private readonly db: Db) {}

  async mark(presence: Presence, now: string): Promise<void> {
    // What ran out is cleared as marks are made, so the table stays as small as the team is.
    await this.db.kysely.deleteFrom('entry_presence').where('until', '<=', now).execute();
    const changes = { kind: presence.kind, name: presence.name, until: presence.until, at: presence.at ?? null, of: presence.of ?? null };
    await this.db.kysely
      .insertInto('entry_presence')
      .values({ entry_id: presence.entryId, actor_id: presence.actorId, ...changes })
      // A mark replaces the one before it whole: where they were is forgotten when the new one does not say.
      .onConflict((conflict) => conflict.columns(['entry_id', 'actor_id']).doUpdateSet(changes))
      .execute();
  }

  async at(entryId: string, now: string): Promise<Presence[]> {
    const rows = await this.db.kysely.selectFrom('entry_presence').selectAll().where('entry_id', '=', entryId).where('until', '>', now).execute();
    return rows.map((row) => ({
      entryId: row.entry_id,
      actorId: row.actor_id,
      kind: row.kind as Presence['kind'],
      name: row.name,
      until: row.until,
      ...(row.at !== null && { at: row.at }),
      ...(row.of !== null && { of: row.of }),
    }));
  }
}
