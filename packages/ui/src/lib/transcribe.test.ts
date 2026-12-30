import { beforeEach, describe, expect, it } from 'vitest';
import {
  TRANSCRIBE_MESSAGE,
  TranscriptionFailed,
  forgetTranscriber,
  loadTranscriber,
  transcribe,
  type SpeechPipeline,
  type TransformersModule,
} from './transcribe.js';

/**
 * Transcription, and the promise it has to keep.
 *
 * THE PROPERTY THAT MATTERS MOST IS ABOUT A PROMISE, NOT A BUG
 *
 * "Transcribed on this machine, never uploaded" is written into the microphone
 * permission dialog a person reads before saying yes. transformers.js defaults
 * to fetching anything it cannot find locally from huggingface.co — so with
 * remote models left on, a model file the daemon failed to serve would be
 * fetched from the internet instead, the feature would appear to work, and
 * that sentence would be quietly false. `allowRemoteModels = false` is what
 * makes it true, and this file asserts it rather than trusting the comment.
 *
 * The rest is about Whisper's willingness to hear speech in silence. It emits
 * "Thank you.", "you", or a bare full stop for room tone, confidently, and
 * anything that reaches the composer looks exactly like something the person
 * said.
 */

beforeEach(() => {
  forgetTranscriber();
});

function fakeModule(over: Partial<TransformersModule> = {}): TransformersModule & {
  configured: () => TransformersModule['env'];
} {
  const env = {
    allowRemoteModels: true,
    allowLocalModels: false,
    backends: { onnx: { wasm: {} as Record<string, unknown> } },
  } as unknown as TransformersModule['env'];

  return {
    env,
    pipeline:
      over.pipeline ??
      (async () => (async () => ({ text: 'hello there' })) as unknown as SpeechPipeline),
    configured: () => env,
  } as TransformersModule & { configured: () => TransformersModule['env'] };
}

describe('loading the speech model', () => {
  /* The promise on the permission dialog, asserted. */
  it('turns remote models OFF, so nothing can be fetched from the internet', async () => {
    const mod = fakeModule();
    await loadTranscriber(async () => mod);
    expect(mod.configured().allowRemoteModels).toBe(false);
    expect(mod.configured().allowLocalModels).toBe(true);
  });

  /*
   * wasmPaths is an object of two complete URLs, not a directory. Read out of
   * the shipped library: it builds `{ mjs, wasm }` itself when unset, picking
   * a suffix from what it believes the environment supports, which would ask
   * for a pair the daemon never downloaded.
   */
  it('pins both halves of the wasm pair to this origin', async () => {
    const mod = fakeModule();
    await loadTranscriber(async () => mod);
    const paths = mod.configured().backends.onnx.wasm.wasmPaths as {
      mjs: string;
      wasm: string;
    };
    expect(paths.mjs).toBe('/voice/ort-wasm-simd-threaded.jsep.mjs');
    expect(paths.wasm).toBe('/voice/ort-wasm-simd-threaded.jsep.wasm');
    // The pair has to match, or instantiation fails as a LinkError.
    expect(paths.mjs.replace(/\.mjs$/, '')).toBe(paths.wasm.replace(/\.wasm$/, ''));
  });

  /*
   * The leading slash is load-bearing. `/voice` fails the library's
   * REPO_ID_REGEX, so `localModelPath` is not prepended and the id is used
   * verbatim. `voice` would be a valid id and would be looked for under
   * `/models/`.
   */
  it('asks for the model by a path, not by a name', async () => {
    let askedFor = '';
    const mod = fakeModule({
      pipeline: async (_task: string, model: string) => {
        askedFor = model;
        return (async () => ({ text: 'x' })) as unknown as SpeechPipeline;
      },
    });
    await loadTranscriber(async () => mod);
    expect(askedFor.startsWith('/')).toBe(true);
    expect(askedFor).toBe('/voice');
  });

  it('asks for the quantised weights that were actually downloaded', async () => {
    let opts: Record<string, unknown> = {};
    const mod = fakeModule({
      pipeline: async (_t: string, _m: string, o?: Record<string, unknown>) => {
        opts = o ?? {};
        return (async () => ({ text: 'x' })) as unknown as SpeechPipeline;
      },
    });
    await loadTranscriber(async () => mod);
    expect(opts.dtype).toBe('q8');
  });

  it('says it is not set up when the runtime is not being served', async () => {
    await expect(
      loadTranscriber(async () => {
        throw new Error('404');
      }),
    ).rejects.toThrow(/not set up/);
  });

  it('tells a missing runtime apart from one that would not start', async () => {
    const broken = fakeModule({
      pipeline: async () => {
        throw new Error('LinkError');
      },
    });
    await expect(loadTranscriber(async () => broken)).rejects.toThrow(/would not start/);
  });

  it('loads once and reuses it', async () => {
    let builds = 0;
    const mod = fakeModule({
      pipeline: async () => {
        builds += 1;
        return (async () => ({ text: 'x' })) as unknown as SpeechPipeline;
      },
    });
    await Promise.all([
      loadTranscriber(async () => mod),
      loadTranscriber(async () => mod),
      loadTranscriber(async () => mod),
    ]);
    expect(builds).toBe(1);
  });

  /*
   * A failure must not be cached. Its usual causes — a half-finished download,
   * a daemon that restarted mid-request — are transient, and a remembered
   * rejection turns a passing problem into one that needs the app restarted.
   */
  it('does not remember a failure', async () => {
    await expect(
      loadTranscriber(async () => {
        throw new Error('nope');
      }),
    ).rejects.toThrow(TranscriptionFailed);

    const good = fakeModule();
    await expect(loadTranscriber(async () => good)).resolves.toBeTypeOf('function');
  });
});

describe('turning audio into text', () => {
  const said = (text: unknown): SpeechPipeline => (async () => ({ text })) as SpeechPipeline;

  it('returns what was said, trimmed', async () => {
    expect(await transcribe(new Float32Array(16_000), said('  hello there  '))).toBe('hello there');
  });

  /*
   * Whisper's favourite hallucinations for silence. Each of these would land
   * in the composer looking exactly like something the person said.
   */
  it('refuses a result with no words in it', async () => {
    for (const empty of ['', '   ', '.', '...', ' . ', '!?', '—']) {
      await expect(
        transcribe(new Float32Array(16_000), said(empty)),
        JSON.stringify(empty),
      ).rejects.toThrow(/could be made out/);
    }
  });

  it('keeps a result that is short but real', async () => {
    for (const real of ['yes', 'No.', '42', 'ok?']) {
      expect(await transcribe(new Float32Array(16_000), said(real))).toBe(real);
    }
  });

  it('survives a pipeline that returns something unexpected', async () => {
    for (const odd of [undefined, null, 42, {}]) {
      await expect(transcribe(new Float32Array(16), said(odd))).rejects.toThrow(
        TranscriptionFailed,
      );
    }
  });

  it('reports a pipeline that throws rather than leaking the error', async () => {
    const boom = (async () => {
      throw new Error('ort: something internal');
    }) as SpeechPipeline;
    await expect(transcribe(new Float32Array(16), boom)).rejects.toThrow(
      /could not be turned into text/,
    );
  });

  it('has a sentence for every failure, and none of them is a code', () => {
    for (const [reason, message] of Object.entries(TRANSCRIBE_MESSAGE)) {
      expect(message.length, reason).toBeGreaterThan(20);
      expect(message, reason).toMatch(/[.!]$/);
      expect(message.toLowerCase(), reason).not.toContain(reason);
    }
  });
});
