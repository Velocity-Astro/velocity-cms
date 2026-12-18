import { AsyncLocalStorage } from 'node:async_hooks';
import type { Later } from '@velocity-astro/cms-core';
import { sharedConnection } from './connection.js';
import { inWorker } from './d1-binding.js';

/** How the host keeps work going once a request is answered: a Worker's `waitUntil`, or one like it. */
type KeepGoing = (work: Promise<unknown>) => void;

const keeping = new AsyncLocalStorage<KeepGoing>();

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const keepGoingOf = (holder: unknown): KeepGoing | undefined => {
  if (!isRecord(holder) || typeof holder['waitUntil'] !== 'function') return undefined;
  const waitUntil = holder['waitUntil'] as (work: Promise<unknown>) => void;
  return (work) => waitUntil.call(holder, work);
};

export interface HostOptions {
  /** The site runs on a server that keeps running between requests (Astro's Node adapter). */
  readonly longLived?: boolean;
}

/**
 * How this host lets work go on after the request being handled is answered, or `undefined`
 * where it cannot, and the work is done before the answer.
 *
 * - Cloudflare Workers: `waitUntil` from `cloudflare:workers`.
 * - Netlify: the request's `context.waitUntil`, which the adapter puts on `locals.netlify`.
 * - Vercel: the request context its functions run in (what `@vercel/functions` reads).
 * - A Node server: it keeps running, so the work only has to be started.
 */
export async function keepGoingFor(locals: unknown, options: HostOptions = {}): Promise<KeepGoing | undefined> {
  try {
    if (inWorker()) {
      // A name the bundler leaves alone: only the Workers runtime has this module.
      const workers = 'cloudflare:workers';
      return keepGoingOf(await import(/* @vite-ignore */ workers));
    }
    const netlify = isRecord(locals) && isRecord(locals['netlify']) ? keepGoingOf(locals['netlify']['context']) : undefined;
    if (netlify) return netlify;
    const vercel = (globalThis as Record<symbol, unknown>)[Symbol.for('@vercel/request-context')];
    const context = isRecord(vercel) && typeof vercel['get'] === 'function' ? (vercel['get'] as () => unknown)() : undefined;
    const onVercel = keepGoingOf(context);
    if (onVercel) return onVercel;
  } catch {
    // A host that cannot say is one that keeps nothing going: the work is done before the answer.
  }
  return options.longLived === true ? (work) => void work : undefined;
}

/**
 * The CMS's `Later`: in a request whose host keeps work going, the work goes on after the answer,
 * and a failure is logged; anywhere else it is done before, as it always was.
 */
export const later: Later = async (work) => {
  const keepGoing = keeping.getStore();
  if (!keepGoing) return work();
  keepGoing(work().catch((error: unknown) => console.error('[velocity-cms] Work done after an answer failed.', error)));
};

/**
 * Handles a request so that what its answer does not need (a plugin's work, what plugins hear of a
 * change, reading changed pages for search) is done after it is answered, where the host allows.
 * A publish, a save or a form sent no longer waits on the services the plugins call.
 */
export async function answerFirst<T>(locals: unknown, work: () => Promise<T>, options: HostOptions = {}): Promise<T> {
  const keepGoing = await keepGoingFor(locals, options);
  if (!keepGoing) return work();
  try {
    (await sharedConnection({})).cms.plugins.useLater(later);
  } catch {
    // A site that cannot be reached yet is answered by the work itself, with what is missing.
    return work();
  }
  return keeping.run(keepGoing, work);
}
