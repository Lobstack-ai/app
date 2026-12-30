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
type Listen = (sound: Float32Array, how: Record<string, number>) => Promise<{ text?: string }>;
interface Transformers {
  pipeline(task: string, model: string, how: Record<string, unknown>): Promise<Listen>;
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
async function load(dir: string): Promise<Listen> {
  /* This build is the one for a window. In Node it looks for a native library it doesn't carry, unless it isn't told. */
  Object.defineProperty(process, 'release', { value: {} });
  const { env, pipeline } = (await import(pathToFileURL(join(dir, 'transformers.js')).href)) as Transformers;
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
  Object.assign(env.backends.onnx.wasm, {
    numThreads: 1,
    proxy: false,
    wasmPaths: { mjs: pathToFileURL(join(dir, 'ort-wasm-simd-threaded.jsep.mjs')).href },
    wasmBinary: new Uint8Array(readFileSync(join(dir, 'ort-wasm-simd-threaded.jsep.wasm'))),
  });
  return pipeline('automatic-speech-recognition', MODEL, { dtype: 'q8', device: 'wasm' });
}

const port = parentPort!;
let line: Promise<void> = Promise.resolve();
port.on('message', ({ hear: id, dir, sound, long }: ToListener) => {
  line = line.then(async () => {
    try {
      const listen = await (loaded ??= load(dir));
      /* It hears half a minute at a time. Longer than that goes through in pieces that overlap, or the rest would be lost. */
      const { text = '' } = await listen(new Float32Array(sound), long ? { chunk_length_s: 30, stride_length_s: 5 } : {});
      port.postMessage({ id, text: text.trim() } satisfies FromListener);
    } catch (err) {
      loaded = null;
      port.postMessage({ id, problem: err instanceof Error ? err.message : String(err) } satisfies FromListener);
    }
  });
});
