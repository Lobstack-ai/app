import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  MODEL_FILES,
  type ModelFile,
  VoiceInstallFailed,
  downloadBytes,
  installVoiceModel,
  isModelFile,
  readModelFile,
  voiceState,
} from './model.js';

/**
 * Fetching the speech model, and every way that goes wrong.
 *
 * WHY THE FAILURE PATHS GET MOST OF THE ATTENTION HERE
 *
 * The happy path cannot be exercised in the environment this was written in:
 * huggingface.co is unreachable from it, measured, along with every other
 * model host. So the download is driven through an injected `fetchFile` rather
 * than the real one — which is not a workaround for the sandbox, it is the
 * only way to test a 404, a truncated body, a captive portal and a torn
 * connection deterministically anywhere.
 *
 * The property that matters most is the one about SIZE. There is no published
 * checksum for these artefacts, so the byte count is the whole integrity
 * story, and the failure it prevents is specific: a proxy or a hotel network
 * answering 200 with an HTML sign-in page. That saves perfectly happily as
 * `encoder_model_quantized.onnx`, and without this check the first sign of
 * trouble is the ONNX runtime failing to parse a protobuf, tens of seconds
 * later, in a message no person can act on.
 */

const DIRS: string[] = [];
function workspace(): string {
  const d = mkdtempSync(join(tmpdir(), 'lobbot-voice-'));
  DIRS.push(d);
  return d;
}
afterAll(() => {
  for (const d of DIRS.splice(0)) rmSync(d, { recursive: true, force: true });
});

/**
 * Which file a URL is asking for.
 *
 * Anchored on the separator, not a bare suffix. `config.json` is a suffix of
 * `generation_config.json`, so a plain `endsWith` matches the wrong entry and
 * serves 2,197 bytes where 1,646 were wanted -- which this file's own
 * size check then correctly rejected. The production code never had this
 * problem (it asks for each path it already holds) but a test helper that
 * lies is worse than no helper.
 */
function fileFor(url: string): ModelFile | undefined {
  return MODEL_FILES.find((m) => url.endsWith(`/${m.path}`));
}

/** A server that hands back exactly the right number of bytes for every file. */
function goodHost(): (url: string) => Promise<Response> {
  return async (url: string) => {
    const f = fileFor(url);
    if (!f) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(f.bytes), { status: 200 });
  };
}

/** Write a file of exactly the right length, as a completed download would. */
function place(dir: string, path: string, bytes: number): void {
  const target = join(dir, path);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, new Uint8Array(bytes));
}

describe('knowing whether the model is here', () => {
  it('says missing when nothing has been fetched', () => {
    expect(voiceState(workspace())).toBe('missing');
  });

  it('says installed only when every file is present and the right length', () => {
    const dir = workspace();
    for (const f of MODEL_FILES) place(dir, f.path, f.bytes);
    expect(voiceState(dir)).toBe('installed');
  });

  /*
   * The state that would otherwise be read as "installed". A half-finished
   * download leaves real files with real names; only their lengths say
   * otherwise.
   */
  it('says partial when some of it arrived', () => {
    const dir = workspace();
    const [first] = MODEL_FILES;
    place(dir, first!.path, first!.bytes);
    expect(voiceState(dir)).toBe('partial');
  });

  it('does not count a file of the wrong length as present', () => {
    const dir = workspace();
    for (const f of MODEL_FILES) place(dir, f.path, f.bytes);
    // One byte short: the shape of a download cut off at the very end.
    const [first] = MODEL_FILES;
    place(dir, first!.path, first!.bytes - 1);
    expect(voiceState(dir)).toBe('partial');
  });

  it('knows how large the download is before starting it', () => {
    expect(downloadBytes()).toBe(MODEL_FILES.reduce((n, f) => n + f.bytes, 0));
    // A number a person can be shown, not an unbounded one.
    expect(downloadBytes()).toBeLessThan(64 * 1024 * 1024);
  });
});

describe('fetching it', () => {
  it('installs every file and reports itself installed afterwards', async () => {
    const dir = workspace();
    await installVoiceModel({ dir, fetchFile: goodHost() });
    expect(voiceState(dir)).toBe('installed');
  });

  it('reports progress that ends at the total it promised', async () => {
    const dir = workspace();
    const seen: number[] = [];
    await installVoiceModel({
      dir,
      fetchFile: goodHost(),
      onProgress: (p) => seen.push(p.done),
    });
    expect(seen.at(-1)).toBe(downloadBytes());
    // Monotonic, because a progress bar that goes backwards reads as a bug.
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  /*
   * The captive-portal case, and the reason size is checked at all. An HTML
   * sign-in page is a 200 with a body that saves perfectly.
   */
  it('refuses a body of the wrong length and keeps it out of the model directory', async () => {
    const dir = workspace();
    const portal = async () => new Response('<html>Sign in to continue</html>', { status: 200 });

    await expect(installVoiceModel({ dir, fetchFile: portal })).rejects.toThrow(VoiceInstallFailed);
    await expect(installVoiceModel({ dir, fetchFile: portal })).rejects.toThrow(/proxy|sign-in/);
    // Nothing was left behind under the real name.
    expect(voiceState(dir)).toBe('missing');
  });

  it('says what the host answered rather than "could not transcribe"', async () => {
    const dir = workspace();
    const gone = async () => new Response(null, { status: 403 });
    await expect(installVoiceModel({ dir, fetchFile: gone })).rejects.toThrow(/403/);
  });

  /* What this environment actually does: the host cannot be reached at all. */
  it('names the host being unreachable, because that is a different problem', async () => {
    const dir = workspace();
    const blocked = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(installVoiceModel({ dir, fetchFile: blocked })).rejects.toThrow(
      /Could not reach the model host/,
    );
  });

  /*
   * A retry after a failure must not re-fetch what already arrived. Forty
   * megabytes is enough that starting over on every attempt is its own bug.
   */
  it('keeps what it already has when asked again', async () => {
    const dir = workspace();
    const [first, second] = MODEL_FILES;
    place(dir, first!.path, first!.bytes);

    const asked: string[] = [];
    await installVoiceModel({
      dir,
      fetchFile: async (url) => {
        asked.push(url);
        const f = fileFor(url)!;
        return new Response(new Uint8Array(f.bytes), { status: 200 });
      },
    });

    expect(voiceState(dir)).toBe('installed');
    expect(asked.some((u) => u.endsWith(`/${first!.path}`))).toBe(false);
    expect(asked.some((u) => u.endsWith(`/${second!.path}`))).toBe(true);
  });

  /*
   * Holding the button, letting go, and holding it again before the first
   * install finishes. Two downloads into one directory interleave partial
   * writes of the same filenames, so the second caller joins the first.
   */
  it('joins an install already running rather than starting a second', async () => {
    const dir = workspace();
    let calls = 0;
    const slow = async (url: string) => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 5));
      const f = fileFor(url)!;
      return new Response(new Uint8Array(f.bytes), { status: 200 });
    };

    await Promise.all([
      installVoiceModel({ dir, fetchFile: slow }),
      installVoiceModel({ dir, fetchFile: slow }),
      installVoiceModel({ dir, fetchFile: slow }),
    ]);

    expect(voiceState(dir)).toBe('installed');
    // One fetch per file, not three.
    expect(calls).toBe(MODEL_FILES.length);
  });

  it('leaves no .part files behind when it succeeds', async () => {
    const dir = workspace();
    await installVoiceModel({ dir, fetchFile: goodHost() });
    for (const f of MODEL_FILES) {
      expect(() => statSync(join(dir, `${f.path}.${process.pid}.part`))).toThrow();
    }
  });
});

/**
 * What may be read back out, and what may not.
 *
 * This is the half that differs from attachments and the half worth attacking.
 * An attachment is addressed by a hash, so a well-formed request cannot name
 * anything but content we stored — the guard is a character class and that is
 * genuinely enough. A model file is addressed by its own relative path,
 * `onnx/encoder_model_quantized.onnx`, and no character class both admits a
 * slash and excludes `../../harness.db`.
 *
 * So the guard is an allow-list compared whole. These tests exist to prove it
 * is the allow-list doing the work and not the filesystem happening not to
 * have the file: each hostile path below is checked against a directory where
 * the thing it is reaching for really exists.
 */
describe('reading a model file back', () => {
  it('returns a file that is on the list', () => {
    const dir = workspace();
    const [first] = MODEL_FILES;
    place(dir, first!.path, 8);
    expect(readModelFile(first!.path, dir)?.byteLength).toBe(8);
  });

  it('refuses a path that is not on the list, even when the file is really there', () => {
    const dir = workspace();
    // The thing an escape would be reaching for, genuinely present.
    writeFileSync(join(dir, 'harness.db'), 'the workspace database');
    mkdirSync(join(dir, 'onnx'), { recursive: true });
    writeFileSync(join(dir, 'onnx', 'notes.txt'), 'not part of the model');

    for (const bad of [
      '../harness.db',
      '../../harness.db',
      'onnx/../../harness.db',
      './harness.db',
      'harness.db',
      'onnx/notes.txt',
      '',
      '/etc/passwd',
      'onnx/encoder_model_quantized.onnx/../../harness.db',
    ]) {
      expect(readModelFile(bad, dir), `${bad} was served`).toBeNull();
    }
  });

  /*
   * A path that only DIFFERS from an allowed one by case or a trailing dot is
   * still not that path. Windows would resolve several of these to the same
   * file; the allow-list does not care, which is the point of comparing whole
   * strings rather than normalising and hoping.
   */
  it('is exact, not approximate', () => {
    const dir = workspace();
    const [first] = MODEL_FILES;
    place(dir, first!.path, 8);
    for (const near of [
      first!.path.toUpperCase(),
      `${first!.path} `,
      `./${first!.path}`,
      `/${first!.path}`,
      first!.path.replace('/', '//'),
    ]) {
      expect(readModelFile(near, dir), `${near} was served`).toBeNull();
    }
  });

  it('says nothing is there when the model has not been fetched', () => {
    const [first] = MODEL_FILES;
    expect(readModelFile(first!.path, workspace())).toBeNull();
  });

  it('agrees with the list it was built from', () => {
    for (const f of MODEL_FILES) expect(isModelFile(f.path)).toBe(true);
    expect(isModelFile('onnx/decoder_model.onnx')).toBe(false);
  });
});
