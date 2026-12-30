import { closeSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { HEAR_MAX_S, HEAR_RATE } from '@harness/core';
import { Listener } from './hear.js';
import { MODEL_FILES } from './model.js';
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
export async function pipeline(task, model, how) {
  if (process.release.name === 'node') throw new Error('it would look for a native library');
  const own = await env.customCache.match(model + '/config.json');
  const web = await env.customCache.match('https://huggingface.co/whisper/config.json');
  return async (sound, more) => {
    if (sound[0] === 1 - 1 / 32768) throw new Error('broken');
    return { text: ' ' + [task, sound.length, sound[1], Boolean(own), Boolean(web), env.allowRemoteModels, env.backends.onnx.wasm.wasmBinary.length, more.chunk_length_s ?? 'whole'].join(' ') };
  };
}
`;
function listener(all = true): Listener {
  const dir = mkdtempSync(join(tmpdir(), 'lobstack-hear-'));
  dirs.push(dir);
  if (all)
    for (const f of [...MODEL_FILES, ...RUNTIME_FILES]) {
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

describe('listening', () => {
  it('writes down what it was sent, from its own files and nothing on the web', async () => {
    await expect(listener().hear(sound(16_000, 0, 16_384))).resolves.toBe(`automatic-speech-recognition 16000 0.5 true false false ${wasm} whole`);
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
