import { afterEach, describe, expect, it } from 'vitest';
import { askKeyChoice, lettersHint, openAskCount, pressAskKey, registerAsk } from './askKeys.js';

describe('letter keys on an ask card (UX 9)', () => {
  const page = { target: 'page' as const };
  const empty = { target: 'composer-empty' as const };

  it('A, B, C pick the answer, either case, with the composer empty or focus on the page', () => {
    expect(askKeyChoice({ key: 'a', ...empty }, 3)).toBe(0);
    expect(askKeyChoice({ key: 'B', ...page }, 3)).toBe(1);
    expect(askKeyChoice({ key: 'c', ...empty }, 3)).toBe(2);
  });

  it('a letter past the last choice is just a letter', () => {
    expect(askKeyChoice({ key: 'c', ...empty }, 2)).toBeNull();
    expect(askKeyChoice({ key: 'e', ...empty }, 4)).toBeNull();
  });

  it('never while typing: a composer with text, any other field, or with a modifier', () => {
    expect(askKeyChoice({ key: 'a', target: 'composer-typed' }, 3)).toBeNull();
    expect(askKeyChoice({ key: 'a', target: 'field' }, 3)).toBeNull();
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

  it('says which letters, in words', () => {
    expect(lettersHint(2)).toBe('A or B');
    expect(lettersHint(3)).toBe('A, B or C');
  });
});
