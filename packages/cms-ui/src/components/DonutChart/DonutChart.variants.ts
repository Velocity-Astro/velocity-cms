import { cva } from 'class-variance-authority';

/**
 * Parts of a whole as a ring, with a key beside it. The largest part is the brand colour, the one
 * orange of its card, and each part after it a lighter step of it, so the ring reads as one thing;
 * what is left over ("Other") is grey.
 */
export const donutChartClass = 'flex w-full flex-col items-center gap-5 sm:flex-row sm:items-center';
export const donutChartRingHolderClass = 'relative size-40 shrink-0';
export const donutChartSvgClass = 'size-full -rotate-90';
export const donutChartTrackClass = 'fill-none stroke-background-tertiary';
export const donutChartSliceVariants = cva('fill-none transition-all motion-slide', {
  variants: {
    shade: {
      0: 'stroke-brand-fill',
      1: 'stroke-brand-fill/75',
      2: 'stroke-brand-fill/55',
      3: 'stroke-brand-fill/40',
      4: 'stroke-brand-fill/25',
      5: 'stroke-foreground-subtle',
    },
  },
  defaultVariants: { shade: 0 },
});
export const donutChartCentreClass = 'absolute inset-0 flex flex-col items-center justify-center text-center';
export const donutChartCentreValueClass = 'font-display text-2xl font-bold text-foreground tabular-nums';
export const donutChartCentreLabelClass = 'text-xs text-foreground-muted';
export const donutChartKeyClass = 'flex w-full min-w-0 flex-col gap-2.5';
export const donutChartKeyRowClass = 'flex items-center gap-2.5 text-sm';
export const donutChartSwatchVariants = cva('size-2.5 shrink-0 rounded-full', {
  variants: {
    shade: {
      0: 'bg-brand-fill',
      1: 'bg-brand-fill/75',
      2: 'bg-brand-fill/55',
      3: 'bg-brand-fill/40',
      4: 'bg-brand-fill/25',
      5: 'bg-foreground-subtle',
    },
  },
  defaultVariants: { shade: 0 },
});
export const donutChartKeyLabelClass = 'min-w-0 flex-1 truncate text-foreground-secondary';
export const donutChartKeyValueClass = 'font-semibold text-foreground tabular-nums';
export const donutChartKeyShareClass = 'w-12 text-end text-foreground-muted tabular-nums';

/** What the ring shows, said as a list for screen readers: the ring is only a picture of it. */
export const donutChartListClass = 'sr-only';

export type DonutShade = 0 | 1 | 2 | 3 | 4 | 5;
