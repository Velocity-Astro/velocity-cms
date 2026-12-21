import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import { EDITOR_FILE_TYPES } from './admin-files.js';
import { loadCmsEnv } from './init.js';
import { demoBarFrom, type DemoBarConfig, type DemoBarOptions } from './demo-bar.js';

const PACKAGE = '@velocity-astro/cms-astro';
const OPTIONS = 'virtual:velocity-cms/options';
const MAILER = 'virtual:velocity-cms/mailer';
const PLUGINS = 'virtual:velocity-cms/plugins';
const IMAGES = 'virtual:velocity-cms/images';
const SITES = 'virtual:velocity-cms/sites';
// Every image in the folder and the folders inside it: a site often keeps its pictures by page or by kind.
const IMAGE_FILES = '**/*.{jpg,jpeg,png,webp,avif,gif}';
const ADMIN_PATH = '/admin';
const route = (file: string) => fileURLToPath(new URL(`../routes/${file}`, import.meta.url));
const EDITOR_DIRECTORY = '@velocity-astro/cms-admin/app-directory';
/** Where the built editor is on the machine that builds the site. */
const editorDirectory = (): string => path.join(path.dirname(createRequire(import.meta.url).resolve('@velocity-astro/cms-admin/package.json')), 'app-dist');

export interface VelocityCmsOptions {
  /** Addresses to leave out of the sitemap, such as search results: `['/search/', '/es/buscar/']`. */
  readonly unlisted?: readonly string[];
  /** The site's name, shown in the editor, in sign-in emails and in the passkey prompt. */
  readonly siteName?: string;
  /**
   * The file whose default export delivers sign-in links by email (a `Mailer`), from the
   * project's root: `'./src/cms-mailer.ts'`. Without one, links are printed to the server's log.
   */
  readonly mailer?: string;
  /**
   * The folder of images that image fields choose from, from the project's root:
   * `'./src/assets/photos'`, with the folders inside it. An image is called by its file name
   * without the ending, wherever it sits in the folder; where two share a name, the first by path is kept.
   */
  readonly images?: string;
  /**
   * The site's plugins, each a package name or a file from the project's root whose default
   * export is a `definePlugin(...)`: `['@velocity-astro/cms-plugin-seo', './src/cms/ratings.ts']`.
   * A plugin that cannot start is switched off and listed, with the reason, under Plugins in the editor.
   */
  readonly plugins?: readonly string[];
  /**
   * Plugins that come with the CMS which this site starts switched on, by name: `['seo']`. An
   * owner can still switch one off under Plugins, and what they chose stays.
   */
  readonly pluginsOn?: readonly string[];
  /**
   * The content types whose entries are pages one route of the site draws, such as the pages
   * people build in the editor: `['pages']`. Their addresses join the sitemap, search and share
   * images, which otherwise know only the pages the site has files for.
   */
  readonly entryPages?: readonly string[];
  /**
   * For a host that runs many sites from this one copy. The file whose default export is a
   * `SiteRegistry`, from the project's root: `'./src/cms-sites.ts'`. It says which site a host
   * name belongs to, with that site's own database, secret, address and uploads. A host name it
   * does not know gets no site, and nothing is read from the `VELOCITY_CMS_*` settings of one
   * site. Such a copy builds no page ahead of time: every page is drawn for the site that asked.
   * A site of its own leaves this out.
   */
  readonly sites?: string;
  /**
   * A strip across the top of the editor for a public demo's shared person (`VELOCITY_CMS_DEMO_VISITOR`): what
   * is being tried and where else to go, such as the template's page and how to buy it. A site that is no demo
   * never shows it.
   */
  readonly demoBar?: DemoBarOptions;
}

/**
 * The Velocity CMS integration. Add it to `integrations` in `astro.config.mjs`.
 *
 * It gives a site with live pages what the build used to make from finished pages, and the
 * addresses that go with them:
 *
 * - `/sitemap-live.xml`: the live pages' share of the sitemap
 * - `/og/<page>.png`: a share image for any live page, drawn on first use (on a Velocity site, which has the card drawing)
 * - `/api/cms/search.json` and `/cms-search.js`: search from the CMS database
 * - `/api/cms/submit/<form>` and `/cms-form.js`: where a form posts, and the script that sends it in place
 * - `/api/cms/published`: where a publish is announced
 * - `/media/<file>`: the images people upload in the editor
 * - preview links, through a middleware
 *
 * And it switches the editor on:
 *
 * - `/admin`: the editor, whose image fields choose from the folder named by `images`
 * - `/api/cms/*`: the API the editor calls
 * - `/api/cms/auth/*`: sign-in with an email link or a passkey
 * - `/api/cms/oauth/*` and `/.well-known/oauth-*`: how an app such as Claude connects by itself, given the MCP address
 *
 * Uploads are kept in a folder beside a database that is a file, or in an S3-compatible bucket
 * named by the `VELOCITY_CMS_S3_*` environment variables (see `mediaStoreFromEnv`). A host with
 * neither takes no uploads, and image fields choose from the `images` folder alone.
 *
 * The editor needs `VELOCITY_CMS_SECRET` and the site's address (`site` in the Astro config).
 * `npx velocity-cms init <email> <name>` sets both up in a new site and makes the first owner;
 * `npx velocity-cms owner <email> <name>` makes the first owner alone, and on a deployed site
 * the editor's setup screen does, for whoever holds the setup code (`VELOCITY_CMS_SETUP_CODE`, or the secret).
 *
 * It also keeps this package out of the site's bundle. The package opens a SQLite database
 * through a native module, which a bundler cannot carry. The routes above are the exception:
 * they are compiled with the site, because they need to see the site's own pages.
 */
export default function velocityCms(options: VelocityCmsOptions = {}): AstroIntegration {
  let clientDir = '';
  let site: string | undefined;
  let root = '';
  let demoBar: DemoBarConfig | undefined;
  let workers = false;
  // A Node server keeps running between requests, so work can go on after an answer there.
  let longLived = false;
  return {
    name: PACKAGE,
    hooks: {
      'astro:config:setup': ({ config, command, updateConfig, addMiddleware, injectRoute }) => {
        root = fileURLToPath(config.root);
        demoBar = options.demoBar && demoBarFrom(options.demoBar);
        // The secret a person put in .env must reach the server that runs here, not only the site's code.
        loadCmsEnv(root, command === 'dev' ? 'development' : 'production');
        // The site a request is for is chosen before anything else looks at it.
        if (options.sites) addMiddleware({ entrypoint: route('sites.ts'), order: 'pre' });
        addMiddleware({ entrypoint: `${PACKAGE}/middleware`, order: 'pre' });
        // Entries set to go out at a time are looked for as pages are asked for.
        addMiddleware({ entrypoint: route('due.ts'), order: 'pre' });
        // Loaded with the server, so the plugins are known before the first request.
        if ((options.plugins ?? []).length > 0 || (options.pluginsOn ?? []).length > 0) addMiddleware({ entrypoint: route('plugins.ts'), order: 'pre' });
        injectRoute({ pattern: '/sitemap-live.xml', entrypoint: route('sitemap-live.xml.ts') });
        // Share images are drawn by Velocity's own card drawing. A site without it keeps its own.
        if (fs.existsSync(path.join(root, 'integrations', 'og-images.mjs'))) injectRoute({ pattern: '/og/[...live].png', entrypoint: route('share-image.png.ts') });
        injectRoute({ pattern: '/api/cms/search.json', entrypoint: route('search.json.ts') });
        injectRoute({ pattern: '/api/cms/published', entrypoint: route('published.ts') });
        injectRoute({ pattern: '/cms-search.js', entrypoint: route('search-client.js.ts') });
        injectRoute({ pattern: '/cms-form.js', entrypoint: route('form-client.js.ts') });
        injectRoute({ pattern: '/cms-likes.js', entrypoint: route('likes-client.js.ts') });
        injectRoute({ pattern: '/cms-checkout.js', entrypoint: route('checkout-client.js.ts') });
        injectRoute({ pattern: '/cms-preview.js', entrypoint: route('preview-client.js.ts') });
        injectRoute({ pattern: '/media/[file]', entrypoint: route('media.ts') });
        injectRoute({ pattern: '/cms-mail/[file]', entrypoint: route('mail-image.ts') });
        injectRoute({ pattern: '/api/cms/submit/[form]', entrypoint: route('submit.ts') });
        injectRoute({ pattern: '/api/cms/likes', entrypoint: route('likes.ts') });
        injectRoute({ pattern: '/api/cms/schedule', entrypoint: route('schedule.ts') });
        injectRoute({ pattern: '/api/cms/auth/[...path]', entrypoint: route('auth.ts') });
        // How an app such as Claude connects by itself, given only the MCP server's address.
        injectRoute({ pattern: '/api/cms/oauth/[...path]', entrypoint: route('connect.ts') });
        injectRoute({ pattern: '/.well-known/oauth-protected-resource/[...path]', entrypoint: route('connect.ts') });
        injectRoute({ pattern: '/.well-known/oauth-authorization-server/[...path]', entrypoint: route('connect.ts') });
        injectRoute({ pattern: '/api/cms/[...path]', entrypoint: route('api.ts') });
        injectRoute({ pattern: `${ADMIN_PATH}/[...path]`, entrypoint: route('admin.ts') });

        // Cloudflare Workers have no node_modules to load from at run time: everything is bundled.
        workers = config.integrations.some((one) => one.name === '@astrojs/cloudflare') || config.adapter?.name === '@astrojs/cloudflare';
        longLived = config.adapter?.name === '@astrojs/node';
        const external = { resolve: { external: [PACKAGE] } };
        updateConfig({
          vite: {
            ...(!workers && { ssr: { external: [PACKAGE] }, environments: { ssr: external, prerender: external, astro: external } }),
            plugins: [
              {
                // With no disk at run time, the editor's page is bundled and its files are copied into the site's own.
                name: 'velocity-cms:editor-files',
                enforce: 'pre' as const,
                // A site on Workers may still build its ready-made pages in Node (the adapter's `prerenderEnvironment: 'node'`).
                // There the package is loaded from node_modules, as on any Node host: it opens a database through a
                // native module, which a bundle for Node cannot carry. Only a Worker's own bundle holds it whole.
                resolveId(this: { environment?: { config: { consumer?: string; resolve: { conditions: readonly string[] } } } }, id: string) {
                  if (!workers) return undefined;
                  const here = this.environment?.config;
                  const inNode = here !== undefined && here.consumer === 'server' && !here.resolve.conditions.includes('workerd');
                  if (inNode && (id === PACKAGE || id.startsWith(`${PACKAGE}/`))) return { id, external: true };
                  return !inNode && id === EDITOR_DIRECTORY ? `\0${EDITOR_DIRECTORY}` : undefined;
                },
                load: (id: string) =>
                  id === `\0${EDITOR_DIRECTORY}`
                    ? `export const appDirectory = '';\nexport const editorTemplate = ${JSON.stringify(fs.readFileSync(path.join(editorDirectory(), 'index.html'), 'utf8'))};`
                    : undefined,
                // A build copies the editor's files into the site's own. While developing there is no build,
                // so the development server sends them itself, before the request reaches the Worker.
                configureServer: (server: { middlewares: { use(handler: (request: IncomingMessage, response: ServerResponse, next: () => void) => void): void } }) => {
                  if (!workers) return;
                  const from = `${ADMIN_PATH}/assets/`;
                  server.middlewares.use((request, response, next) => {
                    const asked = (request.url ?? '').split('?')[0] ?? '';
                    const name = asked.startsWith(from) ? asked.slice(from.length) : '';
                    const type = EDITOR_FILE_TYPES[path.extname(name)];
                    const file = path.join(editorDirectory(), 'assets', name);
                    // One file name and nothing that could name a folder, of a kind the editor has.
                    if (!/^[\w.-]+$/.test(name) || name.includes('..') || !type || !fs.existsSync(file)) return next();
                    response.writeHead(200, { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
                    fs.createReadStream(file).pipe(response);
                  });
                },
              },
              {
                name: 'velocity-cms:options',
                resolveId: (id: string) => (id === OPTIONS || id === MAILER || id === IMAGES || id === PLUGINS || id === SITES ? `\0${id}` : undefined),
                load: (id: string) => {
                  if (id === `\0${OPTIONS}`) {
                    const editor = { site, siteName: options.siteName ?? 'Velocity CMS', adminPath: ADMIN_PATH, ...(demoBar && { demoBar }) };
                    return `export default ${JSON.stringify({ unlisted: options.unlisted ?? [], entryPages: options.entryPages ?? [], clientDir, editor, longLived })};`;
                  }
                  if (id === `\0${MAILER}`) {
                    return options.mailer
                      ? `export { default } from ${JSON.stringify(path.resolve(root, options.mailer))};`
                      : 'export default undefined;';
                  }
                  if (id === `\0${SITES}`) {
                    return `export { default } from ${JSON.stringify(path.resolve(root, options.sites ?? ''))};`;
                  }
                  if (id === `\0${PLUGINS}`) {
                    // A path is the project's own file; anything else is a package the site installed.
                    const from = (plugin: string) => (/^\.{0,2}\//.test(plugin) ? path.resolve(root, plugin) : plugin);
                    const names = (options.plugins ?? []).map((plugin, index) => `import plugin${index} from ${JSON.stringify(from(plugin))};`);
                    return [...names, `export default [${names.map((_, index) => `plugin${index}`).join(', ')}];`, `export const on = ${JSON.stringify(options.pluginsOn ?? [])};`].join('\n');
                  }
                  if (id === `\0${IMAGES}`) {
                    if (!options.images) return 'export default undefined;';
                    const folder = path.relative(root, path.resolve(root, options.images)).split(path.sep).join('/');
                    return [
                      "import { getImage } from 'astro:assets';",
                      `import { folderImages } from ${JSON.stringify(PACKAGE)};`,
                      `const files = import.meta.glob(${JSON.stringify(`/${folder}/${IMAGE_FILES}`)}, { eager: true, import: 'default' });`,
                      // A small copy for the editor, made by the site's own image service.
                      'export default folderImages(files, async (file) => (await getImage({ src: file, width: 480 })).src);',
                    ].join('\n');
                  }
                  return undefined;
                },
              },
            ],
          },
        });
      },
      // A copy that runs many sites builds no page ahead of time. Such a page is built for no
      // site and served to all of them, so one site's name, menu or post would be every site's.
      // Every page is drawn when it is asked for, for the site whose host name asked.
      'astro:route:setup': ({ route: page }) => {
        if (options.sites) page.prerender = false;
      },
      'astro:build:done': () => {
        if (!workers) return;
        fs.cpSync(path.join(editorDirectory(), 'assets'), path.join(clientDir, ADMIN_PATH.replace(/^\//, ''), 'assets'), { recursive: true });
      },
      'astro:config:done': ({ config }) => {
        clientDir = fileURLToPath(config.adapter ? config.build.client : config.outDir);
        site = config.site;
      },
    },
  };
}
