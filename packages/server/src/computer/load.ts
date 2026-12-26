/**
 * Work › Apps and Processes, Performance and Storage: what is running on this
 * computer, what it uses and where the space went. Read only, except `end`,
 * which closes one program and never the computer's own or LobstackOS itself.
 *
 * Totals come from Node. Each program's share comes from what every system
 * already keeps: /proc on Linux, the performance classes on Windows, `ps` on a
 * Mac. Rates need two looks, so the last one is remembered between asks.
 */
import { readdir, readFile, stat, statfs } from 'node:fs/promises';
import { cpus, freemem, homedir, networkInterfaces, totalmem, uptime } from 'node:os';
import { join } from 'node:path';
import type { MachineLoad, MachineProgram, MachineStorage } from '@harness/core';
import { CantDo, quietly, run as realRun, type Run } from './run.js';

/** One process as its system tells it. `cpu` is a share of the whole computer, 0 to 100. */
export interface Proc {
  pid: number;
  parent: number;
  name: string;
  cpu: number;
  memory: number;
  gpu: number | null;
  disk: number | null;
  /** Runs as the system, not as the person. */
  system: boolean;
}
export interface Seen {
  procs: Proc[];
  gpu: MachineLoad['gpu'];
  disk: { read: number; write: number } | null;
  net: MachineLoad['net'];
}

const MODEL = /^(llama-server|llama-cli|ollama|ollama_llama_server|ollama runner|lm studio|mlx_lm|vllm|koboldcpp)/i;
const OURS = /^(lobstack|lobstackos|harness-daemon|agent-harness)/i;
/** Windows' and macOS' own, which run as the person but are not theirs to end. */
const OWN_SYSTEM = /^(system|registry|idle|memory compression|secure system|csrss|wininit|winlogon|services|lsass|smss|svchost|dwm|explorer|sihost|fontdrvhost|ctfmon|taskhostw|runtimebroker|kernel_task|launchd|windowserver|loginwindow|finder|dock|systemuiserver|systemd|dbus-daemon|xorg|gnome-shell|kwin_wayland|plasmashell|init)$/i;

const tidyName = (n: string): string => n.replace(/\.(exe|app)$/i, '').replace(/#\d+$/, '').trim();

/** Processes of one name are one program, the way a person counts them. Our own tree is LobstackOS, whatever its parts are called. */
export function programs(procs: readonly Proc[], ours: number = process.pid, max = 40): MachineProgram[] {
  const parent = new Map(procs.map((q) => [q.pid, q.parent]));
  const mine = (pid: number): boolean => {
    for (let at: number | undefined = pid, i = 0; at && i < 24; at = parent.get(at), i += 1) if (at === ours) return true;
    return false;
  };
  const by = new Map<string, MachineProgram>();
  for (const q of procs) {
    const name = tidyName(q.name);
    if (!name || q.pid <= 0) continue;
    const kind: MachineProgram['kind'] = MODEL.test(name) ? 'model' : OURS.test(name) || mine(q.pid) ? 'lobstack' : q.system || OWN_SYSTEM.test(name) ? 'system' : 'app';
    const key = kind === 'lobstack' ? 'Lobstack Core' : name;
    const had = by.get(key);
    if (!had) by.set(key, { name: key, pids: [q.pid], kind, cpu: q.cpu, memory: q.memory, gpu: q.gpu, disk: q.disk });
    else {
      had.pids.push(q.pid);
      had.cpu += q.cpu;
      had.memory += q.memory;
      if (q.gpu !== null) had.gpu = (had.gpu ?? 0) + q.gpu;
      if (q.disk !== null) had.disk = (had.disk ?? 0) + q.disk;
    }
  }
  const all = [...by.values()];
  const keep = new Set([...[...all].sort((a, b) => b.cpu - a.cpu).slice(0, max / 2), ...[...all].sort((a, b) => b.memory - a.memory).slice(0, max / 2), ...all.filter((x) => x.kind === 'lobstack' || x.kind === 'model')]);
  return all.filter((x) => keep.has(x));
}

/* ---- Linux ---- */

/** /proc/<pid>/stat. The name is in brackets and may hold anything, brackets too. */
export function procStat(text: string): { name: string; parent: number; ticks: number; pages: number } | null {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const f = text.slice(close + 2).split(' ');
  return { name: text.slice(open + 1, close), parent: Number(f[1]), ticks: Number(f[11]) + Number(f[12]), pages: Number(f[21]) };
}

/** /proc/net/dev, without the loopback. */
export function netDev(text: string): { up: number; down: number; name: string | null } {
  let up = 0;
  let down = 0;
  let best = -1;
  let name: string | null = null;
  for (const line of text.split('\n').slice(2)) {
    const [dev, rest] = line.split(':');
    if (!rest || dev!.trim() === 'lo' || /^(veth|docker|br-|virbr|tun|tap)/.test(dev!.trim())) continue;
    const n = rest.trim().split(/\s+/).map(Number);
    down += n[0] ?? 0;
    up += n[8] ?? 0;
    if ((n[0] ?? 0) + (n[8] ?? 0) > best) {
      best = (n[0] ?? 0) + (n[8] ?? 0);
      name = dev!.trim();
    }
  }
  return { up, down, name };
}
/** /proc/diskstats: whole disks only, in bytes. */
export function diskStats(text: string): { read: number; write: number } {
  let read = 0;
  let write = 0;
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (!/^(sd[a-z]+|nvme\d+n\d+|vd[a-z]+|mmcblk\d+)$/.test(f[2] ?? '')) continue;
    read += Number(f[5]) * 512;
    write += Number(f[9]) * 512;
  }
  return { read, write };
}

type Before = { at: number; ticks: Map<number, number>; io: Map<number, number>; disk: { read: number; write: number }; net: { up: number; down: number } };
const HZ = 100;
const PAGE = 4096;

function linuxSeen(): () => Promise<Seen> {
  let was: Before | null = null;
  const text = (path: string): Promise<string | null> => quietly(readFile(path, 'utf8'));
  const look = async (): Promise<{ seen: Seen; now: Before }> => {
    const at = Date.now();
    const pids = (await readdir('/proc')).filter((n) => /^\d+$/.test(n)).map(Number);
    const secs = was ? Math.max(0.2, (at - was.at) / 1000) : 1;
    const threads = cpus().length || 1;
    const now: Before = { at, ticks: new Map(), io: new Map(), disk: diskStats((await text('/proc/diskstats')) ?? ''), net: { up: 0, down: 0 } };
    const net = netDev((await text('/proc/net/dev')) ?? '');
    now.net = net;
    const procs: Proc[] = [];
    await Promise.all(
      pids.map(async (pid) => {
        const s = procStat((await text(`/proc/${pid}/stat`)) ?? '');
        if (!s || !s.pages) return;
        const io = /^read_bytes: (\d+)\nwrite_bytes: (\d+)/m.exec((await text(`/proc/${pid}/io`)) ?? '');
        const bytes = io ? Number(io[1]) + Number(io[2]) : null;
        now.ticks.set(pid, s.ticks);
        if (bytes !== null) now.io.set(pid, bytes);
        const uid = (await quietly(stat(`/proc/${pid}`)))?.uid ?? 0;
        const spent = was?.ticks.has(pid) ? Math.max(0, s.ticks - was.ticks.get(pid)!) : 0;
        procs.push({
          pid,
          parent: s.parent,
          name: s.name,
          cpu: (spent / HZ / secs / threads) * 100,
          memory: s.pages * PAGE,
          gpu: null,
          disk: bytes === null ? null : was?.io.has(pid) ? Math.max(0, bytes - was.io.get(pid)!) / secs : 0,
          system: uid < 1000 && uid !== process.getuid?.(),
        });
      }),
    );
    const rate = (a: number, b: number | undefined): number => (b === undefined ? 0 : Math.max(0, a - b) / secs);
    return {
      now,
      seen: { procs, gpu: null, disk: { read: rate(now.disk.read, was?.disk.read), write: rate(now.disk.write, was?.disk.write) }, net: { up: rate(net.up, was?.net.up), down: rate(net.down, was?.net.down), name: net.name } },
    };
  };
  return async () => {
    if (!was) {
      was = (await look()).now;
      await new Promise((r) => setTimeout(r, 350));
    }
    const { seen, now } = await look();
    was = now;
    return seen;
  };
}

/* ---- Mac ---- */

/** `ps -axo pid=,ppid=,uid=,pcpu=,rss=,comm=` */
export function macProcs(text: string, threads: number): Proc[] {
  return text.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/.exec(line);
    if (!m) return [];
    const path = m[6]!.trim();
    /* "…/Google Chrome.app/…/Google Chrome Helper (Renderer)" is Google Chrome. */
    const name = /\/([^/]+)\.app\//.exec(path)?.[1] ?? path.split('/').pop()!;
    return [{ pid: Number(m[1]), parent: Number(m[2]), name, cpu: Number(m[4]) / threads, memory: Number(m[5]) * 1024, gpu: null, disk: null, system: Number(m[3]) < 500 }];
  });
}
/** `netstat -ibn`: bytes in and out, once for each port. */
export function macNet(text: string): { up: number; down: number; name: string | null } {
  let up = 0;
  let down = 0;
  let name: string | null = null;
  let best = -1;
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (!/^en\d+$/.test(f[0] ?? '') || !/^<Link/.test(f[2] ?? '')) continue;
    const n = f.length >= 11 ? f.slice(-7) : f.slice(-6);
    const i = Number(n[2]);
    const o = Number(n[5]);
    if (!Number.isFinite(i) || !Number.isFinite(o)) continue;
    down += i;
    up += o;
    if (i + o > best) {
      best = i + o;
      name = f[0]!;
    }
  }
  return { up, down, name };
}
function macSeen(run: Run): () => Promise<Seen> {
  let was: { at: number; up: number; down: number } | null = null;
  return async () => {
    const [ps, net] = await Promise.all([run('ps', ['-axo', 'pid=,ppid=,uid=,pcpu=,rss=,comm=']), quietly(run('netstat', ['-ibn']))]);
    const n = net === null ? null : macNet(net);
    const at = Date.now();
    const secs = was ? Math.max(0.2, (at - was.at) / 1000) : 1;
    const rate = n ? { up: was ? Math.max(0, n.up - was.up) / secs : 0, down: was ? Math.max(0, n.down - was.down) / secs : 0, name: n.name } : null;
    if (n) was = { at, up: n.up, down: n.down };
    return { procs: macProcs(ps, cpus().length || 1), gpu: null, disk: null, net: rate };
  };
}

/* ---- Windows ---- */

const WIN = `$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$g = @{}
Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | ForEach-Object { if ($_.Name -match '^pid_(\\d+)_' -and $_.UtilizationPercentage -gt 0) { $g[$matches[1]] = [double]$g[$matches[1]] + $_.UtilizationPercentage } }
$own = @{}; $me = (Get-Process -Id $PID).SessionId
Get-Process | ForEach-Object { $own["$($_.Id)"] = $_.SessionId }
$p = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.IDProcess -gt 0 -and $_.Name -ne '_Total' } | ForEach-Object { @{ i = $_.IDProcess; p = $_.CreatingProcessID; n = $_.Name; c = $_.PercentProcessorTime; m = $_.WorkingSetPrivate; d = $_.IODataBytesPersec; g = $g["$($_.IDProcess)"]; s = ($own["$($_.IDProcess)"] -ne $me) } })
$d = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"
$n = @(Get-CimInstance Win32_PerfFormattedData_Tcpip_NetworkInterface) | Sort-Object BytesTotalPersec -Descending
$v = Get-CimInstance Win32_VideoController | Sort-Object AdapterRAM -Descending | Select-Object -First 1
@{ p = $p; d = @{ r = $d.DiskReadBytesPersec; w = $d.DiskWriteBytesPersec }; n = @{ u = ($n | Measure-Object BytesSentPersec -Sum).Sum; d = ($n | Measure-Object BytesReceivedPersec -Sum).Sum; n = $n[0].Name }; v = $v.Name } | ConvertTo-Json -Compress -Depth 4
`;
type WinSays = { p?: { i: number; p: number; n: string; c: number; m: number; d: number; g?: number | null; s?: boolean }[]; d?: { r?: number; w?: number }; n?: { u?: number; d?: number; n?: string }; v?: string | null };
/** One look, already in rates: Windows keeps them itself. Its processor share is out of 100 for each thread. */
export function windowsSeen(json: string, threads: number): Seen {
  const o = JSON.parse(json.trim().split(/\r?\n/).pop() || '{}') as WinSays;
  const procs = (o.p ?? []).map((q) => ({ pid: q.i, parent: q.p, name: q.n, cpu: Number(q.c) / threads, memory: Number(q.m), gpu: o.v ? Math.min(100, Number(q.g ?? 0)) : null, disk: Number(q.d), system: q.s === true }));
  return {
    procs,
    gpu: o.v ? { percent: Math.min(100, procs.reduce((n, q) => n + (q.gpu ?? 0), 0)), name: o.v } : null,
    disk: o.d ? { read: Number(o.d.r ?? 0), write: Number(o.d.w ?? 0) } : null,
    net: o.n ? { up: Number(o.n.u ?? 0), down: Number(o.n.d ?? 0), name: o.n.n ?? null } : null,
  };
}

/* ---- all of them ---- */

const PLACES = { models: 'models', home: 'home', agents: 'agents', trash: 'trash', system: 'system' } as const;

export class MachineWatch {
  private readonly look: () => Promise<Seen>;
  private last: { idle: number; all: number } | null = null;
  private asking: Promise<MachineLoad> | null = null;
  private sizes = new Map<string, { bytes: number; at: number; busy: boolean }>();
  private programs: MachineProgram[] = [];

  constructor(
    /** Where Lobstack keeps its things: models, agents' own folders, Trash. */
    private readonly places: { models: string; agents: string; trash: string; home?: string },
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly run: Run = realRun,
  ) {
    const encoded = Buffer.from(WIN, 'utf16le').toString('base64');
    this.look =
      platform === 'win32'
        ? async () => windowsSeen(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded]), cpus().length || 1)
        : platform === 'darwin'
          ? macSeen(run)
          : linuxSeen();
  }

  /** Two windows asking at once get one look. */
  load(): Promise<MachineLoad> {
    this.asking ??= this.read().finally(() => (this.asking = null));
    return this.asking;
  }

  private busy(): number {
    let idle = 0;
    let all = 0;
    for (const c of cpus()) {
      idle += c.times.idle;
      all += c.times.idle + c.times.user + c.times.sys + c.times.nice + c.times.irq;
    }
    const was = this.last;
    this.last = { idle, all };
    if (!was || all === was.all) return 0;
    return Math.max(0, Math.min(100, (1 - (idle - was.idle) / (all - was.all)) * 100));
  }

  private async read(): Promise<MachineLoad> {
    if (!this.last) this.busy();
    const seen = await this.look();
    const chips = cpus();
    const space = await quietly(statfs(this.platform === 'win32' ? homedir().slice(0, 3) : homedir()));
    this.programs = programs(seen.procs);
    return {
      cpu: { percent: this.busy(), model: (chips[0]?.model ?? 'Processor').replace(/\((R|TM)\)/gi, '').replace(/\s+/g, ' ').trim(), threads: chips.length, ghz: chips[0]?.speed ? chips[0].speed / 1000 : null },
      memory: { used: totalmem() - freemem(), total: totalmem() },
      gpu: seen.gpu,
      disk: seen.disk && space ? { ...seen.disk, free: Number(space.bavail) * Number(space.bsize), total: Number(space.blocks) * Number(space.bsize) } : null,
      net: seen.net ? { ...seen.net, name: seen.net.name ?? Object.keys(networkInterfaces())[0] ?? null } : null,
      upFor: Math.round(uptime()),
      programs: this.programs,
    };
  }

  /** Close one program, asked for by its name, as it was last shown. */
  async end(name: string): Promise<void> {
    const found = this.programs.find((x) => x.name === name);
    if (!found) throw new CantDo('That isn’t running any more');
    if (found.kind === 'system' || found.kind === 'lobstack') throw new CantDo('The computer needs that one');
    if (this.platform === 'win32') await this.run('taskkill.exe', ['/T', '/F', ...found.pids.flatMap((id) => ['/PID', String(id)])]).catch(() => undefined);
    else
      for (const id of found.pids) {
        try {
          process.kill(id, 'SIGTERM');
        } catch {
          /* Already gone. */
        }
      }
  }

  /** Sizes are added up in the background and kept ten minutes: a big home folder takes a while. */
  async storage(): Promise<MachineStorage> {
    const home = this.places.home ?? homedir();
    const space = await quietly(statfs(home));
    const total = space ? Number(space.blocks) * Number(space.bsize) : 0;
    const free = space ? Number(space.bavail) * Number(space.bsize) : 0;
    const paths: Array<['models' | 'home' | 'agents' | 'trash', string]> = [
      [PLACES.models, this.places.models],
      [PLACES.home, home],
      [PLACES.agents, this.places.agents],
      [PLACES.trash, this.places.trash],
    ];
    const rows = paths.map(([kind, path]) => ({ kind, path, ...this.size(path, kind === 'home' ? [this.places.models, this.places.agents, this.places.trash] : []) }));
    const known = rows.reduce((n, r) => n + r.bytes, 0);
    const counting = rows.some((r) => r.busy);
    return { free, total, counting, places: [...rows.map(({ kind, bytes, path }) => ({ kind, bytes, path })), { kind: PLACES.system, bytes: Math.max(0, total - free - known), path: null }] };
  }

  private size(path: string, without: string[]): { bytes: number; busy: boolean } {
    const had = this.sizes.get(path);
    if (had && (had.busy || Date.now() - had.at < 600_000)) return had;
    const now = { bytes: had?.bytes ?? 0, at: Date.now(), busy: true };
    this.sizes.set(path, now);
    void folderSize(path, without, (sofar) => {
      if (sofar > now.bytes) now.bytes = sofar;
    }).then((bytes) => Object.assign(now, { bytes, at: Date.now(), busy: false }));
    return now;
  }
}

/** Everything in a folder, one level at a time, links not followed. Folders that won't open count as nothing. */
export async function folderSize(root: string, without: readonly string[] = [], onSoFar: (bytes: number) => void = () => undefined): Promise<number> {
  let bytes = 0;
  let todo = [root];
  while (todo.length > 0) {
    const batch = todo.splice(0, 24);
    const more = await Promise.all(
      batch.map(async (dir) => {
        const list = (await quietly(readdir(dir, { withFileTypes: true }))) ?? [];
        const inside: string[] = [];
        await Promise.all(
          list.map(async (e) => {
            const at = join(dir, e.name);
            if (e.isDirectory()) {
              if (!without.includes(at)) inside.push(at);
            } else if (e.isFile()) bytes += (await quietly(stat(at)))?.size ?? 0;
          }),
        );
        return inside;
      }),
    );
    todo = [...more.flat(), ...todo];
    onSoFar(bytes);
  }
  return bytes;
}
