/**
 * Shortening a description that search engines would cut, with no AI: what was written, up to the
 * last whole sentence that fits, or else the last whole word. Nothing is added and nothing is
 * reworded, so what comes back is always the writer's own words.
 */

/** A description of at most `most` characters made of the start of `text`, or `null` when it already fits or nothing sensible fits. */
export function shortenDescription(text: string, most: number): string | null {
  const whole = text.replace(/\s+/g, ' ').trim();
  if (whole.length <= most) return null;
  // Sentences end in . ! ? (or their closing quote or bracket) followed by a space or the end.
  const ends = [...whole.matchAll(/[.!?]["'”’)\]]?(?=\s|$)/g)].map((match) => (match.index ?? 0) + match[0].length).filter((end) => end <= most);
  const sentence = ends.length > 0 ? whole.slice(0, ends[ends.length - 1]).trim() : '';
  // A sentence that keeps too little of the text says too little: half the room at least.
  if (sentence.length >= Math.min(70, most / 2)) return sentence;
  const cut = whole.slice(0, most + 1);
  const space = cut.lastIndexOf(' ');
  if (space < Math.min(70, most / 2)) return null;
  const words = cut.slice(0, space).replace(/[\s,;:–—-]+$/, '');
  return words.length > 0 ? words : null;
}
