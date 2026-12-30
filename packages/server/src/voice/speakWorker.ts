import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort } from 'node:worker_threads';
import type { FromSpeaker, SayJob, ToSpeaker } from './speak.js';

/*
 * The voice itself, in its own thread (speak.ts says why). Text in, 16-bit
 * sound out a frame at a time, one job after another. It has no access to the
 * store, the vault or the network: only the folder its files are in.
 */
interface Model {
  add_voice(voice: Uint8Array): number;
  start_generation(voice: number, text: string, temperature: number, seed: bigint): number;
  next_chunk(): number | undefined;
  generation_step(): Promise<Float32Array | undefined>;
  stop_generation(): void;
  free(): void;
}
interface Engine {
  default(opts: { module_or_path: Uint8Array }): Promise<unknown>;
  Model: { load(weights: Uint8Array, tokenizer: Uint8Array, config: Uint8Array, quant: 'q8', lang: 'en', rewrites: 'default', conditions: string[] | undefined, device: 'cpu'): Promise<Model> };
}

let engine: Promise<Engine> | null = null;
/* One pace at a time: it is set when the model is loaded, and loading again takes a third of a second. */
let loaded: { pace: number; model: Model; voices: Map<string, number> } | null = null;
const stopped = new Set<number>();
const queue: Array<{ id: number; dir: string; job: SayJob }> = [];
let busy = false;
const port = parentPort!;
const tell = (m: FromSpeaker, move: ArrayBuffer[] = []): void => port.postMessage(m, move);
/** Lets a "stop" in: a loop that only awaits its own work never hears one. */
const breathe = (): Promise<void> => new Promise((done) => setImmediate(done));

async function modelFor(dir: string, pace: number): Promise<NonNullable<typeof loaded>> {
  if (loaded?.pace === pace) return loaded;
  const read = (name: string): Uint8Array => new Uint8Array(readFileSync(join(dir, name)));
  engine ??= (async () => {
    const mod = (await import(pathToFileURL(join(dir, 'phonon.mjs')).href)) as Engine;
    await mod.default({ module_or_path: read('phonon.wasm') });
    return mod;
  })();
  const { Model } = await engine;
  loaded?.model.free();
  loaded = null;
  const model = await Model.load(read('model.q8.gguf'), read('tokenizer.json'), read('config.json'), 'q8', 'en', 'default', pace === 0 ? undefined : [`duration_delta=${pace}`], 'cpu');
  loaded = { pace, model, voices: new Map() };
  return loaded;
}

async function say(id: number, dir: string, job: SayJob): Promise<void> {
  const { model, voices } = await modelFor(dir, job.pace);
  let voice = voices.get(job.voice);
  if (voice === undefined) voices.set(job.voice, (voice = model.add_voice(new Uint8Array(readFileSync(join(dir, 'voices', `${job.voice}.safetensors`))))));
  model.start_generation(voice, job.text, 0.3, 42n);
  while (model.next_chunk() !== undefined) {
    for (;;) {
      await breathe();
      if (stopped.has(id)) return model.stop_generation();
      const heard = await model.generation_step();
      if (heard === undefined) break;
      const pcm = new Int16Array(heard.length);
      for (let i = 0; i < heard.length; i += 1) pcm[i] = Math.round(Math.max(-1, Math.min(1, heard[i]!)) * 32767);
      tell({ id, pcm: pcm.buffer }, [pcm.buffer]);
    }
  }
}

async function work(): Promise<void> {
  if (busy) return;
  busy = true;
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { id, dir, job } = next;
    try {
      if (!stopped.has(id)) await say(id, dir, job);
      tell({ id, end: true });
    } catch (err) {
      loaded = null;
      tell({ id, end: true, problem: err instanceof Error ? err.message : String(err) });
    }
    stopped.delete(id);
  }
  busy = false;
}

port.on('message', (m: ToSpeaker) => {
  if ('stop' in m) return void stopped.add(m.stop);
  queue.push({ id: m.say, dir: m.dir, job: m.job });
  void work();
});
