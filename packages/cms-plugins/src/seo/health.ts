/**
 * How the site stands in search as one score out of 100, and what it is made of. Plain data and a
 * plain function, so every weight is tested. A part the site cannot be judged on yet (Google not
 * connected, no page checked in the index) is left out, and the rest count for the whole.
 */

export type HealthKey = 'text' | 'index' | 'clicks' | 'trend' | 'gaps';

export interface HealthPart {
  readonly key: HealthKey;
  /** 0 to 1. */
  readonly score: number;
  /** What the score is made of, in a few words: "6 of 44 right". */
  readonly value: string;
  /** How much it counts, out of the parts that are there. */
  readonly weight: number;
}

export interface Health {
  /** 0 to 100, or `null` when nothing could be judged. */
  readonly score: number | null;
  readonly parts: readonly HealthPart[];
}

export interface HealthInput {
  /** Entries with a page of their own: how many were looked at, and how many have nothing to fix. */
  readonly text: { readonly checked: number; readonly right: number };
  /** Pages Google was asked about, and how many are in its index. */
  readonly index?: { readonly checked: number; readonly indexed: number };
  readonly search?: {
    /** Pages shown often enough to judge, and how many of them are clicked about as often as their place earns. */
    readonly judged: number;
    readonly clickedWell: number;
    readonly clicks: number;
    readonly clicksBefore: number;
    /** Searches the site is shown for far down that no page answers. */
    readonly gaps: number;
  };
}

const WEIGHTS: Readonly<Record<HealthKey, number>> = { text: 30, index: 25, clicks: 20, trend: 15, gaps: 10 };

const share = (part: number, whole: number) => (whole > 0 ? Math.min(1, Math.max(0, part / whole)) : 1);

/** Clicks against the period before as a score: steady is good, a fall counts against, a rise is best. */
export function trendScore(clicks: number, before: number): number {
  if (before <= 0) return clicks > 0 ? 1 : 0.5;
  const ratio = clicks / before;
  // Half a score for steady; a fall of a half or more is nothing; a rise of a half or more is all.
  return Math.min(1, Math.max(0, 0.5 + (ratio - 1)));
}

export function healthOf(input: HealthInput): Health {
  const parts: Omit<HealthPart, 'weight'>[] = [];
  if (input.text.checked > 0) parts.push({ key: 'text', score: share(input.text.right, input.text.checked), value: `${input.text.right} of ${input.text.checked} right` });
  if (input.index && input.index.checked > 0) parts.push({ key: 'index', score: share(input.index.indexed, input.index.checked), value: `${input.index.indexed} of ${input.index.checked} in Google` });
  if (input.search) {
    const { judged, clickedWell, clicks, clicksBefore, gaps } = input.search;
    if (judged > 0) parts.push({ key: 'clicks', score: share(clickedWell, judged), value: `${clickedWell} of ${judged} clicked as expected` });
    parts.push({ key: 'trend', score: trendScore(clicks, clicksBefore), value: clicksBefore > 0 ? `${Math.round((clicks / clicksBefore - 1) * 100)}% clicks` : `${clicks} clicks` });
    parts.push({ key: 'gaps', score: Math.max(0, 1 - gaps / 10), value: gaps === 0 ? 'None' : `${gaps} unanswered` });
  }
  const total = parts.reduce((sum, part) => sum + WEIGHTS[part.key], 0);
  const weighed = parts.map((part) => ({ ...part, weight: total > 0 ? WEIGHTS[part.key] / total : 0 }));
  return { score: total > 0 ? Math.round(weighed.reduce((sum, part) => sum + part.score * part.weight, 0) * 100) : null, parts: weighed };
}
