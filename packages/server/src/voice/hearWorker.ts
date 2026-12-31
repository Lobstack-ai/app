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
}
interface Whisper {
  (input: Record<string, unknown>): Promise<{ logits: Tensor }>;
  generation_config: { is_multilingual?: boolean; decoder_start_token_id: number; lang_to_id?: Record<string, number> };
  generate(how: Record<string, unknown>): Promise<unknown>;
  _prepare_encoder_decoder_kwargs_for_generation(how: Record<string, unknown>): Promise<{ encoder_outputs: Tensor }>;
}
type Listen = ((sound: Float32Array, how: Record<string, number>) => Promise<{ text?: string }>) & { model: Whisper };
interface Transformers {
  pipeline(task: string, model: string, how: Record<string, unknown>): Promise<Listen>;
  Tensor: new (type: 'int64', data: BigInt64Array, dims: number[]) => unknown;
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

/** Has it find the language first. The slow half of listening is done once and used for both. */
function knowTheLanguage({ model }: Listen, Tensor: Transformers['Tensor']): void {
  const how = model.generation_config;
  const ids = how.lang_to_id;
  if (!how.is_multilingual || !ids) return;
  const write = model.generate.bind(model);
  model.generate = async ({ inputs, ...rest }) => {
    const heard = await model._prepare_encoder_decoder_kwargs_for_generation({ inputs_tensor: inputs, model_inputs: { input_features: inputs }, model_input_name: 'input_features', generation_config: how });
    if (!spoken) {
      const { logits } = await model({ ...heard, decoder_input_ids: new Tensor('int64', BigInt64Array.of(BigInt(how.decoder_start_token_id)), [1, 1]) });
      spoken = languageOf(logits.data, ids, likely);
    }
    return write({ inputs, encoder_outputs: heard.encoder_outputs, ...rest, language: spoken, task: 'transcribe' });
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
  knowTheLanguage(listen, Tensor);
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
      port.postMessage({ id, text: text.trim() } satisfies FromListener);
    } catch (err) {
      loaded = null;
      port.postMessage({ id, problem: err instanceof Error ? err.message : String(err) } satisfies FromListener);
    }
  });
});
