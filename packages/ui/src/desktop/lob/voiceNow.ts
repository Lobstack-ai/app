import type { Message, Run } from '@harness/core';
import type { Actions } from '../../state/app.js';
import { createDictation, type DictationState } from '../../lib/dictation.js';
import { startRecording } from '../../lib/record.js';
import { transcribe } from '../../lib/transcribe.js';
import { canSpeak, hush, prepareEars, sayIt } from '../../lib/speech.js';
import { speakable } from '../../mobile/Voice.js';

/**
 * Talking with an agent. It listens until you pause, writes down what you
 * said on this computer, sends it like typed words, and reads the answer out.
 * One conversation at a time, and it goes on while the window is closed.
 */
export type VoiceStage = 'listen' | 'think' | 'speak' | 'wait';
export interface VoiceNow {
  botId: string;
  threadId: string;
  stage: VoiceStage;
  turns: ReadonlyArray<{ me: boolean; text: string }>;
  since: number;
  muted: boolean;
  captions: boolean;
  mode: 'free' | 'hold';
  held: boolean;
  /** In the small bar at the top. */
  small: boolean;
  /** Why it can't hear. */
  problem: string | null;
  /** Getting the listening ready, or writing down what was said. */
  busy: string | null;
}

let now: VoiceNow | null = null;
const heard = new Set<() => void>();
const set = (change: Partial<VoiceNow>): void => {
  if (!now) return;
  now = { ...now, ...change };
  heard.forEach((h) => h());
};
export const voiceNow = (): VoiceNow | null => now;
export const hearVoice = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};

/* Messages that were said, not typed: tagged in the conversation. */
const SPOKEN = 'lob.spoken';
const spoken = new Set<string>(
  ((): string[] => {
    try {
      return JSON.parse(localStorage.getItem(SPOKEN) ?? '[]') as string[];
    } catch {
      return [];
    }
  })(),
);
export const wasSpoken = (id: string): boolean => spoken.has(id);
function mark(id: string): void {
  spoken.add(id);
  try {
    localStorage.setItem(SPOKEN, JSON.stringify([...spoken].slice(-200)));
  } catch {
    /* only the tag is lost */
  }
  heard.forEach((h) => h());
}

let actions: Actions | null = null;
let off: Array<() => void> = [];
let ears: { close: () => void } | null = null;
let last: { id: string; text: string } | null = null;
let turn = 0;
const mic = createDictation({ record: startRecording, toText: transcribe, prepare: prepareEars }, (s: DictationState) => {
  if (s.kind === 'problem') {
    /* Nothing was said, or too little to hear: listen again without a word about it. */
    const quiet = /too short|nothing was said/i.test(s.message);
    set({ problem: quiet ? null : s.message, busy: null });
    if (quiet) again();
  } else set({ problem: null, busy: s.kind === 'preparing' ? (s.total > 0 ? `Getting ready to listen, ${Math.round((s.done / s.total) * 100)}%. Only this once` : 'Getting ready to listen') : s.kind === 'thinking' ? 'Writing down what you said' : null });
});

/** Hear the pause after someone speaks. Resolves nothing when the mic can't be measured: then Hold Space still works. */
export async function untilPause(done: () => void, started: () => void): Promise<{ close: () => void } | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    const meter = ctx.createAnalyser();
    meter.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(meter);
    const buf = new Float32Array(meter.fftSize);
    let floor = 0.01;
    let loud = 0;
    let quiet = 0;
    let spoke = false;
    const t = setInterval(() => {
      meter.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const x of buf) sum += x * x;
      const level = Math.sqrt(sum / buf.length);
      if (level > Math.max(0.015, floor * 3)) {
        loud += 1;
        quiet = 0;
        if (loud === 3 && !spoke) {
          spoke = true;
          started();
        }
      } else {
        floor = floor * 0.95 + level * 0.05;
        quiet += 1;
        if (!spoke) loud = 0;
      }
      if (spoke && quiet > 22) {
        close();
        done();
      }
    }, 50);
    const close = (): void => {
      clearInterval(t);
      stream.getTracks().forEach((x) => x.stop());
      void ctx.close().catch(() => undefined);
    };
    return { close };
  } catch {
    return null;
  }
}
function deaf(): void {
  ears?.close();
  ears = null;
}

async function listen(): Promise<void> {
  if (!now || now.muted) return;
  const mine = ++turn;
  set({ stage: 'listen', problem: null });
  await mic.press();
  if (mine !== turn || !now) return;
  if (now.mode === 'free' && !now.problem) {
    deaf();
    const got = await untilPause(() => void finish(), () => undefined);
    if (mine !== turn || !now) got?.close();
    else ears = got;
  }
}
/** Ready for the next words: it listens again by itself, unless you hold Space to talk. */
function again(): void {
  if (now?.stage === 'wait') return forAnswer();
  if (!now || now.stage === 'think') return;
  set({ stage: 'listen' });
  if (now.mode === 'free') void listen();
}

/** A card is waiting for a yes or a no: it goes on listening for one, however long nothing is said. */
function forAnswer(): void {
  if (now?.stage !== 'wait' || !answering || now.mode !== 'free') return;
  void listen().then(() => {
    if (answering && now?.stage === 'listen') set({ stage: 'wait' });
  });
}

async function finish(): Promise<void> {
  deaf();
  const text = (await mic.release())?.trim();
  if (!now || !text) return;
  say(true, text);
  const bare = text.toLowerCase().replace(/[^a-z' ]/g, '').trim();
  if (now.stage === 'wait' && answering && /^(yes|yeah|yep|approve|approved|go ahead|decline|no|nope|not now|don't)$/.test(bare)) {
    answering(/^(y|a|g)/.test(bare));
    return;
  }
  await send(text);
}
const say = (me: boolean, text: string): void => {
  if (now) set({ turns: [...now.turns, { me, text }] });
};

async function send(text: string): Promise<void> {
  if (!now || !actions) return;
  set({ stage: 'think' });
  last = null;
  try {
    const { message, botMessage } = await actions.transport.request('message.send', { threadId: now.threadId, body: text });
    mark(message.id);
    actions.store.handle('message.created', { message });
    if (botMessage) actions.store.handle('message.created', { message: botMessage });
  } catch (err) {
    set({ stage: 'listen', problem: err instanceof Error ? err.message.replace(/\.$/, '') : 'That didn’t send' });
  }
}

function answered(text: string): void {
  if (last) mark(last.id);
  if (!now) return;
  const words = speakable(text);
  if (!words) return again();
  say(false, words);
  set({ stage: 'speak' });
  if (!canSpeak()) return again();
  const mine = ++turn;
  sayIt(words, {
    botId: now.botId,
    done: () => {
      if (mine === turn && now?.stage === 'speak') again();
    },
  });
}

/** The card it is waiting on, when there is one it can answer out loud. */
let answering: ((yes: boolean) => void) | null = null;

export const voice = {
  start(a: Actions, botId: string, threadId: string): void {
    voice.stop();
    actions = a;
    now = { botId, threadId, stage: 'listen', turns: [], since: Date.now(), muted: false, captions: true, mode: 'free', held: false, small: false, problem: null, busy: null };
    heard.forEach((h) => h());
    const keep = ({ message }: { message: Message }): void => {
      if (now && message.threadId === now.threadId && message.authorKind === 'bot' && !message.partOf) last = { id: message.id, text: message.bodyMd };
    };
    off = [
      a.listen('message.created', keep),
      a.listen('message.updated', keep),
      a.listen('message.delta', (d) => {
        if (last && d.messageId === last.id) last.text += d.text;
      }),
      a.listen('run.updated', ({ run }: { run: Run }) => {
        if (!now || run.threadId !== now.threadId || now.stage === 'listen' || (last && run.messageId !== last.id)) return;
        if (run.status === 'awaiting_approval') set({ stage: 'wait' });
        else if (run.status === 'running') set({ stage: 'think' });
        else if (run.status === 'done') answered(last?.text ?? '');
        else if (run.status === 'failed') answered(run.error ? 'That didn’t work. What happened is in the chat' : '');
        else if (run.status === 'cancelled') again();
      }),
    ];
    void listen();
  },
  stop(): void {
    turn += 1;
    deaf();
    mic.abandon();
    hush();
    off.forEach((f) => f());
    off = [];
    answering = null;
    const was = now;
    now = null;
    heard.forEach((h) => h());
    if (was?.turns.some((t) => t.me)) actions?.store.toast('info', 'Voice ended. What you said is in the chat');
  },
  mute(): void {
    if (!now) return;
    const muted = !now.muted;
    set({ muted });
    if (muted) {
      turn += 1;
      deaf();
      mic.abandon();
      set({ busy: null });
    } else if (now.stage === 'listen' || now.stage === 'wait') again();
  },
  captions(): void {
    if (now) set({ captions: !now.captions });
  },
  mode(mode: VoiceNow['mode']): void {
    if (!now || now.mode === mode) return;
    set({ mode });
    turn += 1;
    deaf();
    mic.abandon();
    set({ busy: null });
    if (mode === 'free') again();
  },
  hold(down: boolean): void {
    if (!now || now.mode !== 'hold' || now.muted || now.held === down) return;
    set({ held: down });
    if (down) {
      hush();
      void listen();
    } else void finish();
  },
  small: (small: boolean): void => set({ small }),
  /** Start talking over it. */
  interrupt(): void {
    if (now?.stage !== 'speak') return;
    turn += 1;
    hush();
    again();
  },
  retry: (): void => void listen(),
  /** They stopped talking. `untilPause` says so in a window; a test says so itself. */
  heardPause: (): Promise<void> => finish(),
  asks(fn: ((yes: boolean) => void) | null): void {
    answering = fn;
    forAnswer();
  },
  /** After a card was answered: the agent carries on. */
  went: (): void => set({ stage: 'think' }),
};
