import { lookup } from 'node:dns/promises';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createCms, type Actor, type Cms, type NameLookup, type SearchIndex } from '@velocity-astro/cms-core';
import { AuthTeam } from '@velocity-astro/cms-auth/team';
import { d1Client, isPostgresUrl, openDatabase, SqlEntryRepository, SqlFormRepository, SqlSubmissionRepository, SqlContactRepository, SqlDealRepository, SqlPipelineStore, SqlPresenceStore, SqlLikeStore, SqlSettingsStore, SqlCustomFieldsStore, SqlMediaRepository, SqlPluginStore, SqlSchemaRepository, SqlSearchIndex, type Database, type Db } from '@velocity-astro/cms-db';
import { d1Binding, inWorker } from './d1-binding.js';
import { currentSite } from './hosted.js';
import { siteImageOptimizer } from './site-optimizer.js';
import { bucketFromEnv, folderFromEnv } from './media-store.js';
import { r2FromEnv } from './r2-store.js';
import { SiteMediaStore } from './site-storage.js';
import { SiteChallenge } from './challenge.js';
import { DEFAULT_ACCOUNT_RELAY, RelayAccountLink } from '@velocity-astro/cms-api';
import { siteSecret } from './secret.js';
import { allPlugins, pluginMoves } from './site-plugins.js';
import { demoVisitor } from './demo.js';

export interface ConnectionOptions {
  /**
   * Where the CMS database is. Defaults to the `VELOCITY_CMS_DATABASE_URL` environment variable,
   * then to `file:./cms/data.db`.
   */
  readonly url?: string;
  /** The access token of a hosted libSQL database. Defaults to `VELOCITY_CMS_DATABASE_TOKEN`. */
  readonly authToken?: string;
  /** Postgres: the schema the CMS keeps its tables in. Defaults to `VELOCITY_CMS_DATABASE_SCHEMA`, then `velocity_cms`. */
  readonly schema?: string;
  /** Postgres: the most connections this server keeps open. Defaults to `VELOCITY_CMS_DATABASE_POOL_SIZE`, then 5. */
  readonly poolSize?: number;
}

/** The site reads content as itself, with read access only. */
export const SITE: Actor = { kind: 'cli', id: 'astro-site', role: 'author' };

/** Where the database is. On a server that runs many sites it is the site's own, whatever was asked for. */
export const resolveUrl = (options: ConnectionOptions): string =>
  currentSite()?.database.url ?? options.url ?? process.env.VELOCITY_CMS_DATABASE_URL ?? 'file:./cms/data.db';

export interface Connection {
  readonly cms: Cms;
  readonly search: SearchIndex;
  /** The database itself, for the packages that keep their own tables in it, such as sign-in. */
  readonly db: Db;
  /** The libSQL client underneath a SQLite, libSQL or D1 database. Undefined on Postgres. */
  readonly client: Database['client'];
  /** Lets the database go, so a command can end. */
  close(): Promise<void>;
}

/** Every address a host's name leads to, so a plugin can refuse a name that leads to a private machine. */
const lookUp: NameLookup = async (host) => (await lookup(host, { all: true })).map((found) => found.address);

/** One for the whole server: it holds a library and nothing of any site. */
const optimizer = siteImageOptimizer();

export async function connect(options: ConnectionOptions): Promise<Connection> {
  const site = currentSite();
  const authToken = site ? site.database.authToken : (options.authToken ?? (process.env.VELOCITY_CMS_DATABASE_TOKEN || undefined));
  const url = resolveUrl(options);
  // A Worker has no disk for a database that is a file, which is what a site with no address set would open.
  if (inWorker() && isPostgresUrl(url)) {
    throw new Error('Postgres is not yet supported on Cloudflare Workers: a Worker may not keep a connection open from one request to the next. Use a D1 database there (VELOCITY_CMS_DATABASE_URL=d1:<binding>), or run the site on a Node server with Postgres.');
  }
  if (inWorker() && !/^(d1|libsql|https?|wss?):/.test(url)) {
    throw new Error('On Cloudflare Workers the database is a D1 database the Worker is bound to. Set VELOCITY_CMS_DATABASE_URL=d1:<binding>, such as d1:DB, with that binding under d1_databases in the Wrangler config. While developing, a Worker reads its settings from .env or .dev.vars, not from the shell.');
  }
  // A database that is a file is made on first use, and so is the folder it sits in.
  const file = /^file:(?!:memory:)([^?]+)/.exec(url)?.[1];
  if (file !== undefined) mkdirSync(path.dirname(path.resolve(file.replace(/^\/\/(?=\/)/, ''))), { recursive: true });
  // `d1:<binding>` is a Cloudflare D1 database, reached through the binding of that name.
  const d1 = /^d1:(\w+)$/.exec(url)?.[1];
  const bound = d1 === undefined ? undefined : await d1Binding(d1);
  const database = bound
    ? await openDatabase({ url, client: d1Client(bound.binding) })
    : await openDatabase({ url, ...(authToken !== undefined && { authToken }), ...postgresOptions(options) });
  // A hosted site keeps uploads where its host says, and nowhere a setting of the server names.
  // A site of its own keeps them where the server's settings say, then in the bucket an owner
  // named in the editor, then in a folder beside a database that is a file.
  const store: SiteMediaStore = new SiteMediaStore({
    account: () => cms.settings.bucketAccount(),
    // On Cloudflare Workers, the R2 bucket the Worker is bound to; anywhere, a bucket named by its address and keys.
    fixed: site ? site.media : (r2FromEnv() ?? bucketFromEnv()),
    hosted: site !== undefined,
    folder: site ? undefined : folderFromEnv(url),
    lookup: lookUp,
  });
  const secret = siteSecret();
  const cms: Cms = createCms({
    entries: new SqlEntryRepository(database.db),
    types: new SqlSchemaRepository(database.db),
    forms: new SqlFormRepository(database.db),
    submissions: new SqlSubmissionRepository(database.db),
    contacts: new SqlContactRepository(database.db),
    pipeline: new SqlPipelineStore(database.db),
    presence: new SqlPresenceStore(database.db),
    likes: new SqlLikeStore(database.db),
    settings: new SqlSettingsStore(database.db),
    customFields: new SqlCustomFieldsStore(database.db),
    deals: new SqlDealRepository(database.db),
    team: new AuthTeam(database.db),
    // A secret too short to sign with is the editor's to report, not a reason to read no content.
    ...(secret !== undefined && secret.length >= 32 && { previews: { secret } }),
    media: {
      storage: { files: new SqlMediaRepository(database.db), store },
      optimizer,
      // The image is never logged, only that one could not be handled: the upload is kept as it arrived.
      onOptimizerFault: (error) => console.warn('[velocity-cms] An image could not be made lighter, so it is kept as it is.', error),
    },
    pluginStore: new SqlPluginStore(database.db),
    lookup: lookUp,
    ...(demoVisitor() !== undefined && { demo: true }),
    onPluginFault: (plugin, error) => console.error(`[velocity-cms] The plugin "${plugin}" failed.`, error),
  });
  cms.settings.useStorage(store.room());
  cms.settings.useChallenge(new SiteChallenge({ account: () => cms.settings.challengeAccount() }));
  const relay = accountRelay();
  if (relay !== undefined) cms.accounts.useLink(relay);
  return {
    cms,
    search: new SqlSearchIndex(database.db),
    db: database.db,
    client: database.client,
    close: async () => {
      await database.close();
      // What was started to reach a D1 database from this computer is let go, so a command can end.
      void bound?.release();
    },
  };
}

/** The schema and pool size for Postgres, from the options or the server's settings. */
function postgresOptions(options: ConnectionOptions): { schema?: string; poolSize?: number } {
  const schema = options.schema ?? (process.env.VELOCITY_CMS_DATABASE_SCHEMA || undefined);
  const given = options.poolSize ?? (process.env.VELOCITY_CMS_DATABASE_POOL_SIZE ? Number(process.env.VELOCITY_CMS_DATABASE_POOL_SIZE) : undefined);
  return { ...(schema !== undefined && { schema }), ...(given !== undefined && { poolSize: given }) };
}

const shared = new Map<string, Promise<Connection>>();

/** One connection per database for the life of the server, opened on first use. */
export function sharedConnection(options: ConnectionOptions): Promise<Connection> {
  const url = resolveUrl(options);
  let connection = shared.get(url);
  if (!connection) {
    // The site's plugins, and the ones that come with the CMS, start with its one connection, so a field type they add is known
    // before the first page or the editor reads content.
    connection = connect(options).then(async (opened) => {
      await opened.cms.plugins.load(allPlugins(), { moves: pluginMoves() });
      return opened;
    });
    shared.set(url, connection);
    // A failed connection must not be remembered, or every later request would fail too.
    connection.catch(() => shared.delete(url));
  }
  return connection;
}

/**
 * How the site connects accounts on other services: through Velocity's relay, or the one
 * `VELOCITY_CMS_CONNECT_RELAY` names (a self-hosted `AccountRelay`). An address that is not
 * `https` leaves connecting by signing in off, and keys can still be pasted.
 */
function accountRelay(): RelayAccountLink | undefined {
  const relay = process.env.VELOCITY_CMS_CONNECT_RELAY || DEFAULT_ACCOUNT_RELAY;
  try {
    return new RelayAccountLink({ relay });
  } catch {
    console.warn('[velocity-cms] VELOCITY_CMS_CONNECT_RELAY must be an https address, so accounts can only be connected with a key.');
    return undefined;
  }
}
