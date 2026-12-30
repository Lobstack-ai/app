/**
 * The two official ACP adapters (Claude Code, Codex), installed from a pinned
 * lockfile into a folder of ours, never run with a floating `npx`.
 *
 * WHY (safety review C1, 2026-11-22)
 *
 * `npx -y <pkg>@<version>` looked pinned and was not: it resolves through the
 * working directory's `node_modules` and obeys its `.npmrc` (a planted adapter
 * in a repository ran), and the adapter's own dependencies float -- codex-acp
 * 2.9.0 asks for `@openai/codex ^0.171.0`, so the program that actually runs
 * could change under us. Here, instead:
 *
 *   - the whole tree is fixed by a lockfile in this repository, with npm's
 *     integrity hash for every package (`adapters/<id>/lock.json`), and
 *     installed with `npm ci`, which refuses a tarball that does not match;
 *   - from the public registry only, with an empty user config, no
 *     project config (the install folder is ours), and no install scripts;
 *   - into `<adapterDir>/<id>-<version>`, checked afterwards, and run with this
 *     process's own Node (lesson 52).
 *
 * To move an adapter to a new version: change `manifest.json`, regenerate the
 * lock with `npm install --package-lock-only --ignore-scripts
 * --registry=https://registry.npmjs.org/`, and update `version` below.
 */

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import claudeLock from './adapters/claude-code/lock.json';
import claudeManifest from './adapters/claude-code/manifest.json';
import codexLock from './adapters/codex/lock.json';
import codexManifest from './adapters/codex/manifest.json';
import copilotLock from './adapters/copilot/lock.json';
import copilotManifest from './adapters/copilot/manifest.json';
import geminiLock from './adapters/gemini/lock.json';
import geminiManifest from './adapters/gemini/manifest.json';
import kimiLock from './adapters/kimi/lock.json';
import kimiManifest from './adapters/kimi/manifest.json';
import grokLock from './adapters/grok/lock.json';
import grokManifest from './adapters/grok/manifest.json';
import { inRoom } from './room.js';

export interface PinnedAdapter {
  id: string;
  package: string;
  version: string;
  /** The package's bin, relative to the package. */
  bin: string;
  manifest: unknown;
  lock: unknown;
  /**
   * Roughly what the install takes on disk, measured on Linux x64 (glibc), for
   * the "Install <agent> (about N MB)" card. One platform binary: the locks
   * record each Linux package's `libc`, so `npm ci` skips the musl one on a
   * glibc system and the other way round (safety review, round 3, S5).
   */
  sizeMb: number;
  /** It runs without the libraries it only names as peers: npm leaves them out. Prove a whole job after moving the version (receipt-check.mjs). */
  noPeers?: true;
}

export const ADAPTERS: Readonly<Record<string, PinnedAdapter>> = {
  'claude-code': {
    id: 'claude-code',
    package: '@agentclientprotocol/claude-agent-acp',
    version: '0.109.1',
    bin: 'dist/index.js',
    manifest: claudeManifest,
    lock: claudeLock,
    // It carries Claude Code itself (the Claude Agent SDK), so nothing else has to be installed.
    sizeMb: 390,
    /* 1,700 files and not 8,800: on Windows, where each is checked as it is written, that was over a minute of a first log in (2026-12-29). */
    noPeers: true,
  },
  codex: {
    id: 'codex',
    package: '@agentclientprotocol/codex-acp',
    version: '2.9.0',
    bin: 'dist/index.js',
    manifest: codexManifest,
    lock: codexLock,
    // It carries the Codex CLI (@openai/codex 0.171.0).
    sizeMb: 450,
  },
  /* npm-published agent CLIs, installed the same way when the person does not have them (easy setup). */
  gemini: {
    id: 'gemini',
    package: '@google/gemini-cli',
    version: '0.70.0',
    bin: 'bundle/gemini.js',
    manifest: geminiManifest,
    lock: geminiLock,
    sizeMb: 100,
  },
  copilot: {
    id: 'copilot',
    package: '@github/copilot',
    /*
     * The newest that @github/copilot-sdk can talk to. 1.0.113 and later speak
     * protocol 4 and every SDK published so far (1.0.34) takes only 3, so with
     * a newer one Copilot can't even be asked whether it is logged in
     * (2026-12-28, on Brandon's PC). Before moving this, start a real
     * CopilotClient on the new one: `node scripts/copilot-speaks.mjs <path>`.
     */
    version: '1.0.112',
    bin: 'npm-loader.js',
    manifest: copilotManifest,
    lock: copilotLock,
    sizeMb: 210,
  },
  /* xAI's own Grok Build. The package is 60 MB; it unpacks its program into the person's ~/.grok the first time. */
  grok: {
    id: 'grok',
    package: '@xai-official/grok',
    version: '1.0.116',
    bin: 'bin/grok',
    manifest: grokManifest,
    lock: grokLock,
    sizeMb: 270,
  },
  /*
   * Moonshot's own Kimi Code. It asks for Node 24.15; on ours (22) it logs in,
   * opens a session, asks before a command and runs it (2026-12-29). Before
   * moving this or our Node, run a whole job on it again.
   */
  kimi: {
    id: 'kimi',
    package: '@moonshot-ai/kimi-code',
    version: '2.11.1',
    bin: 'dist/main.mjs',
    manifest: kimiManifest,
    lock: kimiLock,
    sizeMb: 58,
  },
};

export const PUBLIC_REGISTRY = 'https://registry.npmjs.org/';
const INSTALL_TIMEOUT_MS = 10 * 60_000;
const MARKER = '.lobstack-installed';

/** Where an adapter lives once installed, and the file Node runs. */
export function adapterPaths(adapter: PinnedAdapter, dir: string): { root: string; entry: string } {
  const root = join(dir, `${adapter.id}-${adapter.version}`);
  return { root, entry: join(root, 'node_modules', ...adapter.package.split('/'), ...adapter.bin.split('/')) };
}

/** Installed, from its lock, at exactly its version. */
export function adapterInstalled(adapter: PinnedAdapter, dir: string): boolean {
  const { root, entry } = adapterPaths(adapter, dir);
  if (!existsSync(join(root, MARKER)) || !existsSync(entry)) return false;
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'node_modules', ...adapter.package.split('/'), 'package.json'), 'utf8')) as { version?: string };
    return pkg.version === adapter.version;
  } catch {
    return false;
  }
}

const lockOf = (adapter: PinnedAdapter): string => createHash('sha256').update(JSON.stringify(adapter.lock)).digest('hex').slice(0, 16);

/**
 * Installed from an older lock at the same version: something it is built from
 * has been fixed since (cross-spawn on Windows, 2026-12-29). It still runs.
 */
export function adapterBehind(adapter: PinnedAdapter, dir: string): boolean {
  if (!adapterInstalled(adapter, dir)) return false;
  try {
    return readFileSync(join(adapterPaths(adapter, dir).root, MARKER), 'utf8').split('\n')[1] !== lockOf(adapter);
  } catch {
    return false;
  }
}

/** How much of an install is here, from what npm has written: it unpacks as it downloads. */
export async function adapterShare(adapter: PinnedAdapter, dir: string): Promise<number> {
  const top = join(adapterPaths(adapter, dir).root, 'node_modules');
  const files = await readdir(top, { recursive: true, withFileTypes: true }).catch(() => []);
  let bytes = 0;
  /* npm moves files while this looks at them: one that is gone counts as nothing. */
  for (const f of files) if (f.isFile()) bytes += await stat(join(f.parentPath, f.name)).then((s) => s.size, () => 0);
  return Math.min(1, bytes / 1024 / 1024 / adapter.sizeMb);
}

/** The environment npm runs with: no npm settings of anybody else's, the public registry, our empty user config. */
export function installEnv(base: NodeJS.ProcessEnv, userconfig: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || /^npm_/i.test(k) || /^NODE_OPTIONS$/i.test(k)) continue;
    out[k] = v;
  }
  return { ...out, npm_config_registry: PUBLIC_REGISTRY, npm_config_userconfig: userconfig, npm_config_ignore_scripts: 'true' };
}

const installing = new Map<string, Promise<void>>();

/**
 * Install the adapter if it is not already. One install per folder at a time;
 * throws with npm's own last lines when it cannot.
 */
export function ensureAdapter(
  adapter: PinnedAdapter,
  dir: string,
  npm: { command: string; args: readonly string[]; windowsVerbatimArguments?: boolean },
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  /* Behind: only what changed is fetched, in place, so a program that is running keeps its own files. */
  const behind = adapterBehind(adapter, dir);
  if (!behind && adapterInstalled(adapter, dir)) return Promise.resolve();
  const { root } = adapterPaths(adapter, dir);
  const running = installing.get(root);
  if (running) return running;
  const p = (async () => {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify(adapter.manifest, null, 2));
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify(adapter.lock, null, 2));
    const userconfig = join(root, '.npmrc-empty');
    writeFileSync(userconfig, '');
    // The install folder's own .npmrc would be project config: there is none, and there must not be.
    writeFileSync(join(root, '.npmrc'), '');
    await new Promise<void>((resolve, reject) => {
      const start = inRoom(npm.command, [...npm.args, behind ? 'install' : 'ci', '--ignore-scripts', '--no-audit', '--no-fund', ...(adapter.noPeers ? ['--omit=peer'] : []), `--registry=${PUBLIC_REGISTRY}`, `--userconfig=${userconfig}`]);
      execFile(
        start.file,
        start.args,
        {
          cwd: root,
          env: installEnv(env, userconfig),
          timeout: INSTALL_TIMEOUT_MS,
          windowsHide: true,
          maxBuffer: 16 * 1024 * 1024,
          ...(npm.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
        },
        (err, _stdout, stderr) => {
          if (err) reject(new Error(`Could not install ${adapter.package}@${adapter.version}: ${String(stderr).trim().split('\n').slice(-4).join('\n') || err.message}`));
          else resolve();
        },
      );
    });
    const pkgFile = join(root, 'node_modules', ...adapter.package.split('/'), 'package.json');
    const got = (JSON.parse(readFileSync(pkgFile, 'utf8')) as { version?: string }).version;
    if (got !== adapter.version) throw new Error(`${adapter.package} installed as ${got ?? 'nothing'}, not ${adapter.version}.`);
    writeFileSync(join(root, MARKER), `${adapter.version}\n${lockOf(adapter)}`);
  })().finally(() => installing.delete(root));
  installing.set(root, p);
  return p;
}
