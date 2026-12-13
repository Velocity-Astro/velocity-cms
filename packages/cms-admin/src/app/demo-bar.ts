/** The strip a public demo's editor shows its shared person across the top, as the site describes it (`velocityCms({ demoBar })`). */
export interface EditorDemoBar {
  /** What is being tried: "Restaurant template demo". */
  readonly label: string;
  /** Where else to go, after the site and the editor, which the editor adds itself. */
  readonly links: readonly { readonly label: string; readonly href: string; readonly primary: boolean; readonly secondary: boolean }[];
}

/** The strip from the page's config, or nothing when it is missing or not of the right shape. */
export function demoBarOf(value: unknown): EditorDemoBar | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { label, links } = value as Record<string, unknown>;
  if (typeof label !== 'string' || label === '' || !Array.isArray(links)) return undefined;
  const kept = links.flatMap((link: unknown) => {
    if (typeof link !== 'object' || link === null) return [];
    const { label: name, href, primary, secondary } = link as Record<string, unknown>;
    if (typeof name !== 'string' || name === '' || typeof href !== 'string') return [];
    // The server checked each address; a page that says otherwise is not followed off the site.
    if (!(href.startsWith('/') && !href.startsWith('//')) && !href.startsWith('https://')) return [];
    return [{ label: name, href, primary: primary === true, secondary: secondary === true }];
  });
  return { label, links: kept };
}
