import { describe, expect, it } from 'vitest';
import { selectOnFocus } from './selectOnFocus.js';

/** An input as far as this goes: what is typed replaces what is selected. */
class Box extends EventTarget {
  selected = false;
  constructor(public value: string) {
    super();
  }
  select(): void {
    this.selected = true;
  }
  type(letter: string): void {
    this.value = this.selected ? letter : this.value + letter;
    this.selected = false;
    this.dispatchEvent(new Event('input'));
  }
}
const focused = async (value: string) => {
  const box = new Box(value);
  let frame = (): void => undefined;
  selectOnFocus(box as unknown as HTMLInputElement, (then) => (frame = then));
  await Promise.resolve();
  return { box, frame: () => frame() };
};

describe('selecting an address as it is focused', () => {
  it('keeps a first letter typed before the next frame', async () => {
    const { box, frame } = await focused('lobstack.ai');
    box.type('h');
    frame();
    box.type('t');
    expect(box.value).toBe('ht');
  });
  it('selects again on the next frame, for a click that dropped it', async () => {
    const { box, frame } = await focused('lobstack.ai');
    box.selected = false;
    frame();
    box.type('a');
    expect(box.value).toBe('a');
  });
});
