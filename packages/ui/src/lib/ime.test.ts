import { describe, expect, it } from 'vitest';
import { imeComposing } from './ime.js';

describe('keys that belong to an input method', () => {
  it('composing by the flag, on the React event or the native one, or by keyCode 229', () => {
    expect(imeComposing({ nativeEvent: { isComposing: true }, keyCode: 13 })).toBe(true);
    expect(imeComposing({ isComposing: true })).toBe(true);
    expect(imeComposing({ nativeEvent: { isComposing: false }, keyCode: 229 })).toBe(true);
  });

  it('an ordinary Enter or Escape is not', () => {
    expect(imeComposing({ nativeEvent: { isComposing: false }, keyCode: 13 })).toBe(false);
    expect(imeComposing({ nativeEvent: { isComposing: false }, keyCode: 27 })).toBe(false);
  });
});
