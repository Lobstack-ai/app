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

export interface Note {
  /** Index into the RAW line array. Not the position in this list. */
  line: number;
  /** The line with any Markdown bullet marker taken off, for display. */
  text: string;
}

const BULLET = /^\s*[-*+]\s+/;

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
    .map((raw, line) => ({ line, text: raw.replace(BULLET, '').trim() }))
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
