import type { APIRoute } from 'astro';
import { afterAnswer, editor, ownOrigin, showPublished } from './editor.ts';

export const prerender = false;

/** The CMS over HTTP, for the editor. Every rule is in the API and the services behind it. */
export const ALL: APIRoute = ({ request, cache, locals }) => {
  // The API serves drafts. Nothing it answers may be kept.
  cache.set(false);
  // A save or a publish is answered before the plugins' work and the search's reading of the page.
  return afterAnswer(locals, () =>
    editor(request, async (host) => {
      const response = await host.api(request);
      await showPublished(host, cache, ownOrigin(request));
      return response;
    }),
  );
};
