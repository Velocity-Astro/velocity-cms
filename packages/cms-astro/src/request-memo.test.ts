import { describe, expect, it } from 'vitest';
import { asOnePage, once, readAsOnePage } from './request-memo.js';

const counter = () => {
  let times = 0;
  return { read: async () => ++times, times: () => times };
};

describe('once', () => {
  it('reads every time outside a page', async () => {
    const cms = {};
    const { read, times } = counter();
    await once(cms, 'types', read);
    await once(cms, 'types', read);
    expect(times()).toBe(2);
  });

  it('reads once for every part of one page, and again for the next page', async () => {
    const cms = {};
    const { read, times } = counter();
    const page = () => asOnePage(() => Promise.all([once(cms, 'types', read), once(cms, 'types', read), once(cms, 'types', read)]));
    expect(await page()).toEqual([1, 1, 1]);
    expect(await page()).toEqual([2, 2, 2]);
    expect(times()).toBe(2);
  });

  it('keeps what each CMS and each key read apart', async () => {
    const { read, times } = counter();
    await asOnePage(async () => {
      await once({}, 'types', read);
      await once({}, 'types', read);
      const cms = {};
      await once(cms, 'a', read);
      await once(cms, 'b', read);
    });
    expect(times()).toBe(4);
  });

  it('asks again after a read that failed', async () => {
    const cms = {};
    let tries = 0;
    const flaky = async () => {
      tries += 1;
      if (tries === 1) throw new Error('down');
      return tries;
    };
    await asOnePage(async () => {
      await expect(once(cms, 'types', flaky)).rejects.toThrow('down');
      expect(await once(cms, 'types', flaky)).toBe(2);
      expect(await once(cms, 'types', flaky)).toBe(2);
    });
  });
});

describe('readAsOnePage', () => {
  it('draws the rest of the page, read after the middleware returned, as the same page', async () => {
    const cms = {};
    const { read, times } = counter();
    const response = await asOnePage(async () => {
      await once(cms, 'types', read);
      // Astro draws as the body is read: this part of the page asks while it is.
      const body = new ReadableStream<Uint8Array>({
        pull: async (controller) => {
          controller.enqueue(new TextEncoder().encode(String(await once(cms, 'types', read))));
          controller.close();
        },
      }, { highWaterMark: 0 });
      return readAsOnePage(new Response(body, { status: 201, headers: { 'x-kept': 'yes' } }));
    });
    expect(response.status).toBe(201);
    expect(response.headers.get('x-kept')).toBe('yes');
    expect(await response.text()).toBe('1');
    expect(times()).toBe(1);
  });
});
