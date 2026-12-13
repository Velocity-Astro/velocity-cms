import { cva, type VariantProps } from 'class-variance-authority';

/**
 * A strip across the top of the window, on the rail's dark ground whatever the editor's theme, so it
 * reads as the window's own edge and never as part of a screen. One row on every window.
 */
export const demoBarClass = 'dark flex h-12 shrink-0 items-center gap-2 bg-rail px-3 text-sm text-rail-foreground md:px-4';
/** What the visitor is trying: on a phone it gives its room to the links. */
export const demoBarLabelClass = 'hidden min-w-0 flex-1 truncate font-medium sm:block';
export const demoBarNavClass = 'flex min-w-0 flex-1 items-center justify-end gap-1 sm:flex-none';
export const demoBarListClass = 'flex min-w-0 items-center gap-1';
/** A link a phone can do without is left out there. */
export const demoBarItemVariants = cva('', {
  variants: { isSecondary: { true: 'hidden sm:flex', false: 'flex' } },
  defaultVariants: { isSecondary: false },
});
export const demoBarLinkVariants = cva(
  [
    'inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-md px-3 font-medium transition-colors motion-fast',
    'outline-none focus-visible:ring-2 focus-visible:ring-rail-foreground',
  ],
  {
    variants: {
      tone: {
        plain: 'text-rail-muted hover:bg-rail-hover hover:text-rail-foreground',
        current: 'bg-rail-current text-rail-foreground',
        /** The brand's colour: the one link the strip leads to, buying the template. */
        brand: 'bg-brand-fill text-brand-ink hover:bg-brand-fill-hover',
      },
    },
    defaultVariants: { tone: 'plain' },
  },
);
export type DemoBarLinkVariants = VariantProps<typeof demoBarLinkVariants>;
