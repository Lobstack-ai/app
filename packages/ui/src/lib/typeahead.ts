/**
 * Select-by-typing.
 *
 * A native `<select>` does this and people rely on it without noticing: in a
 * weekday list you press `f` and land on Friday, press it again and land on
 * the next thing starting with `f`, or type `s`, `a` quickly and get Saturday
 * rather than Sunday. Rebuilding the control means rebuilding this, and it has
 * exactly the two cases that get it wrong:
 *
 *   - A repeated single letter *cycles* through the options starting with it.
 *     Pressing `s` twice must reach Sunday and then Saturday, not match "ss".
 *   - Distinct letters *accumulate* into a prefix, but only while they arrive
 *     close together. `s` then `a` is Saturday; `s`, a pause, `a` is April.
 *
 * Pure, so it can be tested without a DOM.
 */

/** How long a typed prefix survives before the next key starts fresh. */
export const TYPEAHEAD_WINDOW_MS = 600;

export interface TypeaheadState {
  buffer: string;
  at: number;
}

export interface TypeaheadItem {
  label: string;
  disabled?: boolean;
}

export interface TypeaheadResult {
  /** The index to move to. Unchanged from `from` when nothing matches. */
  index: number;
  /** The buffer to carry into the next keystroke. */
  state: TypeaheadState;
}

export function typeahead(
  items: readonly TypeaheadItem[],
  key: string,
  from: number,
  previous: TypeaheadState,
  now: number,
): TypeaheadResult {
  const fresh = now - previous.at > TYPEAHEAD_WINDOW_MS;
  const buffer = (fresh ? '' : previous.buffer) + key.toLowerCase();
  const state: TypeaheadState = { buffer, at: now };

  if (items.length === 0) return { index: from, state };

  // One letter repeated means "show me the next one", not "match the letters".
  const repeated = buffer.length > 1 && [...buffer].every((c) => c === buffer[0]);
  const needle = repeated ? buffer[0]! : buffer;

  // A fresh single letter, or a cycle, searches forward from where we are.
  // A growing prefix restarts, so `s`,`a` can reach Saturday even though the
  // cursor already moved to Sunday on the `s`.
  const start = repeated || buffer.length === 1 ? from + 1 : 0;

  for (let hop = 0; hop < items.length; hop += 1) {
    const index = (start + hop) % items.length;
    const item = items[index];
    if (!item || item.disabled) continue;
    if (item.label.toLowerCase().startsWith(needle)) return { index, state };
  }

  return { index: from, state };
}
