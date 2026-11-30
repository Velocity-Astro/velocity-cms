import { cva } from 'class-variance-authority';

/**
 * Things placed by two figures, as dots: pages by their place in search and how often they are
 * clicked. A marked dot is the one orange of the screen; the rest are quiet. A guide (what is
 * usual) is a dashed line under them.
 */
export const scatterChartClass = 'flex w-full flex-col gap-2 motion-rise';
export const scatterChartBodyClass = 'flex w-full items-start gap-2';
export const scatterChartColumnClass = 'flex min-w-0 flex-1 flex-col gap-1';
export const scatterChartPlotClass = 'relative h-56 w-full border-b border-l border-border-subtle';
export const scatterChartSvgClass = 'absolute inset-0 size-full overflow-visible';
export const scatterChartGridClass = 'stroke-border-subtle';
export const scatterChartGuideClass = 'fill-none stroke-foreground-subtle';
export const scatterChartDotVariants = cva('fill-none transition-opacity motion-fast hover:opacity-100', {
  variants: { isMarked: { true: 'stroke-brand-fill opacity-90', false: 'stroke-foreground-subtle opacity-70' } },
  defaultVariants: { isMarked: false },
});
export const scatterChartYAxisClass = 'flex h-56 shrink-0 flex-col-reverse justify-between text-right text-xs text-foreground-muted tabular-nums';
export const scatterChartXAxisClass = 'flex w-full justify-between gap-2 text-xs text-foreground-muted tabular-nums';
export const scatterChartAxisNameClass = 'text-center text-xs text-foreground-muted';
export const scatterChartLegendClass = 'flex flex-wrap items-center gap-4 text-xs text-foreground-muted';
export const scatterChartKeyClass = 'inline-flex items-center gap-1.5';
export const scatterChartSwatchVariants = cva('', {
  variants: { kind: { marked: 'size-2.5 rounded-full bg-brand-fill', other: 'size-2.5 rounded-full bg-foreground-subtle', guide: 'h-0.5 w-4 rounded-full bg-foreground-subtle' } },
  defaultVariants: { kind: 'other' },
});

/** What the chart shows, said as a list for screen readers: the dots are only a picture of it. */
export const scatterChartListClass = 'sr-only';
