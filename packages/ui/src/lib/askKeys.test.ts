import { afterEach, describe, expect, it } from 'vitest';
import { askHint, askKeyChoice, keyTarget, lettersHint, lettersWorkNow, openAskCount, pressAskKey, registerAsk } from './askKeys.js';

describe('letter keys on an ask card (UX 9)', () => {
  const page = { target: 'page' as const };
  const empty = { target: 'card' as const };

  it('A, B, C pick the answer, either case, with focus on the page or on the card', () => {
    expect(askKeyChoice({ key: 'a', ...empty }, 3)).toBe(0);
    expect(askKeyChoice({ key: 'B', ...page }, 3)).toBe(1);
    expect(askKeyChoice({ key: 'c', ...empty }, 3)).toBe(2);
  });

  it('a letter past the last choice is just a letter', () => {
    expect(askKeyChoice({ key: 'c', ...empty }, 2)).toBeNull();
    expect(askKeyChoice({ key: 'e', ...empty }, 4)).toBeNull();
  });

  it('never while typing: focus anywhere else, or with a modifier', () => {
    expect(askKeyChoice({ key: 'a', target: 'other' }, 3)).toBeNull();
    expect(askKeyChoice({ key: 'a', ctrlKey: true, ...empty }, 3)).toBeNull();
    expect(askKeyChoice({ key: 'a', metaKey: true, ...empty }, 3)).toBeNull();
    expect(askKeyChoice({ key: 'a', altKey: true, ...empty }, 3)).toBeNull();
    expect(askKeyChoice({ key: 'a', isComposing: true, ...empty }, 3)).toBeNull();
    expect(askKeyChoice({ key: 'Enter', ...empty }, 3)).toBeNull();
  });

  describe('which card answers', () => {
    const stops: (() => void)[] = [];
    afterEach(() => {
      for (const s of stops.splice(0)) s();
    });

    it('the newest open card gets the key; once it closes, the one before', () => {
      const picks: string[] = [];
      stops.push(registerAsk(3, (i) => picks.push(`old:${i}`)));
      const closeNew = registerAsk(2, (i) => picks.push(`new:${i}`));
      expect(pressAskKey({ key: 'b', ...empty })).toBe(true);
      closeNew();
      expect(pressAskKey({ key: 'c', ...empty })).toBe(true);
      expect(picks).toEqual(['new:1', 'old:2']);
    });

    it('with no open card, a letter does nothing', () => {
      expect(openAskCount()).toBe(0);
      expect(pressAskKey({ key: 'a', ...empty })).toBe(false);
    });
  });

  describe('where focus is', () => {
    const real = (globalThis as { document?: unknown }).document;
    afterEach(() => {
      (globalThis as { document?: unknown }).document = real;
    });
    const body = { closest: () => null };
    const el = (inside: string | null) => ({ closest: (sel: string) => (inside && sel.includes(inside) ? {} : null) });
    const at = (active: unknown) => {
      (globalThis as { document?: unknown }).document = { body, documentElement: {}, activeElement: active };
    };

    it('the composer, even empty, is typing: a message starting with "A" stays a message', () => {
      at(el(null));
      const composer = el(null); // a textarea outside any card
      expect(keyTarget(composer as unknown as Element)).toBe('other');
      expect(lettersWorkNow()).toBe(false);
    });

    it('the page itself and the card itself are where the letters work', () => {
      at(body);
      expect(keyTarget(body as unknown as Element)).toBe('page');
      expect(lettersWorkNow()).toBe(true);
      at(el('.ask'));
      expect(lettersWorkNow()).toBe(true);
      expect(keyTarget(null)).toBe('page');
    });

    it('the page as Skip to content and F6 leave it is still the page (UX 22)', () => {
      at(body);
      expect(keyTarget({ id: 'content', closest: () => null } as unknown as Element)).toBe('page');
    });

    it('a dialog or menu keeps its own keys', () => {
      at(body);
      expect(keyTarget(el('[role="dialog"]') as unknown as Element)).toBe('other');
    });
  });

  it('the hint offers the letters only when they work', () => {
    expect(askHint(3, true, true)).toBe('Press A, B or C, or type your own answer.');
    expect(askHint(3, true, false)).toBe('Or type your own answer.');
    expect(askHint(2, false, true)).toBe('Press A or B.');
    expect(askHint(2, false, false)).toBeNull();
  });

  it('says which letters, in words', () => {
    expect(lettersHint(2)).toBe('A or B');
    expect(lettersHint(3)).toBe('A, B or C');
  });
});
