import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Actor } from '@velocity-astro/cms-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './cli.js';
import { connect, type Connection } from './connection.js';
import { EditorHost, LogMailer } from './editor.js';
import { editorOrigin, EditorNotSetUpError, pagesOrigin } from './site-editor.js';
import { allPlugins, registerSitePlugins } from './site-plugins.js';

const ORIGIN = 'https://site.test';
const SECRET = 'a-test-secret-that-is-long-enough-0123456789';
const installer: Actor = { kind: 'cli', id: 'installer', role: 'owner' };

let directory: string;
let connection: Connection;
let host: EditorHost;
let log: string[];

const get = (address: string, init: RequestInit = {}) => new Request(`${ORIGIN}${address}`, init);
const json = (address: string, cookie: string, body: unknown, method = 'POST') =>
  get(address, { method, headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Creates the first owner and opens their link as a browser would. Returns the session cookie. */
async function signIn(): Promise<string> {
  const { link } = await host.auth.createFirstOwner({ email: 'dana@example.com', name: 'Dana' });
  const response = await host.signIn(new Request(link, { redirect: 'manual' }));
  expect(response.headers.get('location')).toBe(`${ORIGIN}/admin`);
  return response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
}

beforeEach(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'velocity-cms-editor-'));
  fs.mkdirSync(path.join(directory, 'assets'));
  fs.writeFileSync(path.join(directory, 'index.html'), '<html><head><!--velocity-cms--><script type="module" src="./assets/index-abc.js"></script></head></html>');
  fs.writeFileSync(path.join(directory, 'assets/index-abc.js'), 'console.log("editor")');
  fs.writeFileSync(path.join(directory, 'notes.txt'), 'not for visitors');
  connection = await connect({ url: ':memory:' });
  log = [];
  host = new EditorHost({
    connection,
    secret: SECRET,
    origin: ORIGIN,
    siteName: 'Lakeshore </script> Realty',
    mailer: new LogMailer((line) => log.push(line)),
    editorDirectory: directory,
  });
});
afterEach(() => {
  connection.close();
  fs.rmSync(directory, { recursive: true });
});

describe('the plugins that come with the CMS', () => {
  it('are on every site, switched off, after the site\'s own, which win a name', () => {
    expect(allPlugins().map((plugin) => (plugin as { name: string }).name)).toEqual(['seo', 'analytics', 'sales', 'redirects', 'webhooks', 'mailchimp', 'slack', 'hubspot', 'payments']);
    const own = { name: 'seo', apiVersion: 1, label: { en: 'Our SEO' }, setup: () => undefined };
    registerSitePlugins([{ name: 'publish-log' }, own]);
    expect(allPlugins().map((plugin) => (plugin as { name: string }).name)).toEqual(['publish-log', 'seo', 'analytics', 'sales', 'redirects', 'webhooks', 'mailchimp', 'slack', 'hubspot', 'payments']);
    expect(allPlugins()[1]).toBe(own);
    registerSitePlugins([]);
    expect(allPlugins()[0]).toMatchObject({ name: 'seo', enabledByDefault: false });
  });

  it('start on where the site names them, and only those', () => {
    registerSitePlugins([], ['seo']);
    expect(allPlugins()[0]).toMatchObject({ name: 'seo', enabledByDefault: true });
    expect(allPlugins()[1]).toMatchObject({ name: 'analytics', enabledByDefault: false });
    registerSitePlugins([]);
    expect(allPlugins()[0]).toMatchObject({ name: 'seo', enabledByDefault: false });
  });
});

describe('a plugin\'s editor file', () => {
  const plugin = { name: 'publish-log', apiVersion: 1, label: { en: 'Publish log' }, editor: 'export default () => {};', setup: () => undefined };

  it('is served beside the editor while the plugin is on, as a script and never kept', async () => {
    await connection.cms.plugins.load([plugin]);
    const file = await host.admin(get('/admin/plugins/publish-log.js'));
    expect(await file.text()).toBe('export default () => {};');
    expect(file.headers.get('content-type')).toContain('text/javascript');
    expect(file.headers.get('cache-control')).toBe('no-store');
    expect((await host.admin(get('/admin/plugins/publish-log.js', { method: 'POST' }))).status).toBe(405);

    await connection.cms.plugins.setEnabled(installer, 'publish-log', false);
    expect((await host.admin(get('/admin/plugins/publish-log.js'))).status).toBe(404);
  });

  it('is never the editor\'s page: a plugin nobody installed has nothing there', async () => {
    const missing = await host.admin(get('/admin/plugins/nothing.js'));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe('');
    // The Plugins screen keeps its own address.
    expect((await host.admin(get('/admin/plugins'))).headers.get('content-type')).toContain('text/html');
  });
});

describe('the editor\'s page', () => {
  it('is served at every address under /admin, with the site\'s settings and nothing cacheable', async () => {
    for (const address of ['/admin', '/admin/', '/admin/content/listings/e1', '/admin/notes.txt']) {
      const response = await host.admin(get(address));
      const page = await response.text();
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
      expect(response.headers.get('x-frame-options')).toBe('DENY');
      expect(page).toContain('<base href="/admin/" />');
      expect(page).toContain('"apiPath":"/api/cms","authPath":"/api/cms/auth"');
      // The site's name cannot end the settings block and start a script of its own.
      expect(page).not.toContain('</script> Realty');
    }
  });

  it('serves the files it was built with, to be kept, and nothing else', async () => {
    const file = await host.admin(get('/admin/assets/index-abc.js'));
    expect(await file.text()).toBe('console.log("editor")');
    expect(file.headers.get('content-type')).toContain('text/javascript');
    expect(file.headers.get('cache-control')).toContain('immutable');
    expect((await host.admin(get('/admin/assets/missing.js'))).status).toBe(404);
    expect((await host.admin(get('/admin/assets/../../package.json'))).headers.get('content-type')).not.toContain('json');
    expect((await host.admin(get('/admin', { method: 'POST' }))).status).toBe(405);
  });

  it('says how to build the editor when it has not been built', () => {
    expect(() => new EditorHost({ connection, secret: SECRET, origin: ORIGIN, siteName: 'x', mailer: new LogMailer(), editorDirectory: path.join(directory, 'nowhere') })).toThrow(/build:app/);
  });
});

describe('signing in and publishing', () => {
  it('refuses the API until someone signs in, then answers as that person', async () => {
    expect((await host.api(get('/api/cms/content-types'))).status).toBe(401);
    const cookie = await signIn();
    const session = (await (await host.api(get('/api/cms/session', { headers: { cookie } }))).json()) as { user: { email: string } };
    expect(session.user.email).toBe('dana@example.com');
  });

  it('remembers the pages a publish changed, at their old and new addresses, once', async () => {
    const type = await connection.cms.schema.create(installer, {
      key: 'listings',
      kind: 'collection',
      label: { en: 'Listings' },
      urlPattern: '/listings/[slug]',
      fields: [{ key: 'title', type: 'text', label: { en: 'Title' }, required: true }],
    });
    const title = type.fields[0]?.id ?? '';
    host.takePublished();
    const cookie = await signIn();

    const created = await host.api(json('/api/cms/entries', cookie, { type: 'listings', slug: 'lakeshore', data: { [title]: 'Lakeshore Drive' } }));
    expect(created.status).toBe(201);
    const entry = (await created.json()) as { id: string; revision: number };
    expect(host.takePublished()).toBeNull();

    await host.api(json(`/api/cms/entries/${entry.id}/publish`, cookie, { expectedRevision: entry.revision }));
    expect(host.takePublished()).toEqual(['/listings/lakeshore/']);
    expect(host.takePublished()).toBeNull();

    const moved = await host.api(json(`/api/cms/entries/${entry.id}`, cookie, { slug: 'lakeshore-drive', data: { [title]: 'Lakeshore Drive' }, expectedRevision: entry.revision + 1 }, 'PATCH'));
    expect(moved.status).toBe(200);
    const saved = (await moved.json()) as { revision: number };
    await host.api(json(`/api/cms/entries/${entry.id}/publish`, cookie, { expectedRevision: saved.revision }));
    expect(host.takePublished()?.sort()).toEqual(['/listings/lakeshore-drive/', '/listings/lakeshore/']);

    await host.api(json(`/api/cms/entries/${entry.id}/unpublish`, cookie, {}));
    expect(host.takePublished()).toEqual(['/listings/lakeshore-drive/']);
  });

  it('publishes an entry whose time has come, looking at most every half minute', async () => {
    const type = await connection.cms.schema.create(installer, {
      key: 'listings',
      kind: 'collection',
      label: { en: 'Listings' },
      urlPattern: '/listings/[slug]',
      fields: [{ key: 'title', type: 'text', label: { en: 'Title' } }],
    });
    host.takePublished();
    const entry = await connection.cms.content.create(installer, { typeId: type.id, locale: 'en', slug: 'lakeshore', data: {} });
    const soon = new Date(Date.now() + 40).toISOString();
    await connection.cms.content.schedule(installer, entry.id, { at: soon, expectedRevision: 1 });
    await host.publishDue();
    expect(host.takePublished()).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 60));
    // Looked a moment ago, so not again yet, unless a scheduled job asks.
    await host.publishDue();
    expect(host.takePublished()).toBeNull();
    await host.publishDue({ now: true });
    expect(host.takePublished()).toEqual(['/listings/lakeshore/']);
    expect((await connection.cms.content.get(installer, entry.id)).status).toBe('published');
  });

  it('takes the pages of an archived type off the site, and puts them back when it is restored', async () => {
    const type = await connection.cms.schema.create(installer, {
      key: 'listings',
      kind: 'collection',
      label: { en: 'Listings' },
      urlPattern: '/listings/[slug]',
      fields: [{ key: 'title', type: 'text', label: { en: 'Title' } }],
    });
    const cookie = await signIn();
    const created = await host.api(json('/api/cms/entries', cookie, { type: 'listings', slug: 'lakeshore', data: {} }));
    const entry = (await created.json()) as { id: string; revision: number };
    await host.api(json('/api/cms/entries', cookie, { type: 'listings', slug: 'a-draft', data: {} }));
    await host.api(json(`/api/cms/entries/${entry.id}/publish`, cookie, { expectedRevision: entry.revision }));
    host.takePublished();

    expect((await host.api(json(`/api/cms/content-types/${type.id}`, cookie, {}, 'DELETE'))).status).toBe(200);
    // Only pages visitors could see are read again: the draft never had one.
    expect(host.takePublished()).toEqual(['/listings/lakeshore/']);
    expect((await host.api(json(`/api/cms/content-types/${type.id}/restore`, cookie, {}))).status).toBe(200);
    expect(host.takePublished()).toEqual(['/listings/lakeshore/']);
  });

  it('clears kept pages when the settings of a type change, such as switching likes on', async () => {
    const type = await connection.cms.schema.create(installer, {
      key: 'listings',
      kind: 'collection',
      label: { en: 'Listings' },
      urlPattern: '/listings/[slug]',
      fields: [{ key: 'title', type: 'text', label: { en: 'Title' } }],
    });
    host.takePublished();
    const cookie = await signIn();
    expect((await host.api(json(`/api/cms/content-types/${type.id}`, cookie, { likes: { showCount: true } }, 'PATCH'))).status).toBe(200);
    expect(host.takePublished()).toEqual([]);
    expect(host.takePublished()).toBeNull();
  });

  it('prints a sign-in link to the log when the site has no mailer', async () => {
    await signIn();
    await host.signIn(json('/api/cms/auth/sign-in/magic-link', '', { email: 'dana@example.com', callbackURL: '/admin' }));
    expect(log).toHaveLength(1);
    expect(log[0]).toContain(`${ORIGIN}/api/cms/auth/magic-link/verify`);
  });

  it('reports a publish even when the type has no address pattern, so the page cache is still cleared', async () => {
    const type = await connection.cms.schema.create(installer, {
      key: 'reviews',
      kind: 'collection',
      label: { en: 'Reviews' },
      fields: [{ key: 'quote', type: 'text', label: { en: 'Quote' } }],
    });
    const cookie = await signIn();
    const created = await host.api(json('/api/cms/entries', cookie, { type: 'reviews', slug: 'first', data: { [type.fields[0]?.id ?? '']: 'Lovely' } }));
    const entry = (await created.json()) as { id: string; revision: number };
    await host.api(json(`/api/cms/entries/${entry.id}/publish`, cookie, { expectedRevision: entry.revision }));
    expect(host.takePublished()).toEqual([]);
  });

  it('reports a change to a form, so a kept page that draws it is cleared', async () => {
    const form = await connection.cms.forms.create(installer, { key: 'contact', label: { en: 'Contact' }, fields: [{ key: 'email', type: 'email', label: { en: 'Email' } }] });
    expect(host.takePublished()).toEqual([]);
    expect(host.takePublished()).toBeNull();
    await connection.cms.forms.update(installer, form.id, { open: false, expectedRevision: form.revision });
    expect(host.takePublished()).toEqual([]);
    await connection.cms.forms.trash(installer, form.id);
    expect(host.takePublished()).toEqual([]);
  });
});

describe('the address links are made for', () => {
  const request = new Request('https://attacker.test/api/cms/auth/sign-in/magic-link');

  it('is the configured site on a deployed site, whatever host the request names', () => {
    expect(editorOrigin(request, { site: 'https://lakeshore.example/blog/', dev: false })).toBe('https://lakeshore.example');
  });

  it('is the address being used while developing', () => {
    expect(editorOrigin(new Request('http://localhost:4321/admin'), { site: 'https://lakeshore.example', dev: true })).toBe('http://localhost:4321');
  });

  it('is refused, with what to set, when a deployed site has no address', () => {
    expect(() => editorOrigin(request, { site: undefined, dev: false })).toThrow(EditorNotSetUpError);
  });
});

describe('the address the site reads its own pages from', () => {
  const deployed = { site: 'https://lakeshore.example', dev: false };
  beforeEach(() => {
    for (const name of ['VELOCITY_CMS_ORIGIN', 'VERCEL_URL', 'VERCEL_BRANCH_URL', 'VERCEL_PROJECT_PRODUCTION_URL', 'URL', 'DEPLOY_PRIME_URL', 'DEPLOY_URL']) vi.stubEnv(name, '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('is the request\'s own when the site is known by it', () => {
    expect(pagesOrigin(new Request('https://lakeshore.example/og/index.png'), deployed)).toBe('https://lakeshore.example');
    expect(pagesOrigin(new Request('http://localhost:4321/og/index.png'), { site: undefined, dev: true })).toBe('http://localhost:4321');
    vi.stubEnv('VERCEL_URL', 'lakeshore-git-new-home.vercel.app');
    expect(pagesOrigin(new Request('https://lakeshore-git-new-home.vercel.app/x'), deployed)).toBe('https://lakeshore-git-new-home.vercel.app');
  });

  it('is the configured site when a request names a host the site is not known by', () => {
    expect(pagesOrigin(new Request('https://attacker.test/og/index.png'), deployed)).toBe('https://lakeshore.example');
    expect(pagesOrigin(new Request('http://169.254.169.254/og/index.png'), deployed)).toBe('https://lakeshore.example');
  });

  it('is unknown on a deployed site with no address, so nothing is read', () => {
    expect(pagesOrigin(new Request('https://attacker.test/x'), { site: undefined, dev: false })).toBeNull();
  });
});

describe('the velocity-cms command', () => {
  const env = { VELOCITY_CMS_SECRET: SECRET, VELOCITY_CMS_ORIGIN: ORIGIN, VELOCITY_CMS_DATABASE_URL: ':memory:' };
  const run = async (args: string[], environment: Record<string, string> = env) => {
    const lines: string[] = [];
    return { code: await runCli(args, { env: environment, print: (line) => lines.push(line) }), output: lines.join('\n') };
  };

  it('creates the first owner and prints a link that signs them in', async () => {
    const { code, output } = await run(['owner', 'dana@example.com', 'Dana', 'Whitfield']);
    expect(code).toBe(0);
    expect(output).toContain('Dana Whitfield <dana@example.com>');
    expect(output).toContain(`${ORIGIN}/api/cms/auth/magic-link/verify?token=`);
  });

  it('refuses to print a link for someone who has no access', async () => {
    const { code, output } = await run(['link', 'stranger@example.com']);
    expect(code).toBe(1);
    expect(output).not.toContain('token=');
  });

  it('says who can sign in when nobody has the address, and points a deployed site to --cloudflare', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'velocity-cms-link-'));
    const local = { ...env, VELOCITY_CMS_DATABASE_URL: `file:${path.join(dir, 'data.db')}` };
    const runIn = async (args: string[]) => {
      const lines: string[] = [];
      return { code: await runCli(args, { env: local, dir, print: (line) => lines.push(line) }), output: lines.join('\n') };
    };
    try {
      const empty = await runIn(['link', 'hayden@example.com']);
      expect(empty.code).toBe(1);
      expect(empty.output).toContain('Nobody can sign in to the database on this computer yet');
      expect((await runIn(['owner', 'dana@example.com', 'Dana'])).code).toBe(0);
      const other = await runIn(['link', 'hayden@example.com']);
      expect(other.code).toBe(1);
      expect(other.output).toContain('dana@example.com (owner)');
      expect(other.output).not.toContain('token=');
      expect(other.output).not.toContain('--cloudflare');
      // Once the folder holds a site deployed to Cloudflare, the command says where its people are.
      fs.writeFileSync(path.join(dir, '.env.cloudflare'), 'VELOCITY_CMS_SECRET=x\n');
      expect((await runIn(['link', 'hayden@example.com'])).output).toContain('velocity-cms link hayden@example.com --cloudflare');
      const owner = await runIn(['owner', 'hayden@example.com', 'Hayden']);
      expect(owner.code).toBe(1);
      expect(owner.output).toContain('velocity-cms owner hayden@example.com "Hayden" --cloudflare');
      expect((await runIn(['link', 'DANA@example.com'])).output).toContain('token=');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('takes --cloudflare before the address too, as the sign-in screen writes it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'velocity-cms-flag-'));
    try {
      const lines: string[] = [];
      const code = await runCli(['link', '--cloudflare', 'hayden@example.com'], { env, dir, print: (line) => lines.push(line) });
      expect(code).toBe(1);
      expect(lines.join('\n')).toContain('not deployed to Cloudflare yet');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('says what is missing instead of guessing', async () => {
    expect((await run(['owner', 'dana@example.com'])).code).toBe(1);
    expect((await run(['owner', 'not-an-address', 'Dana'])).output).toContain('email address');
    const { code, output } = await run(['owner', 'dana@example.com', 'Dana'], { VELOCITY_CMS_SECRET: SECRET });
    expect(code).toBe(1);
    expect(output).toContain('VELOCITY_CMS_ORIGIN is not set');
  });
});

describe('setting a new site up', () => {
  const pageConfig = async () => {
    const page = await (await host.admin(get('/admin'))).text();
    return JSON.parse(/id="velocity-cms-config">(.*?)<\/script>/s.exec(page)?.[1] ?? '{}') as Record<string, unknown>;
  };
  const make = (options: Partial<ConstructorParameters<typeof EditorHost>[0]>) =>
    new EditorHost({ connection, secret: SECRET, origin: ORIGIN, siteName: 'Lakeshore', mailer: new LogMailer((line) => log.push(line)), editorDirectory: directory, ...options });

  it('opens on the setup screen until someone can sign in, and never again after', async () => {
    host = make({ setupCode: 'plum-harbor-1937-lantern', setupWithSecret: true });
    expect(await pageConfig()).toMatchObject({ needsOwner: true, setupKeys: ['code', 'secret'] });
    const response = await host.signIn(json('/api/cms/auth/setup', '', { code: 'plum-harbor-1937-lantern', name: 'Dana', email: 'dana@example.com' }));
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie().map((set) => set.split(';')[0]).join('; ');
    expect(await (await host.api(get('/api/cms/session', { headers: { cookie } }))).json()).toMatchObject({ user: { email: 'dana@example.com', role: 'owner' } });
    expect(await pageConfig()).not.toHaveProperty('needsOwner');
    // Nothing was written to the log: the owner never needed a link from it.
    expect(log).toEqual([]);
  });

  it('takes no code that is too short, and only the secret when the site says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    host = make({ setupCode: 'short' });
    expect(await pageConfig()).not.toHaveProperty('setupKeys');
    host = make({ setupWithSecret: true });
    expect(await pageConfig()).toMatchObject({ setupKeys: ['secret'] });
    warn.mockRestore();
  });
});
