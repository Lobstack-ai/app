import { describe, expect, it } from 'vitest';
import { typeahead, TYPEAHEAD_WINDOW_MS, type TypeaheadState } from './typeahead.js';

const DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
].map((label) => ({ label }));

const fresh: TypeaheadState = { buffer: '', at: 0 };

/** Type a run of keys in one burst, the way a person does. */
function burst(keys: string[], from = 0, at = 1000): number {
  let index = from;
  let state = fresh;
  for (const key of keys) {
    const out = typeahead(DAYS, key, index, state, at);
    index = out.index;
    state = out.state;
    at += 40;
  }
  return index;
}

describe('typeahead', () => {
  it('jumps to the first option starting with the key', () => {
    expect(DAYS[burst(['f'])]?.label).toBe('Friday');
    expect(DAYS[burst(['w'])]?.label).toBe('Wednesday');
  });

  it('accumulates distinct letters into a prefix', () => {
    // Both start with S; the A is what separates them.
    expect(DAYS[burst(['s', 'a'])]?.label).toBe('Saturday');
    expect(DAYS[burst(['s', 'u'])]?.label).toBe('Sunday');
    expect(DAYS[burst(['m', 'o'])]?.label).toBe('Monday');
    expect(DAYS[burst(['t', 'h'])]?.label).toBe('Thursday');
  });

  it('cycles through matches when one letter is repeated', () => {
    // Not a search for "ss" -- pressing S means "the next S after here".
    // Starting on Sunday, the first S therefore advances to Saturday rather
    // than sitting still on the option that is already selected.
    expect(DAYS[burst(['s'])]?.label).toBe('Saturday');
    expect(DAYS[burst(['s', 's'])]?.label).toBe('Sunday');
    expect(DAYS[burst(['s', 's', 's'])]?.label).toBe('Saturday');
  });

  it('wraps around the end of the list', () => {
    // Starting past Saturday, a T still finds Tuesday at the top.
    expect(DAYS[burst(['t'], 6)]?.label).toBe('Tuesday');
  });

  it('starts a new prefix once the window has passed', () => {
    const first = typeahead(DAYS, 's', 0, fresh, 1000);
    expect(DAYS[first.index]?.label).toBe('Saturday');
    // The same two keys as the Saturday case, but slowly. The A no longer
    // continues "sa" -- it stands alone, matches no day, and the cursor stays
    // where the S left it.
    const late = typeahead(DAYS, 'a', first.index, first.state, 1000 + TYPEAHEAD_WINDOW_MS + 1);
    expect(late.state.buffer).toBe('a');
    expect(DAYS[late.index]?.label).toBe('Saturday');
  });

  it('holds position when nothing matches', () => {
    expect(burst(['z'], 3)).toBe(3);
  });

  it('skips disabled options', () => {
    const items = [
      { label: 'Sunday', disabled: true },
      { label: 'Saturday' },
      { label: 'Monday' },
    ];
    const out = typeahead(items, 's', 2, fresh, 1000);
    expect(items[out.index]?.label).toBe('Saturday');
  });

  it('does not throw on an empty list', () => {
    expect(typeahead([], 'a', 0, fresh, 1000).index).toBe(0);
  });
});
