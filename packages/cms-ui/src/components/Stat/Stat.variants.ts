import { cva } from 'class-variance-authority';

export const statClass = 'flex flex-col gap-1 rounded-xl border border-border bg-card px-5 py-4';
export const statLabelClass = 'text-sm font-medium text-foreground-muted';
export const statValueClass = 'font-display text-3xl font-bold text-foreground';
export const statDetailClass = 'text-sm text-foreground-muted';
/** How the figure moved since the period before: green when that is good, red when it is not, whichever way it went. */
export const statChangeVariants = cva('inline-flex items-center gap-1 text-sm font-medium', {
  variants: {
    tone: {
      good: 'text-success-foreground',
      bad: 'text-error-foreground',
      neutral: 'text-foreground-muted',
    },
  },
  defaultVariants: { tone: 'neutral' },
});
export const statChangeIconClass = 'size-4 shrink-0';
