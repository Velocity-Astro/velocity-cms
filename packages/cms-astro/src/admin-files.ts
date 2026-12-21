import fs from 'node:fs';
import path from 'node:path';
import * as built from '@velocity-astro/cms-admin/app-directory';
import type { DemoBarConfig } from './demo-bar.js';

/** On a host with no disk the integration bundles the editor's page, and its files are served as the site's own. */
const bundledTemplate = (built as { editorTemplate?: string }).editorTemplate;

/** What unlocks the setup screen: the site's setup code (`VELOCITY_CMS_SETUP_CODE`), its secret (`VELOCITY_CMS_SECRET`). */
export type SetupKey = 'code' | 'secret';

/** What the page says about setting the site up, asked each time it is served. */
export interface SetupState {
  /** What unlocks the setup screen. Empty when nothing does. */
  readonly keys: readonly SetupKey[];
  /** Whether nobody can sign in yet, so the editor opens on the setup screen. */
  readonly needsOwner: boolean;
}

/** What the editor needs to know about the site, written into its page. */
export interface EditorPageConfig {
  readonly siteName: string;
  readonly adminPath: string;
  readonly apiPath: string;
  readonly authPath: string;
  /** The strip across the top of a public demo's editor. */
  readonly demoBar?: DemoBarConfig;
  /**
   * `false` when nothing sends email yet, so sign-in links go to the server's log: the sign-in
   * screen then says so, and how to get a link instead. Left out when email is sent.
   */
  readonly sendsEmail?: false;
  /**
   * While nobody can sign in, `true`: the editor opens on the setup screen, where the first owner
   * is made with what `setupKeys` names. Left out for good once anyone can sign in.
   */
  readonly needsOwner?: true;
  /** What unlocks the setup screen and, while no email is sent, signs an owner in. Left out when nothing does. */
  readonly setupKeys?: readonly SetupKey[];
}

interface StaticFile {
  readonly body: Buffer;
  readonly type: string;
}

/** What each kind of the editor's files is sent as. A kind that is not here is never sent. */
export const EDITOR_FILE_TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

/** Where the editor's page marks the place for its settings. */
const MARKER = '<!--velocity-cms-->';

/**
 * The page may load scripts and styles only from the site itself, and may not be put in a frame.
 * Styles written on elements are allowed because the editor's floating panels place themselves
 * that way; nothing here can run a script.
 */
const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

/** Where `@velocity-astro/cms-admin` keeps the editor it built. */
export const builtEditorDirectory = (): string => built.appDirectory;

/**
 * Serves the editor: a page and the files it loads, built ahead of time by `cms-admin`. The
 * files are read once. Only a file that was there at the start can ever be sent, whatever
 * address is asked for.
 */
export class AdminFiles {
  readonly #files = new Map<string, StaticFile>();
  readonly #template: string;
  readonly #config: EditorPageConfig;
  readonly #adminPath: string;

  constructor(directory: string, config: EditorPageConfig) {
    this.#adminPath = config.adminPath;
    this.#config = config;
    if (bundledTemplate !== undefined && directory === built.appDirectory) {
      this.#template = bundledTemplate;
      return;
    }
    const index = path.join(directory, 'index.html');
    if (!fs.existsSync(index)) {
      throw new Error(`The editor has not been built: ${index} is missing. Run \`pnpm --filter @velocity-astro/cms-admin build:app\`.`);
    }
    for (const name of fs.readdirSync(directory, { recursive: true }).map(String)) {
      const file = path.join(directory, name);
      const type = EDITOR_FILE_TYPES[path.extname(name)];
      if (type && fs.statSync(file).isFile()) this.#files.set(name.replaceAll('\\', '/'), { body: fs.readFileSync(file), type });
    }
    this.#template = fs.readFileSync(index, 'utf8');
  }

  /** The editor's page with its settings written in, the site called `siteName` when one is given. */
  #pageFor(siteName: string | null | undefined, sendsEmail: boolean | undefined, setup: SetupState | undefined): string {
    const config: EditorPageConfig = {
      ...this.#config,
      ...(siteName && { siteName }),
      ...(sendsEmail === false && { sendsEmail }),
      ...(setup?.needsOwner === true && { needsOwner: true }),
      ...(setup !== undefined && setup.keys.length > 0 && { setupKeys: setup.keys }),
    };
    // `<` is escaped so nothing in a site's name can end the block and start a script.
    const settings = JSON.stringify(config).replaceAll('<', '\\u003c');
    // A function, so nothing in the name is read as a pattern of the replacement.
    return this.#template.replace(MARKER, () => `<base href="${config.adminPath}/" />\n    <script type="application/json" id="velocity-cms-config">${settings}</script>`);
  }

  /**
   * Answers a request for anything under the editor's address. `siteName` is what an owner called
   * the site, when they did; `sendsEmail` is `false` when sign-in links go only to the server's log;
   * `setup` says whether the site still needs its first owner and what unlocks the setup screen.
   */
  respond(request: Request, siteName?: string | null, sendsEmail?: boolean, setup?: SetupState): Response {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
    }
    const { pathname } = new URL(request.url);
    const inside = pathname === this.#adminPath ? '' : pathname.slice(this.#adminPath.length + 1);
    const file = this.#files.get(inside);
    if (file) {
      // File names carry a hash of their content, so a browser may keep them for good.
      return new Response(new Uint8Array(file.body), {
        headers: { 'content-type': file.type, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' },
      });
    }
    // A missing file must not be answered with the page: a browser would try to run it.
    if (inside.startsWith('assets/')) return new Response(null, { status: 404 });
    // Every other address is a screen of the editor, which works out which one in the browser.
    return new Response(this.#pageFor(siteName, sendsEmail, setup), { headers: PAGE_HEADERS });
  }
}
