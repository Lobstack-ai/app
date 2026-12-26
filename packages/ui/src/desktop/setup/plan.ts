import { weakPin } from '@harness/core';

/**
 * Setup without the screen: which steps there are, when each may be left,
 * and the two small games in it (a PIN typed twice, a check of the words).
 */

/** new: a computer nobody set up. person: somebody else set it up before you. again: run it over, nothing is lost. forgot: a new PIN with the recovery words. */
export type Mode = 'new' | 'person' | 'again' | 'forgot';
export type StepId = 'hello' | 'lang' | 'net' | 'who' | 'acct' | 'code' | 'restore' | 'secure' | 'words' | 'priv' | 'models' | 'move' | 'store' | 'rules' | 'people' | 'done' | 'forgot';
export type Who = 'me' | 'family' | 'work';
export type AccountWay = 'new' | 'have' | 'local';

export interface Facts {
  online: boolean;
  who: Who;
  way: AccountWay;
  /** They pressed Continue without being logged in, so lobstack.ai is open in their browser. */
  asked: boolean;
  /** Things in their account this computer doesn't have. */
  found: number;
}

export function stepsFor(mode: Mode, f: Facts): StepId[] {
  if (mode === 'forgot') return ['forgot', 'secure', 'done'];
  const whole = mode !== 'person';
  const account = f.way !== 'local' && f.online && mode !== 'again';
  return [
    'hello',
    ...(whole ? (['lang', 'net', 'who'] as const) : []),
    'acct',
    ...(account && f.asked ? (['code'] as const) : []),
    ...(account && f.way === 'have' && f.found > 0 ? (['restore'] as const) : []),
    'secure',
    'words',
    ...(whole ? (['priv'] as const) : []),
    'models',
    ...(f.online ? (['move', 'store'] as const) : []),
    ...(whole ? (['rules'] as const) : []),
    ...(whole && f.who === 'family' ? (['people'] as const) : []),
    'done',
  ];
}

/** Steps with a Skip. Every other one has to be answered. */
export const SKIPS: ReadonlySet<StepId> = new Set(['priv', 'models', 'store']);
export const FULL: ReadonlySet<StepId> = new Set(['hello', 'done']);

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export interface Answers {
  name: string;
  email: string;
  way: AccountWay;
  online: boolean;
  /** A network was picked that isn't joined yet. */
  joining: boolean;
  loggedIn: boolean;
  pinSet: boolean;
  wordsKnown: boolean;
  typedWords: string;
}
export const WORDS = 24;
export const wordCount = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;
export function canGo(step: StepId, a: Answers): boolean {
  switch (step) {
    case 'acct':
      return a.name.trim() !== '' && (a.way === 'local' || !a.online || a.loggedIn || EMAIL_RE.test(a.email.trim()));
    case 'code':
      return a.loggedIn;
    case 'net':
      return !a.joining;
    case 'secure':
      return a.pinSet;
    case 'words':
      return a.wordsKnown;
    case 'forgot':
      return wordCount(a.typedWords) === WORDS;
    default:
      return true;
  }
}

/* ---- the PIN ---- */

export interface PinState {
  /** `now`: the one in use, before a new one. `first` and `again`: a new one, twice. */
  at: 'now' | 'first' | 'again' | 'set';
  digits: string;
  first: string;
  bad: string | null;
}
export const newPin = (at: PinState['at']): PinState => ({ at, digits: '', first: '', bad: null });
export type PinKey = `${number}` | '⌫';
export function pinType(s: PinState, key: string): PinState {
  if (s.at === 'set') return s;
  if (key === '⌫') return { ...s, digits: s.digits.slice(0, -1) };
  if (!/^\d$/.test(key) || s.digits.length >= 6) return s;
  const digits = s.digits + key;
  if (digits.length === 6 && s.at === 'first' && weakPin(digits)) return { ...s, digits: '', bad: 'That one is easy to guess. Pick another' };
  return { ...s, digits, bad: null };
}
/** Six digits are there. `save` holds the PIN once it was typed twice the same; `check` the one in use. */
export function pinFull(s: PinState): { next: PinState; save?: string; check?: string } {
  if (s.digits.length < 6) return { next: s };
  if (s.at === 'now') return { next: s, check: s.digits };
  if (s.at === 'first') return { next: { at: 'again', digits: '', first: s.digits, bad: null } };
  if (s.at === 'again') return s.first === s.digits ? { next: s, save: s.digits } : { next: { ...newPin('first'), bad: 'Those didn’t match. Start again' } };
  return { next: s };
}

/* ---- the words ---- */

export interface Quiz {
  /** Which word, from 0, and what to choose from. */
  at: number;
  choices: string[];
}
/** Two different words, each among five others from the same paper. */
export function quiz(words: readonly string[], random: () => number = Math.random): [Quiz, Quiz] {
  const n = words.length;
  const a = Math.floor(random() * n);
  const b = (a + 1 + Math.floor(random() * (n - 1))) % n;
  const ask = (at: number): Quiz => {
    const pool = [...new Set(words)].filter((w) => w !== words[at]);
    const others: string[] = [];
    while (others.length < Math.min(5, pool.length)) others.push(...pool.splice(Math.floor(random() * pool.length), 1).slice(0, 1));
    return { at, choices: [words[at]!, ...others].sort() };
  };
  return [ask(a), ask(b)];
}
