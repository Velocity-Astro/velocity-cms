import { sql } from 'kysely';
import type { PluginStore } from '@velocity-astro/cms-core';
import { byText, json, parsed, type Db } from './dialect.js';

export class SqlPluginStore implements PluginStore {
  constructor(private readonly db: Db) {}

  async get(plugin: string, key: string): Promise<unknown> {
    const row = await this.db.kysely.selectFrom('plugin_data').select('value').where('plugin', '=', plugin).where('key', '=', key).limit(1).executeTakeFirst();
    return row ? parsed<unknown>(row.value) : undefined;
  }

  async set(plugin: string, key: string, value: unknown): Promise<void> {
    const changes = { value: json(value), updated_at: new Date().toISOString() };
    await this.db.kysely
      .insertInto('plugin_data')
      .values({ plugin, key, ...changes })
      .onConflict((conflict) => conflict.columns(['plugin', 'key']).doUpdateSet(changes))
      .execute();
  }

  async remove(plugin: string, key: string): Promise<void> {
    await this.db.kysely.deleteFrom('plugin_data').where('plugin', '=', plugin).where('key', '=', key).execute();
  }

  async list(plugin: string, prefix: string): Promise<[string, unknown][]> {
    // Compared as text from the start, not with LIKE: a prefix may hold `%` or `_`.
    const rows = await this.db.kysely
      .selectFrom('plugin_data')
      .select(['key', 'value'])
      .where('plugin', '=', plugin)
      .where(sql<boolean>`substr(${sql.ref('key')}, 1, ${prefix.length}) = ${prefix}`)
      .orderBy(byText(this.db, 'key'))
      .execute();
    return rows.map((row) => [row.key, parsed<unknown>(row.value)]);
  }
}
