/**
 * Put the pinned llama.cpp build for this computer in `<dataDir>/llama/<backend>/`.
 *
 * Only when asked: nothing calls this unless a person turned local models on
 * (LocalModels.installRuntime). The installer stays the size it is.
 *
 * The data directory, never the app's resources: the updater replaces the
 * resources folder, and the build is per machine (CUDA, ROCm, Vulkan, Metal),
 * not per release of the app.
 *
 * Every file is checked against the SHA-256 pinned in manifest.ts while it
 * downloads; one that does not match is deleted and nothing from it is
 * unpacked, let alone run. Unpacking goes to a folder beside the target and is
 * renamed into place only when complete, so a cut-off download never leaves
 * half a build where the daemon would look for one.
 *
 * Unpacked with the system's own `tar`, which reads .tar.gz everywhere and
 * .zip on Windows (bsdtar, in System32 since Windows 10 1803) and macOS.
 *
 * macOS: the binaries arrive from a download, so before one runs it has to
 * carry a valid signature. Builds from a release are checked with `codesign
 * --verify`; anything unsigned is signed ad hoc, which is what Apple Silicon
 * requires of every program it runs. The quarantine flag is removed (a fetch
 * does not set it, a copy from a browser download would). The same rule as
 * scripts/sign-macos-resources.mjs, which signs the native code the app ships:
 * no Mach-O file runs unsigned. That script cannot sign this build, because it
 * is not in the app.
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { chmod, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { assetUrl, findBuild, LLAMA_RELEASE_TAG, type LlamaAsset, type LlamaBackend, type LlamaBuild } from './manifest.js';

export interface InstalledRuntime {
  tag: string;
  backend: LlamaBackend;
  /** Absolute path of llama-server(.exe). */
  server: string;
  /** The folder it runs in: on Windows, where its DLLs are found. */
  dir: string;
  /**
   * Every folder in the build that holds shared libraries. The CUDA runtime
   * unpacks beside the build, not into it, so the server is started with
   * these on its library path (sidecar.ts).
   */
  libDirs: string[];
  assets: string[];
}

export interface Progress {
  file: string;
  received: number;
  total: number;
}

export interface InstallOptions {
  dataDir: string;
  backend: LlamaBackend;
  platform?: NodeJS.Platform;
  arch?: string;
  fetchImpl?: typeof fetch;
  onProgress?: (p: Progress) => void;
  signal?: AbortSignal;
  /** Test seam: the build to install instead of the manifest's. */
  build?: LlamaBuild;
  /** Test seam: where an asset is fetched from. */
  urlFor?: (asset: LlamaAsset) => string;
}

const MARKER = 'installed.json';

export function runtimeDir(dataDir: string, backend: LlamaBackend): string {
  return join(dataDir, 'llama', backend);
}

/** What is installed for this backend, when it is the pinned tag and its server is there. */
export async function installedRuntime(dataDir: string, backend: LlamaBackend): Promise<InstalledRuntime | null> {
  try {
    const raw = JSON.parse(await readFile(join(runtimeDir(dataDir, backend), MARKER), 'utf8')) as InstalledRuntime;
    if (raw.tag !== LLAMA_RELEASE_TAG || raw.backend !== backend || !existsSync(raw.server)) return null;
    return raw;
  } catch {
    return null;
  }
}

/** Download one file, hashing as it arrives. Throws, and leaves nothing behind, on any mismatch. */
async function fetchVerified(
  url: string,
  asset: LlamaAsset,
  to: string,
  f: typeof fetch,
  onProgress?: (p: Progress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await f(url, { ...(signal ? { signal } : {}), redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Could not download ${asset.file}: HTTP ${res.status}.`);
  const hash = createHash('sha256');
  const out = createWriteStream(to);
  let received = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > asset.bytes) throw new Error(`${asset.file} is larger than the pinned ${asset.bytes} bytes.`);
      hash.update(value);
      if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
      onProgress?.({ file: asset.file, received, total: asset.bytes });
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    await rm(to, { force: true });
    throw err;
  }
  const digest = hash.digest('hex');
  if (received !== asset.bytes || digest !== asset.sha256) {
    await rm(to, { force: true });
    throw new Error(
      `${asset.file} did not match its pinned checksum (got ${digest.slice(0, 12)}…, ${received} bytes), so it was deleted and nothing in it was run.`,
    );
  }
}

/** Resolve when `cmd` exits 0, else throw with its stderr. */
function run(cmd: string, args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (err += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${basename(cmd)} ${args[0] ?? ''} failed: ${err.trim() || `exit ${code}`}`))));
  });
}

/** The system tar: on Windows the one in System32, so a Git-for-Windows tar on PATH (no .zip) is not picked up. */
function tarCommand(platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    const sys = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    return existsSync(sys) ? sys : 'tar.exe';
  }
  return 'tar';
}

async function findFile(dir: string, name: string): Promise<string | null> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isFile() && entry.name === name) return p;
    if (entry.isDirectory()) {
      const hit = await findFile(p, name);
      if (hit) return hit;
    }
  }
  return null;
}

const LIB = /\.(so(\.\d+)*|dylib|dll)$/i;

async function libraryDirs(dir: string): Promise<string[]> {
  const out = new Set<string>();
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (LIB.test(e.name)) out.add(d);
    }
  };
  await walk(dir);
  return [...out];
}

async function machOFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await machOFiles(p)));
    else if (entry.isFile()) {
      const fh = await open(p, 'r');
      try {
        const head = Buffer.alloc(4);
        await fh.read(head, 0, 4, 0);
        const magic = head.readUInt32BE(0);
        if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(magic)) out.push(p);
      } finally {
        await fh.close();
      }
    }
  }
  return out;
}

/** macOS: every Mach-O file verifies, or is signed ad hoc and then verifies. Throws if one will not. */
async function signForMac(dir: string): Promise<void> {
  await run('xattr', ['-dr', 'com.apple.quarantine', dir]).catch(() => undefined);
  for (const file of await machOFiles(dir)) {
    const ok = await run('codesign', ['--verify', '--strict', file]).then(() => true, () => false);
    if (ok) continue;
    await run('codesign', ['--force', '--sign', '-', '--timestamp=none', file]);
    await run('codesign', ['--verify', '--strict', file]);
  }
}

/**
 * Install the pinned build for `backend`, or return the one already there.
 * The caller stops a running llama-server first (LocalModels does): its
 * files are replaced here, and Windows will not replace a DLL in use.
 */
export async function installRuntime(opts: InstallOptions): Promise<InstalledRuntime> {
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const already = opts.build ? null : await installedRuntime(opts.dataDir, opts.backend);
  if (already) return already;

  const build = opts.build ?? findBuild(platform, arch, opts.backend);
  if (!build) throw new Error(`There is no ${opts.backend} build of the local model server for ${platform} ${arch}.`);

  const root = join(opts.dataDir, 'llama');
  const target = runtimeDir(opts.dataDir, opts.backend);
  const staging = join(root, `.${opts.backend}.partial-${process.pid}-${Date.now()}`);
  const downloads = join(root, '.downloads');
  await mkdir(staging, { recursive: true });
  await mkdir(downloads, { recursive: true });
  const f = opts.fetchImpl ?? fetch;

  try {
    for (const asset of build.assets) {
      const file = join(downloads, asset.file);
      await fetchVerified((opts.urlFor ?? assetUrl)(asset), asset, file, f, opts.onProgress, opts.signal);
      await run(tarCommand(platform), ['-xf', file, '-C', staging]);
      await rm(file, { force: true });
    }

    const exe = platform === 'win32' ? 'llama-server.exe' : 'llama-server';
    const found = await findFile(staging, exe);
    if (!found) throw new Error(`The ${opts.backend} build did not contain ${exe}.`);
    if (platform !== 'win32') await chmod(found, 0o755);
    if (platform === 'darwin') await signForMac(staging);

    // Into place: the old build (another tag) goes, then the new one is renamed in.
    await rm(target, { recursive: true, force: true });
    await rename(staging, target);
    const server = join(target, found.slice(staging.length + 1));
    const installed: InstalledRuntime = {
      tag: LLAMA_RELEASE_TAG,
      backend: opts.backend,
      server,
      dir: join(server, '..'),
      libDirs: await libraryDirs(target),
      assets: build.assets.map((a) => a.file),
    };
    await writeFile(join(target, MARKER), `${JSON.stringify(installed, null, 2)}\n`, 'utf8');
    return installed;
  } catch (err) {
    await rm(staging, { recursive: true, force: true });
    throw err;
  }
}

/** Disk used by an installed build, for Settings. */
export async function runtimeBytes(dataDir: string, backend: LlamaBackend): Promise<number> {
  let total = 0;
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else total += (await stat(p).catch(() => ({ size: 0 }))).size;
    }
  };
  await walk(runtimeDir(dataDir, backend));
  return total;
}
