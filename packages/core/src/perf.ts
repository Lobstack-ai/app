/**
 * How fast the app is, measured on this computer and kept on this computer.
 *
 * Until this file nothing was measured: not how long the app takes to open,
 * not how much memory the background service holds, not what a turn costs. So
 * nothing could be tuned, and nobody could say whether a change made it worse.
 *
 * WHAT THIS IS
 *
 *   - Counters. Every database call, every request from the window and every
 *     run adds to a few numbers in memory. That is the always-on path, and it
 *     is two clock reads and three additions per call.
 *   - A snapshot of those numbers, which the daemon hands to its own window
 *     (`perf.snapshot`) and to `scripts/perf-baseline.mjs`.
 *
 * WHAT THIS IS NOT
 *
 *   - Telemetry. Nothing here is sent anywhere, and nothing in the snapshot is
 *     worth sending: it holds names of our own functions and methods, counts
 *     and durations. No message text, no prompt, no SQL, no file path, no id
 *     other than a run id, and that only so two numbers can be read together.
 *   - A profiler. It says WHERE the time went (which request, which store
 *     call, which part of starting up), which is what decides what to fix.
 *
 * No Node import: the window uses the types and the wording helpers, and the
 * store and the daemon share the one set of counters below.
 */

import type { RuntimeEvent } from './runtime.js';

/** Bumped when a field changes meaning, so an old baseline is not compared with a new run. */
export const PERF_SNAPSHOT_VERSION = 1;

/**
 * The moments of a launch, in the order they happen.
 *
 * Each is a time on the wall clock (milliseconds since 1970), because three
 * processes take part -- the desktop shell, the daemon and the window -- and a
 * wall clock is the only one they share.
 */
export const STARTUP_MARKS = [
  /** The desktop shell's `run()` began. Absent when no shell started the daemon. */
  'shell.launch',
  /** The shell was about to start the daemon process. */
  'shell.daemonSpawn',
  /** The daemon's process existed. */
  'daemon.processStart',
  /** The daemon's code was loaded and `main()` began. */
  'daemon.mainStart',
  /** The vault was open. */
  'daemon.vaultOpen',
  /** The engine had started (or failed to; the daemon carries on either way). */
  'daemon.engineStarted',
  /** Every workspace's database was open and migrated. */
  'daemon.workspacesOpen',
  /** The port was bound: a window can connect from here. */
  'daemon.listening',
  /** The first request from a window had its answer. */
  'daemon.firstRpc',
  /** The window had drawn something. */
  'ui.firstPaint',
  /** The window had its data and could be used. */
  'ui.interactive',
] as const;

export type StartupMark = (typeof STARTUP_MARKS)[number];

/** The marks a window may report. The daemon accepts no others from outside itself. */
export const UI_MARKS: readonly StartupMark[] = ['ui.firstPaint', 'ui.interactive'];

/**
 * How long after the daemon was listening a window's marks still count as the
 * launch. A window that connects later than this -- a browser tab opened on a
 * server that has been up for a week -- is not the app opening.
 */
export const LAUNCH_WINDOW_MS = 2 * 60 * 1000;

export interface PerfTiming {
  name: string;
  count: number;
  totalMs: number;
  maxMs: number;
}

/** One request method, with the database time spent while answering it. */
export interface PerfRpcTiming extends PerfTiming {
  dbCount: number;
  dbMs: number;
}

export interface PerfPhase {
  from: StartupMark;
  to: StartupMark;
  ms: number;
}

export type PerfRunStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface PerfRun {
  runId: string;
  status: PerfRunStatus;
  /** From the run being accepted to the first piece of the answer or of its reasoning. Null: nothing streamed. */
  firstTokenMs: number | null;
  /** From accepted to finished. Null while it is running. */
  totalMs: number | null;
  /** Model requests the run made. */
  modelCalls: number;
  /** Input tokens across those requests, as the engine reported them. */
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /** Tool calls the run made. */
  toolCalls: number;
  /** Tools of ours the model was offered. Every model request carries all of them. */
  toolsSent: number;
  /** Connectors (MCP servers) attached; each adds its own tools on top of `toolsSent`. */
  connectorsSent: number;
  /** Size of our tools' names, descriptions and schemas as sent. About four characters to a token. */
  toolSchemaChars: number;
  /** Size of the instructions (system prompt) the session was opened with. */
  systemPromptChars: number;
  /** The most memory the daemon held while this run was going. */
  peakRssBytes: number;
}

export interface PerfMemorySample {
  rssBytes: number;
  heapUsedBytes: number;
  heapTotalBytes: number;
  externalBytes: number;
}

export interface PerfMemory {
  /** The latest reading. */
  now: PerfMemorySample | null;
  /** The latest reading taken while no run was going. */
  idle: PerfMemorySample | null;
  /** The highest memory in use (RSS) since the daemon started. */
  peakRssBytes: number;
  /** The highest while a run was going. Zero before the first run. */
  peakRunRssBytes: number;
  samples: number;
}

export interface PerfSnapshot {
  version: number;
  /** ISO time the snapshot was made. */
  takenAt: string;
  /** Milliseconds the daemon has been up. */
  uptimeMs: number;
  startup: {
    /** Wall-clock milliseconds for each mark that has happened. */
    marks: Partial<Record<StartupMark, number>>;
    /** The gaps between consecutive marks, in order. */
    phases: PerfPhase[];
    /** Daemon process start to listening. Null until it is listening. */
    daemonReadyMs: number | null;
    /** First mark to `ui.interactive`: the whole launch as a person sees it. Null until a window reports. */
    launchMs: number | null;
  };
  rpc: {
    count: number;
    totalMs: number;
    /** By method, the most total time first. */
    methods: PerfRpcTiming[];
  };
  db: {
    /** Store calls made from outside the store (a call made by another call is not counted twice). */
    count: number;
    totalMs: number;
    /** By store call (`threads.listByChannel`), the most total time first. */
    busiest: PerfTiming[];
    /** By the longest single call. */
    slowest: PerfTiming[];
  };
  runs: {
    started: number;
    finished: number;
    /** The most recent runs, oldest first. */
    recent: PerfRun[];
  };
  memory: PerfMemory;
  /** Set by the daemon: what it is running on. Nothing that names the person or the machine. */
  process?: {
    daemonVersion: string;
    node: string;
    platform: string;
    cpus: number;
    packaged: boolean;
    engine: string;
  };
}

/** What a request adds its database time to while it is being answered. */
export interface PerfScope {
  dbCount: number;
  dbMs: number;
  /** False once the request is answered: work it started and left running is not its own. */
  open: boolean;
}

interface Stat {
  count: number;
  totalMs: number;
  maxMs: number;
}

interface RpcStat extends Stat {
  dbCount: number;
  dbMs: number;
}

interface RunState extends PerfRun {
  startedAt: number;
}

/** How many finished runs the snapshot keeps. Enough to see a pattern, small enough to never matter. */
const RUNS_KEPT = 50;
/** How many rows each table in the snapshot carries. */
const TOP = 15;

const clock = (): number => globalThis.performance?.now() ?? Date.now();
const round = (ms: number): number => Math.round(ms * 100) / 100;

function top(stats: Map<string, Stat>, by: (s: Stat) => number): PerfTiming[] {
  return [...stats]
    .filter(([, s]) => s.count > 0)
    .sort((a, b) => by(b[1]) - by(a[1]))
    .slice(0, TOP)
    .map(([name, s]) => ({ name, count: s.count, totalMs: round(s.totalMs), maxMs: round(s.maxMs) }));
}

export class PerfCounters {
  private marks = new Map<StartupMark, number>();
  private readonly dbStats = new Map<string, Stat>();
  private readonly rpcStats = new Map<string, RpcStat>();
  private dbCount = 0;
  private dbMs = 0;
  /** How many store calls are on the stack: only the outermost adds to the totals. */
  private dbDepth = 0;
  private rpcCount = 0;
  private rpcMs = 0;
  private readonly active = new Map<string, RunState>();
  private recent: RunState[] = [];
  private runsStarted = 0;
  private runsFinished = 0;
  private memory: PerfMemory = { now: null, idle: null, peakRssBytes: 0, peakRunRssBytes: 0, samples: 0 };
  private readonly bornAt = clock();

  /**
   * Which request, if any, the code now running is answering. Set once by the
   * daemon (it knows how to follow a request across `await`s); absent in tests
   * and in the window, where database time is still counted, just not per request.
   */
  scope: (() => PerfScope | undefined) | null = null;

  /* ---------------------------------------------------------------- */
  /* Startup                                                           */
  /* ---------------------------------------------------------------- */

  /**
   * Record a moment of the launch. The first time wins: a window reloaded an
   * hour later is not the launch, and must not rewrite it.
   */
  mark(name: StartupMark, atEpochMs: number = Date.now()): void {
    if (!Number.isFinite(atEpochMs) || atEpochMs <= 0) return;
    if (!this.marks.has(name)) this.marks.set(name, Math.round(atEpochMs));
  }

  /** When a mark happened, if it has. */
  markedAt(name: StartupMark): number | undefined {
    return this.marks.get(name);
  }

  /* ---------------------------------------------------------------- */
  /* The database                                                      */
  /* ---------------------------------------------------------------- */

  /**
   * Wrap one store call so its time is counted under `name`.
   *
   * The stat object is found once, here, not on each call. A store call that
   * makes other store calls (a transaction, a repo that reads another) counts
   * under its own name every time, and toward the totals only at the top, so
   * the total is time actually spent rather than the same time added twice.
   */
  // `this` is whatever the repo is; it is passed through untouched.
  wrapDb<A extends unknown[], R>(name: string, fn: (this: any, ...args: A) => R): (...args: A) => R {
    let stat = this.dbStats.get(name);
    if (!stat) {
      stat = { count: 0, totalMs: 0, maxMs: 0 };
      this.dbStats.set(name, stat);
    }
    const s = stat;
    const counters = this;
    return function timed(this: unknown, ...args: A): R {
      const started = clock();
      counters.dbDepth += 1;
      try {
        return fn.apply(this, args);
      } finally {
        const ms = clock() - started;
        counters.dbDepth -= 1;
        s.count += 1;
        s.totalMs += ms;
        if (ms > s.maxMs) s.maxMs = ms;
        if (counters.dbDepth === 0) {
          counters.dbCount += 1;
          counters.dbMs += ms;
          const scope = counters.scope?.();
          if (scope?.open) {
            scope.dbCount += 1;
            scope.dbMs += ms;
          }
        }
      }
    };
  }

  /* ---------------------------------------------------------------- */
  /* Requests                                                          */
  /* ---------------------------------------------------------------- */

  /** One request answered (or refused), with what it spent in the database. */
  rpc(method: string, ms: number, scope?: PerfScope): void {
    let stat = this.rpcStats.get(method);
    if (!stat) {
      stat = { count: 0, totalMs: 0, maxMs: 0, dbCount: 0, dbMs: 0 };
      this.rpcStats.set(method, stat);
    }
    stat.count += 1;
    stat.totalMs += ms;
    if (ms > stat.maxMs) stat.maxMs = ms;
    if (scope) {
      stat.dbCount += scope.dbCount;
      stat.dbMs += scope.dbMs;
    }
    this.rpcCount += 1;
    this.rpcMs += ms;
    this.mark('daemon.firstRpc');
  }

  /* ---------------------------------------------------------------- */
  /* Runs                                                              */
  /* ---------------------------------------------------------------- */

  runStarted(runId: string): void {
    this.runsStarted += 1;
    this.active.set(runId, {
      runId,
      status: 'running',
      startedAt: clock(),
      firstTokenMs: null,
      totalMs: null,
      modelCalls: 0,
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      toolCalls: 0,
      toolsSent: 0,
      connectorsSent: 0,
      toolSchemaChars: 0,
      systemPromptChars: 0,
      peakRssBytes: this.memory.now?.rssBytes ?? 0,
    });
  }

  /** What the model was offered for this run: counted once, when its session is in hand. */
  runOffered(runId: string, offered: PerfOffered): void {
    const run = this.active.get(runId);
    if (!run) return;
    run.toolsSent = offered.tools;
    run.connectorsSent = offered.connectors;
    run.toolSchemaChars = offered.toolSchemaChars;
    run.systemPromptChars = offered.systemPromptChars;
  }

  /** Every engine event for a run goes past here; only four kinds are looked at. */
  runEvent(runId: string, event: RuntimeEvent): void {
    const run = this.active.get(runId);
    if (!run) return;
    switch (event.type) {
      case 'text_delta':
      case 'thinking_delta':
        if (run.firstTokenMs === null) run.firstTokenMs = round(clock() - run.startedAt);
        break;
      case 'tool_start':
        run.toolCalls += 1;
        break;
      case 'usage':
        run.modelCalls += 1;
        run.tokensIn += event.usage.tokensIn;
        run.tokensOut += event.usage.tokensOut;
        run.tokensCached += event.usage.tokensCached;
        break;
      default:
        break;
    }
  }

  runFinished(runId: string, status: Exclude<PerfRunStatus, 'running'>): void {
    const run = this.active.get(runId);
    if (!run) return;
    this.active.delete(runId);
    run.status = status;
    run.totalMs = round(clock() - run.startedAt);
    this.runsFinished += 1;
    this.recent.push(run);
    if (this.recent.length > RUNS_KEPT) this.recent = this.recent.slice(-RUNS_KEPT);
  }

  get activeRuns(): number {
    return this.active.size;
  }

  /* ---------------------------------------------------------------- */
  /* Memory                                                            */
  /* ---------------------------------------------------------------- */

  /** A reading of the daemon's memory. The daemon takes them; this decides what each one means. */
  sampleMemory(sample: PerfMemorySample): void {
    const m = this.memory;
    m.now = sample;
    m.samples += 1;
    if (sample.rssBytes > m.peakRssBytes) m.peakRssBytes = sample.rssBytes;
    if (this.active.size === 0) {
      m.idle = sample;
      return;
    }
    if (sample.rssBytes > m.peakRunRssBytes) m.peakRunRssBytes = sample.rssBytes;
    for (const run of this.active.values()) {
      if (sample.rssBytes > run.peakRssBytes) run.peakRssBytes = sample.rssBytes;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Reading it                                                        */
  /* ---------------------------------------------------------------- */

  snapshot(): PerfSnapshot {
    const marks: Partial<Record<StartupMark, number>> = {};
    const phases: PerfPhase[] = [];
    let previous: StartupMark | null = null;
    for (const name of STARTUP_MARKS) {
      const at = this.marks.get(name);
      if (at === undefined) continue;
      marks[name] = at;
      if (previous !== null) {
        const ms = at - (marks[previous] as number);
        // A mark out of order (a window reconnecting to a daemon that was already up) is not a phase.
        if (ms >= 0) phases.push({ from: previous, to: name, ms });
      }
      previous = name;
    }
    const first = STARTUP_MARKS.map((n) => marks[n]).find((v): v is number => v !== undefined);
    const between = (from: StartupMark, to: StartupMark): number | null => {
      const a = marks[from];
      const b = marks[to];
      return a !== undefined && b !== undefined && b >= a ? b - a : null;
    };
    const interactive = marks['ui.interactive'];

    const strip = ({ startedAt: _startedAt, ...run }: RunState): PerfRun => run;
    return {
      version: PERF_SNAPSHOT_VERSION,
      takenAt: new Date().toISOString(),
      uptimeMs: Math.round(clock() - this.bornAt),
      startup: {
        marks,
        phases,
        daemonReadyMs: between('daemon.processStart', 'daemon.listening'),
        launchMs: first !== undefined && interactive !== undefined && interactive >= first ? interactive - first : null,
      },
      rpc: {
        count: this.rpcCount,
        totalMs: round(this.rpcMs),
        methods: [...this.rpcStats]
          .sort((a, b) => b[1].totalMs - a[1].totalMs)
          .slice(0, TOP * 2)
          .map(([name, s]) => ({
            name,
            count: s.count,
            totalMs: round(s.totalMs),
            maxMs: round(s.maxMs),
            dbCount: s.dbCount,
            dbMs: round(s.dbMs),
          })),
      },
      db: {
        count: this.dbCount,
        totalMs: round(this.dbMs),
        busiest: top(this.dbStats, (s) => s.totalMs),
        slowest: top(this.dbStats, (s) => s.maxMs),
      },
      runs: {
        started: this.runsStarted,
        finished: this.runsFinished,
        recent: [...this.recent, ...this.active.values()].map(strip),
      },
      memory: { ...this.memory },
    };
  }

  /**
   * Back to nothing, keeping the wrapped store calls pointed at live stats
   * (they hold the stat object, so the objects are zeroed, never replaced).
   * For tests, and for a baseline that wants a scenario's numbers alone.
   */
  reset(opts: { keepMarks?: boolean } = {}): void {
    if (!opts.keepMarks) this.marks = new Map();
    for (const s of this.dbStats.values()) {
      s.count = 0;
      s.totalMs = 0;
      s.maxMs = 0;
    }
    this.rpcStats.clear();
    this.dbCount = 0;
    this.dbMs = 0;
    this.rpcCount = 0;
    this.rpcMs = 0;
    this.active.clear();
    this.recent = [];
    this.runsStarted = 0;
    this.runsFinished = 0;
    this.memory = { now: null, idle: null, peakRssBytes: 0, peakRunRssBytes: 0, samples: 0 };
  }
}

export interface PerfOffered {
  tools: number;
  connectors: number;
  toolSchemaChars: number;
  systemPromptChars: number;
}

/**
 * The size of the tools as an engine sends them: each one's name, description
 * and argument schema. Counted in characters, not tokens, because the count is
 * exact and the conversion is not; four characters to a token is close enough
 * to see whether tools are a tenth of a request or most of it.
 */
export function toolSchemaChars(tools: ReadonlyArray<{ name: string; description: string; parameters: unknown }>): number {
  let chars = 0;
  for (const t of tools) {
    chars += t.name.length + t.description.length;
    try {
      chars += JSON.stringify(t.parameters ?? {}).length;
    } catch {
      /* a schema that cannot be written down adds nothing to the count */
    }
  }
  return chars;
}

/** The one set of counters a process keeps. The store, the daemon and its tests all use this. */
export const perf = new PerfCounters();

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

/** "1.8 seconds", "420 ms": a duration as a person would say it. */
export function perfDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  return s < 10 ? `${s.toFixed(1)} seconds` : `${Math.round(s)} seconds`;
}

/** "182 MB": memory as a person would say it. */
export function perfMemory(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb < 1024 ? `${Math.round(mb)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}

/**
 * The two lines Settings shows: how long the app took to open, and the memory
 * its background service is using. Null when there is not yet a number.
 */
export function perfSummary(snapshot: PerfSnapshot): { startup: string | null; startupHint: string | null; memory: string | null; memoryHint: string | null } {
  const { launchMs, daemonReadyMs } = snapshot.startup;
  const startup =
    launchMs !== null
      ? `Opened in ${perfDuration(launchMs)}`
      : daemonReadyMs !== null
        ? `The background service started in ${perfDuration(daemonReadyMs)}`
        : null;
  const startupHint =
    launchMs !== null && daemonReadyMs !== null
      ? `${perfDuration(daemonReadyMs)} of that was the background service starting.`
      : launchMs === null && daemonReadyMs !== null
        ? 'Measured from when it was started to when it could answer.'
        : null;
  const now = snapshot.memory.now;
  const memory = now ? `Using ${perfMemory(now.rssBytes)} of memory` : null;
  const peak = snapshot.memory.peakRssBytes;
  const memoryHint = now && peak > now.rssBytes ? `The most since it started was ${perfMemory(peak)}.` : now ? 'The background service, not counting the window.' : null;
  return { startup, startupHint, memory, memoryHint };
}
