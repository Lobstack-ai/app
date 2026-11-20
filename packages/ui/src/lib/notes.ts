/**
 * A bot's notes, read as lines.
 *
 * `Bot.profileMd` is one Markdown blob that two authors write to: the person,
 * by typing, and the bot itself, whose `remember` tool appends `- <fact>` to
 * the end of it. Rendering it as a single textarea made the second author
 * invisible -- "see what your bot has decided about you" is one of the few
 * things in the product that genuinely needs looking at, and it was a wall of
 * text with no way to strike one line out.
 *
 * So the drawer reads it as a list. These helpers are here rather than in the
 * component because line arithmetic on a blob someone is typing into is the
 * part that goes wrong, and it is worth a test.
 */

import { isPinnedNote } from '@harness/core';

export interface Note {
  /** Index into the RAW line array. Not the position in this list. */
  line: number;
  /** The line with any Markdown bullet marker and pin taken off, for display. */
  text: string;
  /**
   * Marked `[pin]`: kept in the prompt whatever else the memory budget cuts.
   * See `fitMemory` in core/prompt.ts.
   */
  pinned: boolean;
  /** A Markdown heading (`## What I have learned here`): shown as a heading, not as a note to pin. */
  heading: boolean;
}

const HEADING = /^\s*#{1,6}\s+/;
const BULLET = /^\s*[-*+]\s+/;
const PIN = /^\[pin\]\s*/i;

/**
 * Every line with something on it, in order.
 *
 * Blank lines are skipped but their indices are preserved in `line`, so
 * `dropNote` removes the line the reader pointed at and not the one three
 * above it.
 */
export function readNotes(md: string): Note[] {
  return md
    .split('\n')
    .map((raw, line) => {
      const heading = HEADING.test(raw);
      return {
        line,
        text: heading ? raw.replace(HEADING, '').trim() : raw.replace(BULLET, '').trim().replace(PIN, ''),
        pinned: !heading && isPinnedNote(raw),
        heading,
      };
    })
    .filter((n) => n.text.length > 0);
}

/**
 * Remove one line.
 *
 * Out-of-range indices return the text unchanged rather than throwing: the
 * index came from a render of a value that may have been edited since.
 */
export function dropNote(md: string, line: number): string {
  const lines = md.split('\n');
  if (line < 0 || line >= lines.length) return md;
  lines.splice(line, 1);
  // Trailing blank lines left behind by a removal would grow every time one
  // is dropped, and then get sent in the prompt.
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
}

/**
 * Pin or unpin one line, by adding or removing the `[pin]` marker after its
 * bullet. The marker is plain text in the Markdown, so what the person sees in
 * "Edit as text" is exactly what decides whether the line survives a trim.
 */
export function togglePin(md: string, line: number): string {
  const lines = md.split('\n');
  const raw = lines[line];
  if (raw === undefined) return md;
  const bullet = raw.match(BULLET)?.[0] ?? '';
  const body = raw.slice(bullet.length);
  lines[line] = isPinnedNote(raw)
    ? `${bullet}${body.replace(PIN, '')}`
    : `${bullet || '- '}[pin] ${body.trim()}`;
  return lines.join('\n');
}

/**
 * A note's inline Markdown as pieces: `code` and **bold** are shown as such,
 * not with their backticks and asterisks; everything else is plain text.
 */
export type InlinePiece = { kind: 'text' | 'code' | 'strong'; text: string };

export function inlinePieces(text: string): InlinePiece[] {
  const out: InlinePiece[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > at) out.push({ kind: 'text', text: text.slice(at, m.index) });
    out.push(m[1] !== undefined ? { kind: 'code', text: m[1] } : { kind: 'strong', text: m[2]! });
    at = m.index! + m[0].length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}
