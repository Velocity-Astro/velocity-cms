import { checkoutWithVisitor } from '@velocity-astro/cms-plugins';

/** What a page with buy buttons runs: `<script src={CHECKOUT_SCRIPT} defer>`. */
export const CHECKOUT_SCRIPT = '/cms-checkout.js';

/**
 * What a page with buy buttons runs (`/cms-checkout.js`), so a sale made on a payment provider's
 * own checkout page is credited in Google Analytics to the visit that led to it. As a link to a
 * checkout is followed (Polar's: `buy.polar.sh`, `polar.sh`, and their sandbox), the visitor's
 * Google Analytics ids are written into it as `reference_id`, which the provider keeps on the
 * order and the Analytics plugin reads when the provider says the order was paid. A link marked
 * `data-cms-checkout` is treated the same, whatever its host.
 *
 * Only ids Google Analytics itself keeps in its cookies are written, and only when those cookies
 * are there: a visitor who said no to measuring, or blocks it, carries nothing. A link that
 * already says `reference_id` is left as it is. Nothing is sent anywhere by this script.
 */
export const CHECKOUT_CLIENT = `
const HOSTS = ['buy.polar.sh', 'polar.sh', 'sandbox.polar.sh', 'sandbox-api.polar.sh', 'api.polar.sh'];

function cookies() {
  const jar = new Map();
  for (const part of document.cookie.split(';')) {
    const at = part.indexOf('=');
    if (at > 0) jar.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return jar;
}

function reference() {
  const jar = cookies();
  const ga = (jar.get('_ga') || '').split('.');
  const client = ga.slice(-2).join('.');
  if (ga.length < 4 || !/^\\d{1,20}\\.\\d{1,20}$/.test(client)) return null;
  const streams = [...jar.entries()].filter(([name]) => name.startsWith('_ga_'));
  let session;
  if (streams.length === 1) {
    const value = streams[0][1];
    const found = value.startsWith('GS2.') ? (/^GS2\\.\\d+\\.s(\\d{1,20})/.exec(value) || [])[1] : value.startsWith('GS1.') ? value.split('.')[2] : undefined;
    if (found && /^\\d{1,20}$/.test(found)) session = found;
  }
  return 'ga:' + client + (session ? ':' + session : '');
}

function mark(event) {
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!link) return;
  let url;
  try {
    url = new URL(link.href);
  } catch {
    return;
  }
  const isCheckout = link.hasAttribute('data-cms-checkout') || HOSTS.includes(url.hostname.toLowerCase());
  if (url.protocol !== 'https:' || !isCheckout || url.searchParams.has('reference_id')) return;
  const ref = reference();
  if (!ref) return;
  url.searchParams.set('reference_id', ref);
  link.href = url.toString();
}

const w = window;
if (!w.__velocityCmsCheckout) {
  w.__velocityCmsCheckout = true;
  // Before the browser follows the link, by mouse, keyboard or a middle click.
  document.addEventListener('click', mark, { capture: true });
  document.addEventListener('auxclick', mark, { capture: true });
  document.addEventListener('contextmenu', mark, { capture: true });
}
`;

/**
 * A checkout address with the visitor's Google Analytics ids in it, for a route of the site that
 * sends a visitor on to a checkout (`/buy/…`): the same as `/cms-checkout.js` does for a link,
 * from the cookies the request carries. Left as it is when it is no checkout, already has a
 * reference, or the visitor has no Google Analytics cookie.
 */
export function checkoutLink(request: Request, address: string): string {
  return checkoutWithVisitor(address, request.headers.get('cookie'));
}
