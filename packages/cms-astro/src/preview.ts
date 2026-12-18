import { AsyncLocalStorage } from 'node:async_hooks';
import type { MiddlewareHandler } from 'astro';
import { PREVIEW_BRIDGE_SCRIPT } from '@velocity-astro/cms-admin/page-bridge';
import { PREVIEW_PARAMETER, PreviewLinks, type EntryData } from '@velocity-astro/cms-core';
import { siteSecret } from './secret.js';
import { asOnePage, readAsOnePage } from './request-memo.js';
import { refreshUploadedImages } from './site-media.js';
import { redirectFor } from './redirects.js';

const PARAMETER = PREVIEW_PARAMETER;

/**
 * What someone has typed into one entry and not saved yet. The editor sends it with a preview,
 * so the page beside the form shows the form as it is now. It is drawn once, for the person who
 * sent it, and kept nowhere.
 */
export interface PreviewDraft {
  /** The entry it is for. */
  readonly id: string;
  /** The entry's values as the form holds them, by field id. */
  readonly data: EntryData;
  /**
   * Other entries tried along with it and not saved either: the site's settings, when their
   * colours are being chosen beside the page. Each is shown in place of the saved entry, as the
   * draft itself is.
   */
  readonly with?: readonly { readonly id: string; readonly data: EntryData }[];
}

interface Preview {
  readonly draft?: PreviewDraft;
  /** Where each link to an entry was found to lead while the page beside the form was drawn. */
  readonly leads?: Map<string, string>;
}

const previewing = new AsyncLocalStorage<Preview>();

/** True while the page being rendered is a preview: the loaders then read the versions being worked on. */
export const isPreview = (): boolean => previewing.getStore() !== undefined;

/** True while the page being rendered is the one beside the editor's form, which marks its sections so a click can find them. */
export const isEditorPreview = (): boolean => previewing.getStore()?.draft !== undefined;

/**
 * The entry as the preview should show it: with what was typed and not saved, when the preview
 * came with that for this entry. Any other entry, and any entry outside a preview, is given back
 * as it is.
 */
export function withPreviewDraft<T extends { readonly id: string; readonly data: EntryData }>(entry: T): T {
  const draft = previewing.getStore()?.draft;
  if (!draft) return entry;
  if (draft.id === entry.id) return { ...entry, data: draft.data };
  const beside = draft.with?.find((other) => other.id === entry.id);
  return beside ? { ...entry, data: beside.data } : entry;
}

/**
 * Notes where a link to an entry leads on the page beside the editor's form, so that page can
 * find the button that goes there and offer to change it. Nothing is noted for a visitor's page.
 */
export function noteLinkLeads(type: string, entry: string, href: string): void {
  previewing.getStore()?.leads?.set(`${type}:${entry}`, href);
}

/** What `noteLinkLeads` was told for the page being drawn: the address by `<type>:<entry>`. */
export const linkLeads = (): Readonly<Record<string, string>> => Object.fromEntries(previewing.getStore()?.leads ?? []);

const started = (draft?: PreviewDraft): Preview => (draft ? { draft, leads: new Map() } : {});

/** Runs `work` as a preview, for tests and for anything that draws a page outside a request. */
export const asPreview = <T>(work: () => T, draft?: PreviewDraft): T => previewing.run(started(draft), work);

/** The most a draft sent with a preview may weigh. A page's sections are text; a megabyte is a very long page. */
const DRAFT_LIMIT = 1_000_000;
/** The most other entries a draft may bring with it. */
const WITH_LIMIT = 4;
/** The form field the editor sends a draft in. */
export const DRAFT_FIELD = 'draft';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads the draft the editor posted with a preview. Nothing is read from a request that did not
 * come from the site's own pages, is too large, or is not shaped like a draft: the page is then
 * refused, never drawn from something half understood.
 */
export async function readPreviewDraft(request: Request, site: URL): Promise<PreviewDraft | null> {
  // The browser says where a request came from, and a page cannot change what it says. A proxy
  // in front of the site may change the scheme the site sees, so the host is what is compared.
  const origin = request.headers.get('Origin');
  const isOwn = request.headers.get('Sec-Fetch-Site') === 'same-origin' || (origin !== null && URL.canParse(origin) && new URL(origin).host === site.host);
  if (!isOwn) return null;
  if (!(request.headers.get('Content-Type') ?? '').startsWith('application/x-www-form-urlencoded')) return null;
  if (Number(request.headers.get('Content-Length') ?? 0) > DRAFT_LIMIT) return null;
  const body = await request.text();
  if (body.length > DRAFT_LIMIT) return null;
  try {
    const sent: unknown = JSON.parse(new URLSearchParams(body).get(DRAFT_FIELD) ?? '');
    if (!isRecord(sent) || typeof sent['id'] !== 'string' || sent['id'] === '' || !isRecord(sent['data'])) return null;
    const beside = sent['with'];
    if (beside === undefined) return { id: sent['id'], data: sent['data'] };
    if (!Array.isArray(beside) || beside.length > WITH_LIMIT) return null;
    const others: { id: string; data: EntryData }[] = [];
    for (const other of beside as unknown[]) {
      if (!isRecord(other) || typeof other['id'] !== 'string' || other['id'] === '' || !isRecord(other['data'])) return null;
      others.push({ id: other['id'], data: other['data'] });
    }
    return { id: sent['id'], data: sent['data'], with: others };
  } catch {
    return null;
  }
}

/** The address of the script the page beside the editor's form runs. */
export const EDITOR_PREVIEW_SCRIPT = '/cms-preview.js';

/** A few letters that change whenever the script does. */
function mark(text: string): string {
  let sum = 5381;
  for (let at = 0; at < text.length; at++) sum = (Math.imul(sum, 33) ^ text.charCodeAt(at)) >>> 0;
  return sum.toString(36);
}

/**
 * Which script this version of the CMS sends, as a mark in its address. A page is drawn again
 * with every change in the form, and a browser that kept the script runs it before the page is
 * seen, so the page comes back where it was with no jump. The mark changes with the script, so
 * a copy from before an upgrade is never run.
 */
export const EDITOR_PREVIEW_VERSION = mark(PREVIEW_BRIDGE_SCRIPT);

/**
 * Adds the script that lets a click on the page find its section in the form. It comes from the
 * site itself, so the page's own rules allow it. Where the page's links to entries lead goes
 * with it as data, which no browser runs.
 *
 * The page is drawn again with every change in the form, and must be seen only once it is back
 * where it was. So the script is the last thing in the page and runs as soon as it is read, and
 * the head asks the browser to show nothing before that (`rel="expect"`, which a browser that
 * does not know it passes over).
 */
export function addEditorScript(html: string, leads: Readonly<Record<string, string>> = {}): string {
  const said = Object.keys(leads).length > 0 ? `<script type="application/json" data-cms-links>${JSON.stringify(leads).replace(/</g, '\\u003c')}</script>` : '';
  const tag = `${said}<script id="${EDITOR_SCRIPT_ID}" src="${EDITOR_PREVIEW_SCRIPT}?v=${EDITOR_PREVIEW_VERSION}" data-cms-served="${servedMark(html)}"></script>`;
  const end = html.lastIndexOf('</body>');
  const whole = end === -1 ? html + tag : html.slice(0, end) + tag + html.slice(end);
  const head = /<head(\s[^>]*)?>/i.exec(whole);
  if (!head) return whole;
  const at = head.index + head[0].length;
  return `${whole.slice(0, at)}<link rel="expect" href="#${EDITOR_SCRIPT_ID}" blocking="render">${whole.slice(at)}`;
}

const EDITOR_SCRIPT_ID = 'cms-preview-script';

/**
 * A mark of what the page's scripts may change before the editor's script can look: the head (but
 * its title) and the attributes of `<html>` and `<body>`, where a template writes its theme. The
 * page compares a newer page's mark with its own to know whether those changed, since it cannot
 * know what the site sent there once the page's scripts ran.
 */
function servedMark(html: string): string {
  const head = /<head[\s>][\s\S]*?<\/head>/i.exec(html)?.[0] ?? '';
  const root = /<html(\s[^>]*)?>/i.exec(html)?.[0] ?? '';
  const body = /<body(\s[^>]*)?>/i.exec(html)?.[0] ?? '';
  return mark(head.replace(/<title[\s>][\s\S]*?<\/title>/i, '') + root + body);
}

/** A signer per secret, so a preview link made for one site is no link at all on another. */
const links = new Map<string, PreviewLinks>();
function previewLinks(): PreviewLinks | null {
  const secret = siteSecret();
  if (!secret) return null;
  let signer = links.get(secret);
  if (!signer) links.set(secret, (signer = new PreviewLinks(secret)));
  return signer;
}

/**
 * Adds the token to every link that stays on the site, so the person can click around and stay
 * in the preview. A token is digits, a dot and hex, so it needs no escaping.
 */
export function keepPreviewInLinks(html: string, token: string): string {
  return html.replace(
    /(<a\b[^>]*?\shref=")(\/(?!\/)[^"#?]*)(\?[^"#]*)?(#[^"]*)?"/g,
    (_, start: string, path: string, query: string | undefined, hash: string | undefined) =>
      `${start}${path}${query ? `${query}&amp;` : '?'}${PARAMETER}=${token}${hash ?? ''}"`,
  );
}

const NOT_PAGES = /^\/(?:api|media|admin|og|_image|_astro|_server-islands|_actions)(?:\/|$)|\.[a-z0-9]+$/;

/** Whether a request is for a page rendered now, which may show uploaded images. */
export const showsContent = (request: Request, pathname: string, isPrerendered: boolean): boolean =>
  !isPrerendered && request.method === 'GET' && !NOT_PAGES.test(pathname);

/**
 * Turns a request with a valid preview token (`?preview=<token>`) into a preview. Without
 * `VELOCITY_CMS_SECRET` there are no previews at all.
 *
 * The token stays in the address rather than in a cookie, on purpose. A cache, in this server or
 * at a CDN, answers by address before any code runs: with a cookie it would hand the person the
 * public page. An address with a token is one no cache has seen, and it is never stored.
 *
 * A preview is never cached and never indexed, and a request without a valid token is handled
 * exactly as if this middleware were not there.
 */
const previewRequest: MiddlewareHandler = async (context, next) => {
  // A page built ahead of time is the same for everyone, so it is never a preview. On a server
  // that runs many sites it is also built for no site, and has no secret to check a token with.
  if (context.isPrerendered) return next();
  if (showsContent(context.request, context.url.pathname, context.isPrerendered)) {
    // A page without its newest images is still a page, so a failure here is only logged.
    await refreshUploadedImages().catch((error: unknown) => console.error('[velocity-cms] Uploaded images were not read.', error));
  }
  const signer = previewLinks();
  const token = context.url.searchParams.get(PARAMETER);
  if (!signer || token === null || !(await signer.verify(token))) return next();

  context.cache.set(false);
  // The editor posts what is in its form, to see the page before saving. Only a preview takes a
  // post, and only one it can read.
  let draft: PreviewDraft | undefined;
  if (context.request.method === 'POST' && !NOT_PAGES.test(context.url.pathname)) {
    const sent = await readPreviewDraft(context.request.clone(), context.url);
    if (!sent) return new Response('This preview could not be read. Open it again from the editor.', { status: 400, headers: { 'Cache-Control': 'no-store' } });
    draft = sent;
  }
  // The page is read to the end inside the preview, because Astro renders as the response is read.
  return previewing.run(started(draft), async () => {
    const response = await next();
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'private, no-store');
    headers.set('X-Robots-Tag', 'noindex');
    headers.set('Referrer-Policy', 'same-origin');
    headers.delete('Content-Length');
    const isHtml = headers.get('Content-Type')?.includes('text/html') === true;
    const page = isHtml ? keepPreviewInLinks(await response.text(), token) : null;
    const body = page === null ? await response.arrayBuffer() : draft ? addEditorScript(page, linkLeads()) : page;
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  });
};

/** Previews, then a move an owner listed for an address that found no page. */
const pageRequest: MiddlewareHandler = async (context, next) => {
  const response = await previewRequest(context, next);
  if (context.isPrerendered || !(response instanceof Response)) return response ?? next();
  return (await redirectFor(context, response)) ?? response;
};

/**
 * Each page is drawn as one page: what its parts read from the CMS (the content types, a type's
 * entries, the entry at an address) is read once for all of them. Only a page being read, or the
 * editor's preview of one; a request that changes something reads afresh each time.
 */
export const onRequest: MiddlewareHandler = (context, next) => {
  // The editor's page beside the form is a post with what is in the form, drawn again as the person types.
  const isEditorPage = !context.isPrerendered && context.request.method === 'POST' && !NOT_PAGES.test(context.url.pathname) && context.url.searchParams.has(PARAMETER);
  if (!showsContent(context.request, context.url.pathname, context.isPrerendered) && !isEditorPage) return pageRequest(context, next);
  return asOnePage(async () => {
    const response = await pageRequest(context, next);
    return response instanceof Response ? readAsOnePage(response) : response;
  });
};
