import { cva, type VariantProps } from 'class-variance-authority';

/** How things stand, in a quiet card: one line each, split by hairlines. */
export const statusListClass = 'flex flex-col divide-y divide-border rounded-lg border border-border bg-background-secondary';
export const statusItemClass = 'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm';
export const statusLabelClass = 'flex min-w-0 flex-1 items-center gap-2.5 font-medium text-foreground';
export const statusValueClass = 'min-w-0 text-foreground-muted';
export const statusDotVariants = cva('size-2 shrink-0 rounded-full', {
  variants: {
    tone: {
      success: 'bg-success',
      warning: 'bg-warning',
      danger: 'bg-error',
      neutral: 'bg-foreground-subtle',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export type StatusTone = NonNullable<VariantProps<typeof statusDotVariants>['tone']>;
