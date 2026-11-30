/**
 * Hands the site's plugins to the CMS. Compiled with the site, like every file here, so the
 * site's bundler reads the plugin files; it runs when the server starts, before any request.
 */
import { registerSitePlugins } from '@velocity-astro/cms-astro';
import plugins, { on } from 'virtual:velocity-cms/plugins';

registerSitePlugins(plugins, on);

export const onRequest = (_context: unknown, next: () => Promise<Response>) => next();
