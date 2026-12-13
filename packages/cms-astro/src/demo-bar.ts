/**
 * The strip a public demo's editor shows its shared person across the top (`velocityCms({ demoBar })`):
 * what is being tried, and where else to go, such as the template's page and how to buy it. The editor adds
 * the way back to the site and its own place itself. Only a demo shows it: a site with no demo visitor
 * (`VELOCITY_CMS_DEMO_VISITOR`) never sends it to the editor.
 */
export interface DemoBarOptions {
  /** What is being tried: "Restaurant template demo". */
  readonly label: string;
  /** Up to four links after the site and the editor. */
  readonly links?: readonly DemoBarLinkOption[];
}

export interface DemoBarLinkOption {
  readonly label: string;
  /** A path of the site, or an `https` address of another. */
  readonly href: string;
  /** The one link the strip leads to, in the brand's colour: buying what is being tried. */
  readonly primary?: boolean;
  /** Left out on a phone, where there is room for few. */
  readonly secondary?: boolean;
}

/** The strip as the editor's page carries it. */
export interface DemoBarConfig {
  readonly label: string;
  readonly links: readonly { readonly label: string; readonly href: string; readonly primary: boolean; readonly secondary: boolean }[];
}

export const DEMO_BAR_MAX_LINKS = 4;
const MAX_LABEL = 80;
const MAX_LINK_LABEL = 40;

/** A path of this site (never `//`, which leaves it) or an `https` address. */
const isDemoBarHref = (href: string): boolean => {
  if (href.startsWith('/')) return !href.startsWith('//') && !href.includes('\\');
  return URL.canParse(href) && new URL(href).protocol === 'https:';
};

const words = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' || trimmed.length > max ? null : trimmed;
};

/** The strip a site describes, checked, or an error that says what to change. */
export function demoBarFrom(options: DemoBarOptions): DemoBarConfig {
  const label = words(options.label, MAX_LABEL);
  if (label === null) throw new Error(`velocityCms({ demoBar }): \`label\` must be words of at most ${MAX_LABEL} characters, such as "Restaurant template demo".`);
  const links = options.links ?? [];
  if (links.length > DEMO_BAR_MAX_LINKS) throw new Error(`velocityCms({ demoBar }): give at most ${DEMO_BAR_MAX_LINKS} links; the editor adds the site and itself.`);
  return {
    label,
    links: links.map((link, index) => {
      const name = words(link.label, MAX_LINK_LABEL);
      if (name === null) throw new Error(`velocityCms({ demoBar }): link ${index + 1} needs a \`label\` of at most ${MAX_LINK_LABEL} characters.`);
      if (typeof link.href !== 'string' || !isDemoBarHref(link.href)) {
        throw new Error(`velocityCms({ demoBar }): link "${name}" must lead to a path of the site, such as "/menu/", or an https address.`);
      }
      return { label: name, href: link.href, primary: link.primary === true, secondary: link.secondary === true };
    }),
  };
}
