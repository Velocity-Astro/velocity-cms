import { cva } from 'class-variance-authority';

/**
 * A run of values as a line over the time it covers, drawn in the theme's own colours. The line
 * is the one orange of a screen when the chart says `brand`, and the text colour otherwise; the
 * period before, when it is shown, is a quiet dashed line under it.
 */
export const trendChartClass = 'flex w-full flex-col gap-2 motion-rise';
export const trendChartPlotClass = 'relative h-40 w-full border-b border-border';
export const trendChartSvgClass = 'absolute inset-0 size-full overflow-visible';
export const trendChartGridClass = 'stroke-border-subtle';
export const trendChartLineVariants = cva('fill-none', {
  variants: { tone: { brand: 'stroke-brand-fill', neutral: 'stroke-foreground-secondary' } },
  defaultVariants: { tone: 'brand' },
});
export const trendChartAreaVariants = cva('stroke-none', {
  variants: { tone: { brand: 'fill-brand-fill/15', neutral: 'fill-foreground-subtle/20' } },
  defaultVariants: { tone: 'brand' },
});
export const trendChartBeforeClass = 'fill-none stroke-foreground-subtle';
export const trendChartAxisClass = 'flex w-full justify-between gap-2 text-xs text-foreground-muted tabular-nums';
export const trendChartLegendClass = 'flex flex-wrap items-center gap-4 text-xs text-foreground-muted';
export const trendChartKeyClass = 'inline-flex items-center gap-1.5';
export const trendChartSwatchVariants = cva('h-0.5 w-4 rounded-full', {
  variants: { tone: { brand: 'bg-brand-fill', neutral: 'bg-foreground-secondary', before: 'bg-foreground-subtle' } },
  defaultVariants: { tone: 'brand' },
});

/** What the chart shows, said as a list for screen readers: the line is only a picture of it. */
export const trendChartListClass = 'sr-only';
