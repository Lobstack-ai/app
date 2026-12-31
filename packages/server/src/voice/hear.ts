import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { ErrorCodes, HEAR_MAX_S, HEAR_RATE, ProtocolError } from '@harness/core';
import { earsHere, voiceDir } from './model.js';
import { runtimeState } from './runtime.js';
import { voiceWorker } from './speak.js';

/**
 * What you say, written down on this computer.
 *
 * It ran in the window until the finished app was tried on Windows. There the
 * window and this service are two addresses, and the window's own rules let it
 * run nothing that isn't built into it, so the microphone only ever worked in
 * a browser. Here it works for the app, a browser and your phone alike, and a
 * long recording doesn't hold the window still while it is worked out.
 */
export type ToListener = { hear: number; dir: string; sound: ArrayBuffer; long: boolean; threads: number; likely: string[] };
export type FromListener = { id: number; text: string } | { id: number; problem: string };

/** Half of what the computer has, so the rest of it stays quick. */
const THREADS = Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2)));
/** English, and the language this computer is set to. */
const LIKELY = [...new Set(['en', new Intl.DateTimeFormat().resolvedOptions().locale.split('-')[0]!.toLowerCase()])];

/** Heard nothing for this long: let its memory go. */
const IDLE_MS = 3 * 60_000;
export const earsReady = (dir = voiceDir()): boolean => earsHere(dir) !== null && runtimeState(dir) === 'installed';

export class Listener {
  #worker: Worker | null = null;
  #n = 0;
  #idle: NodeJS.Timeout | null = null;
  #on = new Map<number, { ok: (text: string) => void; no: (err: Error) => void }>();
  constructor(private readonly dir: () => string = voiceDir) {}

  /** 16-bit sound at HEAR_RATE, in base64. Answers with the words, or nothing when there were none. */
  async hear(audio: string): Promise<string> {
    const pcm = Buffer.from(audio, 'base64');
    const n = pcm.length >> 1;
    if (n === 0) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'There is nothing to listen to.');
    if (n > HEAR_MAX_S * HEAR_RATE) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That is too long to listen to in one go.');
    if (!earsReady(this.dir())) throw new ProtocolError(ErrorCodes.CONFLICT, 'Listening isn’t set up on this computer yet.');
    const sound = new Float32Array(n);
    for (let i = 0; i < n; i += 1) sound[i] = pcm.readInt16LE(i * 2) / 32768;
    const id = (this.#n += 1);
    if (this.#idle) clearTimeout(this.#idle);
    return new Promise((ok, no) => {
      this.#on.set(id, { ok, no });
      this.#ear().postMessage({ hear: id, dir: this.dir(), sound: sound.buffer, long: n > 29 * HEAR_RATE, threads: THREADS, likely: LIKELY } satisfies ToListener, [sound.buffer]);
    });
  }

  close(): void {
    if (this.#idle) clearTimeout(this.#idle);
    const worker = this.#worker;
    this.#worker = null;
    const waiting = [...this.#on.values()];
    this.#on.clear();
    void worker?.terminate();
    for (const w of waiting) w.no(failed());
  }

  #ear(): Worker {
    if (this.#worker) return this.#worker;
    const worker = new Worker(voiceWorker('hearWorker'));
    worker.unref();
    worker.on('message', (m: FromListener) => {
      const on = this.#on.get(m.id);
      this.#on.delete(m.id);
      if ('text' in m) on?.ok(m.text);
      else {
        console.error(`[voice] listening: ${m.problem}`);
        on?.no(failed());
      }
      if (this.#on.size === 0) this.#idle = setTimeout(() => this.close(), IDLE_MS).unref();
    });
    const died = (): void => {
      if (this.#worker === worker) this.close();
    };
    worker.on('error', died);
    worker.on('exit', died);
    this.#worker = worker;
    return worker;
  }
}
const failed = (): ProtocolError => new ProtocolError(ErrorCodes.INTERNAL, 'What you said couldn’t be written down. Try again.');
