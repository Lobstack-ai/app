import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort } from 'node:worker_threads';
import type { FromListener, ToListener } from './hear.js';

/*
 * The listening itself, in its own thread (hear.ts says why). Sound in, words
 * out, one recording after another. It reads only the folder its files are in,
 * and is given no way to the network. Types are all it imports, so it runs from
 * source too.
 */
interface Tensor {
  data: Float32Array;
  dims: number[];
}
interface Whisper {
  (input: Record<string, unknown>): Promise<{ logits: Tensor }>;
  generation_config: { is_multilingual?: boolean; decoder_start_token_id: number; eos_token_id: number; no_timestamps_token_id: number; lang_to_id?: Record<string, number> };
  generate(how: Record<string, unknown>): Promise<Tensor>;
  _prepare_encoder_decoder_kwargs_for_generation(how: Record<string, unknown>): Promise<{ encoder_outputs: Tensor }>;
}
type Listen = ((sound: Float32Array, how: Record<string, number>) => Promise<{ text?: string }>) & { model: Whisper };
interface Transformers {
  pipeline(task: string, model: string, how: Record<string, unknown>): Promise<Listen>;
  Tensor: new (type: 'int64' | 'float32', data: BigInt64Array | Float32Array, dims: number[]) => Tensor;
  env: {
    allowRemoteModels: boolean;
    useBrowserCache: boolean;
    useFSCache: boolean;
    useCustomCache: boolean;
    customCache: { match(key: unknown): Promise<Response | undefined>; put(): Promise<void> };
    backends: { onnx: { wasm: { numThreads: number; proxy: boolean; wasmPaths: { mjs: string }; wasmBinary: Uint8Array } } };
  };
}
/** Not a repository's name, because of the slash: then it is asked for exactly as written. */
const MODEL = '/whisper';

let loaded: Promise<Listen> | null = null;
/** The language of the recording being written down, once it is known. */
let spoken: string | null = null;
let likely: string[] = [];

/**
 * Which language it is. Whisper says so itself, as the first thing it would
 * write, and this library doesn't ask: it takes everything for English. A few
 * words are easily mistaken, so a language nobody here is likely to speak has
 * to be more certain than all the others together.
 */
export function languageOf(scores: Float32Array, ids: Record<string, number>, likely: readonly string[]): string {
  const all = Object.entries(ids).map(([token, id]) => ({ lang: token.slice(2, -2), score: scores[id] ?? -Infinity }));
  const top = all.reduce((a, b) => (b.score > a.score ? b : a));
  if (likely.includes(top.lang)) return top.lang;
  const share = 1 / all.reduce((n, l) => n + Math.exp(l.score - top.score), 0);
  if (share > 0.5) return top.lang;
  return all.filter((l) => likely.includes(l.lang)).reduce((a, b) => (b.score > a.score ? b : a), { lang: 'en', score: -Infinity }).lang;
}

/**
 * How sure it is that nobody spoke. It has a word for that too, and unasked it
 * makes up something to write: "you" for a silent room, "[water flowing]" for
 * a fan. Tried 2026-12-31 on both sizes: 0.77 to 0.95 for silence, hum and
 * noise, and up to 0.62 for "Yes" or "Stop" said quietly across a room.
 */
export function nobodySpoke(scores: Float32Array, id: number): boolean {
  let top = -Infinity;
  for (const s of scores) if (s > top) top = s;
  let all = 0;
  for (const s of scores) all += Math.exp(s - top);
  return Math.exp((scores[id] ?? -Infinity) - top) / all > 0.72;
}

/*
 * The sound as it is given to the model: 100 steps a second for half a minute,
 * with how loud each of some eighty pitches is.
 */
const STEPS = 100;
/** Seconds of it with somebody speaking, near enough. The quietest there is stands for none. */
export function speaking({ data, dims }: Tensor): { seconds: number; none: number } {
  const [, bands = 0, steps = 0] = dims;
  let none = Infinity;
  for (const v of data) if (v < none) none = v;
  let loud = 0;
  for (let t = 0; t < steps; t += 1) {
    let top = -Infinity;
    for (let b = 0; b < bands; b += 1) top = Math.max(top, data[b * steps + t]!);
    if (top > none + 1) loud += 1;
  }
  return { seconds: loud / STEPS, none };
}
/** The same sound, that many steps later. Earlier, when it is less than none: then its beginning is lost. */
export function later({ data, dims }: Tensor, by: number, none: number): Float32Array {
  const [, bands = 0, steps = 0] = dims;
  const out = new Float32Array(data.length).fill(none);
  for (let b = 0; b < bands; b += 1) for (let t = Math.max(0, by); t < Math.min(steps, steps + by); t += 1) out[b * steps + t] = data[b * steps + t - by]!;
  return out;
}
/** Slower than anybody talks: people say four or five of its word pieces a second. */
const TOO_FEW = 2;
/** More than anybody can say, which is it repeating itself. */
const TOO_MANY = 14;
const AGAIN = [100, 25, -100];

/** Has it say whether anybody spoke, and in what language, first. The slow half of listening is done once and used for all of it. */
function askFirst({ model }: Listen, Tensor: Transformers['Tensor']): void {
  const how = model.generation_config;
  const ids = how.lang_to_id;
  if (!how.is_multilingual || !ids) return;
  const write = model.generate.bind(model);
  model.generate = async ({ inputs, ...rest }) => {
    const heard = await model._prepare_encoder_decoder_kwargs_for_generation({ inputs_tensor: inputs, model_inputs: { input_features: inputs }, model_input_name: 'input_features', generation_config: how });
    const { logits } = await model({ ...heard, decoder_input_ids: new Tensor('int64', BigInt64Array.of(BigInt(how.decoder_start_token_id)), [1, 1]) });
    /* The word for it is the one before "no timestamps", in every size. An answer that begins and ends has nothing in it. */
    if (nobodySpoke(logits.data, how.no_timestamps_token_id - 1)) return new Tensor('int64', BigInt64Array.of(BigInt(how.decoder_start_token_id), BigInt(how.eos_token_id)), [1, 2]);
    spoken ??= languageOf(logits.data, ids, likely);
    const said = { ...rest, language: spoken, task: 'transcribe' };
    let best = await write({ inputs, encoder_outputs: heard.encoder_outputs, ...said });
    /*
     * When somebody is already in the middle of a word as it starts, it may
     * make up one short sentence for all of it: "I'll see you next time", for
     * ten seconds of speech (2026-12-31, three times in eight). The same sound
     * a moment later comes out right, so it listens again.
     */
    const sound = inputs as Tensor;
    const { seconds, none } = speaking(sound);
    const pieces = (t: Tensor): number => (t.dims[1] ?? 0) - 5;
    for (const by of seconds > 3 ? AGAIN : []) {
      if (pieces(best) >= TOO_FEW * seconds) break;
      const next = await write({ inputs: new Tensor('float32', later(sound, by, none), sound.dims), ...said });
      if (pieces(next) > pieces(best) && pieces(next) < TOO_MANY * seconds) best = next;
    }
    return best;
  };
}

async function load(dir: string, threads: number): Promise<Listen> {
  /* This build is the one for a window. In Node it looks for a native library it doesn't carry, unless it isn't told. */
  Object.defineProperty(process, 'release', { value: {} });
  const { env, pipeline, Tensor } = (await import(pathToFileURL(join(dir, 'transformers.js')).href)) as Transformers;
  env.allowRemoteModels = false;
  env.useBrowserCache = false;
  env.useFSCache = false;
  env.useCustomCache = true;
  env.customCache = {
    match: async (key) => {
      const at = String(key);
      const file = at.startsWith(`${MODEL}/`) ? join(dir, at.slice(MODEL.length + 1)) : null;
      return file && existsSync(file) ? new Response(new Uint8Array(readFileSync(file))) : undefined;
    },
    put: async () => undefined,
  };
  const mjs = pathToFileURL(join(dir, 'ort-wasm-simd-threaded.jsep.mjs')).href;
  if (threads > 1) {
    /* For more than one thread it fetches its own code and runs the copy, which is for a page from another site. Here the file itself is what to run. */
    const get = globalThis.fetch;
    globalThis.fetch = async (what, how) => (String(what) === mjs ? new Response('') : get(what, how));
    URL.createObjectURL = () => mjs;
  }
  Object.assign(env.backends.onnx.wasm, {
    numThreads: threads,
    proxy: false,
    wasmPaths: { mjs },
    wasmBinary: new Uint8Array(readFileSync(join(dir, 'ort-wasm-simd-threaded.jsep.wasm'))),
  });
  const listen = await pipeline('automatic-speech-recognition', MODEL, { dtype: 'q8', device: 'wasm' });
  askFirst(listen, Tensor);
  return listen;
}

const port = parentPort;
let line: Promise<void> = Promise.resolve();
port?.on('message', ({ hear: id, dir, sound, long, threads, likely: might }: ToListener) => {
  line = line.then(async () => {
    try {
      const listen = await (loaded ??= load(dir, threads));
      [spoken, likely] = [null, might];
      /* It hears half a minute at a time. Longer than that goes through in pieces that overlap, or the rest would be lost. */
      const { text = '' } = await listen(new Float32Array(sound), long ? { chunk_length_s: 30, stride_length_s: 5 } : {});
      /* What it calls a sound it heard: "[Music]". Nobody said that. */
      port.postMessage({ id, text: text.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim() } satisfies FromListener);
    } catch (err) {
      loaded = null;
      port.postMessage({ id, problem: err instanceof Error ? err.message : String(err) } satisfies FromListener);
    }
  });
});
