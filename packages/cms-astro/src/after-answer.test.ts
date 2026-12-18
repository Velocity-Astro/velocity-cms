import { afterEach, describe, expect, it } from 'vitest';
import { keepGoingFor, later } from './after-answer.js';

const VERCEL = Symbol.for('@vercel/request-context');

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[VERCEL];
});

describe('keepGoingFor', () => {
  it('finds nothing to keep work going on a host that has nothing for it', async () => {
    expect(await keepGoingFor({})).toBeUndefined();
    expect(await keepGoingFor(undefined)).toBeUndefined();
  });

  it("uses Netlify's waitUntil from the request's context", async () => {
    const kept: Promise<unknown>[] = [];
    const context = { waitUntil(work: Promise<unknown>) { kept.push(work); } };
    const keepGoing = await keepGoingFor({ netlify: { context } });
    keepGoing?.(Promise.resolve('done'));
    expect(kept).toHaveLength(1);
  });

  it("uses the waitUntil of the Vercel request it is in", async () => {
    const kept: Promise<unknown>[] = [];
    (globalThis as Record<symbol, unknown>)[VERCEL] = { get: () => ({ waitUntil: (work: Promise<unknown>) => void kept.push(work) }) };
    (await keepGoingFor({}))?.(Promise.resolve());
    expect(kept).toHaveLength(1);
  });

  it('only starts the work on a server that keeps running', async () => {
    const keepGoing = await keepGoingFor({}, { longLived: true });
    expect(keepGoing).toBeTypeOf('function');
  });
});

describe('later', () => {
  it('does the work before answering outside a request that keeps work going', async () => {
    const done: string[] = [];
    await later(async () => void done.push('work'));
    expect(done).toEqual(['work']);
  });
});
