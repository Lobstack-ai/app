import { describe, expect, it } from 'vitest';
import { guessChrome, resolveChrome } from './TitleBar.js';

/*
 * UX 1: the title bar is drawn in the first frame. The first guess must agree
 * with the shell's later answer about whether a bar is drawn at all, or the
 * app jumps 34px when the answer lands.
 */
describe('title bar first frame', () => {
  it('draws a bar at once everywhere but a Mac', () => {
    expect(guessChrome(false, null)).toBe('framed');
    expect(guessChrome(true, null)).toBe('native');
  });

  it('agrees with every answer about whether a bar is drawn', () => {
    const drawn = (k: string): boolean => k !== 'native';
    for (const mac of [false, true]) {
      const answers = mac ? (['browser', 'native'] as const) : (['browser', 'framed', 'custom'] as const);
      for (const k of answers) {
        expect(drawn(resolveChrome(k, mac, null))).toBe(drawn(guessChrome(mac, null)));
      }
    }
  });

  it('honours ?chrome= in a browser tab from the first frame', () => {
    expect(guessChrome(true, 'custom')).toBe('custom');
    expect(resolveChrome('browser', true, 'custom')).toBe('custom');
    expect(resolveChrome('browser', false, null)).toBe('browser');
  });
});
