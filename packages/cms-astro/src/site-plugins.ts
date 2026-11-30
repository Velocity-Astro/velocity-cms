import { catalogue } from '@velocity-astro/cms-plugins';

/**
 * The plugins a site named in its config. They are the site's own files, so the site's bundler
 * reads them: a small file compiled with the site hands them over here when the server starts,
 * and the site's one connection starts them before anything reads content.
 */
let plugins: readonly unknown[] = [];
/** The plugins that come with the CMS which this site starts switched on (`velocityCms({ pluginsOn })`). */
let startOn: ReadonlySet<string> = new Set();

/** Called once by the file the integration adds, before any request is answered. */
export function registerSitePlugins(found: readonly unknown[], on: readonly string[] = []): void {
  plugins = found;
  startOn = new Set(on);
}

export const sitePlugins = (): readonly unknown[] => plugins;

const nameOf = (plugin: unknown) => (typeof plugin === 'object' && plugin !== null && 'name' in plugin ? plugin.name : undefined);

/**
 * Every plugin a site has: the ones its config names, then the ones that come with the CMS,
 * which wait switched off for an owner to activate, unless the site names them in `pluginsOn`:
 * those start on, and an owner may still switch them off. A site's own plugin wins a name, so a
 * developer can put their own in place of one that ships.
 */
export function allPlugins(): readonly unknown[] {
  const taken = new Set(plugins.map(nameOf));
  const shipped = catalogue.filter((plugin) => !taken.has(plugin.name)).map((plugin) => (startOn.has(plugin.name) ? { ...plugin, enabledByDefault: true } : plugin));
  return [...plugins, ...shipped];
}
