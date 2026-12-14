import { expect, it } from 'vitest';
import { EDITOR_PREVIEW_VERSION, addEditorScript, asPreview, isEditorPreview, isPreview, keepPreviewInLinks, linkLeads, noteLinkLeads, readPreviewDraft, withPreviewDraft } from './preview.js';

const TOKEN = '1790000000000.abc123';

it('adds the token to links that stay on the site, keeping queries and anchors', () => {
  const html = '<a href="/">Home</a> <a class="x" href="/listings/a/?tab=map#photos">A</a> <a href="/es/#top">ES</a>';
  expect(keepPreviewInLinks(html, TOKEN)).toBe(
    `<a href="/?preview=${TOKEN}">Home</a> <a class="x" href="/listings/a/?tab=map&amp;preview=${TOKEN}#photos">A</a> <a href="/es/?preview=${TOKEN}#top">ES</a>`,
  );
});

it('leaves other sites, page anchors, stylesheets and scripts alone', () => {
  const html =
    '<link href="/_astro/a.css"><a href="https://example.com/">Out</a> <a href="//cdn.example.com/x">CDN</a> <a href="#top">Top</a> <a href="mailto:a@example.com">Mail</a> <script src="/a.js"></script>';
  expect(keepPreviewInLinks(html, TOKEN)).toBe(html);
});

const SITE = new URL('https://example.com/why-list-with-us/');
const post = (draft: unknown, headers: Record<string, string> = {}) =>
  new Request(SITE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://example.com', ...headers },
    body: new URLSearchParams({ draft: typeof draft === 'string' ? draft : JSON.stringify(draft) }).toString(),
  });

it('reads the draft the editor posts from the site\'s own pages', async () => {
  expect(await readPreviewDraft(post({ id: 'p1', data: { title: 'Typed' } }), SITE)).toEqual({ id: 'p1', data: { title: 'Typed' } });
  // A proxy may change the scheme the site sees. The browser's own word is enough.
  expect(await readPreviewDraft(post({ id: 'p1', data: {} }, { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' }), SITE)).toEqual({ id: 'p1', data: {} });
});

it('reads nothing posted from another site, or not shaped like a draft', async () => {
  expect(await readPreviewDraft(post({ id: 'p1', data: {} }, { Origin: 'https://elsewhere.example' }), SITE)).toBeNull();
  expect(await readPreviewDraft(post({ id: 'p1', data: {} }, { 'Content-Type': 'text/plain' }), SITE)).toBeNull();
  expect(await readPreviewDraft(post('not json'), SITE)).toBeNull();
  expect(await readPreviewDraft(post({ id: 'p1', data: ['a'] }), SITE)).toBeNull();
  expect(await readPreviewDraft(post({ data: {} }), SITE)).toBeNull();
  expect(await readPreviewDraft(post({ id: 'p1', data: { text: 'x'.repeat(1_000_001) } }), SITE)).toBeNull();
});

it('shows what was typed for the entry the draft is for, and only inside that preview', () => {
  const saved = { id: 'p1', data: { title: 'Saved' } };
  const other = { id: 'p2', data: { title: 'Other' } };
  expect(withPreviewDraft(saved)).toBe(saved);
  expect(isPreview()).toBe(false);
  asPreview(() => {
    expect(isPreview()).toBe(true);
    expect(isEditorPreview()).toBe(true);
    expect(withPreviewDraft(saved)).toEqual({ id: 'p1', data: { title: 'Typed' } });
    expect(withPreviewDraft(other)).toBe(other);
  }, { id: 'p1', data: { title: 'Typed' } });
  asPreview(() => {
    expect(isEditorPreview()).toBe(false);
    expect(withPreviewDraft(saved)).toBe(saved);
  });
});

/** The page as the editor's script is given it, without the mark of its head (below). */
const unmarked = (html: string) => html.replace(/ data-cms-served="[a-z0-9]+"/, '');

it('marks the head and the page\'s own attributes on the editor\'s script, but not the title', () => {
  const served = (html: string) => /data-cms-served="([a-z0-9]+)"/.exec(addEditorScript(html))?.[1];
  const page = (head: string, root = '<html lang="en">') => `${root}<head><title>One</title>${head}</head><body class="a"><main>Words</main></body></html>`;
  expect(served(page('<style>:root{--brand:red}</style>'))).toBe(served(page('<style>:root{--brand:red}</style>').replace('<main>Words', '<main>Other words').replace('One', 'Two')));
  expect(served(page('<style>:root{--brand:red}</style>'))).not.toBe(served(page('<style>:root{--brand:blue}</style>')));
  expect(served(page(''))).not.toBe(served(page('', '<html lang="en" style="--brand:blue">')));
  expect(served(page(''))).not.toBe(served(page('').replace('<body class="a">', '<body class="b">')));
});

it('adds the editor\'s script at the end of the page, and asks that nothing be shown before it has run', () => {
  const script = `<script id="cms-preview-script" src="/cms-preview.js?v=${EDITOR_PREVIEW_VERSION}"></script>`;
  expect(unmarked(addEditorScript('<html><head><title>Hi</title></head><body><p>Hi</p></body></html>'))).toBe(
    `<html><head><link rel="expect" href="#cms-preview-script" blocking="render"><title>Hi</title></head><body><p>Hi</p>${script}</body></html>`,
  );
  // A page with no head, or no end, still gets the script.
  expect(unmarked(addEditorScript('<body><p>Hi</p></body>'))).toBe(`<body><p>Hi</p>${script}</body>`);
  expect(unmarked(addEditorScript('<p>Hi</p>'))).toBe(`<p>Hi</p>${script}`);
});

it('notes where links to entries lead only beside the form, and hands the page the list as data', () => {
  noteLinkLeads('pages', 'g1', '/menu/');
  expect(linkLeads()).toEqual({});
  expect(asPreview(() => (noteLinkLeads('pages', 'g1', '/menu/'), linkLeads()))).toEqual({});
  const leads = asPreview(() => (noteLinkLeads('pages', 'g1', '/menu/'), noteLinkLeads('pages', 'g2', '/a</script>'), linkLeads()), { id: 'p1', data: {} });
  expect(leads).toEqual({ 'pages:g1': '/menu/', 'pages:g2': '/a</script>' });
  expect(unmarked(addEditorScript('<body></body>', leads))).toBe(
    `<body><script type="application/json" data-cms-links>{"pages:g1":"/menu/","pages:g2":"/a\\u003c/script>"}</script><script id="cms-preview-script" src="/cms-preview.js?v=${EDITOR_PREVIEW_VERSION}"></script></body>`,
  );
});

it('reads other entries tried along with the draft, and shows each in place of the saved one', async () => {
  const sent = { id: 'p1', data: { title: 'Typed' }, with: [{ id: 'settings', data: { brand: 'clay' } }] };
  expect(await readPreviewDraft(post(sent), SITE)).toEqual(sent);
  // Not shaped like entries, or more of them than a draft may bring: nothing is read.
  expect(await readPreviewDraft(post({ id: 'p1', data: {}, with: 'settings' }), SITE)).toBeNull();
  expect(await readPreviewDraft(post({ id: 'p1', data: {}, with: [{ id: 'settings' }] }), SITE)).toBeNull();
  expect(await readPreviewDraft(post({ id: 'p1', data: {}, with: Array.from({ length: 5 }, (_, at) => ({ id: `s${at}`, data: {} })) }), SITE)).toBeNull();

  const settings = { id: 'settings', data: { brand: 'harbor' } };
  const other = { id: 'p2', data: { title: 'Other' } };
  asPreview(() => {
    expect(withPreviewDraft(settings)).toEqual({ id: 'settings', data: { brand: 'clay' } });
    expect(withPreviewDraft({ id: 'p1', data: { title: 'Saved' } })).toEqual({ id: 'p1', data: { title: 'Typed' } });
    expect(withPreviewDraft(other)).toBe(other);
  }, sent);
  expect(withPreviewDraft(settings)).toBe(settings);
});
