import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { VoiceInstallFailed } from './model.js';
import {
  RUNTIME_FILES,
  installVoiceRuntime,
  isRuntimeFile,
  readRuntimeFile,
  runtimeBytes,
  runtimeState,
} from './runtime.js';
import { findInTar, tarEntries } from './tar.js';

/**
 * Fetching the speech runtime out of npm tarballs.
 *
 * WHY THE TAR READER IS TESTED WITH TARS BUILT BY HAND
 *
 * Every property worth checking here is about a malformed archive, and a
 * malformed archive is exactly what a real tarball never is. Built by hand,
 * a truncated file, a directory entry, a PAX header and a size that runs past
 * the end are all one line each.
 *
 * One test does reach the real registry, marked and skippable. It is the only
 * thing that can catch the failure that actually matters in practice: npm
 * republishing a package whose dist layout has moved, which no fixture can
 * notice and which would otherwise surface as a person holding the microphone
 * button and being told nothing useful.
 */

const DIRS: string[] = [];
function workspace(): string {
  const d = mkdtempSync(join(tmpdir(), 'lobbot-rt-'));
  DIRS.push(d);
  return d;
}
afterAll(() => {
  for (const d of DIRS.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Build a tar block for one entry. */
function block(name: string, data: Buffer, type = '0'): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, 'utf8');
  header.write(data.byteLength.toString(8).padStart(11, '0') + '\0', 124, 'utf8');
  header.write(type, 156, 'utf8');
  const pad = Buffer.alloc((512 - (data.byteLength % 512)) % 512);
  return Buffer.concat([header, data, pad]);
}

function tarOf(...parts: Buffer[]): Buffer {
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}

describe('reading a tar', () => {
  it('finds a file by its exact path', () => {
    const tar = tarOf(
      block('package/a.txt', Buffer.from('first')),
      block('package/dist/b.js', Buffer.from('second')),
    );
    expect(findInTar(tar, 'package/dist/b.js')?.toString()).toBe('second');
    expect(findInTar(tar, 'package/a.txt')?.toString()).toBe('first');
  });

  it('returns null rather than a near miss', () => {
    const tar = tarOf(block('package/dist/b.js', Buffer.from('x')));
    for (const near of ['dist/b.js', 'package/dist/b.js ', 'b.js', 'package/dist/B.js']) {
      expect(findInTar(tar, near), near).toBeNull();
    }
  });

  /* Directories and PAX/GNU metadata entries carry a payload and must be
     walked past, not read as files. */
  it('yields only regular files', () => {
    const tar = tarOf(
      block('package/dist/', Buffer.alloc(0), '5'),
      block('PaxHeaders/thing', Buffer.from('30 mtime=1700000000\n'), 'x'),
      block('package/dist/real.js', Buffer.from('kept')),
    );
    expect([...tarEntries(tar)].map((e) => e.name)).toEqual(['package/dist/real.js']);
  });

  it('handles a payload that exactly fills its last block', () => {
    const exact = Buffer.alloc(1024, 0x61);
    expect(findInTar(tarOf(block('package/x', exact)), 'package/x')?.byteLength).toBe(1024);
  });

  /*
   * A truncated download. Stopping is the only correct answer: yielding the
   * short buffer would hand back something that passes for a complete file.
   */
  it('stops at a size that runs past the end rather than yielding a short file', () => {
    const header = Buffer.alloc(512);
    header.write('package/big', 0, 'utf8');
    header.write((99999).toString(8).padStart(11, '0') + '\0', 124, 'utf8');
    header.write('0', 156, 'utf8');
    expect([...tarEntries(Buffer.concat([header, Buffer.alloc(256)]))]).toEqual([]);
  });

  it('survives an empty or garbage buffer without throwing', () => {
    expect([...tarEntries(Buffer.alloc(0))]).toEqual([]);
    expect([...tarEntries(Buffer.alloc(2048))]).toEqual([]);
    expect(() => [...tarEntries(Buffer.from('not a tar at all'))]).not.toThrow();
  });
});

/** A registry that serves tarballs built from the real manifest. */
function fakeRegistry(over: { corrupt?: boolean; short?: boolean; missing?: boolean } = {}) {
  return async (url: string): Promise<Response> => {
    if (url.endsWith('.tgz')) {
      if (over.corrupt) return new Response('<html>Sign in</html>', { status: 200 });
      const pkg = url.includes('onnxruntime-web') ? 'onnxruntime-web' : '@huggingface/transformers';
      const blocks = RUNTIME_FILES.filter((f) => f.pkg === pkg).map((f) =>
        over.missing
          ? block('package/dist/somethingelse.js', Buffer.alloc(4))
          : block(f.inTar, Buffer.alloc(over.short ? f.bytes - 1 : f.bytes)),
      );
      return new Response(gzipSync(tarOf(...blocks)), { status: 200 });
    }
    const pkg = url.includes('onnxruntime-web') ? 'onnxruntime-web' : 'transformers';
    return Response.json({ dist: { tarball: `https://registry.test/${pkg}.tgz` } });
  };
}

describe('installing the runtime', () => {
  it('extracts every file and reports itself installed', async () => {
    const dir = workspace();
    await installVoiceRuntime({ dir, sums: false, fetchUrl: fakeRegistry() });
    expect(runtimeState(dir)).toBe('installed');
    for (const f of RUNTIME_FILES) {
      expect(statSync(join(dir, f.path)).size, f.path).toBe(f.bytes);
    }
  });

  /*
   * Two files come from the transformers tarball. Downloading it twice to get
   * them is 2.2 MiB wasted for no reason, and at the wasm's scale that habit
   * would be 31 MiB.
   */
  it('downloads each package once however many files it supplies', async () => {
    const dir = workspace();
    const tarballs: string[] = [];
    await installVoiceRuntime({
      dir,
      sums: false,
      fetchUrl: async (url) => {
        if (url.endsWith('.tgz')) tarballs.push(url);
        return fakeRegistry()(url);
      },
    });
    expect(tarballs.length).toBe(new Set(tarballs).size);
    expect(tarballs.length).toBe(1);
  });

  it('refuses a file of the wrong length and installs nothing', async () => {
    const dir = workspace();
    await expect(
      installVoiceRuntime({ dir, sums: false, fetchUrl: fakeRegistry({ short: true }) }),
    ).rejects.toThrow(VoiceInstallFailed);
    expect(runtimeState(dir)).toBe('missing');
  });

  /*
   * The captive portal again, and here it is gunzip that throws. "incorrect
   * header check" is true and useless, so the sentence names the likely cause.
   */
  it('refuses a file of the right length that is not the one it asked for', async () => {
    const dir = workspace();
    await expect(installVoiceRuntime({ dir, fetchUrl: fakeRegistry() })).rejects.toThrow(/not the file/);
    expect(runtimeState(dir)).toBe('missing');
  });

  it('explains a tarball that is not a tarball', async () => {
    const dir = workspace();
    await expect(
      installVoiceRuntime({ dir, sums: false, fetchUrl: fakeRegistry({ corrupt: true }) }),
    ).rejects.toThrow(/proxy|sign-in/);
  });

  it('says so when the package no longer contains what was asked for', async () => {
    const dir = workspace();
    await expect(
      installVoiceRuntime({ dir, sums: false, fetchUrl: fakeRegistry({ missing: true }) }),
    ).rejects.toThrow(/no longer contains/);
  });

  it('keeps what it already has', async () => {
    const dir = workspace();
    await installVoiceRuntime({ dir, sums: false, fetchUrl: fakeRegistry() });
    let calls = 0;
    await installVoiceRuntime({
      dir,
      sums: false,
      fetchUrl: async (url) => {
        calls += 1;
        return fakeRegistry()(url);
      },
    });
    expect(calls).toBe(0);
  });

  it('reports progress ending at the total it promised', async () => {
    const dir = workspace();
    const seen: number[] = [];
    await installVoiceRuntime({ dir, sums: false, fetchUrl: fakeRegistry(), onProgress: (d) => seen.push(d) });
    expect(seen.at(-1)).toBe(runtimeBytes());
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });
});

describe('serving the runtime back', () => {
  it('reads a file on the list', () => {
    const dir = workspace();
    writeFileSync(join(dir, 'transformers.js'), 'x');
    expect(readRuntimeFile('transformers.js', dir)?.toString()).toBe('x');
  });

  it('refuses anything not on the list, even when it exists', () => {
    const dir = workspace();
    writeFileSync(join(dir, 'harness.db'), 'the workspace database');
    for (const bad of ['harness.db', '../harness.db', '', 'transformers.js.map']) {
      expect(readRuntimeFile(bad, dir), bad).toBeNull();
    }
  });

  it('agrees with its own list', () => {
    for (const f of RUNTIME_FILES) expect(isRuntimeFile(f.path)).toBe(true);
    expect(isRuntimeFile('ort-wasm-simd-threaded.wasm')).toBe(false);
  });
});

/**
 * The one test that talks to the real registry.
 *
 * Skipped without a network, because a test that fails on a train is a test
 * people learn to ignore. It is here because it is the only thing that catches
 * npm republishing a package whose dist layout has moved — no fixture can
 * notice that, and the symptom otherwise is somebody holding the microphone
 * button and being told nothing useful.
 */
describe('against the real registry', () => {
  it(
    'finds each pinned file at the size it was pinned to',
    async () => {
      const reachable = await fetch('https://registry.npmjs.org/@huggingface/transformers/3.8.1', {
        signal: AbortSignal.timeout(8000),
      }).then(
        (r) => r.ok,
        () => false,
      );
      if (!reachable) {
        // eslint-disable-next-line no-console
        console.log('  (skipped: the npm registry is not reachable from here)');
        return;
      }

      const dir = workspace();
      await installVoiceRuntime({ dir });
      expect(runtimeState(dir)).toBe('installed');

      // And the wasm really is one: a proxy's HTML would be the right length
      // only by coincidence, but it would never start with these four bytes.
      const wasm = readFileSync(join(dir, 'ort-wasm-simd-threaded.jsep.wasm'));
      expect(wasm.subarray(0, 4).toString('hex')).toBe('0061736d');

      // And a window can load the library as it is: one that imports a package by name can't be.
      expect(readFileSync(join(dir, 'transformers.js'), 'utf8')).not.toMatch(/from ?"(?:onnxruntime|@huggingface)[^"]*"/);
    },
    120_000,
  );
});
