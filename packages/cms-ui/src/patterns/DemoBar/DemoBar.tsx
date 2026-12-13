import { X } from 'lucide-react';
import { IconButton } from '../../components/IconButton/index.js';
import { demoBarClass, demoBarItemVariants, demoBarLabelClass, demoBarLinkVariants, demoBarListClass, demoBarNavClass } from './DemoBar.variants.js';

export interface DemoBarLink {
  readonly id: string;
  readonly label: string;
  /** Where it leads: a path of the site or an address of another. */
  readonly href: string;
  /** The place the visitor is in now, such as the editor itself. */
  readonly isCurrent?: boolean;
  /** The one link the strip leads to, in the brand's colour. */
  readonly isPrimary?: boolean;
  /** Left out on a phone, where the strip has room for few. */
  readonly isSecondary?: boolean;
}

export interface DemoBarProps {
  /** What the visitor is trying: "Restaurant template demo". Left out on a phone. */
  readonly label: string;
  /** What the links are, for screen readers: "This demo". */
  readonly navLabel: string;
  readonly links: readonly DemoBarLink[];
  /** What the button that hides the strip does: "Hide this bar". */
  readonly hideLabel: string;
  readonly onHide: () => void;
}

/**
 * A strip across the top of a public demo's editor: what is being tried, the way back to the site, and how to
 * buy what is being tried. Only a demo shows it. Every link loads a page, as a plain link does, and never goes
 * through the editor's router: "/" is the site's home page here, not the editor's.
 */
export function DemoBar({ label, navLabel, links, hideLabel, onHide }: DemoBarProps) {
  return (
    <div className={demoBarClass}>
      <p className={demoBarLabelClass}>{label}</p>
      <nav aria-label={navLabel} className={demoBarNavClass}>
        <ul className={demoBarListClass}>
          {links.map((link) => (
            <li key={link.id} className={demoBarItemVariants({ isSecondary: link.isSecondary === true })}>
              <a
                href={link.href}
                className={demoBarLinkVariants({ tone: link.isPrimary === true ? 'brand' : link.isCurrent === true ? 'current' : 'plain' })}
                {...(link.isCurrent === true && { 'aria-current': 'page' as const })}
              >
                {link.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <IconButton size="sm" icon={X} label={hideLabel} onPress={onHide} />
    </div>
  );
}
