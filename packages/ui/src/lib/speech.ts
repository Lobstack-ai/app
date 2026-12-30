import { useSyncExternalStore } from 'react';
import { DEFAULT_VOICE, LOBSTACK_VOICES, speaksThis, type SpeechPace, type SpeechPart, type SpeechView } from '@harness/core';
import type { Actions } from '../state/app.js';
import { kept } from '../desktop/kept.js';
import { resolveDaemonHttpUrl } from '../client/connection.js';

/**
 * Everything LobstackOS says out loud goes through here: the brief, approvals,
 * alarms, and your agents' side of a conversation. Lobstack's own voice when
 * it is on this computer, and the computer's when it isn't, when the words
 * aren't English, or when you would rather have that one.
 */
/** `who`: one of LOBSTACK_VOICES, or 'computer'. `each`: an agent that has a voice of its own. */
export const voicePrefs = kept('harness.voice', { who: DEFAULT_VOICE, pace: 'normal' as SpeechPace, each: {} as Record<string, string>, alarms: false });

let actions: Actions | null = null;
let view: SpeechView | null = null;
const heard = new Set<() => void>();
const put = (next: SpeechView | null): void => {
  view = next;
  heard.forEach((h) => h());
};
/** One of these is up with the desktop, and with the phone's voice screen. */
export function keepSpeech(a: Actions): () => void {
  actions = a;
  void a.transport.request('speech.get', {}).then(put, () => undefined);
  return a.transport.on('speech.changed', put);
}
export const useSpeech = (): SpeechView | null =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => view,
    () => view,
  );
export async function getSpeech(part: SpeechPart): Promise<SpeechView | null> {
  const got = await actions?.ask('speech.install', { part });
  if (got) put(got);
  return got ?? null;
}
export async function removeVoice(): Promise<void> {
  const got = await actions?.ask('speech.remove', {});
  if (got) put(got);
}

/** For the microphone: what turns your words into text is fetched the first time you use it, and says how far along it is. */
export async function prepareEars(on: (done: number, total: number) => void): Promise<void> {
  if (view?.ears.state === 'ready' || !actions) return;
  const told = (v: SpeechView): void => on(v.ears.received, v.ears.size);
  const off = actions.transport.on('speech.changed', told);
  try {
    const got = await actions.transport.request('speech.install', { part: 'ears' });
    put(got);
    if (got.ears.state !== 'ready') throw new Error(got.ears.problem ?? 'Listening couldn’t be set up. Try again');
  } finally {
    off();
  }
}

/** Writes a recording down, on this computer. */
export async function hear(audio: string): Promise<string> {
  if (!actions) throw new Error('Lobstack isn’t ready to listen yet. Try again in a moment.');
  return (await actions.transport.request('speech.hear', { audio })).text;
}

/** Which voice says something, and how: the agent's own, else yours. */
export function voiceFor(botId?: string | null): string {
  const { who, each } = voicePrefs.get();
  const own = botId ? each[botId] : undefined;
  return own && (own === 'computer' || LOBSTACK_VOICES.some((v) => v.id === own)) ? own : who;
}

/** Can anything be said here at all? */
export const canSpeak = (): boolean => Boolean(globalThis.speechSynthesis) || view?.voice.state === 'ready';

let hushNow: (() => void) | null = null;
/** Stop whatever is being said. */
export function hush(): void {
  hushNow?.();
  hushNow = null;
}
/** Says it, after hushing what was being said. `done` is called once, however it ends, unless it was hushed. */
export function sayIt(text: string, how: { botId?: string | null; /** This one, whatever is picked. */ who?: string; done?: () => void } = {}): void {
  hush();
  const words = text.trim();
  let over = false;
  const done = (): void => {
    if (over) return;
    over = true;
    if (hushNow === stop) hushNow = null;
    how.done?.();
  };
  let quiet: () => void = () => undefined;
  const stop = (): void => {
    over = true;
    quiet();
  };
  hushNow = stop;
  if (!words) return done();
  const who = how.who ?? voiceFor(how.botId);
  const plain = (): void => {
    if (!over) quiet = byComputer(words, done);
  };
  if (who === 'computer' || view?.voice.state !== 'ready' || !actions || !speaksThis(words)) return plain();
  quiet = byLobstack(actions, words, who, done, plain);
}

const RATE: Record<SpeechPace, number> = { slow: 0.85, normal: 1, fast: 1.2 };
function byComputer(words: string, done: () => void): () => void {
  const voice = globalThis.speechSynthesis as SpeechSynthesis | undefined;
  if (!voice) {
    done();
    return () => undefined;
  }
  const u = new SpeechSynthesisUtterance(words);
  u.rate = RATE[voicePrefs.get().pace] ?? 1;
  u.onend = u.onerror = done;
  voice.cancel();
  voice.speak(u);
  return () => voice.cancel();
}

/** A little held back before the first word, so a slow moment isn't a gap. */
const AHEAD_S = 0.12;
/** Plays the sound as it is made. If it breaks before a word was heard, the computer's voice says it instead. */
function byLobstack(a: Actions, words: string, voice: string, done: () => void, instead: () => void): () => void {
  const stop = new AbortController();
  let ctx: AudioContext | null = null;
  const shut = (): void => {
    const was = ctx;
    ctx = null;
    void was?.close().catch(() => undefined);
  };
  void (async () => {
    let at = 0;
    try {
      const { id, rate } = await a.transport.request('speech.say', { text: words, voice, pace: voicePrefs.get().pace });
      const res = await fetch(`${resolveDaemonHttpUrl()}/speech/${id}`, { signal: stop.signal });
      if (!res.ok || !res.body) throw new Error('no voice');
      if (stop.signal.aborted) return;
      ctx = new AudioContext();
      await ctx.resume();
      const reader = res.body.getReader();
      let left = new Uint8Array(0);
      for (;;) {
        const { value, done: end } = await reader.read();
        if (stop.signal.aborted || !ctx) return;
        if (value) {
          const [whole, rest] = wholeSamples(left, value);
          left = rest;
          if (whole.length > 0) {
            const buf = ctx.createBuffer(1, whole.length, rate);
            buf.copyToChannel(whole, 0);
            const src = ctx.createBufferSource();
            src.buffer = buf;
            src.connect(ctx.destination);
            at = Math.max(at, ctx.currentTime + (at === 0 ? AHEAD_S : 0));
            src.start(at);
            at += buf.duration;
          }
        }
        if (end) break;
      }
      await new Promise((ok) => setTimeout(ok, Math.max(0, at - ctx!.currentTime) * 1000));
      if (stop.signal.aborted) return;
      shut();
      done();
    } catch {
      if (stop.signal.aborted) return;
      shut();
      if (at === 0) instead();
      else done();
    }
  })();
  return () => {
    stop.abort();
    shut();
  };
}

/** 16-bit samples out of whatever the network handed over, which may end in the middle of one. */
export function wholeSamples(left: Uint8Array, more: Uint8Array): [Float32Array<ArrayBuffer>, Uint8Array<ArrayBuffer>] {
  const all = new Uint8Array(left.length + more.length);
  all.set(left);
  all.set(more, left.length);
  const n = all.length >> 1;
  const see = new DataView(all.buffer);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = see.getInt16(i * 2, true) / 32768;
  return [out, all.slice(n * 2)];
}

let sample: HTMLAudioElement | null = null;
/** A voice introducing itself: recorded with that voice, so it can be heard before anything is downloaded. */
export function playSample(id: string, done: () => void): () => void {
  hush();
  sample?.pause();
  const mine = new Audio(`/voices/${id}.mp3`);
  sample = mine;
  mine.onended = mine.onerror = done;
  void mine.play().catch(done);
  return () => mine.pause();
}
