/*
 * Cards that were just answered, kept on screen for one short collapse
 * (UX 6). Approving made the card vanish in a single frame: everything under
 * it jumped up by its height and focus fell to the page. Instead it stays in
 * its place while it folds away, and only then leaves the list.
 */

/** How long an answered card takes to fold away. Instant under reduced motion. */
export const LEAVE_MS = 160;

/**
 * The list to draw: `next`, with each card in `leaving` put back where it
 * was in `prev` -- just before the card that followed it, else just after
 * the one before it, else last.
 */
export function withLeaving<T extends { id: string }>(
  prev: readonly T[],
  next: readonly T[],
  leaving: ReadonlyMap<string, T>,
): T[] {
  if (leaving.size === 0) return [...next];
  const out = [...next];
  const nextIds = new Set(next.map((x) => x.id));
  for (let i = 0; i < prev.length; i += 1) {
    const item = prev[i]!;
    if (nextIds.has(item.id) || !leaving.has(item.id)) continue;
    // Just before the card that was after it, so it folds into that card's place.
    let at = -1;
    for (let j = i + 1; j < prev.length && at < 0; j += 1) at = out.findIndex((x) => x.id === prev[j]!.id);
    if (at < 0) {
      for (let j = i - 1; j >= 0; j -= 1) {
        const k = out.findIndex((x) => x.id === prev[j]!.id);
        if (k >= 0) {
          at = k + 1;
          break;
        }
      }
    }
    if (at < 0) at = out.length;
    out.splice(at, 0, leaving.get(item.id) ?? item);
  }
  return out;
}

/** The card that takes an answered card's place: the next one still waiting, else the one before. */
export function successorOf<T extends { id: string }>(display: readonly T[], id: string, leaving: ReadonlySet<string>): T | null {
  const i = display.findIndex((x) => x.id === id);
  if (i < 0) return null;
  for (let j = i + 1; j < display.length; j += 1) if (!leaving.has(display[j]!.id)) return display[j]!;
  for (let j = i - 1; j >= 0; j -= 1) if (!leaving.has(display[j]!.id)) return display[j]!;
  return null;
}
