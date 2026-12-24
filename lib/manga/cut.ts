// MangaBuddy UK stores most manga pages 1600 px tall, cut in two at 1500, and lists the leftover 100 px strip as a
// page of its own. This finds those strips, so the reader can put each one back under its page.

export const PAGE_HEIGHT = 1600;
export const STRIP_HEIGHT = 100;
/** Pictures looked at side by side. A page that wasn't cut ends a round, so this is also about what one costs. */
const ROUND = 16;

/**
 * Which of a chapter's pictures (by position) are the bottom strip of the one before. A cut chapter goes page, strip,
 * page, strip, so only every other picture is looked at (the strips are tiny) until a page that wasn't cut shifts them.
 */
export async function findStrips(count: number, isStrip: (i: number) => Promise<boolean>): Promise<Set<number>> {
  const strips = new Set<number>();
  // Usually the first page is cut; after a cover or credits page or two, the next ones are.
  const start = await Promise.all([1, 2, 3].filter((i) => i < count).map(isStrip));
  if (!start.includes(true)) return strips;
  for (let i = 1 + start.indexOf(true); i < count; ) {
    const guess = Array.from({ length: Math.min(ROUND, Math.ceil((count - i) / 2)) }, (_, k) => i + 2 * k);
    const got = await Promise.all(guess.map(isStrip));
    const whole = got.indexOf(false);
    for (const g of whole < 0 ? guess : guess.slice(0, whole)) strips.add(g);
    i = whole < 0 ? guess[guess.length - 1] + 2 : guess[whole] + 1;
  }
  return strips;
}

/** Your place in a chapter (picture `i`, `f` of it scrolled past) once the strips among `pieces` have joined their pages. */
export function placeAfterJoin(pieces: string[], whole: string[], i: number, f: number) {
  const isStrip = (n: number) => n < pieces.length && !whole.includes(pieces[n]);
  const cut = 1 - STRIP_HEIGHT / PAGE_HEIGHT;
  return {
    i: pieces.slice(1, i + 1).filter((src) => whole.includes(src)).length,
    f: isStrip(i) ? cut + f * (1 - cut) : isStrip(i + 1) ? f * cut : f,
  };
}
