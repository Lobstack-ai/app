/**
 * What this computer can run a model on, and which llama.cpp build fits it.
 *
 * The order, and why:
 *
 *   NVIDIA        `nvidia-smi` answers: CUDA, if the driver is new enough
 *                 for the pinned CUDA build; otherwise Vulkan, which every
 *                 NVIDIA driver of the last years ships.
 *   Apple Silicon the Metal build. Its memory is the Mac's own, so RAM is
 *                 what decides how big a model fits.
 *   AMD           ROCm when its runtime is installed and the GPU is one the
 *                 ROCm build was compiled for (gfx1151 is Strix Halo);
 *                 Vulkan otherwise. Both are offered, so a person can switch.
 *   anything else Vulkan when a Vulkan loader is installed (Intel, and the
 *                 AMD/NVIDIA cases above that fell through), else the CPU.
 *
 * Windows, macOS and Linux are each asked their own way, and none is a
 * special case of another. Every probe is a short command or a file check
 * with a timeout: nothing here downloads, installs or needs a network.
 *
 * Pure apart from `probe`, which tests replace. Paths are joined the way the
 * probed platform spells them (posix for Linux, win32 for Windows), not the
 * way the computer running the code does, so a test of one runs on the other.
 */

import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { arch as osArch, platform as osPlatform, totalmem } from 'node:os';
import { posix, win32 } from 'node:path';

import { backendsFor, findBuild, ROCM_GPU_TARGETS, type LlamaBackend } from './manifest.js';

export interface GpuInfo {
  vendor: 'nvidia' | 'amd' | 'apple' | 'intel' | 'other';
  name: string;
  /** Dedicated memory in MB, when the system says. Unknown for most integrated GPUs. */
  memoryMb: number | null;
  /** NVIDIA's driver version, e.g. "572.16". */
  driver?: string;
  /** AMD's GPU target, e.g. "gfx1151", when ROCm can say. */
  target?: string;
}

export interface Hardware {
  platform: NodeJS.Platform;
  arch: string;
  /** System memory in MB: what an Apple Silicon or AMD APU model has to fit in. */
  ramMb: number;
  gpus: GpuInfo[];
  vulkan: boolean;
  rocm: boolean;
  /** The build to use, and the ones that would also run here, best first. */
  backend: LlamaBackend;
  alternatives: LlamaBackend[];
  /** One plain sentence on why this build. */
  reason: string;
}

/** The commands and files detection reads. Replaced in tests. */
export interface Probe {
  platform: NodeJS.Platform;
  arch: string;
  ramMb: number;
  /** Runs a program, resolves its stdout or null on any failure (missing, non-zero, timeout). */
  run: (cmd: string, args: string[]) => Promise<string | null>;
  exists: (path: string) => boolean;
  read: (path: string) => string | null;
  list: (dir: string) => string[];
}

export function systemProbe(): Probe {
  return {
    platform: osPlatform(),
    arch: osArch(),
    ramMb: Math.round(totalmem() / 1024 / 1024),
    run: (cmd, args) =>
      new Promise((resolve) => {
        execFile(cmd, args, { timeout: 8000, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) =>
          resolve(err ? null : String(stdout)),
        );
      }),
    exists: (p) => existsSync(p),
    read: (p) => {
      try {
        return readFileSync(p, 'utf8');
      } catch {
        return null;
      }
    },
    list: (d) => {
      try {
        return readdirSync(d);
      } catch {
        return [];
      }
    },
  };
}

/** `nvidia-smi` on PATH, or where the driver puts it on Windows. */
async function nvidia(p: Probe): Promise<GpuInfo[]> {
  const args = ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'];
  let out = await p.run('nvidia-smi', args);
  if (out === null && p.platform === 'win32') {
    const fallback = 'C:\\Windows\\System32\\nvidia-smi.exe';
    if (p.exists(fallback)) out = await p.run(fallback, args);
  }
  if (!out) return [];
  return out
    .split(/\r?\n/)
    .map((line) => line.split(',').map((s) => s.trim()))
    .filter((cols) => cols.length >= 3 && cols[0])
    .map(([name, mem, driver]) => ({
      vendor: 'nvidia' as const,
      name: name ?? 'NVIDIA GPU',
      memoryMb: Number.isFinite(Number(mem)) ? Number(mem) : null,
      ...(driver ? { driver } : {}),
    }));
}

/** Display adapters as the operating system lists them (not NVIDIA's own tool). */
async function adapters(p: Probe): Promise<GpuInfo[]> {
  const vendorOf = (name: string, id = ''): GpuInfo['vendor'] => {
    const s = `${name} ${id}`.toLowerCase();
    if (s.includes('nvidia') || s.includes('0x10de')) return 'nvidia';
    if (s.includes('amd') || s.includes('radeon') || s.includes('0x1002')) return 'amd';
    if (s.includes('intel') || s.includes('0x8086')) return 'intel';
    if (s.includes('apple')) return 'apple';
    return 'other';
  };
  if (p.platform === 'win32') {
    const out = await p.run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_VideoController | ForEach-Object { "$($_.Name)|$($_.AdapterRAM)" }',
    ]);
    return (out ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [name = '', ram = ''] = l.split('|');
        const bytes = Number(ram);
        // AdapterRAM is a 32-bit field: it reads 4 GB at most, so it is a floor, not the size.
        return { vendor: vendorOf(name), name, memoryMb: bytes > 0 ? Math.round(bytes / 1024 / 1024) : null };
      });
  }
  if (p.platform === 'linux') {
    const gpus: GpuInfo[] = [];
    for (const card of p.list('/sys/class/drm').filter((d) => /^card\d+$/.test(d))) {
      const vendor = (p.read(`/sys/class/drm/${card}/device/vendor`) ?? '').trim();
      if (!vendor) continue;
      const v = vendorOf('', vendor);
      const vram = Number((p.read(`/sys/class/drm/${card}/device/mem_info_vram_total`) ?? '').trim());
      gpus.push({ vendor: v, name: `${v === 'amd' ? 'AMD' : v === 'intel' ? 'Intel' : v === 'nvidia' ? 'NVIDIA' : 'GPU'} (${card})`, memoryMb: vram > 0 ? Math.round(vram / 1024 / 1024) : null });
    }
    return gpus;
  }
  if (p.platform === 'darwin') {
    const out = await p.run('system_profiler', ['SPDisplaysDataType']);
    const names = [...(out ?? '').matchAll(/Chipset Model:\s*(.+)/g)].map((m) => (m[1] ?? '').trim());
    return names.map((name) => ({ vendor: vendorOf(name), name, memoryMb: null }));
  }
  return [];
}

/** Whether a Vulkan loader is installed: the one thing the Vulkan build needs from the system. */
function hasVulkan(p: Probe): boolean {
  if (p.platform === 'win32') return p.exists('C:\\Windows\\System32\\vulkan-1.dll');
  if (p.platform === 'linux') {
    return ['/usr/lib/x86_64-linux-gnu', '/usr/lib/aarch64-linux-gnu', '/usr/lib64', '/usr/lib'].some((d) =>
      p.exists(posix.join(d, 'libvulkan.so.1')),
    );
  }
  return false;
}

/** ROCm's runtime and the GPU target it reports, e.g. gfx1151. Linux: /opt/rocm; Windows: the HIP SDK. */
async function rocmTarget(p: Probe): Promise<{ installed: boolean; target: string | null }> {
  if (p.platform === 'linux') {
    const tool = '/opt/rocm/bin/rocminfo';
    if (!p.exists(tool)) return { installed: false, target: null };
    const out = (await p.run(tool, [])) ?? '';
    return { installed: true, target: out.match(/\b(gfx[0-9a-f]{3,4})\b/)?.[1] ?? null };
  }
  if (p.platform === 'win32') {
    // The HIP SDK installs hipInfo.exe; its output names the gfx target.
    const roots = ['C:\\Program Files\\AMD\\ROCm'];
    for (const root of roots) {
      for (const version of p.list(root)) {
        const tool = win32.join(root, version, 'bin', 'hipInfo.exe');
        if (!p.exists(tool)) continue;
        const out = (await p.run(tool, [])) ?? '';
        return { installed: true, target: out.match(/\b(gfx[0-9a-f]{3,4})\b/)?.[1] ?? null };
      }
    }
  }
  return { installed: false, target: null };
}

/** "572.16" >= "551.61", compared part by part. */
export function driverAtLeast(have: string, need: string): boolean {
  const a = have.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const b = need.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

export async function detectHardware(p: Probe = systemProbe()): Promise<Hardware> {
  const { platform, arch } = p;
  const available = backendsFor(platform, arch);
  const nv = await nvidia(p);
  const listed = await adapters(p);
  const gpus: GpuInfo[] = [...nv, ...listed.filter((g) => g.vendor !== 'nvidia' || nv.length === 0)];
  const vulkan = hasVulkan(p);
  const amd = gpus.some((g) => g.vendor === 'amd');
  const rocm = amd ? await rocmTarget(p) : { installed: false, target: null };
  if (rocm.target) for (const g of gpus) if (g.vendor === 'amd' && !g.target) g.target = rocm.target;

  const can = (b: LlamaBackend): boolean => available.includes(b);
  const pick = (backend: LlamaBackend, reason: string): Hardware => ({
    platform,
    arch,
    ramMb: p.ramMb,
    gpus,
    vulkan,
    rocm: rocm.installed,
    backend,
    alternatives: available.filter((b) => b !== backend && usable(b)),
    reason,
  });
  // What else would run here, for a person who wants to switch.
  const usable = (b: LlamaBackend): boolean =>
    b === 'cpu' ||
    (b === 'vulkan' && vulkan) ||
    (b === 'rocm' && rocm.installed) ||
    (b === 'cuda' && nv.length > 0) ||
    (b === 'metal' && platform === 'darwin' && arch === 'arm64');

  if (platform === 'darwin' && arch === 'arm64' && can('metal')) {
    return pick('metal', `Apple Silicon: the Metal build, using this Mac's ${Math.round(p.ramMb / 1024)} GB of memory.`);
  }

  const first = nv[0];
  if (first && can('cuda')) {
    const need = findBuild(platform, arch, 'cuda')?.minDriver?.[platform as 'win32' | 'linux'];
    if (!need || (first.driver && driverAtLeast(first.driver, need))) {
      return pick('cuda', `NVIDIA ${first.name}${first.memoryMb ? ` with ${Math.round(first.memoryMb / 1024)} GB` : ''}: the CUDA build.`);
    }
    if (vulkan && can('vulkan')) {
      return pick('vulkan', `NVIDIA driver ${first.driver ?? 'unknown'} is older than CUDA needs (${need}): the Vulkan build.`);
    }
  }

  if (amd) {
    const target = rocm.target;
    if (rocm.installed && target && ROCM_GPU_TARGETS.includes(target) && can('rocm')) {
      return pick('rocm', `AMD ${target} with ROCm installed: the ROCm build.`);
    }
    if (vulkan && can('vulkan')) {
      return pick('vulkan', `AMD GPU${target ? ` (${target})` : ''}: the Vulkan build${rocm.installed ? '' : ' (ROCm is not installed)'}.`);
    }
  }

  // The Vulkan loader comes with the GPU driver (vulkan-1.dll, libvulkan.so.1): no loader, no Vulkan.
  if (gpus.length > 0 && vulkan && can('vulkan')) {
    return pick('vulkan', `${gpus[0]?.name ?? 'GPU'}: the Vulkan build.`);
  }

  return pick('cpu', gpus.length > 0 ? 'No GPU build fits this computer: the CPU build.' : 'No GPU found: the CPU build.');
}
