import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { createLocalRuntime } from '@harness/runtime';
import type { RuntimeEvent } from '@harness/core';

import { installedRuntime, installRuntime, type InstalledRuntime } from './download.js';
import { detectHardware, driverAtLeast, type Probe } from './hardware.js';
import { LocalModels } from './index.js';
import { backendsFor, LLAMA_BUILDS, LLAMA_RELEASE_TAG, type LlamaBuild } from './manifest.js';
import { detectOllama } from './ollama.js';
import { LlamaSidecar, stopOrphan, type SidecarStatus, promptCacheMb, THINKING_TOKENS } from './sidecar.js';

/**
 * The local model server, without a model or a GPU.
 *
 * A fake llama-server (a Node script that answers /health, /v1/models and a
 * streamed completion) stands in for the real one, so the parts that break on
 * a customer's machine -- the process starting, loading, crashing, being
 * stopped before an update, being left behind by a killed daemon -- run here
 * and on the Windows runner alike. The real binary is exercised by hand (the
 * PR says how). Hardware detection is fed fake probes; downloads, a fake fetch.
 */

const FAKE = fileURLToPath(new URL('./__fixtures__/fake-llama-server.mjs', import.meta.url));
const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'llama-test-'));
  dirs.push(d);
  return d;
};
const running: Array<{ stop: () => Promise<void> }> = [];

afterEach(async () => {
  for (const r of running.splice(0)) await r.stop().catch(() => undefined);
  for (const k of ['FAKE_LLAMA_LOAD_MS', 'FAKE_LLAMA_CRASH_MS', 'FAKE_LLAMA_MARK']) delete process.env[k];
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function sidecar(dir: string, extra: Partial<ConstructorParameters<typeof LlamaSidecar>[0]> = {}): LlamaSidecar {
  const model = join(dir, 'tiny.gguf');
  writeFileSync(model, 'GGUF');
  const s = new LlamaSidecar({
    server: process.execPath,
    prefixArgs: [FAKE],
    model,
    alias: 'tiny',
    logFile: join(dir, 'logs', 'llama-server.log'),
    pidFile: join(dir, 'llama-server.pid'),
    healthTimeoutMs: 15_000,
    ...extra,
  });
  running.push(s);
  return s;
}

/* ------------------------------------------------------------------ */

describe('which build fits this computer', () => {
  const probe = (over: Partial<Probe> & { cmds?: Record<string, string>; files?: string[]; text?: Record<string, string>; dirs?: Record<string, string[]> }): Probe => ({
    platform: over.platform ?? 'linux',
    arch: over.arch ?? 'x64',
    ramMb: over.ramMb ?? 32768,
    run: async (cmd) => over.cmds?.[cmd] ?? null,
    exists: (p) => (over.files ?? []).includes(p),
    read: (p) => over.text?.[p] ?? null,
    list: (d) => over.dirs?.[d] ?? [],
  });

  it('NVIDIA with a new enough driver: CUDA, on Windows and Linux alike', async () => {
    const win = await detectHardware(probe({ platform: 'win32', cmds: { 'nvidia-smi': 'NVIDIA GeForce RTX 3090, 24576, 572.16\n' }, files: ['C:\\Windows\\System32\\vulkan-1.dll'] }));
    expect(win.backend).toBe('cuda');
    expect(win.gpus[0]).toMatchObject({ vendor: 'nvidia', memoryMb: 24576, driver: '572.16' });
    expect(win.alternatives).toContain('vulkan');
    const linux = await detectHardware(probe({ cmds: { 'nvidia-smi': 'NVIDIA RTX 4090, 24564, 575.51.03' } }));
    expect(linux.backend).toBe('cuda');
  });

  it('NVIDIA with a driver older than CUDA needs: Vulkan', async () => {
    const hw = await detectHardware(probe({ platform: 'win32', cmds: { 'nvidia-smi': 'NVIDIA GTX 1080, 8192, 531.10' }, files: ['C:\\Windows\\System32\\vulkan-1.dll'] }));
    expect(hw.backend).toBe('vulkan');
    expect(hw.reason).toMatch(/older than CUDA needs/);
  });

  it('Apple Silicon: Metal, sized by the Mac’s memory', async () => {
    const hw = await detectHardware(probe({ platform: 'darwin', arch: 'arm64', ramMb: 65536, cmds: { system_profiler: 'Chipset Model: Apple M4 Max' } }));
    expect(hw.backend).toBe('metal');
    expect(hw.reason).toContain('64 GB');
  });

  it('AMD Strix Halo with ROCm: the ROCm build, with Vulkan offered too', async () => {
    const hw = await detectHardware(
      probe({
        cmds: { '/opt/rocm/bin/rocminfo': 'Name: gfx1151\n  Marketing Name: AMD Radeon 8060S' },
        files: ['/opt/rocm/bin/rocminfo', '/usr/lib/x86_64-linux-gnu/libvulkan.so.1'],
        dirs: { '/sys/class/drm': ['card0', 'card0-eDP-1', 'renderD128'] },
        text: { '/sys/class/drm/card0/device/vendor': '0x1002\n' },
      }),
    );
    expect(hw.backend).toBe('rocm');
    expect(hw.gpus[0]).toMatchObject({ vendor: 'amd', target: 'gfx1151' });
    expect(hw.alternatives).toEqual(expect.arrayContaining(['vulkan', 'cpu']));
  });

  it('AMD without ROCm, on Windows: Vulkan', async () => {
    const hw = await detectHardware(
      probe({ platform: 'win32', cmds: { 'powershell.exe': 'AMD Radeon(TM) 8060S Graphics|536870912\n' }, files: ['C:\\Windows\\System32\\vulkan-1.dll'] }),
    );
    expect(hw.backend).toBe('vulkan');
    expect(hw.reason).toMatch(/ROCm is not installed/);
  });

  it('a GPU with no Vulkan loader, or no GPU at all: the CPU', async () => {
    expect((await detectHardware(probe({ dirs: { '/sys/class/drm': ['card0'] }, text: { '/sys/class/drm/card0/device/vendor': '0x8086' } }))).backend).toBe('cpu');
    expect((await detectHardware(probe({}))).backend).toBe('cpu');
    expect((await detectHardware(probe({ platform: 'darwin', arch: 'x64' }))).backend).toBe('cpu');
  });

  it('compares driver versions part by part', () => {
    expect(driverAtLeast('572.16', '551.61')).toBe(true);
    expect(driverAtLeast('551.61', '551.61')).toBe(true);
    expect(driverAtLeast('550.9', '551.61')).toBe(false);
    expect(driverAtLeast('575.51.03', '570.26')).toBe(true);
  });
});

describe('the pinned manifest', () => {
  it('names one exact release, never "latest", with a checksum for every file', () => {
    expect(LLAMA_RELEASE_TAG).toMatch(/^b\d+$/);
    for (const build of LLAMA_BUILDS) {
      for (const a of build.assets) {
        expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(a.bytes).toBeGreaterThan(1_000_000);
        expect(a.file).not.toMatch(/latest/i);
        if (a.file.startsWith('llama-')) expect(a.file).toContain(LLAMA_RELEASE_TAG);
      }
    }
  });

  it('has a CPU build for every platform, and GPU builds where they exist', () => {
    for (const [p, a] of [['win32', 'x64'], ['win32', 'arm64'], ['darwin', 'x64'], ['linux', 'x64'], ['linux', 'arm64']] as const) {
      expect(backendsFor(p, a)).toContain('cpu');
    }
    expect(backendsFor('win32', 'x64')).toEqual(['cuda', 'rocm', 'vulkan', 'cpu']);
    expect(backendsFor('linux', 'x64')).toEqual(['cuda', 'rocm', 'vulkan', 'cpu']);
    expect(backendsFor('darwin', 'arm64')).toEqual(['metal']);
  });
});

describe('downloading the build', () => {
  /** A release-shaped tar.gz: llama-bN/llama-server plus a library, as the real ones are laid out. */
  function fakeRelease(dir: string): { file: string; bytes: Buffer } {
    const src = join(dir, 'src', `llama-${LLAMA_RELEASE_TAG}`);
    mkdirSync(src, { recursive: true });
    const exe = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
    writeFileSync(join(src, exe), '#!/bin/sh\necho fake\n');
    writeFileSync(join(src, process.platform === 'win32' ? 'ggml.dll' : 'libggml.so'), 'lib');
    const file = join(dir, 'release.tar.gz');
    // Windows: the system's bsdtar, as download.ts uses, not a GNU tar from Git that reads C: as a host.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    const r = spawnSync(tar, ['-czf', file, '-C', join(dir, 'src'), `llama-${LLAMA_RELEASE_TAG}`]);
    if (r.status !== 0) throw new Error(`tar failed: ${String(r.stderr)}`);
    return { file, bytes: readFileSync(file) };
  }

  function buildFor(bytes: Buffer, sha = createHash('sha256').update(bytes).digest('hex')): LlamaBuild {
    return { platform: 'linux', arch: 'x64', backend: 'cpu', assets: [{ file: 'release.tar.gz', bytes: bytes.length, sha256: sha }] };
  }

  const serve = (bytes: Buffer): typeof fetch => (async () => new Response(new Uint8Array(bytes), { status: 200 })) as typeof fetch;

  it('installs a file whose checksum matches, and records where the server is', async () => {
    const dir = tmp();
    const { bytes } = fakeRelease(dir);
    const dataDir = join(dir, 'data');
    const got = await installRuntime({ dataDir, backend: 'cpu', platform: process.platform, build: buildFor(bytes), fetchImpl: serve(bytes) });
    expect(existsSync(got.server)).toBe(true);
    expect(got.server.startsWith(join(dataDir, 'llama', 'cpu'))).toBe(true);
    expect(got.libDirs).toEqual([got.dir]);
    expect(await installedRuntime(dataDir, 'cpu')).toMatchObject({ tag: LLAMA_RELEASE_TAG, server: got.server });
    // No download left behind, no staging folder.
    expect(readFileSync(join(dataDir, 'llama', 'cpu', 'installed.json'), 'utf8')).toContain(LLAMA_RELEASE_TAG);
  });

  it('throws away a file whose checksum does not match, and installs nothing', async () => {
    const dir = tmp();
    const { bytes } = fakeRelease(dir);
    const dataDir = join(dir, 'data');
    await expect(
      installRuntime({ dataDir, backend: 'cpu', platform: process.platform, build: buildFor(bytes, 'f'.repeat(64)), fetchImpl: serve(bytes) }),
    ).rejects.toThrow(/did not match its pinned checksum/);
    expect(existsSync(join(dataDir, 'llama', 'cpu'))).toBe(false);
    expect(existsSync(join(dataDir, 'llama', '.downloads', 'release.tar.gz'))).toBe(false);
  });

  it('stops reading a file larger than the one pinned', async () => {
    const dir = tmp();
    const { bytes } = fakeRelease(dir);
    const build = buildFor(bytes);
    build.assets[0]!.bytes = bytes.length - 10;
    await expect(
      installRuntime({ dataDir: join(dir, 'data'), backend: 'cpu', platform: process.platform, build, fetchImpl: serve(bytes) }),
    ).rejects.toThrow(/larger than the pinned/);
  });
});

describe('the llama-server sidecar (a fake server binary)', () => {
  it('starts on a free loopback port, serves the local engine, and stops completely', async () => {
    const dir = tmp();
    const s = sidecar(dir);
    const seen: string[] = [];
    s.on('status', (st: SidecarStatus) => seen.push(st.state));
    const st = await s.start();
    expect(st.state).toBe('ready');
    expect(st.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const pid = st.pid!;
    expect(alive(pid)).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, 'llama-server.pid'), 'utf8'))).toMatchObject({ pid });

    // One completion through the local engine, priced as local.
    const rt = createLocalRuntime({ localBaseUrl: st.url! });
    expect((await rt.auth()).detail).toContain('tiny');
    const session = await rt.startSession({ threadId: 't', botId: 'b', systemPrompt: 's', model: 'claude-sonnet-5', mcpServers: [], localTools: [] });
    const events: RuntimeEvent[] = [];
    session.on((e) => events.push(e));
    await session.send('hello');
    const text = events.filter((e) => e.type === 'text_delta').map((e) => (e as { text?: string }).text ?? '').join('');
    expect(text).toContain('hi from the fake');
    const usage = events.find((e) => e.type === 'usage');
    expect(usage?.type === 'usage' && usage.usage.costBasis).toBe('local');

    await s.stop();
    expect(alive(pid)).toBe(false);
    expect(existsSync(join(dir, 'llama-server.pid'))).toBe(false);
    expect(seen).toEqual(expect.arrayContaining(['starting', 'ready', 'stopped']));
    const log = readFileSync(join(dir, 'logs', 'llama-server.log'), 'utf8');
    expect(log).toContain('fake llama-server on 127.0.0.1');
    expect(log).toContain('[lobstack] stopping');
  });

  it('says it is loading while the model loads', async () => {
    process.env.FAKE_LLAMA_LOAD_MS = '900';
    const s = sidecar(tmp());
    const seen: string[] = [];
    s.on('status', (st: SidecarStatus) => seen.push(st.state));
    await s.start();
    expect(seen).toEqual(['starting', 'loading', 'ready']);
  });

  it('restarts after a crash on the same port, then gives up and says why', async () => {
    const dir = tmp();
    process.env.FAKE_LLAMA_CRASH_MS = '400';
    process.env.FAKE_LLAMA_MARK = join(dir, 'starts.txt');
    const s = sidecar(dir, { restartDelayMs: 50, maxRestarts: 2 });
    const first = await s.start();
    const failed = new Promise<SidecarStatus>((resolve) => s.on('status', (st: SidecarStatus) => st.state === 'failed' && resolve(st)));
    const end = await failed;
    const starts = readFileSync(join(dir, 'starts.txt'), 'utf8').trim().split('\n');
    expect(starts).toHaveLength(3);
    // Every start on the port the engine was built with.
    for (const line of starts) expect(line).toContain(`--port ${first.url!.split(':').pop()}`);
    // Without a limit llama-server keeps up to 8 GB of old prompts, on any computer.
    for (const line of starts) expect(line).toMatch(/--cache-ram \d+/);
    // Thinking stays on, with a limit well inside the reply's, so an answer always has room to follow.
    for (const line of starts) expect(line).toContain(`--reasoning-budget ${THINKING_TOKENS}`);
    for (const line of starts) expect(line).not.toMatch(/--reasoning (off|on)|enable_thinking/);
    expect(THINKING_TOKENS).toBeLessThan(8192 / 2);
    expect(end.restarts).toBe(2);
    expect(end.error).toBeTruthy();
  });

  it('keeps old prompts in a sixteenth of the memory, and at most 2 GB', () => {
    expect(promptCacheMb(8 * 1024)).toBe(512);
    expect(promptCacheMb(16 * 1024)).toBe(1024);
    expect(promptCacheMb(128 * 1024)).toBe(2048);
  });

  it('stops a server a killed daemon left running, and only if it is ours', async () => {
    const dir = tmp();
    const pidFile = join(dir, 'llama-server.pid');
    const orphan = spawn(process.execPath, [FAKE, '--host', '127.0.0.1', '--port', '0', '--alias', 'left'], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 300));
    writeFileSync(pidFile, JSON.stringify({ pid: orphan.pid, server: FAKE }));
    expect(await stopOrphan(pidFile)).toBe(true);
    expect(alive(orphan.pid!)).toBe(false);
    expect(existsSync(pidFile)).toBe(false);

    // A pid whose command line is not the recorded server is left alone.
    const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' });
    writeFileSync(pidFile, JSON.stringify({ pid: other.pid, server: FAKE }));
    expect(await stopOrphan(pidFile)).toBe(false);
    expect(alive(other.pid!)).toBe(true);
    other.kill();
    // Windows starts PowerShell for each of the two, over a second apiece on a good day.
  }, 40_000);
});

describe('local models in the daemon', () => {
  function manager(dir: string, installs: string[]): LocalModels {
    const runtime: InstalledRuntime = { tag: LLAMA_RELEASE_TAG, backend: 'cpu', server: FAKE, dir, libDirs: [], assets: [] };
    const m = new LocalModels({
      dataDir: join(dir, 'data'),
      logDir: join(dir, 'logs'),
      probe: { platform: 'linux', arch: 'x64', ramMb: 8192, run: async () => null, exists: () => false, read: () => null, list: () => [] },
      fetchImpl: (async () => {
        throw new TypeError('offline');
      }) as typeof fetch,
      install: async (o) => {
        installs.push(o.backend);
        return runtime;
      },
      sidecar: { server: process.execPath, prefixArgs: [FAKE], fetchImpl: fetch, healthTimeoutMs: 15_000 },
    });
    running.push(m);
    return m;
  }

  it('downloads nothing until local models are turned on', async () => {
    const dir = tmp();
    const installs: string[] = [];
    const m = manager(dir, installs);
    expect((await m.status()).enabled).toBe(false);
    const found = await m.detect();
    expect(found.hardware.backend).toBe('cpu');
    expect(found.ollama.running).toBe(false);
    await m.resume();
    expect(installs).toEqual([]);
    expect(existsSync(join(dir, 'data', 'llama', 'cpu'))).toBe(false);
  });

  it('turned on with a .gguf: installs, starts, answers; turned off: stops and stays off', async () => {
    const dir = tmp();
    const installs: string[] = [];
    const m = manager(dir, installs);
    const model = join(dir, 'smol.gguf');
    writeFileSync(model, 'GGUF');
    const reserved = await m.reserveUrl();
    const on = await m.start({ model });
    expect(installs).toEqual(['cpu']);
    expect(on).toMatchObject({ enabled: true, backend: 'cpu', model });
    expect(on.server).toMatchObject({ state: 'ready', alias: 'smol', url: reserved });

    await m.stop();
    expect((await m.status()).server).toBeNull();
    // Still on: the next daemon start runs it again.
    await m.resume();
    expect((await m.status()).server?.state).toBe('ready');

    const off = await m.turnOff();
    expect(off.enabled).toBe(false);
    expect(off.server).toBeNull();
    await m.resume();
    expect((await m.status()).server).toBeNull();
  });

  it('refuses a file that is not a .gguf, or is not there', async () => {
    const m = manager(tmp(), []);
    await expect(m.start({ model: '/etc/passwd' })).rejects.toThrow(/\.gguf/);
    await expect(m.start({ model: '/nope/model.gguf' })).rejects.toThrow(/no model file/);
  });
});

describe('an Ollama already running here', () => {
  it('is found by its version and model list, on loopback', async () => {
    const asked: string[] = [];
    const f = (async (u: string | URL | Request) => {
      asked.push(String(u));
      if (String(u).endsWith('/api/version')) return new Response(JSON.stringify({ version: '0.13.1' }));
      return new Response(JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'gemma4:12b' }] }));
    }) as typeof fetch;
    expect(await detectOllama(f)).toEqual({ running: true, url: 'http://127.0.0.1:11434', version: '0.13.1', models: ['qwen3:8b', 'gemma4:12b'] });
    expect(asked.every((u) => u.startsWith('http://127.0.0.1:11434/'))).toBe(true);
  });

  it('is simply not there when nothing answers', async () => {
    const f = (async () => {
      throw new TypeError('ECONNREFUSED');
    }) as typeof fetch;
    expect((await detectOllama(f)).running).toBe(false);
  });
});
