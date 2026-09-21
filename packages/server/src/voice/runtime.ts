import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { VoiceInstallFailed, voiceDir } from './model.js';
import { findInTar } from './tar.js';

/**
 * The speech runtime, fetched on demand like the model beside it.
 *
 * WHY NOT A DEPENDENCY
 *
 * `@huggingface/transformers` is 9.4 MiB and harmless. Its dependency
 * `onnxruntime-node` is 288 MB, plus a postinstall that downloads a 694 MB
 * CUDA execution provider useless on a CPU-only machine — and the browser
 * build never touches either. Depending on the package would put ~490 MB into
 * every contributor's `node_modules` and every CI run in order to ship none of
 * it. Bundling instead would put 27 MiB of WebAssembly into every installer,
 * including for the people who never hold the microphone button.
 *
 * So it is fetched from the registry the first time somebody speaks, into the
 * same directory as the model, and served from the daemon's own origin — which
 * the webview can reach under `connect-src 'self'` without widening the CSP.
 *
 * WHY THE JSEP BUILD, AND WHY THE PAIR MUST MATCH
 *
 * transformers.js ships the loader `ort-wasm-simd-threaded.jsep.mjs`, and that
 * loader instantiates `ort-wasm-simd-threaded.jsep.wasm` specifically. Taking
 * the smaller 13.6 MiB non-jsep binary to save 13 MiB gives a loader and a
 * module that disagree about their own imports, which surfaces as a
 * LinkError deep inside instantiation rather than as anything about versions.
 * The two travel together or not at all.
 */

export interface RuntimeFile {
  /** Where it lands, relative to the voice directory. */
  path: string;
  /** npm package it comes from. */
  pkg: string;
  version: string;
  /** Path inside the package tarball. npm prefixes everything with `package/`. */
  inTar: string;
  bytes: number;
}

/**
 * Pinned by version and by exact size.
 *
 * Both were read from the registry, not remembered. As with the model there is
 * no published checksum to verify against, so length is the check — and here
 * it is doing slightly more work, because these bytes are EXECUTED. A file of
 * the right length is not proof of anything, but a proxy's sign-in page or a
 * truncated transfer is caught before anything is written under a name the
 * webview will later import.
 */
export const RUNTIME_FILES: readonly RuntimeFile[] = [
  {
    path: 'transformers.web.js',
    pkg: '@huggingface/transformers',
    version: '4.3.0',
    inTar: 'package/dist/transformers.web.min.js',
    bytes: 450_131,
  },
  {
    path: 'ort-wasm-simd-threaded.jsep.mjs',
    pkg: '@huggingface/transformers',
    version: '4.3.0',
    inTar: 'package/dist/ort-wasm-simd-threaded.jsep.mjs',
    bytes: 46_851,
  },
  {
    path: 'ort-wasm-simd-threaded.jsep.wasm',
    pkg: 'onnxruntime-web',
    version: '1.30.0',
    inTar: 'package/dist/ort-wasm-simd-threaded.jsep.wasm',
    bytes: 28_312_028,
  },
];

/** Total bytes kept on disk. The download is larger: tarballs carry the rest. */
export function runtimeBytes(): number {
  return RUNTIME_FILES.reduce((n, f) => n + f.bytes, 0);
}

export function runtimeState(dir = voiceDir()): 'installed' | 'missing' | 'partial' {
  let found = 0;
  for (const f of RUNTIME_FILES) {
    const p = join(dir, f.path);
    if (existsSync(p) && statSync(p).size === f.bytes) found += 1;
  }
  if (found === RUNTIME_FILES.length) return 'installed';
  return found === 0 ? 'missing' : 'partial';
}

export function isRuntimeFile(path: string): boolean {
  return RUNTIME_FILES.some((f) => f.path === path);
}

/** Registry metadata, narrowed to the one field this needs. */
interface Dist {
  dist?: { tarball?: string };
}

let inFlight: Promise<void> | null = null;

/**
 * Fetch each tarball once and take only the files named above.
 *
 * Tarballs are grouped by package so two files from one package cost one
 * download rather than two — which matters, because the transformers tarball
 * is 2.2 MiB and holds 1,351 entries of which exactly two are wanted.
 *
 * As with the model, a second caller joins the first rather than racing it
 * into the same directory, and every file is written under a temporary name
 * and renamed only once its length is right.
 */
export async function installVoiceRuntime(
  opts: {
    dir?: string;
    fetchUrl?: (url: string) => Promise<Response>;
    registry?: string;
    onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = run(opts).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function run(opts: {
  dir?: string;
  fetchUrl?: (url: string) => Promise<Response>;
  registry?: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<void> {
  const dir = opts.dir ?? voiceDir();
  const get = opts.fetchUrl ?? ((url: string) => fetch(url));
  const registry = opts.registry ?? 'https://registry.npmjs.org';
  const total = runtimeBytes();
  let done = 0;

  const missing = RUNTIME_FILES.filter((f) => {
    const p = join(dir, f.path);
    const here = existsSync(p) && statSync(p).size === f.bytes;
    if (here) {
      done += f.bytes;
      opts.onProgress?.(done, total);
    }
    return !here;
  });
  if (missing.length === 0) return;

  // One download per package, however many files are taken from it.
  const byPackage = new Map<string, RuntimeFile[]>();
  for (const f of missing) {
    const key = `${f.pkg}@${f.version}`;
    byPackage.set(key, [...(byPackage.get(key) ?? []), f]);
  }

  mkdirSync(dir, { recursive: true });

  for (const [key, files] of byPackage) {
    const first = files[0]!;
    const meta = await json(get, `${registry}/${first.pkg}/${first.version}`, key);
    const tarball = meta.dist?.tarball;
    if (typeof tarball !== 'string' || tarball === '') {
      throw new VoiceInstallFailed(`The registry gave no download for ${key}.`);
    }

    let archive: Buffer;
    try {
      const res = await get(tarball);
      if (!res.ok) {
        throw new VoiceInstallFailed(`The registry answered ${res.status} for ${key}.`);
      }
      archive = gunzipSync(Buffer.from(await res.arrayBuffer()));
    } catch (err) {
      if (err instanceof VoiceInstallFailed) throw err;
      /*
       * gunzip throwing is the interesting case and it is not "corrupt": a
       * proxy that answers a tarball request with an HTML sign-in page
       * produces exactly this, and "incorrect header check" tells a person
       * nothing they can act on.
       */
      throw new VoiceInstallFailed(
        `Could not read the download for ${key}: ${describe(err)}. ` +
          `If this machine is behind a proxy or a network sign-in page, that is ` +
          `the usual cause — nothing was installed.`,
      );
    }

    for (const f of files) {
      const data = findInTar(archive, f.inTar);
      if (!data) {
        throw new VoiceInstallFailed(`${key} no longer contains ${f.inTar}.`);
      }
      if (data.byteLength !== f.bytes) {
        throw new VoiceInstallFailed(
          `${f.inTar} in ${key} is ${data.byteLength} bytes and should be ${f.bytes}. ` +
            `Nothing was installed.`,
        );
      }
      const target = join(dir, f.path);
      const temp = `${target}.${process.pid}.part`;
      writeFileSync(temp, data, { mode: 0o600 });
      renameSync(temp, target);
      done += f.bytes;
      opts.onProgress?.(done, total);
    }
  }
}

async function json(
  get: (url: string) => Promise<Response>,
  url: string,
  key: string,
): Promise<Dist> {
  let res: Response;
  try {
    res = await get(url);
  } catch (err) {
    throw new VoiceInstallFailed(`Could not reach the package registry for ${key}: ${describe(err)}`);
  }
  if (!res.ok) throw new VoiceInstallFailed(`The registry answered ${res.status} for ${key}.`);
  try {
    return (await res.json()) as Dist;
  } catch {
    throw new VoiceInstallFailed(`The registry did not return package data for ${key}.`);
  }
}

/**
 * Read a runtime file back, for the route that serves it.
 *
 * The allow-list is applied here, beside the list it checks against, for the
 * same reason the model's is: a future second caller cannot reach the
 * filesystem through this without passing it. These paths are flat, so no
 * separator should ever appear in one — but that is a property of the list
 * rather than of the caller, and the list is what is consulted.
 */
export function readRuntimeFile(path: string, dir = voiceDir()): Buffer | null {
  if (!isRuntimeFile(path)) return null;
  const full = join(dir, path);
  if (!existsSync(full) || !statSync(full).isFile()) return null;
  return readFileSync(full);
}

/** Remove a half-finished install, so a retry starts from a known state. */
export function clearRuntime(dir = voiceDir()): void {
  for (const f of RUNTIME_FILES) rmSync(join(dir, f.path), { force: true });
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
