import { describe, expect, it } from 'vitest';
import { whereTo } from './tell.js';

describe('where a message goes', () => {
  it('says nothing the screen shows already', () => {
    expect(whereTo('New jobs use Claude Sonnet 5.6', {}, true, true)).toBe('mute');
    expect(whereTo('Ledger uses Astacor', {}, true, true)).toBe('mute');
  });
  it('says it by the button when it is about the button', () => {
    expect(whereTo('Copied', {}, true, true)).toBe('tip');
    expect(whereTo('Add a name first', {}, true, true)).toBe('tip');
    expect(whereTo('That key didn’t work', { warn: true }, true, true)).toBe('tip');
  });
  it('uses the bar for the rest, and always when it can be undone', () => {
    expect(whereTo('Fence quotes.pdf moved to Trash', { act: 'Undo' }, true, false)).toBe('line');
    expect(whereTo('ChatGPT Pro is connected', {}, false, true)).toBe('line');
    expect(whereTo('ChatGPT Pro is connected', {}, false, false)).toBe('mute');
  });
  it('never hides something that went wrong', () => {
    for (const near of [true, false]) for (const small of [true, false]) expect(whereTo('Sound on', { warn: true }, near, small)).not.toBe('mute');
  });
});
