import { cva, type VariantProps } from 'class-variance-authority';

export const dialogOverlayVariants = cva('fixed inset-0 layer-overlay flex bg-scrim motion-scrim', {
  variants: {
    placement: {
      center: 'items-center justify-center p-4',
      // From a tablet up the panel floats inside the window's edge, as the editor's own frame does.
      side: 'justify-end md:p-2',
    },
  },
  defaultVariants: { placement: 'center' },
});

// A column, so the window's height limit reaches its content and the body scrolls inside it.
export const dialogVariants = cva('flex w-full flex-col overflow-hidden border-border bg-background-elevated shadow-xl outline-none', {
  variants: {
    placement: {
      center: 'max-h-full rounded-lg border motion-pop',
      side: 'h-full border-l motion-sheet md:rounded-xl md:border',
    },
    size: {
      sm: 'max-w-sm',
      md: 'max-w-lg',
      lg: 'max-w-2xl',
    },
  },
  compoundVariants: [
    // A panel at the side holds more than a dialog in the middle, so each size is a step wider.
    { placement: 'side', size: 'sm', class: 'md:max-w-md' },
    { placement: 'side', size: 'md', class: 'md:max-w-xl' },
    { placement: 'side', size: 'lg', class: 'md:max-w-3xl' },
  ],
  defaultVariants: { placement: 'center', size: 'md' },
});

export const dialogContentVariants = cva('flex min-h-0 flex-col outline-none', {
  variants: {
    placement: {
      center: '',
      side: 'h-full',
    },
  },
  defaultVariants: { placement: 'center' },
});

/** The top of the dialog: what it is about, and the way out. A panel at the side sets it apart with a line. */
export const dialogHeaderVariants = cva('flex shrink-0 items-start gap-3', {
  variants: {
    placement: {
      center: 'px-6 pt-5 pb-2',
      side: 'border-b border-border px-5 py-4 sm:px-6',
    },
  },
  defaultVariants: { placement: 'center' },
});
/** What stands before the title: an icon on a tile in the editor's accent. */
export const dialogIconClass = 'flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent-light text-brand-text';
export const dialogHeadingClass = 'flex min-w-0 flex-1 flex-col gap-0.5';
export const dialogKickerClass = 'truncate text-xs font-medium tracking-wide text-foreground-subtle uppercase';
export const dialogTitleRowClass = 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1';
export const dialogTitleVariants = cva('min-w-0 font-semibold tracking-tight text-foreground', {
  variants: {
    placement: {
      center: 'pt-1 text-lg',
      side: 'text-xl break-words',
    },
  },
  defaultVariants: { placement: 'center' },
});
export const dialogDescriptionClass = 'text-sm break-words text-foreground-muted';
export const dialogCloseClass = 'shrink-0';

export const dialogBodyVariants = cva('min-h-0 flex-1 overflow-auto text-base text-foreground-secondary', {
  variants: {
    placement: {
      center: 'px-6 py-2',
      side: 'px-5 py-6 sm:px-6',
    },
  },
  defaultVariants: { placement: 'center' },
});

/** The dialog's buttons. At the side they sit on a bar of their own, always in view under what scrolls. */
export const dialogFooterVariants = cva('flex shrink-0 flex-wrap items-center gap-2', {
  variants: {
    placement: {
      center: 'px-6 pt-4 pb-5',
      side: 'border-t border-border bg-background-secondary px-5 py-3 sm:px-6',
    },
  },
  defaultVariants: { placement: 'center' },
});
/** A button that stands apart at the start of the footer, such as Delete. */
export const dialogFooterStartClass = 'mr-auto flex items-center gap-2';
export const dialogFooterEndClass = 'ml-auto flex flex-wrap items-center justify-end gap-2';

export type DialogVariants = VariantProps<typeof dialogVariants>;
