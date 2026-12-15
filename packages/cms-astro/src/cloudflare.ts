import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readEnvFile } from './init.js';

/**
 * `velocity-cms deploy cloudflare`: a site on the CMS, deployed to Cloudflare Workers in one
 * command, and deployed again by the same command. Every step is done only when it is missing,
 * so a second run changes nothing but the code: the D1 database and the R2 bucket are made once,
 * the Wrangler config gains what it lacks, the secret is made once and kept on this computer
 * (`.env.cloudflare`, never in git), a starting database (a template's `cms/seed.db`) is loaded
 * only into an empty one, and the owner is made only when nobody can sign in yet.
 *
 * Everything that reaches Cloudflare goes through the site's own Wrangler, signed in as the
 * person who runs it (`wrangler login`). Nothing here holds a key.
 */

/** One program run: its exit code and, when asked for, what it printed. */
export interface Ran {
  readonly code: number;
  readonly out: string;
}

export interface RunOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Keep what it prints, as well as showing it. */
  readonly capture?: boolean;
  /** Show nothing it prints (a check whose answer is read, not shown). */
  readonly quiet?: boolean;
}

export type Runner = (command: string, args: readonly string[], options?: RunOptions) => Promise<Ran>;

/** Runs a program in the site's folder, showing what it prints and handing it the keyboard. */
export function processRunner(dir: string): Runner {
  return (command, args, options = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: dir,
        env: { ...process.env, ...options.env },
        stdio: options.capture || options.quiet ? ['inherit', 'pipe', 'pipe'] : 'inherit',
        shell: process.platform === 'win32',
      });
      let out = '';
      const keep = (to: NodeJS.WriteStream) => (chunk: Buffer) => {
        out += chunk.toString();
        if (!options.quiet) to.write(chunk);
      };
      child.stdout?.on('data', keep(process.stdout));
      child.stderr?.on('data', keep(process.stderr));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code: code ?? 1, out }));
    });
}

export interface DeployOptions {
  readonly dir: string;
  readonly print: (line: string) => void;
  readonly run: Runner;
  /** The Worker's name. Defaults to the Wrangler config's, then to the package's. */
  readonly name?: string;
  /** The site's address, such as https://example.com. Defaults to the Worker's workers.dev address. */
  readonly url?: string;
  /**
   * A database to start from, loaded only into an empty one. Defaults to `cms/seed.db` when there
   * is one; a site without one that has a `seed` script runs it on the deployed database instead.
   */
  readonly content?: string;
  /** Who becomes the owner, when nobody can sign in yet. */
  readonly owner?: { readonly email: string; readonly name: string };
  /** Loads the content and makes the owner, in this process. Given by the CLI; tests give their own. */
  readonly data: DataSteps;
  readonly secret?: () => string;
}

/** What is done to the deployed site's own D1 database, from this computer. */
export interface DataSteps {
  /** Loads `file` when the database is empty. Says whether it did. */
  load(file: string): Promise<boolean>;
  /** A sign-in link for `owner`: the first owner when nobody can sign in yet, or a new link. */
  signIn(owner: { email: string; name: string }): Promise<string>;
}

export interface WranglerConfig {
  name?: string;
  compatibility_date?: string;
  compatibility_flags?: string[];
  d1_databases?: Array<{ binding: string; database_name?: string; database_id?: string; [key: string]: unknown }>;
  r2_buckets?: Array<{ binding: string; bucket_name?: string; [key: string]: unknown }>;
  vars?: Record<string, string>;
  assets?: Record<string, unknown>;
  [key: string]: unknown;
}

export const CONFIG_FILE = 'wrangler.jsonc';
/** The secret of the deployed site, kept on this computer only. */
export const SECRET_FILE = '.env.cloudflare';
/** The same database, marked as Cloudflare's own, for the commands that reach it from this computer. */
export const REMOTE_CONFIG = '.wrangler/velocity-cms-remote.json';
const COMPATIBILITY_DATE = '2026-11-01';
const ADAPTER = '@astrojs/cloudflare@^14.4.9';
const ASTRO_CONFIGS = ['astro.config.mjs', 'astro.config.ts', 'astro.config.js', 'astro.config.mts'];

/** The text of a JSON file with comments and trailing commas, as JSON. Strings are left whole. */
export function stripJsonComments(text: string): string {
  let out = '';
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (char === '"') {
      const start = at;
      for (at += 1; at < text.length && text[at] !== '"'; at += 1) if (text[at] === '\\') at += 1;
      out += text.slice(start, at + 1);
    } else if (char === '/' && text[at + 1] === '/') {
      while (at < text.length && text[at] !== '\n') at += 1;
      out += '\n';
    } else if (char === '/' && text[at + 1] === '*') {
      at = text.indexOf('*/', at + 2);
      if (at === -1) break;
      at += 1;
    } else out += char;
  }
  return out.replace(/,(\s*[\]}])/g, '$1');
}

/** Whether a D1 database id in a Wrangler config is still one to fill in. */
export const isPlaceholder = (id: unknown): boolean => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || /^0{8}-/.test(id);

/** A name Cloudflare takes for a Worker, a database and a bucket: lower case letters, digits and dashes. */
export const workerName = (from: string): string =>
  from
    .replace(/^@[^/]+\//, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 54) || 'velocity-site';

/** The name Velocity's own Wrangler config gives every site, which is no site's own. */
const STARTER_NAME = 'velocity';

type TomlValue = string | number | boolean | TomlValue[] | { [key: string]: TomlValue };

/** One value of a line of TOML: a string, a number, true or false, or a list of them. Null for anything else. */
function tomlValue(text: string): TomlValue | null {
  const value = text.trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(value)) return JSON.parse(value) as string;
  if (/^'[^']*'$/.test(value)) return value.slice(1, -1);
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  if (value === 'true' || value === 'false') return value === 'true';
  if (value.startsWith('[') && value.endsWith(']')) {
    const inner = value.slice(1, -1).trim().replace(/,$/, '');
    if (inner === '') return [];
    const items = inner.match(/"(?:[^"\\]|\\.)*"|'[^']*'|[^,]+/g)?.map((item) => item.trim()).filter((item) => item !== '');
    const values = (items ?? []).map(tomlValue);
    return values.every((item) => item !== null) ? (values as TomlValue[]) : null;
  }
  return null;
}

/**
 * A wrangler.toml as the same settings in JSON, for the plain shape Velocity ships (keys of
 * strings, numbers, true or false and lists of them, under the top or a `[table]`). Null when it
 * holds anything else (`[[lists of tables]]`, inline tables, values over several lines), which a
 * person moves by hand.
 */
export function tomlToConfig(text: string): WranglerConfig | null {
  const config: Record<string, TomlValue> = {};
  let table: Record<string, TomlValue> = config;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').replace(/^#.*$/, '').trim();
    if (line === '') continue;
    const header = /^\[([A-Za-z0-9_.-]+)\]$/.exec(line)?.[1];
    if (header !== undefined) {
      table = config;
      for (const part of header.split('.')) {
        const next = table[part] ?? {};
        if (typeof next !== 'object' || Array.isArray(next)) return null;
        table[part] = next;
        table = next;
      }
      continue;
    }
    const [, key, text] = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line) ?? [];
    const value = key !== undefined && text !== undefined ? tomlValue(text) : null;
    if (key === undefined || value === null) return null;
    table[key] = value;
  }
  return config as WranglerConfig;
}

function withoutNotFound(assets: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...assets };
  delete rest['not_found_handling'];
  return rest;
}

/** The binding a `d1:<binding>` address names. */
const bindingOf = (url: string | undefined): string | undefined => /^d1:(\w+)$/.exec(url ?? '')?.[1];

/**
 * What the Wrangler config must hold for the CMS, with what it already holds kept: the D1
 * database the content is in and the R2 bucket uploads go in, by binding, and the settings
 * the Worker reads. Nothing that is already set is changed.
 */
export function completeConfig(config: WranglerConfig, given: { name: string; databaseId?: string; url?: string }): WranglerConfig {
  const vars = { ...config.vars };
  const d1 = bindingOf(vars['VELOCITY_CMS_DATABASE_URL']) ?? config.d1_databases?.[0]?.binding ?? 'DB';
  const r2 = vars['VELOCITY_CMS_R2_BUCKET'] ?? config.r2_buckets?.[0]?.binding ?? 'MEDIA';
  const databases = [...(config.d1_databases ?? [])];
  const at = databases.findIndex((database) => database.binding === d1);
  const database = { database_name: given.name, ...databases[at], binding: d1 };
  if (given.databaseId !== undefined && isPlaceholder(database.database_id)) database.database_id = given.databaseId;
  if (at === -1) databases.push(database);
  else databases[at] = database;
  const buckets = [...(config.r2_buckets ?? [])];
  if (!buckets.some((bucket) => bucket.binding === r2)) buckets.push({ binding: r2, bucket_name: `${given.name}-media` });
  vars['VELOCITY_CMS_DATABASE_URL'] ??= `d1:${d1}`;
  vars['VELOCITY_CMS_R2_BUCKET'] ??= r2;
  if (given.url !== undefined) {
    vars['VELOCITY_CMS_ORIGIN'] = given.url;
    // A Velocity site builds its links from SITE_URL.
    vars['SITE_URL'] = given.url;
  }
  const flags = config.compatibility_flags ?? [];
  // With a 404 page of its own, Cloudflare answers a browser's visit to any address with no file
  // itself, before the Worker: the sign-in link and every page drawn on demand would be "not found".
  // The Worker draws the site's 404 page itself.
  const assets = config.assets === undefined ? undefined : withoutNotFound(config.assets);
  return {
    ...config,
    ...(assets !== undefined && { assets }),
    name: given.name,
    compatibility_date: config.compatibility_date ?? COMPATIBILITY_DATE,
    compatibility_flags: flags.includes('nodejs_compat') ? flags : [...flags, 'nodejs_compat'],
    d1_databases: databases,
    r2_buckets: buckets,
    vars,
  };
}

/** The D1 database the content is in, as the config names it. */
export function contentDatabase(config: WranglerConfig): { binding: string; database_name?: string; database_id?: string } | undefined {
  const binding = bindingOf(config.vars?.['VELOCITY_CMS_DATABASE_URL']) ?? 'DB';
  return config.d1_databases?.find((database) => database.binding === binding);
}

/** How the site's Astro config picks the Cloudflare adapter, or why it cannot be built for Workers. */
export function adapterChoice(astroConfig: string): { env: Record<string, string> } | { problem: string } {
  // Velocity, and a site that does as Velocity does: DEPLOY_TARGET=cloudflare chooses the adapter.
  if (/DEPLOY_TARGET|resolveDeployTarget/.test(astroConfig)) return { env: { DEPLOY_TARGET: 'cloudflare' } };
  if (astroConfig.includes('@astrojs/cloudflare')) return { env: {} };
  return { problem: 'This site\'s Astro config does not use the Cloudflare adapter. Run `npx astro add cloudflare`, then run this command again.' };
}

/** The site's package manager, from the lockfile it left. */
function packageManager(dir: string): { name: string; add: (dev: boolean, pkg: string) => string[]; run: (script: string) => string[] } {
  const has = (file: string) => fs.existsSync(path.join(dir, file));
  if (has('pnpm-lock.yaml')) return { name: 'pnpm', add: (dev, pkg) => ['add', ...(dev ? ['-D'] : []), pkg], run: (script) => ['run', script] };
  if (has('yarn.lock')) return { name: 'yarn', add: (dev, pkg) => ['add', ...(dev ? ['-D'] : []), pkg], run: (script) => ['run', script] };
  if (has('bun.lock') || has('bun.lockb')) return { name: 'bun', add: (dev, pkg) => ['add', ...(dev ? ['-d'] : []), pkg], run: (script) => ['run', script] };
  return { name: 'npm', add: (dev, pkg) => ['install', ...(dev ? ['--save-dev'] : []), pkg], run: (script) => ['run', script] };
}

/** Adds lines to .gitignore that it does not have yet. */
function keepOutOfGit(dir: string, entries: readonly string[]): void {
  const file = path.join(dir, '.gitignore');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const bare = (line: string) => line.trim().replace(/^\/|\/$/g, '');
  const lines = text.split(/\r?\n/).map(bare);
  const missing = entries.filter((entry) => !lines.includes(bare(entry)));
  if (missing.length > 0) fs.writeFileSync(file, `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${missing.join('\n')}\n`);
}

export function readConfig(dir: string): WranglerConfig | null {
  const file = path.join(dir, CONFIG_FILE);
  const json = path.join(dir, 'wrangler.json');
  const found = fs.existsSync(file) ? file : fs.existsSync(json) ? json : null;
  return found ? (JSON.parse(stripJsonComments(fs.readFileSync(found, 'utf8'))) as WranglerConfig) : null;
}

function writeConfig(dir: string, config: WranglerConfig): void {
  const json = path.join(dir, 'wrangler.json');
  const file = fs.existsSync(json) && !fs.existsSync(path.join(dir, CONFIG_FILE)) ? json : path.join(dir, CONFIG_FILE);
  fs.writeFileSync(file, `${file.endsWith('.jsonc') ? '// The Worker, its D1 database and R2 bucket, and its settings. `velocity-cms deploy cloudflare` keeps it.\n' : ''}${JSON.stringify(config, null, 2)}\n`);
}

/** Writes the config `velocity-cms` commands reach the deployed database with, from this computer. */
export function writeRemoteConfig(dir: string, config: WranglerConfig): string {
  const database = contentDatabase(config);
  const file = path.join(dir, REMOTE_CONFIG);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ name: config.name, compatibility_date: config.compatibility_date, compatibility_flags: config.compatibility_flags, d1_databases: database ? [{ ...database, remote: true }] : [] }, null, 2)}\n`);
  return file;
}

/** The secret of the deployed site: the one kept on this computer, or a new one, kept. */
function deployedSecret(dir: string, make: () => string): { value: string; made: boolean } {
  const file = path.join(dir, SECRET_FILE);
  const kept = fs.existsSync(file) ? readEnvFile(fs.readFileSync(file, 'utf8'))['VELOCITY_CMS_SECRET'] : undefined;
  if (kept !== undefined && kept.length >= 32) return { value: kept, made: false };
  const value = make();
  fs.writeFileSync(file, `# The secret of the site deployed to Cloudflare. Never commit it, and keep a copy: sessions and preview links are signed with it.\nVELOCITY_CMS_SECRET=${value}\n`);
  return { value, made: true };
}

const WORKERS_DEV = /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev/i;
const DATABASE_ID = /"?database_id"?\s*[:=]\s*"([0-9a-f-]{36})"/i;

/** Deploys the site in `dir` to Cloudflare Workers. Returns the exit code. */
export async function deployToCloudflare(options: DeployOptions): Promise<number> {
  const { dir, print, run } = options;
  const at = (file: string) => path.join(dir, file);
  const fail = (message: string) => {
    print(`\n${message}`);
    return 1;
  };

  // 1. A site, built for Workers.
  const astroConfigFile = ASTRO_CONFIGS.find((file) => fs.existsSync(at(file)));
  if (!astroConfigFile || !fs.existsSync(at('package.json'))) return fail('There is no Astro site here. Run this in the site\'s own folder, where astro.config.mjs and package.json are.');
  if (fs.existsSync(at('wrangler.toml')) && !fs.existsSync(at(CONFIG_FILE))) {
    const converted = tomlToConfig(fs.readFileSync(at('wrangler.toml'), 'utf8'));
    if (converted === null) return fail('This site\'s Wrangler config is wrangler.toml, and it holds more than this command can move by itself. Move it to wrangler.jsonc (the same settings, as JSON), then run this again.');
    fs.writeFileSync(at(CONFIG_FILE), `${JSON.stringify(converted, null, 2)}\n`);
    fs.renameSync(at('wrangler.toml'), at('wrangler.toml.bak'));
    print('Moved wrangler.toml to wrangler.jsonc, with the same settings (the old file is kept as wrangler.toml.bak).');
  }
  const choice = adapterChoice(fs.readFileSync(at(astroConfigFile), 'utf8'));
  if ('problem' in choice) return fail(choice.problem);
  const manifest = JSON.parse(fs.readFileSync(at('package.json'), 'utf8')) as { name?: string; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const installed = { ...manifest.dependencies, ...manifest.devDependencies };
  const pm = packageManager(dir);
  for (const [pkg, dev] of [[ADAPTER, false], ['wrangler', true]] as const) {
    const bare = pkg.replace(/@[^@/]*$/, '');
    if (installed[bare] !== undefined) continue;
    print(`Installing ${bare}…`);
    if ((await run(pm.name, pm.add(dev, pkg))).code !== 0) return fail(`${bare} could not be installed. Install it yourself (\`${pm.name} ${pm.add(dev, pkg).join(' ')}\`), then run this again.`);
  }
  const wrangler = path.join(dir, 'node_modules', '.bin', process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler');

  // 2. Signed in to Cloudflare, as whoever runs this.
  const who = await run(wrangler, ['whoami'], { quiet: true });
  if (who.code !== 0 || /not authenticated|You are not logged in/i.test(who.out)) {
    print('Sign in to Cloudflare in the browser window that opens.');
    if ((await run(wrangler, ['login'])).code !== 0) return fail('You are not signed in to Cloudflare. Run `npx wrangler login`, then run this again.');
  }

  // 3. The database and the bucket, made once, and the config that binds them.
  const existing = readConfig(dir) ?? {};
  // Velocity's own config names every site "velocity": two sites on one account would replace each other.
  const ownName = existing.name === STARTER_NAME ? undefined : existing.name;
  const name = workerName(options.name ?? ownName ?? manifest.name ?? path.basename(dir));
  let config = completeConfig(existing, { name, ...(options.url !== undefined && { url: options.url }) });
  const database = contentDatabase(config);
  if (database && isPlaceholder(database.database_id)) {
    const databaseName = database.database_name ?? name;
    print(`Making the D1 database ${databaseName}…`);
    const made = await run(wrangler, ['d1', 'create', databaseName], { capture: true });
    let id = DATABASE_ID.exec(made.out)?.[1];
    if (made.code !== 0 && /already exists/i.test(made.out)) {
      const listed = await run(wrangler, ['d1', 'info', databaseName, '--json'], { quiet: true });
      id = /"uuid"\s*:\s*"([0-9a-f-]{36})"/i.exec(listed.out)?.[1];
    }
    if (id === undefined) return fail(`The D1 database ${databaseName} could not be made. Wrangler said why, above.`);
    config = completeConfig(config, { name, databaseId: id });
  }
  for (const bucket of config.r2_buckets ?? []) {
    if (bucket.binding !== config.vars?.['VELOCITY_CMS_R2_BUCKET'] || bucket.bucket_name === undefined) continue;
    const made = await run(wrangler, ['r2', 'bucket', 'create', bucket.bucket_name], { capture: true });
    if (made.code !== 0 && !/already exists|already own/i.test(made.out)) {
      return fail(/enable R2|R2 is not enabled|10042/i.test(made.out)
        ? 'R2 is not turned on for this Cloudflare account. In the Cloudflare dashboard, open R2 Object Storage and turn it on (the free tier is enough), then run this again.'
        : `The R2 bucket ${bucket.bucket_name} could not be made. Wrangler said why, above.`);
    }
  }
  writeConfig(dir, config);
  keepOutOfGit(dir, [SECRET_FILE, '.wrangler/', '.dev.vars']);
  const secret = deployedSecret(dir, options.secret ?? (() => randomBytes(32).toString('base64url')));
  print(secret.made ? `${SECRET_FILE}: the site's secret, made now. Keep a copy somewhere safe; it is not in git.` : `${SECRET_FILE}: the site's secret, as before.`);

  // 4. Built for Workers and deployed, with the secret.
  const build = async (): Promise<boolean> => {
    const vars = config.vars ?? {};
    print('\nBuilding for Cloudflare Workers…');
    // Everything the CMS reads is given, so nothing of this computer's own .env reaches the build.
    const env = { ...choice.env, ...vars, VELOCITY_CMS_SECRET: secret.value, VELOCITY_CMS_ORIGIN: vars['VELOCITY_CMS_ORIGIN'] ?? 'https://example.workers.dev' };
    return (await run(pm.name, pm.run('build'), { env })).code === 0;
  };
  const deploy = async (): Promise<string | undefined> => {
    print('\nDeploying…');
    const deployed = await run(wrangler, ['deploy', '--secrets-file', SECRET_FILE], { capture: true });
    return deployed.code === 0 ? (WORKERS_DEV.exec(deployed.out)?.[0] ?? '') : undefined;
  };
  if (!(await build())) return fail('The site could not be built. The build said why, above.');
  let address = await deploy();
  if (address === undefined) return fail('The Worker could not be deployed. Wrangler said why, above.');
  // The first time, the site learns its own address from the deploy, and is built again with it.
  if (config.vars?.['VELOCITY_CMS_ORIGIN'] === undefined) {
    if (address === '') return fail('The Worker is deployed, but its address could not be read. Run this again with --url https://<its address>.');
    config = completeConfig(config, { name, url: address });
    writeConfig(dir, config);
    if (!(await build())) return fail('The site could not be built with its address. The build said why, above.');
    address = await deploy();
    if (address === undefined) return fail('The Worker could not be deployed again with its address. Wrangler said why, above.');
  }
  const origin = config.vars?.['VELOCITY_CMS_ORIGIN'] ?? address;

  // 5. The starting content, into an empty database only, and the owner.
  const remote = writeRemoteConfig(dir, config);
  const content = options.content ?? (fs.existsSync(at('cms/seed.db')) ? 'cms/seed.db' : undefined);
  if (content !== undefined) {
    print(`\nLoading ${content} into the D1 database…`);
    print((await options.data.load(at(content))) ? 'Loaded.' : 'The database already holds content, so it was left as it is.');
  } else if (manifest.scripts?.['seed'] !== undefined) {
    // A site that describes its content in code (the starter) tells the deployed database about it.
    print('\nRunning the site\'s seed on the D1 database…');
    const vars = config.vars ?? {};
    const env = { VELOCITY_CMS_WRANGLER_CONFIG: path.relative(dir, remote), VELOCITY_CMS_DATABASE_URL: vars['VELOCITY_CMS_DATABASE_URL'], VELOCITY_CMS_SECRET: secret.value, VELOCITY_CMS_ORIGIN: origin };
    if ((await run(pm.name, pm.run('seed'), { env })).code !== 0) return fail('The seed could not be run on the D1 database. It said why, above. The site is deployed; run this again once it is fixed.');
  }
  print(`\nThe site is live at ${origin}`);
  if (options.owner) {
    const link = await options.data.signIn(options.owner);
    print(`\nOpen this link to sign in to the editor as ${options.owner.email}. It works once, for 10 minutes:\n\n${link}\n`);
  } else {
    print('\nNobody was made an owner. To make yourself the first owner and get a link that signs you in, run: velocity-cms owner you@example.com "Your Name" --cloudflare. Once someone can sign in, a new link is: velocity-cms link you@example.com --cloudflare.');
  }
  print(`To deploy a change, run this command again. To put the site on your own domain, add it to the Worker in the Cloudflare dashboard (Settings, Domains & Routes), then run this again with --url https://your-domain.`);
  return 0;
}
