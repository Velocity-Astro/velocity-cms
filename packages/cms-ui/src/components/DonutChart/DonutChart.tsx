import { useId } from 'react';
import {
  donutChartCentreClass,
  donutChartCentreLabelClass,
  donutChartCentreValueClass,
  donutChartClass,
  donutChartKeyClass,
  donutChartKeyLabelClass,
  donutChartKeyRowClass,
  donutChartKeyShareClass,
  donutChartKeyValueClass,
  donutChartListClass,
  donutChartRingHolderClass,
  donutChartSliceVariants,
  donutChartSvgClass,
  donutChartSwatchVariants,
  donutChartTrackClass,
  type DonutShade,
} from './DonutChart.variants.js';

export interface DonutChartSlice {
  readonly id: string;
  /** What the part is: "Organic Search". */
  readonly label: string;
  readonly value: number;
  /** The value as it is written in the key: "555". */
  readonly valueText: string;
  /** Marks what is left over ("Other"), drawn grey whatever its place. */
  readonly isRest?: boolean;
}

export interface DonutChartProps {
  /** What the chart shows, for screen readers: "Visits by kind of source". */
  readonly label: string;
  /** The parts, largest first, six at most: put the rest together as one with `isRest`. */
  readonly slices: readonly DonutChartSlice[];
  /** What is written in the middle of the ring: the whole, such as `{ value: '882', label: 'visits' }`. */
  readonly centre?: { readonly value: string; readonly label: string };
}

/** The ring's radius and how thick it is, in a box 100 wide. */
const RADIUS = 40;
const THICKNESS = 14;
const ROUND = 2 * Math.PI * RADIUS;
/** The space left between two parts, along the ring. */
const GAP = 1.2;

const share = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 });

/**
 * Parts of one whole as a ring, with a key that writes each part's value and share beside it:
 * where visits came from, which devices they were on. For a few parts; more than six is a
 * `BarChart`. The key and a list screen readers read carry the figures; the ring is a picture.
 */
export function DonutChart({ label, slices, centre }: DonutChartProps) {
  const titleId = useId();
  const shown = slices.slice(0, 6);
  const total = shown.reduce((sum, slice) => sum + Math.max(0, slice.value), 0);
  const shadeOf = (slice: DonutChartSlice, index: number): DonutShade => (slice.isRest === true ? 5 : (Math.min(index, 4) as DonutShade));
  const parts = shown.length > 1 ? GAP : 0;
  let along = 0;
  const arcs = shown.map((slice, index) => {
    const length = total > 0 ? (Math.max(0, slice.value) / total) * ROUND : 0;
    const arc = { slice, index, offset: -along, length: Math.max(0, length - parts) };
    along += length;
    return arc;
  });
  const shareOf = (slice: DonutChartSlice) => {
    const part = total > 0 ? Math.max(0, slice.value) / total : 0;
    // A part too small to round to 1% is still there.
    return part > 0 && part < 0.005 ? `<${share.format(0.01)}` : share.format(part);
  };

  return (
    <figure className={donutChartClass} aria-labelledby={titleId}>
      <figcaption id={titleId} className={donutChartListClass}>
        {label}
      </figcaption>
      <ul className={donutChartListClass}>
        {shown.map((slice) => (
          <li key={slice.id}>{`${slice.label}: ${slice.valueText}, ${shareOf(slice)}`}</li>
        ))}
      </ul>
      <div aria-hidden className={donutChartRingHolderClass}>
        <svg className={donutChartSvgClass} viewBox="0 0 100 100" focusable="false">
          <circle className={donutChartTrackClass} cx="50" cy="50" r={RADIUS} strokeWidth={THICKNESS} />
          {arcs
            .filter((arc) => arc.length > 0)
            .map((arc) => (
              <circle
                key={arc.slice.id}
                className={donutChartSliceVariants({ shade: shadeOf(arc.slice, arc.index) })}
                cx="50"
                cy="50"
                r={RADIUS}
                strokeWidth={THICKNESS}
                strokeDasharray={`${arc.length.toFixed(2)} ${(ROUND - arc.length).toFixed(2)}`}
                strokeDashoffset={arc.offset.toFixed(2)}
              />
            ))}
        </svg>
        {centre && (
          <span className={donutChartCentreClass}>
            <span className={donutChartCentreValueClass}>{centre.value}</span>
            <span className={donutChartCentreLabelClass}>{centre.label}</span>
          </span>
        )}
      </div>
      <div aria-hidden className={donutChartKeyClass}>
        {shown.map((slice, index) => (
          <span key={slice.id} className={donutChartKeyRowClass}>
            <span className={donutChartSwatchVariants({ shade: shadeOf(slice, index) })} />
            <span className={donutChartKeyLabelClass}>{slice.label}</span>
            <span className={donutChartKeyValueClass}>{slice.valueText}</span>
            <span className={donutChartKeyShareClass}>{shareOf(slice)}</span>
          </span>
        ))}
      </div>
    </figure>
  );
}
