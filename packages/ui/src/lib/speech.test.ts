import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE, LOBSTACK_VOICES } from '@harness/core';
import { hush, sayIt, voiceFor, voicePrefs, wholeSamples } from './speech.js';

afterEach(() => {
  hush();
  voicePrefs.reset();
  vi.unstubAllGlobals();
});

describe('sound off the network', () => {
  it('is put back together when a piece ends in the middle of a sample', () => {
    const [one, left] = wholeSamples(new Uint8Array(0), new Uint8Array([0x00, 0x40, 0xff]));
    expect([...one]).toEqual([0.5]);
    const [two, none] = wholeSamples(left, new Uint8Array([0x7f, 0x00, 0x80]));
    expect(two[0]).toBeCloseTo(1, 3);
    expect(two[1]).toBe(-1);
    expect(none.length).toBe(0);
  });
});

describe('whose voice', () => {
  it('is the agent’s own when it has one, else yours, and never one that is gone', () => {
    expect(voiceFor('a')).toBe(DEFAULT_VOICE);
    voicePrefs.set({ who: 'hugh', each: { a: 'zoey', b: 'someone-removed' } });
    expect(voiceFor('a')).toBe('zoey');
    expect(voiceFor('b')).toBe('hugh');
    expect(voiceFor(null)).toBe('hugh');
  });
  it('introduces itself with a recording that is in the app', () => {
    for (const v of LOBSTACK_VOICES) expect(existsSync(fileURLToPath(new URL(`../../public/voices/${v.id}.mp3`, import.meta.url))), v.id).toBe(true);
  });
});

describe('until Lobstack’s voice is here', () => {
  class Said {
    rate = 1;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(readonly text: string) {}
  }
  it('the computer’s own says it, and hushing it never says it finished', () => {
    const said: Said[] = [];
    const cancel = vi.fn();
    vi.stubGlobal('SpeechSynthesisUtterance', Said);
    vi.stubGlobal('speechSynthesis', { speak: (u: Said) => said.push(u), cancel });
    const done = vi.fn();
    sayIt('Two things need your yes', { done });
    expect(said[0]!.text).toBe('Two things need your yes');
    said[0]!.onend!();
    expect(done).toHaveBeenCalledTimes(1);
    const cut = vi.fn();
    sayIt('A long answer', { done: cut });
    hush();
    said[1]!.onend!();
    expect(cut).not.toHaveBeenCalled();
  });
  it('and with no voice at all, it carries on as if it had been said', () => {
    vi.stubGlobal('speechSynthesis', undefined);
    const done = vi.fn();
    sayIt('Hello', { done });
    expect(done).toHaveBeenCalledTimes(1);
  });
});
