import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { adapterChoice, completeConfig, deployToCloudflare, readConfig, stripJsonComments, tomlToConfig, workerName, type Ran, type RunOptions } from './cloudflare.js';

const ID = '3f2b9c1e-8a4d-4f6e-9b7a-1c2d3e4f5a6b';

/** A site in a folder of its own: a Velocity-style config, a lockfile, and what is given. */
function site(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-cloudflare-'));
  const all: Record<string, string> = {
    'package.json': JSON.stringify({ name: '@acme/oakhaven-realty', dependencies: { '@astrojs/cloudflare': '14.4.9' }, devDependencies: { wrangler: '4' } }),
    'pnpm-lock.yaml': '',
    'astro.config.mjs': "const target = await resolveDeployTarget();\nexport default { adapter: target.adapter };\n",
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  return dir;
}

/** Wrangler and the package manager, answering as they do. */
function fakeRun(answers: { whoami?: Ran; d1?: Ran; r2?: Ran; build?: Ran } = {}) {
  const calls: Array<{ command: string; args: readonly string[]; env?: RunOptions['env'] }> = [];
  const run = async (command: string, args: readonly string[], options: RunOptions = {}): Promise<Ran> => {
    calls.push({ command: path.basename(command), args, ...(options.env && { env: options.env }) });
    const [first, second] = args;
    if (first === 'whoami') return answers.whoami ?? { code: 0, out: 'You are logged in with an OAuth Token, associated with the email you@example.com.' };
    if (first === 'd1' && second === 'create') return answers.d1 ?? { code: 0, out: `✅ Successfully created DB\n{\n  "d1_databases": [{ "binding": "DB", "database_name": "oakhaven-realty", "database_id": "${ID}" }]\n}` };
    if (first === 'r2') return answers.r2 ?? { code: 0, out: 'Created bucket' };
    if (first === 'run' && second === 'build') return answers.build ?? { code: 0, out: '' };
    if (first === 'deploy') return { code: 0, out: 'Uploaded oakhaven-realty\nDeployed oakhaven-realty triggers\n  https://oakhaven-realty.acme.workers.dev\n' };
    return { code: 0, out: '' };
  };
  return { run, calls };
}

const data = () => {
  const done: string[] = [];
  return {
    done,
    steps: {
      load: async (file: string) => {
        done.push(`load ${path.basename(file)}`);
        return true;
      },
      signIn: async (owner: { email: string }) => {
        done.push(`sign in ${owner.email}`);
        return 'https://oakhaven-realty.acme.workers.dev/api/cms/auth/magic-link/verify?token=t';
      },
    },
  };
};

describe('velocity-cms deploy cloudflare', () => {
  it('makes the database and the bucket, fills in the config, and deploys twice the first time so the site knows its address', async () => {
    const dir = site({ 'cms/seed.db': 'seed' });
    const { run, calls } = fakeRun();
    const steps = data();
    const lines: string[] = [];
    const code = await deployToCloudflare({ dir, print: (line) => lines.push(line), run, data: steps.steps, owner: { email: 'you@example.com', name: 'You' }, secret: () => 's'.repeat(43) });
    expect(code).toBe(0);
    const config = readConfig(dir);
    expect(config?.name).toBe('oakhaven-realty');
    expect(config?.d1_databases).toEqual([{ database_name: 'oakhaven-realty', binding: 'DB', database_id: ID }]);
    expect(config?.r2_buckets).toEqual([{ binding: 'MEDIA', bucket_name: 'oakhaven-realty-media' }]);
    expect(config?.vars).toEqual({ VELOCITY_CMS_DATABASE_URL: 'd1:DB', VELOCITY_CMS_R2_BUCKET: 'MEDIA', VELOCITY_CMS_ORIGIN: 'https://oakhaven-realty.acme.workers.dev', SITE_URL: 'https://oakhaven-realty.acme.workers.dev' });
    expect(config?.compatibility_flags).toContain('nodejs_compat');
    // The second build is given the address, and every build is for Cloudflare, with the deployed secret.
    const builds = calls.filter((call) => call.args[1] === 'build');
    expect(builds).toHaveLength(2);
    expect(builds[0]?.env?.['DEPLOY_TARGET']).toBe('cloudflare');
    expect(builds[1]?.env?.['SITE_URL']).toBe('https://oakhaven-realty.acme.workers.dev');
    expect(builds[1]?.env?.['VELOCITY_CMS_SECRET']).toBe('s'.repeat(43));
    expect(calls.filter((call) => call.args[0] === 'deploy').every((call) => call.args.includes('--secrets-file'))).toBe(true);
    // The secret is kept here and out of git; the content and the owner come after the deploy.
    expect(fs.readFileSync(path.join(dir, '.env.cloudflare'), 'utf8')).toContain(`VELOCITY_CMS_SECRET=${'s'.repeat(43)}`);
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toContain('.env.cloudflare');
    expect(steps.done).toEqual(['load seed.db', 'sign in you@example.com']);
    expect(JSON.parse(fs.readFileSync(path.join(dir, '.wrangler/velocity-cms-remote.json'), 'utf8')).d1_databases[0]).toMatchObject({ database_id: ID, remote: true });
    expect(lines.join('\n')).toContain('magic-link/verify');
  });

  it('changes nothing it already has when run again: no new database, secret or second build', async () => {
    const dir = site();
    await deployToCloudflare({ dir, print: () => undefined, run: fakeRun().run, data: data().steps, secret: () => 'a'.repeat(43) });
    const { run, calls } = fakeRun();
    expect(await deployToCloudflare({ dir, print: () => undefined, run, data: data().steps, secret: () => 'b'.repeat(43) })).toBe(0);
    expect(calls.some((call) => call.args[0] === 'd1')).toBe(false);
    expect(calls.filter((call) => call.args[1] === 'build')).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, '.env.cloudflare'), 'utf8')).toContain('a'.repeat(43));
  });

  it('keeps what the config holds, including its comments\' settings, and replaces only a placeholder id', () => {
    const text = '// a comment with https://example.com\n{\n  "name": "starter", /* keep */\n  "d1_databases": [{ "binding": "DB", "database_name": "velocity-cms", "database_id": "00000000-0000-0000-0000-000000000000" }],\n  "r2_buckets": [{ "binding": "MEDIA", "bucket_name": "velocity-cms-media" }],\n}\n';
    const config = completeConfig(JSON.parse(stripJsonComments(text)), { name: 'starter', databaseId: ID, url: 'https://example.com' });
    expect(config.d1_databases?.[0]).toEqual({ database_name: 'velocity-cms', binding: 'DB', database_id: ID });
    expect(config.r2_buckets).toEqual([{ binding: 'MEDIA', bucket_name: 'velocity-cms-media' }]);
    expect(completeConfig(config, { name: 'starter', databaseId: '11111111-2222-4333-8444-555555555555' }).d1_databases?.[0]?.database_id).toBe(ID);
  });

  it('says what to do when the site is not built for Cloudflare, or R2 is off', async () => {
    expect(adapterChoice("import node from '@astrojs/node';")).toHaveProperty('problem');
    expect(adapterChoice("adapter: process.env.DEPLOY_TARGET === 'cloudflare' ? cloudflare() : node()")).toEqual({ env: { DEPLOY_TARGET: 'cloudflare' } });
    const lines: string[] = [];
    const code = await deployToCloudflare({ dir: site(), print: (line) => lines.push(line), run: fakeRun({ r2: { code: 1, out: 'Please enable R2 through the Cloudflare Dashboard. [code: 10042]' } }).run, data: data().steps });
    expect(code).toBe(1);
    expect(lines.join('\n')).toContain('R2 Object Storage');
  });

  it('runs a site\'s seed on the deployed database when it has no starting database', async () => {
    const dir = site({ 'package.json': JSON.stringify({ name: 'starter', scripts: { seed: 'node cms/seed.mjs' }, devDependencies: { '@astrojs/cloudflare': '14', wrangler: '4' } }) });
    const { run, calls } = fakeRun();
    const steps = data();
    expect(await deployToCloudflare({ dir, print: () => undefined, run, data: steps.steps })).toBe(0);
    const seed = calls.find((call) => call.args[1] === 'seed');
    expect(seed?.env).toMatchObject({ VELOCITY_CMS_WRANGLER_CONFIG: '.wrangler/velocity-cms-remote.json', VELOCITY_CMS_DATABASE_URL: 'd1:DB' });
    expect(steps.done).toEqual([]);
  });

  it('moves Velocity\'s wrangler.toml to wrangler.jsonc and names the Worker after the site, not "velocity"', async () => {
    const dir = site({ 'wrangler.toml': "# Cloudflare Workers configuration (opt-in)\n#\n#   DEPLOY_TARGET=cloudflare pnpm build\n\nname = \"velocity\"\ncompatibility_date = \"2026-11-01\"\n\n[assets]\ndirectory = \"./dist/client\" # the prerendered site\nnot_found_handling = \"404-page\"\n" });
    const lines: string[] = [];
    expect(await deployToCloudflare({ dir, print: (line) => lines.push(line), run: fakeRun().run, data: data().steps })).toBe(0);
    const config = readConfig(dir);
    expect(config?.name).toBe('oakhaven-realty');
    // Cloudflare's own 404 page would answer a browser before the Worker: the Worker draws it.
    expect(config).toMatchObject({ compatibility_date: '2026-11-01', assets: { directory: './dist/client' } });
    expect(config?.assets).not.toHaveProperty('not_found_handling');
    expect(fs.existsSync(path.join(dir, 'wrangler.toml'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'wrangler.toml.bak'))).toBe(true);
    expect(lines.join('\n')).toContain('Moved wrangler.toml');
  });

  it('names the Worker, the database and the bucket with --name, whatever the config says', async () => {
    const dir = site({ 'wrangler.jsonc': JSON.stringify({ name: 'velocity' }) });
    expect(await deployToCloudflare({ dir, name: 'my-homes', print: () => undefined, run: fakeRun().run, data: data().steps })).toBe(0);
    const config = readConfig(dir);
    expect(config?.name).toBe('my-homes');
    expect(config?.d1_databases?.[0]?.database_name).toBe('my-homes');
    expect(config?.r2_buckets?.[0]?.bucket_name).toBe('my-homes-media');
  });

  it('leaves a wrangler.toml it cannot read whole for a person to move', () => {
    expect(tomlToConfig('name = "a"\n[[d1_databases]]\nbinding = "DB"\n')).toBeNull();
    expect(tomlToConfig('name = "a"\nflags = ["nodejs_compat", \'x\']\n[vars]\nN = 2\nON = true\n')).toEqual({ name: 'a', flags: ['nodejs_compat', 'x'], vars: { N: 2, ON: true } });
  });

  it('names a Worker as Cloudflare takes it', () => {
    expect(workerName('@acme/Oakhaven Realty!')).toBe('oakhaven-realty');
  });
});
