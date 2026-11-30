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
/** A change given as a badge: the figure in a coloured pill with its arrow, then the rest in words. */
export const statChangeRowClass = 'inline-flex flex-wrap items-center gap-2 text-sm';
export const statBadgeVariants = cva('inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-semibold whitespace-nowrap tabular-nums', {
  variants: {
    tone: {
      good: 'bg-success-light text-success-foreground',
      bad: 'bg-error-light text-error-foreground',
      neutral: 'bg-secondary text-secondary-foreground',
    },
  },
  defaultVariants: { tone: 'neutral' },
});
export const statBadgeIconClass = 'size-3.5 shrink-0';
export const statChangeRestClass = 'text-foreground-muted';
