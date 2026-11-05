/*
 * An even streaming reveal (UX 4).
 *
 * The engine's chunks land in bursts: nothing for half a second, then forty
 * words at once. Shown as they come, a reply stutters. Instead the window
 * buffers what has arrived and reveals it word by word at a steady rate that
 * eases up or down with the backlog, so it neither falls far behind a fast
 * model nor races ahead and stops dead. Under reduced motion it is instant.
 *
 * The Markdown is re-parsed only when the revealed text crosses a sentence
 * or paragraph boundary. The words of the sentence still being revealed go in
 * as plain, escaped text inside the last block of what was parsed, so a
 * paragraph grows in place instead of being re-rendered sixty times a second.
 */

import { escapeHtml } from './markdown.js';

/** How long a backlog takes to clear on top of the arrival rate, in seconds. */
export const LAG_S = 1.2;
/** How long the arrival rate is averaged over, in seconds. */
export const RATE_TAU_S = 1.5;
/** Never slower than this while there is something to show (chars/s). */
export const MIN_CPS = 40;
/** Never faster than this: a pasted wall of text still reads as arriving. */
export const MAX_CPS = 1800;
/** After the reply has finished, the rest shows within about this long. */
export const FINISH_S = 0.4;

export interface RevealState {
  /** Characters revealed, as a float so slow rates still advance. */
  pos: number;
  /** Current speed, eased toward the target so bursts do not jolt it. */
  cps: number;
  /** How fast text has been arriving, averaged (chars/s). */
  rate?: number;
  /** How much had arrived at the last step. */
  seen?: number;
}

/**
 * One frame of reveal: how far to move along `full` in `dt` seconds.
 *
 * The speed follows how fast text has been arriving on average, plus enough
 * to work a backlog off over about a second -- so a burst is spread over the
 * gap before the next one instead of being shown at once and then waited on.
 * `live` is false once the reply has finished arriving, and the rest then
 * shows at a speed that only rises, finishing within FINISH_S.
 */
export function stepReveal(s: RevealState, fullLength: number, dt: number, live: boolean): RevealState {
  const seen = s.seen ?? s.pos;
  const arrived = Math.max(0, fullLength - seen);
  const k = dt > 0 ? Math.min(1, dt / RATE_TAU_S) : 0;
  const rate = Math.max(0, (s.rate ?? 0) + arrived / RATE_TAU_S - (s.rate ?? 0) * k);
  const backlog = Math.max(0, fullLength - s.pos);
  if (backlog === 0) return { pos: fullLength, cps: s.cps, rate, seen: fullLength };
  let cps: number;
  if (live) {
    const target = Math.min(MAX_CPS, Math.max(MIN_CPS, rate + backlog / LAG_S));
    cps = s.cps + (target - s.cps) * Math.min(1, dt * 4);
  } else {
    cps = Math.max(s.cps, MIN_CPS, backlog / FINISH_S);
  }
  const pos = Math.min(fullLength, s.pos + Math.max(cps, MIN_CPS) * dt);
  return { pos, cps, rate, seen: fullLength };
}

/** Where to cut `text` near `pos` so no half word shows: back to the last whitespace. */
export function wordCut(text: string, pos: number): number {
  const p = Math.floor(pos);
  if (p >= text.length) return text.length;
  if (p <= 0) return 0;
  if (/\s/.test(text[p]!)) return p;
  for (let i = p - 1; i >= 0; i -= 1) if (/\s/.test(text[i]!)) return i + 1;
  return 0;
}

/**
 * The last point in `text` the Markdown can be parsed up to without a
 * half-finished construct: after a line break, or after the end of a
 * sentence. Inside an unclosed code fence only line breaks count.
 */
export function parseBoundary(text: string): number {
  const fences = text.match(/^\s*(```|~~~)/gm)?.length ?? 0;
  const lastNl = text.lastIndexOf('\n');
  if (fences % 2 === 1) return lastNl + 1;
  let best = lastNl + 1;
  const re = /[.!?:;](?=\s)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) if (m.index + 1 > best) best = m.index + 1;
  return best;
}

/** The words after the boundary as plain text: emphasis markers and link syntax dropped. */
export function tailText(tail: string): string {
  return tail
    .replace(/\[([^\]]*)\]\([^)]*\)?/g, '$1')
    .replace(/[*`~[\]]/g, '')
    .replace(/^\s*(?:#{1,6}\s|[-+]\s|\d+[.)]\s|>\s?)/, '');
}

const BLOCK_END = /<\/(p|li|h[1-6]|td|th|blockquote)>\s*(<\/(?:ul|ol|blockquote|tr|tbody|table)>\s*)*$/;

/**
 * Put the plain words of the sentence being revealed inside the last block of
 * the parsed HTML. Null when the HTML does not end in a block that takes text
 * (a code block, a chart), and the caller shows the parsed part alone.
 */
export function insertTail(html: string, tail: string): string | null {
  if (!tail) return html;
  const words = escapeHtml(tailText(tail));
  if (!words.trim()) return html;
  // The tail starts a new block when the boundary was a line break.
  const m = BLOCK_END.exec(html);
  if (!m) return null;
  const at = m.index;
  return `${html.slice(0, at)}${words}${html.slice(at)}`;
}

const BLOCK_MARKER = /^\s*(?:#{1,6}\s|[-+*]\s|\d+[.)]\s|>|```|~~~|\||\$\$)/;

/** The revealed text split where the Markdown may be parsed: `head` is parsed, `tail` goes in as words. */
export function splitRevealed(shown: string): { head: string; tail: string } {
  const b = parseBoundary(shown);
  return { head: shown.slice(0, b), tail: shown.slice(b) };
}

/**
 * The HTML for a part-revealed reply: the parsed head, with the tail's words
 * placed where the Markdown will put them once its sentence is complete.
 */
export function composeRevealed(head: string, headHtml: string, tail: string): string {
  if (!tail.trim()) return headHtml;
  const blank = head.length === 0 || /\n\s*\n$/.test(head);
  const line = !blank && /\n$/.test(head);
  if (blank || line) {
    // A list item, heading, fence or table starting: shown once its line is whole.
    if (BLOCK_MARKER.test(tail)) return headHtml;
    if (blank) return `${headHtml}<p>${escapeHtml(tailText(tail))}</p>`;
    return insertTail(headHtml, ` ${tail}`) ?? headHtml;
  }
  return insertTail(headHtml, tail) ?? headHtml;
}
