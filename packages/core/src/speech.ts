/**
 * Lobstack's voice: what reads your approvals, your brief and your agents'
 * answers out loud. It runs on this computer (server voice/speak.ts), so
 * nothing you hear is sent anywhere and there is no account behind it.
 */
export type SpeechPart = 'voice' | 'ears';
/** `voice` is what speaks; `ears` is what writes down what you say. Each is fetched once, the first time it is wanted. */
export interface SpeechPartView {
  state: 'missing' | 'getting' | 'ready';
  /** What it takes to download, in bytes. */
  size: number;
  received: number;
  /** Why the last try stopped, in a sentence for the person. */
  problem: string | null;
}
export interface SpeechView {
  voice: SpeechPartView;
  ears: SpeechPartView;
}

export interface LobstackVoice {
  id: string;
  name: string;
  /** How it sounds: "US" or "UK". */
  accent: 'US' | 'UK';
  sounds: 'woman' | 'man';
}
export const LOBSTACK_VOICES: readonly LobstackVoice[] = [
  { id: 'zoey', name: 'Zoey', accent: 'US', sounds: 'woman' },
  { id: 'juniper', name: 'Juniper', accent: 'US', sounds: 'woman' },
  { id: 'harper', name: 'Harper', accent: 'US', sounds: 'woman' },
  { id: 'marlowe', name: 'Marlowe', accent: 'US', sounds: 'woman' },
  { id: 'easton', name: 'Easton', accent: 'US', sounds: 'man' },
  { id: 'micah', name: 'Micah', accent: 'US', sounds: 'man' },
  { id: 'miles', name: 'Miles', accent: 'US', sounds: 'man' },
  { id: 'sterling', name: 'Sterling', accent: 'US', sounds: 'man' },
  { id: 'maeve', name: 'Maeve', accent: 'UK', sounds: 'woman' },
  { id: 'freya', name: 'Freya', accent: 'UK', sounds: 'woman' },
  { id: 'hugh', name: 'Hugh', accent: 'UK', sounds: 'man' },
  { id: 'edwin', name: 'Edwin', accent: 'UK', sounds: 'man' },
];
export const DEFAULT_VOICE = 'juniper';
export const lobstackVoice = (id: string | null | undefined): LobstackVoice => LOBSTACK_VOICES.find((v) => v.id === id) ?? LOBSTACK_VOICES.find((v) => v.id === DEFAULT_VOICE)!;

export type SpeechPace = 'slow' | 'normal' | 'fast';
/** What a recording is turned into before it is written down, and the longest one taken. */
export const HEAR_RATE = 16_000;
export const HEAR_MAX_S = 130;
/** The most read out in one go. */
export const SPEECH_MAX = 6000;

const ENGLISH = new Set('the a an and or of to in is are was it you your for on with that this i we they he she not have has be at from by as but can will what when how there here nothing no yes'.split(' '));
/**
 * Whether these voices can say it. They know English only: anything else is
 * read by the computer's own voice, which knows more languages.
 */
export function speaksThis(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return true;
  if (letters.filter((c) => !/[a-z]/i.test(c)).length / letters.length > 0.06) return false;
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  return words.length < 9 || words.filter((w) => ENGLISH.has(w)).length / words.length >= 0.12;
}
