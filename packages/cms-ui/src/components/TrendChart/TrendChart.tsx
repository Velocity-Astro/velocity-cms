import { useEffect, useId, useRef, useState } from 'react';
import type uPlotType from 'uplot';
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
  trendChartLiveVariants,
  trendChartProbeClass,
  trendChartProbeVariants,
  trendChartTipClass,
  trendChartTipLineClass,
  trendChartTipMutedClass,
  trendChartCanvasClass,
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

/** Whether this browser draws the chart that can be pointed at. Without it (a test, an old browser), the drawing stays. */
function canDraw(): boolean {
  return typeof window !== 'undefined' && typeof ResizeObserver !== 'undefined' && typeof window.matchMedia === 'function' && typeof MutationObserver !== 'undefined';
}

/** The theme's colours and type as the browser works them out, read from the probes, so the canvas follows light and dark. */
function themeOf(probes: HTMLElement) {
  const colour = (name: string) => {
    const probe = probes.querySelector<HTMLElement>(`[data-probe="${name}"]`);
    return probe ? getComputedStyle(probe).color : '';
  };
  const text = probes.querySelector<HTMLElement>('[data-probe="text"]');
  const style = text ? getComputedStyle(text) : null;
  return {
    line: colour('line'),
    area: colour('area'),
    before: colour('before'),
    grid: colour('grid'),
    text: colour('text'),
    ground: colour('ground'),
    font: style ? `${style.fontWeight} ${style.fontSize} ${style.fontFamily}` : 'sans-serif',
  };
}

/** The space between the pointer and the figures beside it, in pixels. */
const TIP_GAP = 12;

const count = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

/**
 * A run of values over time, as a line: visitors a day, clicks a day. It shows the shape of a
 * period and, pointed at, each day's figure. Put the totals in a `Stat` or a `Table`. What it shows
 * is also a list screen readers read, each point with its value in words.
 *
 * It is drawn at once as a picture, and then, where the browser can, as a chart that can be
 * pointed at (uPlot, loaded only when a chart is first shown), in the theme's colours.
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

  const canvasRef = useRef<HTMLDivElement>(null);
  const probesRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [isLive, setLive] = useState(false);
  const [pointedAt, setPointedAt] = useState<number | null>(null);
  // What the chart is drawn from, as one value, so it is drawn again only when that changes.
  const drawing = JSON.stringify([values, earlier, tone]);
  const labels = useRef(points.map((point) => point.label));
  labels.current = points.map((point) => point.label);

  useEffect(() => {
    const canvas = canvasRef.current;
    const probes = probesRef.current;
    if (!canvas || !probes || !canDraw() || values.length < 2) return undefined;
    let chart: uPlotType | null = null;
    let isStopped = false;
    const draw = async () => {
      const { default: uPlot } = await import('uplot');
      if (isStopped) return;
      chart?.destroy();
      const theme = themeOf(probes);
      const xs = values.map((_, index) => index);
      const data: uPlotType.AlignedData = earlier ? [xs, values, xs.map((index) => earlier[index] ?? null)] : [xs, values];
      chart = new uPlot(
        {
          width: canvas.clientWidth,
          height: canvas.clientHeight,
          legend: { show: false },
          padding: [8, 4, 0, 0],
          cursor: {
            y: false,
            drag: { x: false, y: false, setScale: false },
            points: { size: 9, width: 2, fill: theme.ground, stroke: (_, series) => (series === 1 ? theme.line : theme.before) },
          },
          scales: { x: { time: false }, y: { range: (_, __, max) => [0, max <= 0 ? 1 : max * 1.08] } },
          axes: [
            {
              stroke: theme.text,
              font: theme.font,
              grid: { show: false },
              ticks: { show: false },
              space: 72,
              incrs: [1, 2, 7, 14, 30, 60],
              values: (_, splits) => splits.map((split) => (Number.isInteger(split) ? (labels.current[split] ?? '') : '')),
            },
            {
              stroke: theme.text,
              font: theme.font,
              size: 40,
              gap: 6,
              space: 36,
              grid: { stroke: theme.grid, width: 1, dash: [2, 4] },
              ticks: { show: false },
              // The foot of the chart is nothing, and its days are written there.
              values: (_, splits) => splits.map((split) => (Number.isInteger(split) && split !== 0 ? count.format(split) : '')),
            },
          ],
          series: [
            {},
            { stroke: theme.line, fill: theme.area, width: 2, points: { show: false } },
            ...(earlier ? [{ stroke: theme.before, width: 1.5, dash: [4, 4], points: { show: false } }] : []),
          ],
          hooks: {
            setCursor: [
              (u) => {
                const index = u.cursor.idx ?? null;
                setPointedAt(index);
                const tip = tipRef.current;
                if (!tip || index === null || u.cursor.left === undefined || u.cursor.left < 0) return;
                // Where the pointer is changes with every move, so it is set here and not drawn by React.
                const left = u.cursor.left + u.over.offsetLeft;
                const isRight = u.cursor.left > u.over.clientWidth / 2;
                const x = isRight ? left - tip.offsetWidth - TIP_GAP : left + TIP_GAP;
                tip.style.transform = `translate(${x}px, 0)`;
              },
            ],
          },
        },
        data,
        canvas,
      );
      setLive(true);
    };
    void draw();
    const resize = new ResizeObserver(() => chart?.setSize({ width: canvas.clientWidth, height: canvas.clientHeight }));
    resize.observe(canvas);
    // The theme can change while the chart is shown: the computer's setting, or the editor's own.
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const redraw = () => void draw();
    scheme.addEventListener('change', redraw);
    const theme = new MutationObserver(redraw);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    return () => {
      isStopped = true;
      resize.disconnect();
      theme.disconnect();
      scheme.removeEventListener('change', redraw);
      chart?.destroy();
    };
    // `drawing` says everything the chart is drawn from.
  }, [drawing]);

  const pointed = pointedAt === null ? undefined : points[pointedAt];
  const pointedBefore = pointedAt === null || !earlier ? undefined : earlier[pointedAt];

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
      <span ref={probesRef} aria-hidden className={trendChartProbeClass}>
        <span data-probe="line" className={trendChartProbeVariants({ part: tone === 'brand' ? 'line' : 'lineNeutral' })} />
        <span data-probe="area" className={trendChartProbeVariants({ part: tone === 'brand' ? 'area' : 'areaNeutral' })} />
        <span data-probe="before" className={trendChartProbeVariants({ part: 'before' })} />
        <span data-probe="grid" className={trendChartProbeVariants({ part: 'grid' })} />
        <span data-probe="text" className={trendChartProbeVariants({ part: 'text' })} />
        <span data-probe="ground" className={trendChartProbeVariants({ part: 'ground' })} />
      </span>
      <div aria-hidden className={trendChartPlotClass}>
        {!isLive && (
          <svg className={trendChartSvgClass} viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" focusable="false">
            <line className={trendChartGridClass} x1="0" x2={width} y1={TOP} y2={TOP} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
            <line className={trendChartGridClass} x1="0" x2={width} y1={(100 + TOP) / 2} y2={(100 + TOP) / 2} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
            {points.length > 0 && <polygon className={trendChartAreaVariants({ tone })} points={`0,100 ${line.join(' ')} ${width},100`} />}
            {beforeLine && <polyline className={trendChartBeforeClass} points={beforeLine.join(' ')} strokeWidth="1.5" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
            {points.length > 0 && <polyline className={trendChartLineVariants({ tone })} points={line.join(' ')} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
          </svg>
        )}
        <div ref={canvasRef} className={trendChartCanvasClass} />
        <div ref={tipRef} className={trendChartLiveVariants({ isShown: isLive && pointed !== undefined })}>
          {pointed && (
            <span className={trendChartTipClass}>
              <span className={trendChartTipLineClass}>{pointed.valueText}</span>
              {pointedBefore !== undefined && legend && (
                <span className={trendChartTipMutedClass}>
                  {legend.before}: {count.format(pointedBefore)}
                </span>
              )}
            </span>
          )}
        </div>
      </div>
      {!isLive && (
        <div aria-hidden className={trendChartAxisClass}>
          <span>{first?.label}</span>
          {middle && <span>{middle.label}</span>}
          {last && <span>{last.label}</span>}
        </div>
      )}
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
