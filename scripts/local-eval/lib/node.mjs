/**
 * Which Node runs the app's daemon during the test.
 *
 * Not whatever `node` is on the PATH. Node 24.19 to 24.21 abort when garbage
 * collection frees a closed better-sqlite3 handle (nodejs/node#63642), and the
 * app ships its own Node 22.23.4 anyway, so the test should run on what a
 * person's installed app runs on. In order:
 *
 *   1. `--node <path>`, if given (refused if it is one of the broken versions)
 *   2. a Node 22.23.4 this kit downloaded before, in scripts/local-eval/.node/
 *   3. the Node inside an installed Lobstack app, if it is 22.23.4
 *   4. download the official Node 22.23.4 from nodejs.org into
 *      scripts/local-eval/.node/, checked against the SHA-256 pinned below
 *      (`--no-download` refuses instead)
 *
 * The kit itself (this script) may run on any Node 20.11+; only the daemon,
 * which loads the native database module, needs the pinned one.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

export const PINNED_NODE = '22.23.4';

/** The official builds, with the SHA-256 from https://nodejs.org/dist/v22.23.4/SHASUMS256.txt. */
export const NODE_DOWNLOADS = {
  'win32-x64': { file: 'node-v22.23.4-win-x64.zip', sha256: 'cbc74b5e0982c9dbb41525fd8fb5dcd32fbee237863f7829072f4639a1ce5f20', bytes: 35604229 },
  'linux-x64': { file: 'node-v22.23.4-linux-x64.tar.gz', sha256: 'b8492284c76a54baf58d61668dd0e41ee0fc98adabf9503d30f05d08f55b4406', bytes: 56807066 },
  'darwin-arm64': { file: 'node-v22.23.4-darwin-arm64.tar.gz', sha256: 'c9e1dbc748b33ed2d14f42445191ecaf14c56259c7a9a26d0042c49ec2b66428', bytes: 49996369 },
  'darwin-x64': { file: 'node-v22.23.4-darwin-x64.tar.gz', sha256: 'efcc2b0db6f94bf53eddb038fe2b370277a042bd29e4f19b8f8e23598795b819', bytes: 51190214 },
};

/** Versions that abort under the app (nodejs/node#63642). */
export function brokenNode(version) {
  const m = /^v?(\d+)\.(\d+)\./.exec(version ?? '');
  return Boolean(m && Number(m[1]) === 24 && Number(m[2]) >= 19 && Number(m[2]) <= 21);
}

export function versionOf(nodePath) {
  if (!nodePath || !existsSync(nodePath)) return null;
  const res = spawnSync(nodePath, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  return res.status === 0 ? res.stdout.trim() : null;
}

const exe = (dir) => (process.platform === 'win32' ? join(dir, 'node.exe') : join(dir, 'bin', 'node'));

/** Where an installed Lobstack app keeps its Node (daemon/runtime, as the desktop shell finds it). */
function installedAppNodes() {
  if (process.platform === 'win32') {
    const roots = [process.env.LOCALAPPDATA, process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
    return roots.map((r) => join(r, 'Lobstack', 'daemon', 'runtime', 'node.exe'));
  }
  if (process.platform === 'darwin') {
    return ['/Applications', join(homedir(), 'Applications')].map((r) => join(r, 'Lobstack.app', 'Contents', 'Resources', 'daemon', 'runtime', 'bin', 'node'));
  }
  return ['/usr/lib/Lobstack', '/usr/lib/lobstack', '/opt/Lobstack'].map((r) => join(r, 'daemon', 'runtime', 'bin', 'node'));
}

function cachedDir(kitDir, asset) {
  return join(kitDir, '.node', asset.file.replace(/\.(zip|tar\.gz|tar\.xz)$/, ''));
}

async function download(asset, kitDir, say) {
  const dest = join(kitDir, '.node');
  mkdirSync(dest, { recursive: true });
  const archive = join(dest, asset.file);
  const url = `https://nodejs.org/dist/v${PINNED_NODE}/${asset.file}`;
  say(`Downloading Node ${PINNED_NODE} for the app (${asset.file}, ${Math.round(asset.bytes / 1e6)} MB) from nodejs.org, once...`);
  const res = await fetch(url, { signal: AbortSignal.timeout(15 * 60_000) });
  if (!res.ok || !res.body) throw new Error(`downloading ${url} failed: HTTP ${res.status}`);
  const hash = createHash('sha256');
  const partial = `${archive}.part`;
  await pipeline(
    Readable.fromWeb(res.body),
    async function* (source) {
      for await (const chunk of source) {
        hash.update(chunk);
        yield chunk;
      }
    },
    createWriteStream(partial),
  );
  const got = hash.digest('hex');
  if (got !== asset.sha256) {
    rmSync(partial, { force: true });
    throw new Error(`the downloaded ${asset.file} does not match its published checksum (got ${got}), so it was deleted and not used`);
  }
  renameSync(partial, archive);
  // tar handles .zip too on Windows 10 and later (System32\tar.exe).
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const res2 = spawnSync(tar, ['-xf', archive, '-C', dest], { encoding: 'utf8', windowsHide: true });
  if (res2.status !== 0) throw new Error(`unpacking ${asset.file} failed: ${(res2.stderr || res2.stdout || '').trim()}`);
  rmSync(archive, { force: true });
}

/**
 * The Node to run the daemon on: `{ path, version, source }`. Throws a
 * plain-language Error when none can be had.
 */
export async function resolveNode({ flagPath, kitDir, allowDownload, say }) {
  if (flagPath) {
    const version = versionOf(flagPath);
    if (!version) throw new Error(`--node ${flagPath}: that is not a Node.js program I can run.`);
    if (brokenNode(version)) {
      throw new Error(`--node ${flagPath} is Node ${version}, one of the versions (24.19 to 24.21) that crash the app. Leave out --node to use Node ${PINNED_NODE}.`);
    }
    return { path: flagPath, version, source: 'given with --node' };
  }
  const asset = NODE_DOWNLOADS[`${process.platform}-${process.arch}`];
  const want = `v${PINNED_NODE}`;
  if (asset) {
    const cached = exe(cachedDir(kitDir, asset));
    if (versionOf(cached) === want) return { path: cached, version: want, source: `downloaded by the kit, ${asset.file}` };
  }
  for (const candidate of installedAppNodes()) {
    if (versionOf(candidate) === want) return { path: candidate, version: want, source: 'the installed Lobstack app' };
  }
  if (!asset) throw new Error(`There is no Node ${PINNED_NODE} download for ${process.platform}-${process.arch}. Install Node ${PINNED_NODE} and pass --node <path to it>.`);
  if (!allowDownload) {
    throw new Error(
      `The app needs Node ${PINNED_NODE} to run the test, and it is not here yet. Either run again without --no-download ` +
        `(it downloads ${asset.file}, ${Math.round(asset.bytes / 1e6)} MB, from nodejs.org into scripts/local-eval/.node), ` +
        'or pass --node <path to a Node 22>.',
    );
  }
  await download(asset, kitDir, say);
  const fresh = exe(cachedDir(kitDir, asset));
  const version = versionOf(fresh);
  if (version !== want) throw new Error(`the downloaded Node did not run (expected ${want}, got ${version ?? 'nothing'}).`);
  return { path: fresh, version, source: `downloaded by the kit, ${asset.file}` };
}

/** This Node's npx, if it came with npm (the official builds do). */
function npxCliFor(nodePath) {
  const dir = dirname(nodePath);
  for (const p of [join(dir, 'node_modules', 'npm', 'bin', 'npx-cli.js'), join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js')]) {
    if (existsSync(p)) return p;
  }
  return null;
}

/** An environment whose `node` is this one, so install scripts build for it. */
export function envFor(nodePath) {
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const sep = process.platform === 'win32' ? ';' : ':';
  return { ...process.env, [key]: `${dirname(nodePath)}${sep}${process.env[key] ?? ''}` };
}

/** Run pnpm under this Node (falling back to the npx on the PATH). */
export function runPnpm(nodePath, root, args) {
  const npx = npxCliFor(nodePath);
  const [cmd, cmdArgs, shell] = npx
    ? [nodePath, [npx, '-y', 'pnpm@10.28.0', ...args], false]
    : ['npx', ['-y', 'pnpm@10.28.0', ...args], process.platform === 'win32'];
  return spawnSync(cmd, cmdArgs, { cwd: root, stdio: 'inherit', shell, windowsHide: true, env: envFor(nodePath) });
}

/**
 * The database module loads in this Node. It is compiled for one Node at a
 * time, so a checkout installed with another Node (say the system's Node 24)
 * has to be rebuilt once for this one.
 */
export function nativeModulesLoad(nodePath, root) {
  const res = spawnSync(nodePath, ['-e', "require('better-sqlite3')(':memory:').close()"], {
    cwd: join(root, 'packages', 'store'),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
  });
  return { ok: res.status === 0, error: (res.stderr || '').trim().split('\n').find((l) => /NODE_MODULE_VERSION|Error/.test(l)) ?? '' };
}

/**
 * Rebuild the database module for this Node: the package's own install step
 * (`prebuild-install || node-gyp rebuild --release`), run by this Node so it
 * fetches or builds the binary for this Node's version. `pnpm rebuild` is not
 * used: with the hoisted layout it treats the package as built and does nothing.
 */
export function rebuildNative(nodePath, root) {
  const req = createRequire(join(root, 'packages', 'store', 'package.json'));
  const pkgDir = dirname(req.resolve('better-sqlite3/package.json'));
  const from = createRequire(join(pkgDir, 'package.json'));
  const opts = { cwd: pkgDir, stdio: 'inherit', windowsHide: true, env: envFor(nodePath) };
  try {
    const prebuild = from.resolve('prebuild-install/bin.js');
    if (spawnSync(nodePath, [prebuild], opts).status === 0) return true;
  } catch {
    // not installed; build instead
  }
  const gyps = [];
  try {
    gyps.push(from.resolve('node-gyp/bin/node-gyp.js'));
  } catch {
    // fall back to the copy inside this Node's npm
  }
  const dir = dirname(nodePath);
  gyps.push(join(dir, 'node_modules', 'npm', 'node_modules', 'node-gyp', 'bin', 'node-gyp.js'));
  gyps.push(join(dir, '..', 'lib', 'node_modules', 'npm', 'node_modules', 'node-gyp', 'bin', 'node-gyp.js'));
  const gyp = gyps.find((g) => existsSync(g));
  if (!gyp) return false;
  return spawnSync(nodePath, [gyp, 'rebuild', '--release'], opts).status === 0;
}
