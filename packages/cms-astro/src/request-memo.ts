import { AsyncLocalStorage } from 'node:async_hooks';

/** What one request has read so far, for each CMS it read through. */
type Read = WeakMap<object, Map<string, Promise<unknown>>>;

const reading = new AsyncLocalStorage<Read>();

/**
 * Runs `work` as one page being drawn: what it reads through `once` is read once, however many
 * parts of the page ask for it. A layout, its menu, its theme, the page's head and its entry each
 * asked for the site's content types, and each link for every entry of a type; on a hosted
 * database each of those was a trip to it, one after another.
 */
export const asOnePage = <T>(work: () => T): T => reading.run(new WeakMap(), work);

/**
 * `read()`, or what it gave earlier in the page being drawn when `key` is the same. Outside a
 * page (an API route, the command line, a form being sent) it is `read()` every time. Something
 * that failed is not kept, so the next part of the page asks again.
 */
export function once<T>(cms: object, key: string, read: () => Promise<T>): Promise<T> {
  const page = reading.getStore();
  if (!page) return read();
  const kept = page.get(cms) ?? new Map<string, Promise<unknown>>();
  page.set(cms, kept);
  const earlier = kept.get(key);
  if (earlier) return earlier as Promise<T>;
  const now = read();
  kept.set(key, now);
  void now.catch(() => kept.delete(key));
  return now;
}

/**
 * A response whose body is read as one page. Astro draws a page as its response is read, which
 * happens after the middleware has returned, so the drawing has to happen inside it too.
 */
export function readAsOnePage(response: Response): Response {
  if (!response.body) return response;
  const page = reading.getStore();
  if (!page) return response;
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) =>
      reading.run(page, async () => {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      }),
    cancel: (reason) => reading.run(page, () => reader.cancel(reason)),
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}
