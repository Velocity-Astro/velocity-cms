import { cva } from 'class-variance-authority';

/**
 * A run of values as a line over the time it covers, drawn in the theme's own colours. The line
 * is the one orange of a screen when the chart says `brand`, and the text colour otherwise; the
 * period before, when it is shown, is a quiet dashed line under it.
 */
export const trendChartClass = 'flex w-full flex-col gap-2 motion-rise';
export const trendChartPlotClass = 'relative h-48 w-full';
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

/** Where the chart that can be pointed at is drawn, over the picture drawn first. */
export const trendChartCanvasClass = 'trend-chart absolute inset-0';
/** The figures of the day pointed at, beside the pointer. */
export const trendChartLiveVariants = cva('pointer-events-none absolute top-2 left-0 layer-toast transition-opacity motion-fast', {
  variants: { isShown: { true: 'opacity-100', false: 'opacity-0' } },
  defaultVariants: { isShown: false },
});
export const trendChartTipClass = 'flex flex-col gap-0.5 rounded-md bg-foreground px-2.5 py-1.5 text-xs whitespace-nowrap text-background shadow-md';
export const trendChartTipLineClass = 'font-semibold';
export const trendChartTipMutedClass = 'opacity-75';

/**
 * Elements never seen, whose colours and type are read to draw the chart in the theme: a canvas
 * takes colours as values, not classes.
 */
export const trendChartProbeClass = 'pointer-events-none invisible absolute size-0 overflow-hidden';
export const trendChartProbeVariants = cva('', {
  variants: {
    part: {
      line: 'text-brand-fill',
      lineNeutral: 'text-foreground-secondary',
      area: 'text-brand-fill/15',
      areaNeutral: 'text-foreground-subtle/20',
      before: 'text-foreground-subtle',
      grid: 'text-border',
      text: 'text-xs text-foreground-muted tabular-nums',
      ground: 'text-card',
    },
  },
});
