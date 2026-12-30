/**
 * Per-agent identity colour -- retired for display; see botHueStyle.
 *
 * Every avatar being the same accent made the rail monochrome: with four bots
 * on screen you read the name to know who is who, which is exactly the work an
 * avatar exists to save. So each bot gets a hue of its own, derived from its
 * id, and it is the same hue in the rail, in the thread, in the inbox and on
 * the spend rows.
 *
 * Three constraints shaped this:
 *
 * 1. No schema change and no protocol change. The hue is a pure function of
 *    the id, so an existing workspace gets one for free and two clients agree
 *    without ever exchanging a colour.
 * 2. The colours are *names*, not literals -- the ten hues live in tokens.css
 *    with a separately tuned light palette, and this file only ever hands back
 *    `var(--bot-N)`. The rule that no component writes a colour literal still
 *    holds.
 * 3. Identity, not decoration. The hues are muted enough to sit inside the
 *    design, and the product accent stays the only colour used for actions --
 *    a bot's colour never paints a button.
 */

import type { CSSProperties } from 'react';

/** How many hues the palette in tokens.css defines. */
export const BOT_HUE_COUNT = 10;

/**
 * FNV-1a, 32-bit.
 *
 * Any stable hash would do; this one is four lines, has no dependency, and
 * spreads sequential ids (`bot_1`, `bot_2`, …) across the palette instead of
 * clustering them, which is what a naive sum of char codes does.
 */
function hash32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The palette slot for a bot id: 1..BOT_HUE_COUNT. Stable forever. */
export function botHue(id: string | null | undefined): number {
  if (!id) return 1;
  return (hash32(id) % BOT_HUE_COUNT) + 1;
}

/**
 * The style object that carries a bot's hue into CSS.
 *
 * Everything downstream reads `var(--hue)`, so one mechanism covers the
 * avatar, a group heading, a spend bar and anything added later -- and a
 * component that has no hue in scope falls back to the accent by writing
 * `var(--hue, var(--accent-key))`.
 */
export function botHueStyle(id: string | null | undefined): CSSProperties {
  /*
   * Agents are monochrome now (2026-10-14): a coloured name or bar per agent
   * put red, green and amber on screen as identity, and those colours mean
   * something else. Returning no `--hue` lets every `var(--hue, fallback)`
   * take its neutral fallback, so the call sites stay as they are and an
   * agent's colour can come back in one place if it is ever wanted.
   * `botHue` still exists for the figure on the mark (sigil.ts).
   */
  void id;
  return {};
}
