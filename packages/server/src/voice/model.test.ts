import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { VoiceInstallFailed } from './download.js';
import { downloadBytes, EARS, earsFor, earsHere, installVoiceModel, type EarsModel } from './model.js';

const dirs: string[] = [];
const folder = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'lobstack-ears-'));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A model of a few bytes, which is all the difference there is to a big one here. */
const tiny: EarsModel = { id: 'base', from: 'https://hub.test/a', files: [{ path: 'config.json', bytes: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' }, { path: 'onnx/model.onnx', bytes: 6, sha256: 'x' }] };
const host = (asked: string[] = []) => async (url: string) => {
  asked.push(url);
  return new Response(url.endsWith('config.json') ? 'abc' : 'abcdef');
};
const place = (dir: string, path: string, bytes: number): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), new Uint8Array(bytes));
};

describe('which listening model', () => {
  it('gives the better one to a computer that keeps up with it, and the quick one to the rest', () => {
    expect(earsFor(16, 32 * 1024 ** 3).id).toBe('small');
    expect(earsFor(4, 32 * 1024 ** 3).id).toBe('base');
    expect(earsFor(16, 8 * 1024 ** 3).id).toBe('base');
  });
  it('is pinned to one version, file by file', () => {
    for (const m of Object.values(EARS)) {
      expect(m.from).toMatch(/\/resolve\/[0-9a-f]{40}$/);
      for (const f of m.files) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(new Set(m.files.map((f) => f.path)).size).toBe(m.files.length);
    }
    expect(downloadBytes(EARS.base)).toBeLessThan(85_000_000);
    expect(downloadBytes(EARS.small)).toBeLessThan(260_000_000);
  });
  it('is here only when all of it is, and either one will do', () => {
    const dir = folder();
    expect(earsHere(dir)).toBeNull();
    for (const f of EARS.base.files.slice(2)) place(dir, f.path, f.bytes);
    expect(earsHere(dir)).toBeNull();
  });
});

describe('getting it', () => {
  it('gets every file, says how far it is, and leaves nothing half done', async () => {
    const dir = folder();
    const seen: number[] = [];
    await installVoiceModel({ dir, model: tiny, sums: false, get: host(), onProgress: (n) => seen.push(n) });
    expect(readdirSync(dir).sort()).toEqual(['config.json', 'onnx']);
    expect(readdirSync(join(dir, 'onnx'))).toEqual(['model.onnx']);
    expect(seen.at(-1)).toBe(9);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });
  it('carries on from what is already there', async () => {
    const dir = folder();
    place(dir, 'config.json', 3);
    const asked: string[] = [];
    await installVoiceModel({ dir, model: tiny, sums: false, get: host(asked) });
    expect(asked).toEqual(['https://hub.test/a/onnx/model.onnx']);
  });
  it('keeps nothing that isn’t the file it asked for', async () => {
    const dir = folder();
    await expect(installVoiceModel({ dir, model: tiny, get: async () => new Response('<html>Log in</html>') })).rejects.toThrow(/log-in page of its own/);
    /* The right length, and the wrong thing. */
    await expect(installVoiceModel({ dir, model: tiny, get: async () => new Response('abd') })).rejects.toThrow(VoiceInstallFailed);
    expect(existsSync(join(dir, 'config.json'))).toBe(false);
  });
  it('asks again when the place it comes from is busy', async () => {
    const dir = folder();
    let n = 0;
    const waits: number[] = [];
    const busy = async (url: string) => ((n += 1) < 3 ? new Response(null, { status: 429, headers: { 'retry-after': '2' } }) : host()(url));
    await installVoiceModel({ dir, model: tiny, sums: false, get: busy, wait: async (ms) => void waits.push(ms) });
    expect(waits).toEqual([2000, 2000]);
  });
  it('says what is wrong in plain words', async () => {
    await expect(installVoiceModel({ dir: folder(), model: tiny, get: async () => new Response(null, { status: 403 }) })).rejects.toThrow(/answered 403/);
    await expect(installVoiceModel({ dir: folder(), model: tiny, get: async () => Promise.reject(new TypeError('fetch failed')) })).rejects.toThrow(/Check the internet connection/);
  });
  it('downloads once when the button is pressed twice', async () => {
    const dir = folder();
    const asked: string[] = [];
    await Promise.all([1, 2, 3].map(() => installVoiceModel({ dir, model: tiny, sums: false, get: host(asked) })));
    expect(asked).toHaveLength(2);
  });
});
