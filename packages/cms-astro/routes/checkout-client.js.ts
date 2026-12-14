import type { APIRoute } from 'astro';
import { CHECKOUT_CLIENT } from '@velocity-astro/cms-astro';

export const prerender = false;

/** The script that marks checkout links with the visitor's Google Analytics ids. See `src/checkout.ts`. */
export const GET: APIRoute = () =>
  new Response(CHECKOUT_CLIENT, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
