import { describe, expect, it } from 'vitest';
import { CHECKOUT_CLIENT, checkoutLink } from './checkout.js';

/** Runs the checkout script against a page of one link, as far as the script looks at a page. */
function pageWith(href: string, cookie: string, marked = false) {
  class Element {
    href = href;
    closest() {
      return this;
    }
    hasAttribute(name: string) {
      return marked && name === 'data-cms-checkout';
    }
  }
  const link = new Element();
  const listeners: Record<string, (event: { target: unknown }) => void> = {};
  const document = { cookie, addEventListener: (type: string, listener: (event: { target: unknown }) => void) => (listeners[type] = listener) };
  new Function('window', 'document', 'Element', CHECKOUT_CLIENT)({}, document, Element);
  return { link, click: () => listeners['click']?.({ target: link }) };
}

describe('the checkout script', () => {
  const cookie = 'theme=dark; _ga=GA1.1.55.66; _ga_XSXKTE2W15=GS2.1.s77$o3$g1$t80$j0$l0$h0';

  it('writes the visitor\'s Google Analytics ids into a Polar checkout link as it is followed', () => {
    const page = pageWith('https://buy.polar.sh/polar_cl_abc?discount_code=LAUNCH', cookie);
    page.click();
    expect(page.link.href).toBe('https://buy.polar.sh/polar_cl_abc?discount_code=LAUNCH&reference_id=ga%3A55.66%3A77');
  });

  it('leaves alone a link elsewhere, one with its own reference, and a visitor Google Analytics does not keep', () => {
    for (const [href, cookies] of [
      ['https://elsewhere.example/buy', cookie],
      ['https://buy.polar.sh/polar_cl_abc?reference_id=mine', cookie],
      ['https://buy.polar.sh/polar_cl_abc', 'theme=dark'],
      ['http://buy.polar.sh/polar_cl_abc', cookie],
    ] as const) {
      const page = pageWith(href, cookies);
      page.click();
      expect(page.link.href).toBe(href);
    }
  });

  it('treats a link marked data-cms-checkout as a checkout, whatever its host', () => {
    const page = pageWith('https://pay.example/checkout', '_ga=GA1.1.55.66', true);
    page.click();
    expect(page.link.href).toBe('https://pay.example/checkout?reference_id=ga%3A55.66');
  });
});

describe('checkoutLink', () => {
  it('does the same for a route that sends a visitor on, from the cookies the request carries', () => {
    const request = new Request('https://shop.example/buy/lifetime/', { headers: { cookie: '_ga=GA1.1.55.66' } });
    expect(checkoutLink(request, 'https://buy.polar.sh/polar_cl_abc')).toBe('https://buy.polar.sh/polar_cl_abc?reference_id=ga%3A55.66');
    expect(checkoutLink(new Request('https://shop.example/buy/'), 'https://buy.polar.sh/polar_cl_abc')).toBe('https://buy.polar.sh/polar_cl_abc');
  });
});
