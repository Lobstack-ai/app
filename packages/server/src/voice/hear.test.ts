import { closeSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { HEAR_MAX_S, HEAR_RATE } from '@harness/core';
import { Listener } from './hear.js';
import { languageOf, later, nobodySpoke, speaking } from './hearWorker.js';
import { EARS } from './model.js';
import { RUNTIME_FILES } from './runtime.js';

const dirs: string[] = [];
const listeners: Listener[] = [];
afterAll(() => {
  listeners.forEach((l) => l.close());
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
});
/** Every file at its right size, and a library that says what it was handed. */
const LIBRARY = `
export const env = { backends: { onnx: { wasm: {} } } };
export class Tensor { constructor(type, data, dims) { this.data = data; } }
export async function pipeline(task, model, how) {
  if (process.release.name === 'node') throw new Error('it would look for a native library');
  const own = await env.customCache.match(model + '/config.json');
  const web = await env.customCache.match('https://huggingface.co/whisper/config.json');
  /* Shaped like the real one, which is asked for the language first: Spanish when the sound begins with a quarter. */
  let sound0 = 0;
  const mel = { dims: [1, 1, 1000], data: new Float32Array(1000).fill(2) };
  mel.data[999] = 0;
  const quick = { dims: [1, 1, 100], data: new Float32Array(100) };
  const whisper = Object.assign(async () => ({ logits: { data: sound0 === 0.5 ? [0, 0, 9] : sound0 === 0.25 ? [0, 9, 0] : [9, 0, 0] } }), {
    generation_config: { is_multilingual: true, decoder_start_token_id: 1, eos_token_id: 7, no_timestamps_token_id: 3, lang_to_id: { '<|en|>': 0, '<|es|>': 1 } },
    _prepare_encoder_decoder_kwargs_for_generation: async () => ({ encoder_outputs: 'heard once' }),
    generate: async (how) => ({ dims: [1, how.inputs !== mel && how.inputs.data[0] === 2 ? 45 : 12], said: how.language + ' ' + how.task + ' ' + (how.encoder_outputs ?? 'heard again') }),
  });
  return Object.assign(async (sound, more) => {
    if (sound[0] === 1 - 1 / 32768) throw new Error('broken');
    sound0 = sound[0];
    if (sound0 === 0.5) return { text: (await whisper.generate({ inputs: quick })).data.join() === '1,7' ? ' [Music]' : 'made up' };
    if (sound0 === 0.25 || sound0 === -0.25) return { text: (await whisper.generate({ inputs: quick })).said };
    if (sound0 === 0.125) return { text: (await whisper.generate({ inputs: mel })).said };
    return { text: ' ' + [task, sound.length, sound[1], Boolean(own), Boolean(web), env.allowRemoteModels, env.backends.onnx.wasm.wasmBinary.length, more.chunk_length_s ?? 'whole'].join(' ') };
  }, { model: whisper });
}
`;
function listener(all = true): Listener {
  const dir = mkdtempSync(join(tmpdir(), 'lobstack-hear-'));
  dirs.push(dir);
  if (all)
    for (const f of [...EARS.base.files, ...RUNTIME_FILES]) {
      mkdirSync(dirname(join(dir, f.path)), { recursive: true });
      if (f.path === 'transformers.js') writeFileSync(join(dir, f.path), LIBRARY.padEnd(f.bytes, ' '));
      else {
        const file = openSync(join(dir, f.path), 'w');
        ftruncateSync(file, f.bytes);
        closeSync(file);
      }
    }
  const l = new Listener(() => dir);
  listeners.push(l);
  return l;
}
const sound = (n: number, ...first: number[]): string => {
  const b = Buffer.alloc(n * 2);
  first.forEach((x, i) => b.writeInt16LE(x, i * 2));
  return b.toString('base64');
};
const wasm = RUNTIME_FILES.find((f) => f.path.endsWith('.wasm'))!.bytes;

describe('which language it is', () => {
  const ids = { '<|en|>': 0, '<|es|>': 1, '<|cy|>': 2 };
  it('takes the likely one, or another it is sure of', () => {
    expect(languageOf(Float32Array.of(5, 1, 0), ids, ['en'])).toBe('en');
    expect(languageOf(Float32Array.of(1, 9, 0), ids, ['en'])).toBe('es');
    /* A mumble that is a little more like Welsh than like anything else. */
    expect(languageOf(Float32Array.of(2, 1.8, 2.1), ids, ['en'])).toBe('en');
    expect(languageOf(Float32Array.of(1, 1.8, 2), ids, ['en', 'es'])).toBe('es');
  });
});

describe('nobody speaking', () => {
  it('is told from somebody who is hard to hear', () => {
    /* Its share of all the scores: 0.95, and 0.6. */
    expect(nobodySpoke(Float32Array.of(0, 2.95), 1)).toBe(true);
    expect(nobodySpoke(Float32Array.of(0, 0.4), 1)).toBe(false);
  });
  it('writes nothing down, and no name of a sound', async () => {
    await expect(listener().hear(sound(10, 16_384))).resolves.toBe('');
  });
});

describe('listening', () => {
  it('writes down what it was sent, from its own files and nothing on the web', async () => {
    await expect(listener().hear(sound(16_000, 0, 16_384))).resolves.toBe(`automatic-speech-recognition 16000 0.5 true false false ${wasm} whole`);
  });
  it('finds the language of each recording by itself, and does the slow half once', async () => {
    const l = listener();
    await expect(l.hear(sound(10, 8_192))).resolves.toBe('es transcribe heard once');
    await expect(l.hear(sound(10, -8_192))).resolves.toBe('en transcribe heard once');
  });
  it('listens again when it wrote far too little for how long somebody spoke', async () => {
    await expect(listener().hear(sound(10, 4_096))).resolves.toBe('en transcribe heard again');
  });
  it('knows how long somebody spoke, and can move it', () => {
    const t = { dims: [1, 2, 4], data: Float32Array.of(0, 0, 3, 3, 0, 3, 0, 0) };
    expect(speaking(t)).toEqual({ seconds: 0.03, none: 0 });
    expect([...later(t, 1, 0)]).toEqual([0, 0, 0, 3, 0, 0, 3, 0]);
    expect([...later(t, -1, 0)]).toEqual([0, 3, 3, 0, 3, 0, 0, 0]);
  });
  it('hears all of a long recording, in pieces', async () => {
    await expect(listener().hear(sound(60 * HEAR_RATE))).resolves.toMatch(/ 30$/);
  });
  it('says so in plain words when it breaks, and is there for the next one', async () => {
    const l = listener();
    const [bad, good] = [l.hear(sound(10, 32_767)), l.hear(sound(10))];
    await expect(bad).rejects.toThrow('What you said couldn’t be written down. Try again.');
    await expect(good).resolves.toContain('speech-recognition 10');
  });
  it('refuses before its files are here, and what is empty or far too long', async () => {
    await expect(listener(false).hear(sound(10))).rejects.toThrow(/isn’t set up on this computer yet/);
    await expect(listener().hear('')).rejects.toThrow(/nothing to listen to/);
    await expect(listener().hear(sound((HEAR_MAX_S + 1) * HEAR_RATE))).rejects.toThrow(/too long/);
  });
});
