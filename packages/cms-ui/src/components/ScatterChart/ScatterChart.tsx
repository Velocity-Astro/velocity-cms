import { useId } from "react";
import {
  scatterChartAxisNameClass,
  scatterChartBodyClass,
  scatterChartClass,
  scatterChartColumnClass,
  scatterChartDotVariants,
  scatterChartGridClass,
  scatterChartGuideClass,
  scatterChartKeyClass,
  scatterChartLegendClass,
  scatterChartListClass,
  scatterChartPlotClass,
  scatterChartSvgClass,
  scatterChartSwatchVariants,
  scatterChartXAxisClass,
  scatterChartYAxisClass,
} from "./ScatterChart.variants.js";

export interface ScatterChartPoint {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** Drawn in the screen's orange: the ones worth a look. */
  readonly isMarked?: boolean;
  /** How large, from 0 to 1: how much it counts, such as how often a page was shown. */
  readonly weight?: number;
  /** The point in words, shown when it is pointed at and read by screen readers: "Oak Lane: place 4.2, 1.1% clicked". */
  readonly valueText: string;
}

export interface ScatterChartAxis {
  readonly min: number;
  readonly max: number;
  /** What the axis measures: "Average place". */
  readonly label: string;
  /** Labels spread evenly from `min` to `max`, first to last: `['1', '10', '20', '30']`. */
  readonly ticks: readonly string[];
}

export interface ScatterChartProps {
  /** What the chart shows, for screen readers: "Pages by place and click-through". */
  readonly label: string;
  readonly points: readonly ScatterChartPoint[];
  readonly x: ScatterChartAxis;
  readonly y: ScatterChartAxis;
  /** What is usual, as `[x, y]` pairs in order of `x`, drawn as a dashed line under the dots. */
  readonly guide?: readonly (readonly [number, number])[];
  /** What the marks mean, shown as a key: `{ marked: 'Clicked less than usual', other: 'Other pages', guide: 'Usual for the place' }`. */
  readonly legend?: {
    readonly marked: string;
    readonly other: string;
    readonly guide?: string;
  };
}

/** Where a value sits along an axis, out of 100, kept inside the plot. */
function along(value: number, axis: ScatterChartAxis): number {
  const span = axis.max - axis.min;
  if (span <= 0) return 0;
  return Math.min(100, Math.max(0, ((value - axis.min) / span) * 100));
}

const SMALLEST = 7;
const LARGEST = 16;

/**
 * Things placed by two figures, as dots: pages by their place in search against how often they
 * are clicked, so the ones far below what is usual stand out. Each dot says what it is when it
 * is pointed at, and the whole chart is also a list screen readers read.
 */
export function ScatterChart({
  label,
  points,
  x,
  y,
  guide,
  legend,
}: ScatterChartProps) {
  const titleId = useId();
  const at = (point: { readonly x: number; readonly y: number }) =>
    [along(point.x, x), 100 - along(point.y, y)] as const;
  const guideLine =
    guide && guide.length > 1
      ? guide
          .map(([gx, gy]) =>
            at({ x: gx, y: gy })
              .map((value) => value.toFixed(2))
              .join(","),
          )
          .join(" ")
      : null;
  // The quiet ones first, so a marked dot is drawn over them.
  const ordered = [...points].sort(
    (a, b) => Number(a.isMarked === true) - Number(b.isMarked === true),
  );

  return (
    <figure className={scatterChartClass} aria-labelledby={titleId}>
      <figcaption id={titleId} className={scatterChartListClass}>
        {label}
      </figcaption>
      <ul className={scatterChartListClass}>
        {points.map((point) => (
          <li key={point.id}>{point.valueText}</li>
        ))}
      </ul>
      <div aria-hidden className={scatterChartBodyClass}>
        <div className={scatterChartYAxisClass}>
          {y.ticks.map((tick, index) => (
            <span key={`${tick}-${String(index)}`}>{tick}</span>
          ))}
        </div>
        <div className={scatterChartColumnClass}>
          <div className={scatterChartPlotClass}>
            <svg
              className={scatterChartSvgClass}
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              focusable="false"
            >
              {[25, 50, 75].map((line) => (
                <line
                  key={line}
                  className={scatterChartGridClass}
                  x1="0"
                  x2="100"
                  y1={line}
                  y2={line}
                  strokeDasharray="2 4"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {guideLine && (
                <polyline
                  className={scatterChartGuideClass}
                  points={guideLine}
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {ordered.map((point) => {
                const [left, top] = at(point);
                const size =
                  SMALLEST +
                  (LARGEST - SMALLEST) *
                    Math.min(1, Math.max(0, point.weight ?? 0));
                // A line of no length with round ends is a circle that keeps its shape however the plot is stretched.
                return (
                  <path
                    key={point.id}
                    className={scatterChartDotVariants({
                      isMarked: point.isMarked === true,
                    })}
                    d={`M${left.toFixed(2)} ${top.toFixed(2)}h0`}
                    strokeWidth={size}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  >
                    <title>{point.valueText}</title>
                  </path>
                );
              })}
            </svg>
          </div>
          <div className={scatterChartXAxisClass}>
            {x.ticks.map((tick, index) => (
              <span key={`${tick}-${String(index)}`}>{tick}</span>
            ))}
          </div>
          <span className={scatterChartAxisNameClass}>
            {x.label} · {y.label}
          </span>
        </div>
      </div>
      {legend && (
        <div aria-hidden className={scatterChartLegendClass}>
          <span className={scatterChartKeyClass}>
            <span className={scatterChartSwatchVariants({ kind: "marked" })} />
            {legend.marked}
          </span>
          <span className={scatterChartKeyClass}>
            <span className={scatterChartSwatchVariants({ kind: "other" })} />
            {legend.other}
          </span>
          {legend.guide !== undefined && guideLine && (
            <span className={scatterChartKeyClass}>
              <span className={scatterChartSwatchVariants({ kind: "guide" })} />
              {legend.guide}
            </span>
          )}
        </div>
      )}
    </figure>
  );
}
