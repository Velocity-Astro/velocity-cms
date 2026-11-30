import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { statBadgeIconClass, statBadgeVariants, statChangeIconClass, statChangeRestClass, statChangeRowClass, statChangeVariants, statClass, statDetailClass, statLabelClass, statValueClass } from './Stat.variants.js';

/** How a figure moved since the period before. */
export interface StatChange {
  /** Which way it went, drawn as an arrow. */
  readonly direction: 'up' | 'down' | 'flat';
  /** Whether that is good news: more visitors is, a lower place in search is too. Left out, it is neither. */
  readonly tone?: 'good' | 'bad' | 'neutral';
  /** The change in words, which carry the meaning: "Up 12% on the 28 days before". */
  readonly text: string;
  /**
   * The change in a few characters, such as "12%" or "3×", drawn as a coloured badge with the
   * arrow so it is seen at a glance. With one, `text` says the rest ("on the 28 days before")
   * after the badge, and the two are read together.
   */
  readonly badge?: string;
}

export interface StatProps {
  /** What is counted, such as "Drafts". */
  readonly label: string;
  /** The figure, already formatted: "12". */
  readonly value: string;
  /** A few words under the figure, such as "waiting to be published". */
  readonly detail?: string;
  /** How the figure moved since the period before, shown under it. */
  readonly change?: StatChange;
}

const ARROWS = { up: TrendingUp, down: TrendingDown, flat: Minus } as const;

/** One figure with what it counts, for the top of a dashboard. */
export function Stat({ label, value, detail, change }: StatProps) {
  const Arrow = change ? ARROWS[change.direction] : null;
  return (
    <div role="group" aria-label={label} className={statClass}>
      <span aria-hidden className={statLabelClass}>
        {label}
      </span>
      <span className={statValueClass}>{value}</span>
      {change && Arrow && change.badge === undefined && (
        <span className={statChangeVariants({ tone: change.tone ?? 'neutral' })}>
          <Arrow aria-hidden className={statChangeIconClass} />
          {change.text}
        </span>
      )}
      {change && Arrow && change.badge !== undefined && (
        <span className={statChangeRowClass}>
          <span className={statBadgeVariants({ tone: change.tone ?? 'neutral' })}>
            <Arrow aria-hidden className={statBadgeIconClass} />
            {change.badge}
          </span>
          <span className={statChangeRestClass}>{change.text}</span>
        </span>
      )}
      {detail !== undefined && <span className={statDetailClass}>{detail}</span>}
    </div>
  );
}
