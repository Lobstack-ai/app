import type { SpeechPart, SpeechPartView, SpeechView } from '@harness/core';
import { downloadBytes, installVoiceModel, voiceState } from './model.js';
import { installVoiceRuntime, runtimeBytes, runtimeState } from './runtime.js';
import { installSpeech, speechBytes, speechReady } from './speak.js';

/**
 * What this computer has for speaking and for listening, and getting either
 * one once. Both belong to the computer, not to a company on it.
 */
interface Part {
  size: () => number;
  ready: () => boolean;
  get: (on: (received: number) => void) => Promise<void>;
}
const PARTS: Record<SpeechPart, Part> = {
  voice: { size: speechBytes, ready: () => speechReady(), get: (on) => installSpeech({ onProgress: (n) => on(n) }) },
  ears: {
    size: () => downloadBytes() + runtimeBytes(),
    ready: () => voiceState() === 'installed' && runtimeState() === 'installed',
    get: async (on) => {
      await installVoiceModel({ onProgress: (p) => on(p.done) });
      await installVoiceRuntime({ onProgress: (done) => on(downloadBytes() + done) });
    },
  },
};
/** Often enough to look alive, not once for every packet. */
const EVERY_MS = 250;

export class SpeechParts {
  #getting = new Map<SpeechPart, { received: number; done: Promise<void> }>();
  #problem = new Map<SpeechPart, string>();
  constructor(
    private readonly changed: (view: SpeechView) => void,
    private readonly parts: Record<SpeechPart, Part> = PARTS,
  ) {}

  view(): SpeechView {
    return { voice: this.#one('voice'), ears: this.#one('ears') };
  }

  /** Answers when it is here. A second ask joins the first. */
  async get(part: SpeechPart): Promise<SpeechView> {
    const now = this.#getting.get(part);
    if (now) await now.done.catch(() => undefined);
    else if (!this.parts[part].ready()) {
      this.#problem.delete(part);
      const mine: { received: number; done: Promise<void> } = { received: 0, done: Promise.resolve() };
      let told = 0;
      mine.done = this.parts[part].get((received) => {
        mine.received = received;
        if (Date.now() - told < EVERY_MS) return;
        told = Date.now();
        this.changed(this.view());
      });
      this.#getting.set(part, mine);
      this.changed(this.view());
      await mine.done.catch((err: unknown) => this.#problem.set(part, err instanceof Error ? err.message.replace(/\.$/, '') : 'The download didn’t finish'));
      this.#getting.delete(part);
      this.changed(this.view());
    }
    return this.view();
  }

  #one(part: SpeechPart): SpeechPartView {
    const getting = this.#getting.get(part);
    const size = this.parts[part].size();
    return { state: getting ? 'getting' : this.parts[part].ready() ? 'ready' : 'missing', size, received: getting?.received ?? 0, problem: this.#problem.get(part) ?? null };
  }
}
