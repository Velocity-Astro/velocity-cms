import fs from 'node:fs';
import path from 'node:path';
import { AccessTokens, CmsAuth } from '@velocity-astro/cms-auth';
import { loadDatabase, loadDatabaseFile, openDatabase, type LoadReport } from '@velocity-astro/cms-db';
import { CmsError, NotFoundError, TOKEN_ROLES, type Actor, type ContentTypeDef, type Role } from '@velocity-astro/cms-core';
import { installAgentFiles } from './agent-files.js';
import { checkSite, formatCheck } from './check.js';
import { CONTENT_COMMANDS, CONTENT_USAGE, parseArgs, runContentCommand, type Parsed } from './cli-content.js';
import { connect } from './connection.js';
import { deployToCloudflare, processRunner, readConfig, contentDatabase, isPlaceholder, REMOTE_CONFIG, SECRET_FILE, writeRemoteConfig, type DataSteps } from './cloudflare.js';
import { LogMailer } from './editor.js';
import { initSite, readEnvFile, runScript } from './init.js';

export interface CliEnvironment {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly print: (line: string) => void;
  /** The folder the command is run in. Defaults to the process's own. */
  readonly dir?: string;
  /** Lines read from an agent, for `mcp`. Defaults to standard input. */
  readonly input?: AsyncIterable<string>;
  readonly fetch?: typeof fetch;
}

const USAGE = `Usage:
  velocity-cms init [<email> <name>]  Set this site up for the CMS: a secret in .env, the integration in the
                                      Astro config. With an email and a name, also create the first owner.
  velocity-cms owner <email> <name>   Create the site's first owner and print a link that signs them in.
  velocity-cms link <email>           Print a new sign-in link for someone who already has access. Add
                                      --cloudflare for the site deployed to Cloudflare.
  velocity-cms token "<what it is for>" [--role editor|author] [--publish] [--personal-data] [--days n] [--save]
                                      Make an access token for an AI agent or a script. --save writes it to
                                      .env as VELOCITY_CMS_TOKEN instead of printing it.
  velocity-cms deploy cloudflare [<email> <name>] [--name <worker>] [--url https://example.com] [--content <file>]
                                      Deploy this site to Cloudflare Workers: makes its D1 database and R2 bucket,
                                      fills in wrangler.jsonc, keeps the secret in .env.cloudflare, loads the
                                      starting content (cms/seed.db) into an empty database, builds and deploys.
                                      With an email and a name, prints a link that signs you in. Run it again to
                                      deploy a change.
  velocity-cms load <file or address> Copy a database into the site's own, which must be empty: a template's
                                      cms/seed.db, or another database by its address (postgres://…, libsql://…,
                                      file:…). The one copied from is only read. People, sign-in, what visitors
                                      sent and the site's settings are left out unless you add --move, which
                                      copies everything, to move a site from SQLite to Postgres or back.
                                      Add --cloudflare for the database deployed to Cloudflare.
  velocity-cms check [--json]         Check the site against the CMS's rules: live pages, blocks, forms, setup.
  velocity-cms agents                 Bring .agents/cms.md and the cms-* skills up to date with this version.

${CONTENT_USAGE}

Reads VELOCITY_CMS_SECRET, VELOCITY_CMS_ORIGIN (the site's address, such as https://example.com)
and VELOCITY_CMS_DATABASE_URL (a file, libsql://, d1:<binding> or postgres://) from the environment
or from a .env file in this folder; for Postgres also VELOCITY_CMS_DATABASE_SCHEMA (velocity_cms).`;

/** An address `load` reads a database from, rather than a file of this computer. */
const DATABASE_ADDRESS = /^(postgres(ql)?|libsql|https|wss?|file):/i;

/** The `velocity-cms` command. Returns the exit code. */
export async function runCli(args: readonly string[], environment: CliEnvironment): Promise<number> {
  const { print } = environment;
  const dir = environment.dir ?? process.cwd();
  const [head] = args;
  if (head === 'deploy' || head === 'load' || ((head === 'link' || head === 'owner') && args.includes('--cloudflare'))) {
    return cloudflareCommand(head, parseArgs(args.slice(1)), dir, environment);
  }
  if (head === 'token' || head === 'check' || head === 'agents' || (head !== undefined && CONTENT_COMMANDS.has(head))) {
    const parsed = parseArgs(args.slice(1));
    if (parsed.flags['help'] === true) {
      print(USAGE);
      return 0;
    }
    if (head === 'agents') {
      installAgentFiles(dir, print);
      return 0;
    }
    if (head === 'check') return check(parsed, dir, environment.env, print);
    if (head === 'token') return makeToken(parsed, dir, environment.env, print);
    return runContentCommand(head, parsed, { env: environment.env, print, dir, ...(environment.input && { input: environment.input }), ...(environment.fetch && { fetch: environment.fetch }) });
  }
  let { env } = environment;
  const [asked, email, ...nameParts] = args;
  const name = nameParts.join(' ');
  let command = asked;
  const dev = runScript(dir, 'dev');
  if (command === 'init') {
    if (email && !name) {
      print(`Give the owner's name after the address, or leave both out.\n\n${USAGE}`);
      return 1;
    }
    const done = initSite({ dir, print });
    if (done.code !== 0) return done.code;
    installAgentFiles(dir, print);
    if (!email) {
      print(`\nNext, make the first owner:\n\n  npx velocity-cms owner <email> <name>\n\nThen start the site (\`${dev}\`) and open /admin.`);
      return 0;
    }
    // What init wrote is used at once; what the environment already said still wins.
    env = { ...done.env, ...Object.fromEntries(Object.entries(env).filter(([, value]) => value)) };
    command = 'owner';
    print('');
  }
  const understood = (command === 'owner' && email && name) || (command === 'link' && email && !name);
  if (!understood || !email) {
    print(USAGE);
    return command === undefined || command === 'help' ? 0 : 1;
  }
  const secret = env.VELOCITY_CMS_SECRET;
  const origin = env.VELOCITY_CMS_ORIGIN;
  if (!secret || !origin) {
    print(`${secret ? 'VELOCITY_CMS_ORIGIN' : 'VELOCITY_CMS_SECRET'} is not set.\n\n${USAGE}`);
    return 1;
  }

  const connection = await connect({ ...(env.VELOCITY_CMS_DATABASE_URL && { url: env.VELOCITY_CMS_DATABASE_URL }), ...databaseSettings(env) });
  try {
    const auth = new CmsAuth({ db: connection.db, secret, origin, siteName: 'Velocity CMS', mailer: new LogMailer(print), access: connection.cms.access });
    // A site deployed to Cloudflare keeps its people there: the database here is only for working on it.
    const hint = deployedToCloudflare(dir) ? `\n\nThis looked in the database on this computer. For the site deployed to Cloudflare, add --cloudflare: velocity-cms ${command} ${email}${name ? ` "${name}"` : ''} --cloudflare` : '';
    if (command === 'owner') {
      const { user, link } = await auth.createFirstOwner({ email, name }).catch(async (error: unknown) => {
        if (error instanceof CmsError && error.code === 'conflict' && hint) throw new NobodyByThatEmailError(`${error.message}${hint}`);
        throw error;
      });
      print(`${user.name} <${user.email}> is the site's owner.\n\nOpen this link to sign in. It works once, for 10 minutes:\n\n${link}\n${origin.includes('localhost') ? `\nStart the site first (\`${dev}\`), so the link has somewhere to land.\n` : ''}`);
    } else {
      // Whoever holds the link is that person, so it is only ever printed here, for whoever runs the site.
      print(`Open this link to sign in as ${email}. It works once, for 10 minutes:\n\n${await signInLink(auth, email, 'the database on this computer', hint)}\n`);
    }
    return 0;
  } catch (error) {
    if (!(error instanceof CmsError)) throw error;
    print(error.message);
    return 1;
  } finally {
    await connection.close();
  }
}

/** Whoever runs the command holds the site's database, so they act as its owner. */
const COMMAND_OWNER: Actor = { kind: 'cli', id: 'velocity-cms', role: 'owner' };

/** Nobody with that address can sign in to the database the command opened. */
class NobodyByThatEmailError extends CmsError {
  readonly code = 'not_found';
}

/**
 * A sign-in link for `email`. When nobody has that address, the error says which database was
 * looked in and who can sign in there, since the person running this holds that database anyway.
 */
async function signInLink(auth: CmsAuth, email: string, where: string, hint = ''): Promise<string> {
  try {
    return await auth.createSignInLink(email);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    const people = await auth.listUsers(COMMAND_OWNER).catch(() => []);
    const listed = people.map((person) => `  ${person.email} (${person.role})`).join('\n');
    throw new NobodyByThatEmailError(
      people.length === 0
        ? `Nobody can sign in to ${where} yet, so there is no link for ${email.trim()}. Make the first owner: velocity-cms owner <email> <name>${where.includes('Cloudflare') ? ' --cloudflare' : ''}.${hint}`
        : `Nobody with the email ${email.trim()} can sign in to ${where}. These people can:\n\n${listed}\n\nAsk for a link for one of them.${hint}`,
    );
  }
}

/** Whether this folder holds a site deployed to Cloudflare, which a command reaches with --cloudflare. */
function deployedToCloudflare(dir: string): boolean {
  if (fs.existsSync(path.join(dir, SECRET_FILE))) return true;
  const config = readConfig(dir);
  return config !== null && !isPlaceholder(contentDatabase(config)?.database_id);
}

/** Where the site's database is, for the commands that open it on this computer. */
/** The database's token (libSQL) and schema (Postgres), as the site reads them. */
function databaseSettings(env: CliEnvironment['env']): { authToken?: string; schema?: string } {
  return {
    ...(env.VELOCITY_CMS_DATABASE_TOKEN && { authToken: env.VELOCITY_CMS_DATABASE_TOKEN }),
    ...(env.VELOCITY_CMS_DATABASE_SCHEMA && { schema: env.VELOCITY_CMS_DATABASE_SCHEMA }),
  };
}

function databaseUrl(dir: string, env: CliEnvironment['env']): string {
  return env.VELOCITY_CMS_DATABASE_URL ?? `file:${path.join(dir, 'cms', 'data.db')}`;
}

/** Whether a database can be opened without making it: a file that is not there is not opened. */
function databaseThere(url: string): boolean {
  const file = /^file:(?!:memory:)([^?]+)/.exec(url)?.[1];
  return file === undefined || fs.existsSync(file);
}

async function check(parsed: Parsed, dir: string, env: CliEnvironment['env'], print: (line: string) => void): Promise<number> {
  const url = databaseUrl(dir, env);
  let types: ContentTypeDef[] | undefined;
  let typesSkipped: string | undefined;
  if (!databaseThere(url)) {
    typesSkipped = 'the database has not been made yet: run the seed, or start the site once';
  } else {
    try {
      const connection = await connect({ url, ...databaseSettings(env) });
      try {
        types = await connection.cms.schema.list();
      } finally {
        await connection.close();
      }
    } catch {
      typesSkipped = 'the database could not be opened from here';
    }
  }
  const result = checkSite({ dir, env, ...(types && { types }), ...(typesSkipped && { typesSkipped }) });
  print(parsed.flags['json'] === true ? JSON.stringify(result, null, 2) : formatCheck(result));
  return result.findings.some((finding) => finding.level === 'error') ? 1 : 0;
}

const isTokenRole = (role: string): role is Role => (TOKEN_ROLES as readonly string[]).includes(role);

async function makeToken(parsed: Parsed, dir: string, env: CliEnvironment['env'], print: (line: string) => void): Promise<number> {
  const name = parsed.positional.join(' ').trim();
  const role = typeof parsed.flags['role'] === 'string' ? parsed.flags['role'] : 'editor';
  const days = typeof parsed.flags['days'] === 'string' ? Number(parsed.flags['days']) : 90;
  if (name === '') {
    print(`Say what the token is for, such as: velocity-cms token "Claude on my laptop" --save\n\n${USAGE}`);
    return 1;
  }
  if (!isTokenRole(role)) {
    print(`A token acts as ${TOKEN_ROLES.join(' or ')}.`);
    return 1;
  }
  const url = databaseUrl(dir, env);
  if (!databaseThere(url)) {
    print("The site's database has not been made yet. Run the seed, or start the site once, then make the token.");
    return 1;
  }
  const connection = await connect({ url, ...databaseSettings(env) });
  try {
    const made = await new AccessTokens(connection.db, connection.cms.access).createToken(COMMAND_OWNER, { name, role, publish: parsed.flags['publish'] === true, personalData: parsed.flags['personal-data'] === true, days });
    const what = `"${made.token.name}" acts as ${role}${made.token.publish ? ', may publish' : ''}${made.token.personalData ? ', may read personal data' : ''}, and works until ${made.token.expiresAt.slice(0, 10)}.`;
    if (parsed.flags['save'] === true) {
      saveEnvValue(dir, 'VELOCITY_CMS_TOKEN', made.secret);
      print(`Made a token: ${what}\nIt is in .env as VELOCITY_CMS_TOKEN. Take it away in the editor under Settings, Access tokens.`);
      if (!ignoresEnv(dir)) print('.gitignore does not leave out .env: add it, so the token stays out of git.');
    } else {
      print(`Made a token: ${what}\n\n${made.secret}\n\nIt is shown this once. Keep it like a password, and take it away in the editor under Settings, Access tokens.`);
    }
    return 0;
  } catch (error) {
    if (!(error instanceof CmsError)) throw error;
    print(error.message);
    return 1;
  } finally {
    await connection.close();
  }
}

/** Sets one value in the site's .env, replacing the line that holds it or adding one. */
function saveEnvValue(dir: string, name: string, value: string): void {
  const file = path.join(dir, '.env');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, 'm');
  const next = name in readEnvFile(text) && pattern.test(text) ? text.replace(pattern, line) : `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`;
  fs.writeFileSync(file, next);
}

function ignoresEnv(dir: string): boolean {
  const file = path.join(dir, '.gitignore');
  return fs.existsSync(file) && fs.readFileSync(file, 'utf8').split(/\r?\n/).some((line) => ['.env', '/.env', '.env*'].includes(line.trim()));
}

/**
 * Points this process at the D1 database deployed to Cloudflare, as `wrangler.jsonc` names it,
 * with the secret and address the deployed site has: what `load` and `link --cloudflare` act on.
 */
function onCloudflare(dir: string): { secret: string; origin: string; url: string } | string {
  const config = readConfig(dir);
  const database = config ? contentDatabase(config) : undefined;
  if (!config || !database?.database_id) return 'This site is not deployed to Cloudflare yet. Run `velocity-cms deploy cloudflare` first.';
  const secretFile = path.join(dir, SECRET_FILE);
  const secret = fs.existsSync(secretFile) ? readEnvFile(fs.readFileSync(secretFile, 'utf8'))['VELOCITY_CMS_SECRET'] : undefined;
  const origin = config.vars?.['VELOCITY_CMS_ORIGIN'];
  if (!secret || !origin) return `${secret ? 'The site\'s address (VELOCITY_CMS_ORIGIN under vars in wrangler.jsonc)' : `The deployed site's secret (${SECRET_FILE})`} is missing. Run \`velocity-cms deploy cloudflare\` again.`;
  process.env.VELOCITY_CMS_WRANGLER_CONFIG = path.relative(process.cwd(), writeRemoteConfig(dir, config)) || REMOTE_CONFIG;
  process.env.VELOCITY_CMS_SECRET = secret;
  // Only the database: uploads are not touched from here.
  delete process.env.VELOCITY_CMS_R2_BUCKET;
  return { secret, origin, url: `d1:${database.binding}` };
}

/** The steps `deploy cloudflare` takes on the deployed database, from this computer. */
function cloudflareData(dir: string, print: (line: string) => void, linkOnly = false): DataSteps {
  const open = async () => {
    const target = onCloudflare(dir);
    if (typeof target === 'string') throw new Error(target);
    return { target, connection: await connect({ url: target.url }) };
  };
  return {
    load: async (file) => {
      const { connection } = await open();
      try {
        await loadDatabaseFile(file, connection.db);
        return true;
      } catch (error) {
        if (error instanceof CmsError) return false;
        throw error;
      } finally {
        await connection.close();
      }
    },
    signIn: async ({ email, name }) => {
      const { target, connection } = await open();
      try {
        const auth = new CmsAuth({ db: connection.db, secret: target.secret, origin: target.origin, siteName: 'Velocity CMS', mailer: new LogMailer(print), access: connection.cms.access });
        const where = `the database deployed to Cloudflare (${target.origin})`;
        if (linkOnly) return await signInLink(auth, email, where);
        try {
          return (await auth.createFirstOwner({ email, name })).link;
        } catch (error) {
          // Someone can sign in already: a new link, for someone who has access.
          if (!(error instanceof CmsError)) throw error;
          return await signInLink(auth, email, where);
        }
      } finally {
        await connection.close();
      }
    },
  };
}

async function cloudflareCommand(head: string, parsed: Parsed, dir: string, environment: CliEnvironment): Promise<number> {
  const { print } = environment;
  const flag = (name: string) => (typeof parsed.flags[name] === 'string' ? (parsed.flags[name] as string) : undefined);
  try {
    if (head === 'deploy') {
      const [target, email, ...name] = parsed.positional;
      if (target !== 'cloudflare') {
        print(`Say where to deploy: velocity-cms deploy cloudflare. Cloudflare Workers is the one this command knows.\n\n${USAGE}`);
        return 1;
      }
      if (email && name.length === 0) {
        print('Give your name after your email, or leave both out.');
        return 1;
      }
      const url = flag('url');
      const worker = flag('name');
      const content = flag('content');
      if (url !== undefined && !/^https:\/\/[a-z0-9.-]+$/i.test(url.replace(/\/$/, ''))) {
        print('--url is the site\'s address, such as https://example.com.');
        return 1;
      }
      return await deployToCloudflare({
        dir,
        print,
        run: processRunner(dir),
        data: cloudflareData(dir, print),
        ...(worker !== undefined && { name: worker }),
        ...(url !== undefined && { url: url.replace(/\/$/, '') }),
        ...(content !== undefined && { content }),
        ...(email && { owner: { email, name: name.join(' ') } }),
      });
    }
    if (head === 'load') {
      const [file] = parsed.positional;
      const fromAddress = file !== undefined && DATABASE_ADDRESS.test(file);
      if (!file || (!fromAddress && !fs.existsSync(path.resolve(dir, file)))) {
        print(`Name the database to load: a file, such as cms/seed.db, or a database's address, such as postgres://… or libsql://….\n\n${USAGE}`);
        return 1;
      }
      let url = databaseUrl(dir, environment.env);
      if (parsed.flags['cloudflare'] === true) {
        const target = onCloudflare(dir);
        if (typeof target === 'string') {
          print(target);
          return 1;
        }
        url = target.url;
      }
      const connection = await connect({ url, ...databaseSettings(environment.env) });
      try {
        const told = (table: string, rows: number) => print(`${table}: ${rows}`);
        const move = parsed.flags['move'] === true;
        let report: LoadReport;
        if (fromAddress) {
          // Read as it is: the database copied from is never changed, not even brought up to date.
          const from = await openDatabase({ url: file, migrate: false, ...(environment.env.VELOCITY_CMS_LOAD_FROM_TOKEN && { authToken: environment.env.VELOCITY_CMS_LOAD_FROM_TOKEN }) });
          try {
            report = await loadDatabase({ from: from.db, into: connection.db, onTable: told, move });
          } finally {
            await from.close();
          }
        } else {
          report = await loadDatabaseFile(path.resolve(dir, file), connection.db, told, { move });
        }
        if (report.left.length > 0) {
          print(`Left out, since a starting database never brings these: ${report.left.map(({ name, rows }) => `${name} (${rows})`).join(', ')}. To move a whole site, people and settings included, load it into a new, empty database with --move.`);
        }
        print('Loaded.');
        return 0;
      } finally {
        await connection.close();
      }
    }
    // link and owner, for the site deployed to Cloudflare.
    const [email, ...name] = parsed.positional;
    if (!email || (head === 'owner' && name.length === 0)) {
      print(USAGE);
      return 1;
    }
    const link = await cloudflareData(dir, print, head === 'link').signIn({ email, name: name.join(' ') || email.split('@')[0] || email });
    print(`Open this link to sign in as ${email}. It works once, for 10 minutes:\n\n${link}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof CmsError) && !(error instanceof Error && /Cloudflare|Wrangler|D1/.test(error.message))) throw error;
    print(error.message);
    return 1;
  }
}
