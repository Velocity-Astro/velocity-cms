import { MARK_CLOSE, MARK_OPEN } from '@velocity-astro/cms-core';

/** How many words an excerpt holds, as SQLite's `snippet()` is asked for. */
export const EXCERPT_WORDS = 24;

/** A word as search compares it: accents removed, lower case (as `searchWords` makes them). */
const folded = (word: string): string => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * The passage of a page's text around the first match, with each matched word between the markers
 * (`MARK_OPEN`, `MARK_CLOSE`) and `…` where the text was cut: what SQLite's `snippet()` gives, made
 * the same way for a database with no snippet of its own (Postgres). `words` are the searched
 * words as `searchWords` made them; the last one matches as a beginning.
 */
export function excerpt(text: string, words: readonly string[], size = EXCERPT_WORDS): string {
  const found = [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((match) => ({ start: match.index, end: match.index + match[0].length, word: folded(match[0]) }));
  if (found.length === 0) return '';
  const last = words.length - 1;
  const matches = (word: string): boolean => words.some((wanted, index) => (index === last ? word.startsWith(wanted) : word === wanted));
  const first = Math.max(0, found.findIndex((token) => matches(token.word)));
  // The window starts a little before the first match, and never runs past the end.
  const from = Math.max(0, Math.min(first - Math.floor(size / 4), found.length - size));
  const to = Math.min(found.length, from + size);
  let passage = from > 0 ? '…' : '';
  let at = from > 0 ? (found[from]?.start ?? 0) : 0;
  for (let index = from; index < to; index += 1) {
    const token = found[index];
    if (!token) continue;
    passage += text.slice(at, token.start);
    const shown = text.slice(token.start, token.end);
    passage += matches(token.word) ? `${MARK_OPEN}${shown}${MARK_CLOSE}` : shown;
    at = token.end;
  }
  const end = to < found.length ? (found[to - 1]?.end ?? text.length) : text.length;
  passage += text.slice(at, end);
  return to < found.length ? `${passage}…` : passage;
}
