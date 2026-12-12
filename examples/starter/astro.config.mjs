import { defineConfig, memoryCache } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import { cacheCloudflare } from '@astrojs/cloudflare/cache';
import node from '@astrojs/node';
import velocityCms from '@velocity-astro/cms-astro';

const onCloudflare = process.env.DEPLOY_TARGET === 'cloudflare' || Boolean(process.env.WORKERS_CI);

export default defineConfig({
  // The site's address. Sign-in links lead here once the site is deployed.
  site: process.env.SITE_URL || 'http://localhost:4321',
  // The editor and live pages run on a server: Node, or Cloudflare Workers with DEPLOY_TARGET=cloudflare
  // (which `npx velocity-cms deploy cloudflare` sets) or in Cloudflare's own builds (WORKERS_CI).
  adapter: onCloudflare ? cloudflare() : node({ mode: 'standalone' }),
  // CMS_SITES is for `npm run check:hosted`, which runs two sites from this one copy. A site of its own leaves it unset.
  // A copy that runs many sites must also say which host names it answers to: Astro takes a request's
  // host name at its word only when it is listed here, and a site is chosen by that name.
  ...(process.env.CMS_SITES && { security: { allowedDomains: [{ hostname: '**.test' }] } }),
  integrations: [velocityCms({ siteName: 'Starter', entryPages: ['pages'], pluginsOn: ['seo'], ...(process.env.CMS_SITES && { sites: process.env.CMS_SITES }) })],
  // A page drawn from the CMS is kept until a publish clears it. A day is the backstop.
  // On Workers the pages are kept by Cloudflare's own cache, which every copy of the Worker shares.
  cache: { provider: onCloudflare ? cacheCloudflare() : memoryCache() },
  routeRules: { '/[...path]': { maxAge: 86400, tags: ['cms'] } },
});
