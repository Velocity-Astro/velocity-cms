import { useId } from 'react';
import {
  trendChartAreaVariants,
  trendChartAxisClass,
  trendChartBeforeClass,
  trendChartClass,
  trendChartGridClass,
  trendChartKeyClass,
  trendChartLegendClass,
  trendChartLineVariants,
  trendChartListClass,
  trendChartPlotClass,
  trendChartSvgClass,
  trendChartSwatchVariants,
} from './TrendChart.variants.js';

export interface TrendChartPoint {
  readonly id: string;
  /** When it is, as short as it can be said: "Nov 3". Shown under the line at its start, middle and end. */
  readonly label: string;
  readonly value: number;
  /** The point in words, for screen readers: "Monday 3 November: 214 visitors". */
  readonly valueText: string;
}

export interface TrendChartProps {
  /** What the chart shows, for screen readers: "Visitors a day, last 28 days". */
  readonly label: string;
  readonly points: readonly TrendChartPoint[];
  /** The same run of days in the period before, oldest first, drawn as a quiet dashed line under this one. */
  readonly before?: readonly number[];
  /** What the two lines are, shown as a key when there are two: `{ now: 'Last 28 days', before: 'The 28 days before' }`. */
  readonly legend?: { readonly now: string; readonly before: string };
  /** `brand` draws the line in the one orange of a screen; `neutral` in the text colour, for a screen that spends its orange elsewhere. */
  readonly tone?: 'brand' | 'neutral';
}

/** The height the line is drawn in, out of 100, so the highest point never touches the top. */
const TOP = 8;

/** Where each value sits, as `x,y` in a box as wide as the run is long and 100 high. */
function coordinates(values: readonly number[], most: number): string[] {
  return values.map((value, index) => `${index},${(100 - (most <= 0 ? 0 : (Math.max(0, value) / most) * (100 - TOP))).toFixed(2)}`);
}

/**
 * A run of values over time, as a line: visitors a day, clicks a day. It shows the shape of a
 * period, not its figures: put those in a `Stat` or a `Table`. What it shows is also a list
 * screen readers read, each point with its value in words.
 */
export function TrendChart({ label, points, before, legend, tone = 'brand' }: TrendChartProps) {
  const titleId = useId();
  const values = points.map((point) => point.value);
  const earlier = before && before.length > 0 ? before.slice(0, Math.max(points.length, 1)) : null;
  const most = Math.max(0, ...values, ...(earlier ?? []));
  // One point still draws a line: across the whole width.
  const width = Math.max(points.length - 1, 1);
  const drawn = points.length === 1 ? [...values, ...values] : values;
  const line = coordinates(drawn, most);
  const beforeLine = earlier ? coordinates(earlier.length === 1 ? [...earlier, ...earlier] : earlier, most) : null;
  const first = points[0];
  const middle = points.length > 2 ? points[Math.floor((points.length - 1) / 2)] : undefined;
  const last = points.length > 1 ? points[points.length - 1] : undefined;

  return (
    <figure className={trendChartClass} aria-labelledby={titleId}>
      <figcaption id={titleId} className={trendChartListClass}>
        {label}
      </figcaption>
      <ul className={trendChartListClass}>
        {points.map((point) => (
          <li key={point.id}>{point.valueText}</li>
        ))}
      </ul>
      <div aria-hidden className={trendChartPlotClass}>
        <svg className={trendChartSvgClass} viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" focusable="false">
          <line className={trendChartGridClass} x1="0" x2={width} y1={TOP} y2={TOP} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
          <line className={trendChartGridClass} x1="0" x2={width} y1={(100 + TOP) / 2} y2={(100 + TOP) / 2} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
          {points.length > 0 && <polygon className={trendChartAreaVariants({ tone })} points={`0,100 ${line.join(' ')} ${width},100`} />}
          {beforeLine && <polyline className={trendChartBeforeClass} points={beforeLine.join(' ')} strokeWidth="1.5" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
          {points.length > 0 && <polyline className={trendChartLineVariants({ tone })} points={line.join(' ')} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        </svg>
      </div>
      <div aria-hidden className={trendChartAxisClass}>
        <span>{first?.label}</span>
        {middle && <span>{middle.label}</span>}
        {last && <span>{last.label}</span>}
      </div>
      {earlier && legend && (
        <div aria-hidden className={trendChartLegendClass}>
          <span className={trendChartKeyClass}>
            <span className={trendChartSwatchVariants({ tone })} />
            {legend.now}
          </span>
          <span className={trendChartKeyClass}>
            <span className={trendChartSwatchVariants({ tone: 'before' })} />
            {legend.before}
          </span>
        </div>
      )}
    </figure>
  );
}
