import { describe, expect, it } from 'vitest';
import { canGo, newPin, pinFull, pinType, quiz, SKIPS, stepsFor, type Answers, type Facts, type PinState } from './plan.js';

const facts: Facts = { online: true, who: 'me', way: 'new', asked: false, found: 0 };

describe('the steps', () => {
  it('are the design’s, in its order, on a new computer', () => {
    expect(stepsFor('new', { ...facts, who: 'family', way: 'have', asked: true, found: 2 })).toEqual(['hello', 'lang', 'net', 'who', 'acct', 'code', 'restore', 'secure', 'words', 'priv', 'models', 'move', 'store', 'rules', 'people', 'done']);
  });
  it('leave out what has nothing to ask', () => {
    expect(stepsFor('new', facts)).not.toContain('code');
    expect(stepsFor('new', { ...facts, way: 'have', asked: true })).not.toContain('restore');
    expect(stepsFor('new', facts)).not.toContain('people');
    expect(stepsFor('new', { ...facts, online: false, asked: true, way: 'have', found: 3 })).toEqual(['hello', 'lang', 'net', 'who', 'acct', 'secure', 'words', 'priv', 'models', 'rules', 'done']);
    expect(stepsFor('new', { ...facts, way: 'local', asked: true })).not.toContain('code');
  });
  it('are fewer for somebody else here, the same again, and two for a forgotten PIN', () => {
    expect(stepsFor('person', { ...facts, who: 'family' })).toEqual(['hello', 'acct', 'secure', 'words', 'models', 'move', 'store', 'done']);
    expect(stepsFor('again', { ...facts, asked: true })).toEqual(['hello', 'lang', 'net', 'who', 'acct', 'secure', 'words', 'priv', 'models', 'move', 'store', 'rules', 'done']);
    expect(stepsFor('forgot', facts)).toEqual(['forgot', 'secure', 'done']);
  });
});

describe('leaving a step', () => {
  const a: Answers = { name: 'Ana', email: 'ana@example.com', way: 'new', online: true, joining: false, loggedIn: false, pinSet: false, wordsKnown: false, typedWords: '' };
  it('is not possible without its answer, and only three can be skipped', () => {
    expect([...SKIPS]).toEqual(['priv', 'models', 'store']);
    expect(canGo('acct', a)).toBe(true);
    expect(canGo('acct', { ...a, name: ' ' })).toBe(false);
    expect(canGo('acct', { ...a, email: 'ana@' })).toBe(false);
    expect(canGo('acct', { ...a, email: '', way: 'local' })).toBe(true);
    expect(canGo('acct', { ...a, email: '', online: false })).toBe(true);
    expect(canGo('acct', { ...a, email: '', loggedIn: true })).toBe(true);
    expect(canGo('code', a)).toBe(false);
    expect(canGo('secure', a)).toBe(false);
    expect(canGo('words', a)).toBe(false);
    expect(canGo('net', { ...a, joining: true })).toBe(false);
    expect(canGo('forgot', { ...a, typedWords: 'one two' })).toBe(false);
    expect(canGo('forgot', { ...a, typedWords: Array(24).fill('one').join('  ') })).toBe(true);
  });
});

describe('the PIN', () => {
  const type = (s: PinState, d: string): PinState => [...d].reduce(pinType, s);
  it('is typed twice', () => {
    const one = pinFull(type(newPin('first'), '273946'));
    expect(one).toEqual({ next: { at: 'again', digits: '', first: '273946', bad: null } });
    expect(pinFull(type(one.next, '273946')).save).toBe('273946');
  });
  it('starts again when the two differ', () => {
    const again = pinFull(type(newPin('first'), '273946')).next;
    expect(pinFull(type(again, '273947'))).toEqual({ next: { at: 'first', digits: '', first: '', bad: 'Those didn’t match. Start again' } });
  });
  it('is refused when it is easy to guess, and the next key clears that', () => {
    for (const weak of ['123456', '777777', '121212', '123123', '654321']) {
      const s = type(newPin('first'), weak);
      expect(s, weak).toMatchObject({ digits: '', bad: 'That one is easy to guess. Pick another' });
      expect(pinType(s, '2').bad).toBeNull();
    }
  });
  it('asks for the one in use first, and takes a digit back', () => {
    expect(pinFull(type(newPin('now'), '123456')).check).toBe('123456');
    expect(pinType(type(newPin('first'), '27'), '⌫').digits).toBe('2');
    expect(pinType(newPin('set'), '1')).toEqual(newPin('set'));
    expect(type(newPin('now'), '1234567').digits).toBe('123456');
  });
});

describe('the check of the words', () => {
  it('asks for two different ones, each among six, with the right one there', () => {
    const words = Array.from({ length: 24 }, (_, i) => `word${i}`);
    for (let i = 0; i < 200; i += 1) {
      const [a, b] = quiz(words);
      expect(a.at).not.toBe(b.at);
      for (const q of [a, b]) {
        expect(new Set(q.choices).size).toBe(6);
        expect(q.choices).toContain(words[q.at]);
      }
    }
  });
});
