/**
 * Turning captured audio into text, on this machine.
 *
 * The runtime and the model are both fetched by the daemon and served from the
 * app's own origin, so everything here is a same-origin request: no CSP
 * change, nothing leaves the machine, and there is no third party to be down.
 *
 * THE TWO CONVENTIONS THIS DEPENDS ON, AND HOW THEY WERE ESTABLISHED
 *
 * Both were read out of the shipped `transformers.web.js` rather than guessed,
 * because neither can be exercised in the environment this was written in —
 * huggingface.co is unreachable, so no model can be loaded to try.
 *
 * 1. The model id is `/voice`, with the leading slash, and that slash is
 *    load-bearing. `buildResourcePaths` prepends `env.localModelPath` only
 *    when the id matches `REPO_ID_REGEX` — `^(\b[\w\-.]+\b\/)?\b[\w\-.]{1,96}\b$`
 *    — and a leading slash fails it. So `/voice` is used verbatim, giving
 *    `/voice/config.json` and `/voice/onnx/encoder_model_quantized.onnx`,
 *    which is exactly where the daemon serves them. Passing `voice` instead
 *    would make it a valid id, prepend `localModelPath` (default `/models/`)
 *    and ask for `/models/voice/config.json`.
 *
 * 2. `wasmPaths` is an OBJECT of two complete URLs, not a directory prefix.
 *    The library builds `{ mjs, wasm }` itself when unset, deriving a
 *    `.jsep`/`.asyncify` suffix from what it thinks the environment supports.
 *    Setting both explicitly pins the pair the daemon actually downloaded —
 *    and they must be the matching pair, because a loader and a module that
 *    disagree fail as a LinkError deep inside instantiation.
 *
 * `dtype: 'q8'` maps to the `_quantized` suffix, which is what was fetched. It
 * is also the library's own default for the wasm backend; it is stated anyway,
 * because a default that changes upstream would otherwise ask for files that
 * were never downloaded.
 */

/** Where the daemon serves both the runtime and the model. */
const ORIGIN_PATH = '/voice';

/** The leading slash keeps this out of `localModelPath`. See above. */
const MODEL_ID = '/voice';

export type TranscribeFailure = 'not-installed' | 'load-failed' | 'no-speech' | 'failed';

export const TRANSCRIBE_MESSAGE: Record<TranscribeFailure, string> = {
  'not-installed': 'Speech recognition is not set up on this machine yet.',
  'load-failed':
    'The speech model is on this machine but would not start. Nothing was sent anywhere.',
  'no-speech': 'Nothing was said that could be made out.',
  failed: 'The recording could not be turned into text.',
};

export class TranscriptionFailed extends Error {
  constructor(readonly reason: TranscribeFailure) {
    super(TRANSCRIBE_MESSAGE[reason]);
  }
}

/** The slice of transformers.js this uses, named so the seam is testable. */
export interface SpeechPipeline {
  (audio: Float32Array, options?: Record<string, unknown>): Promise<{ text?: string } | unknown>;
}

export interface TransformersModule {
  pipeline: (task: string, model: string, options?: Record<string, unknown>) => Promise<SpeechPipeline>;
  env: {
    allowRemoteModels: boolean;
    allowLocalModels: boolean;
    backends: { onnx: { wasm: { wasmPaths?: unknown; numThreads?: number; proxy?: boolean } } };
  };
}

/**
 * Load the library from our own origin.
 *
 * `@vite-ignore` because this path is served by the daemon at runtime and does
 * not exist at build time — without it Vite tries to resolve it and fails the
 * build, which is the loudest possible version of this mistake and therefore
 * the good one.
 */
async function importFromOrigin(): Promise<TransformersModule> {
  return (await import(/* @vite-ignore */ `${ORIGIN_PATH}/transformers.web.js`)) as TransformersModule;
}

let cached: Promise<SpeechPipeline> | null = null;

/**
 * Build the pipeline once and keep it.
 *
 * Loading is tens of megabytes of WebAssembly compiled and a model read into
 * memory; doing it per press would make every utterance cost what the first
 * one costs. The promise is cached rather than the result, so two presses
 * during the first load wait on one load rather than starting two.
 *
 * A FAILED load is not cached. The common causes — a half-finished download, a
 * daemon that restarted mid-request — are transient, and a cached rejection
 * turns a temporary problem into one that needs the app restarted.
 */
export function loadTranscriber(
  load: () => Promise<TransformersModule> = importFromOrigin,
): Promise<SpeechPipeline> {
  if (cached) return cached;
  const attempt = build(load).catch((err: unknown) => {
    cached = null;
    throw err;
  });
  cached = attempt;
  return attempt;
}

/** Drop the cached pipeline, for a settings change or a re-download. */
export function forgetTranscriber(): void {
  cached = null;
}

async function build(load: () => Promise<TransformersModule>): Promise<SpeechPipeline> {
  let mod: TransformersModule;
  try {
    mod = await load();
  } catch {
    // The runtime has not been fetched, or the daemon is not serving it.
    throw new TranscriptionFailed('not-installed');
  }

  try {
    /*
     * Remote models OFF, explicitly.
     *
     * This is the line that makes "on this machine" true rather than merely
     * intended. Left on, a model file the daemon failed to serve would be
     * silently fetched from huggingface.co instead — the feature would appear
     * to work, and the promise that nothing leaves the machine would be
     * quietly false. Off, that case is a visible failure.
     */
    mod.env.allowRemoteModels = false;
    mod.env.allowLocalModels = true;
    mod.env.backends.onnx.wasm.wasmPaths = {
      mjs: `${ORIGIN_PATH}/ort-wasm-simd-threaded.jsep.mjs`,
      wasm: `${ORIGIN_PATH}/ort-wasm-simd-threaded.jsep.wasm`,
    };
    /*
     * One thread, and no proxy worker.
     *
     * Multi-threaded wasm needs SharedArrayBuffer, which needs COOP/COEP
     * headers this daemon does not send — and sending them would break the
     * `img-src 'self' data:` attachments and anything else cross-origin the
     * window loads. A proxy worker would need its own copy of the runtime
     * URL resolution, for a composer that transcribes a few seconds of audio.
     */
    mod.env.backends.onnx.wasm.numThreads = 1;
    mod.env.backends.onnx.wasm.proxy = false;

    return await mod.pipeline('automatic-speech-recognition', MODEL_ID, { dtype: 'q8' });
  } catch {
    throw new TranscriptionFailed('load-failed');
  }
}

/**
 * Transcribe one recording.
 *
 * Whisper is famously willing to produce a sentence for silence — "Thank
 * you.", "you", a bare full stop are its favourites — so an empty or
 * punctuation-only result is reported as nothing heard rather than dropped
 * into the composer as though it were said. `record.ts` already refuses a clip
 * too short to be speech; this catches the rest.
 */
export async function transcribe(
  samples: Float32Array,
  pipe?: SpeechPipeline,
): Promise<string> {
  const asr = pipe ?? (await loadTranscriber());

  let out: unknown;
  try {
    out = await asr(samples);
  } catch {
    throw new TranscriptionFailed('failed');
  }

  const text = typeof (out as { text?: unknown })?.text === 'string'
    ? ((out as { text: string }).text)
    : '';
  const cleaned = text.trim();
  if (cleaned === '' || !/[\p{L}\p{N}]/u.test(cleaned)) {
    throw new TranscriptionFailed('no-speech');
  }
  return cleaned;
}
