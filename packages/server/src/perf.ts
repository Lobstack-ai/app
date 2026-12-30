import { AsyncLocalStorage } from 'node:async_hooks';
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import { perf, type PerfScope, type PerfSnapshot, type StartupMark } from '@harness/core';
import { log } from './logger.js';

/**
 * The daemon's half of measuring speed (core perf.ts holds the counters).
 *
 * Three things only this process can do: say which request a database call
 * belongs to, read its own memory, and know when it was started. Everything is
 * kept in memory and on this computer. The one thing written down is a single
 * line in the daemon's own log once a launch is complete, holding durations.
 */

/* ------------------------------------------------------------------ */
/* Which request is being answered                                     */
/* ------------------------------------------------------------------ */

const requests = new AsyncLocalStorage<PerfScope>();
perf.scope = () => requests.getStore();

/**
 * Answer one request with its time counted, and its database time with it.
 *
 * The scope follows the handler across its `await`s, and is closed the moment
 * the answer is ready: a run the request started carries on long after, and
 * its database time is the run's, not `message.send`'s.
 */
export async function timedRequest<T>(method: string, answer: () => Promise<T> | T): Promise<T> {
  const scope: PerfScope = { dbCount: 0, dbMs: 0, open: true };
  const started = performance.now();
  try {
    return await requests.run(scope, answer);
  } finally {
    scope.open = false;
    perf.rpc(method, performance.now() - started, scope);
    launchLine();
  }
}

/* ------------------------------------------------------------------ */
/* Starting up                                                         */
/* ------------------------------------------------------------------ */

/** A wall-clock time the desktop shell passed down, or null when it is not one. */
function epochFrom(raw: string | undefined): number | null {
  if (!raw || !/^\d{12,14}$/.test(raw.trim())) return null;
  const at = Number(raw.trim());
  // Within a day of now: anything else is a stale variable, not this launch.
  return Math.abs(Date.now() - at) < 24 * 60 * 60 * 1000 ? at : null;
}

/**
 * The marks known before `main()` runs a line: when the shell opened and when
 * it started us (it says, in two environment variables that are times and
 * nothing else), and when this process began (Node knows).
 */
export function markProcessStart(env: NodeJS.ProcessEnv = process.env): void {
  const launch = epochFrom(env.HARNESS_SHELL_STARTED_MS);
  const spawn = epochFrom(env.HARNESS_SHELL_SPAWN_MS);
  if (launch !== null) perf.mark('shell.launch', launch);
  if (spawn !== null) perf.mark('shell.daemonSpawn', spawn);
  perf.mark('daemon.processStart', performance.timeOrigin);
}

/** One moment of the daemon's own start. */
export function markStartup(name: StartupMark): void {
  perf.mark(name);
}

let launchLogged: 'none' | 'daemon' | 'window' = 'none';

/**
 * The launch, written to the daemon's log: once when the first request is
 * answered, and once more when a window says it could be used. Durations and
 * nothing else, so a log somebody sends shows where a slow start went.
 */
function launchLine(): void {
  if (launchLogged === 'window') return;
  // One map lookup per request until a window has reported; the snapshot is only made for the two lines.
  const fromWindow = perf.markedAt('ui.interactive') !== undefined;
  if (launchLogged === 'daemon' && !fromWindow) return;
  launchLogged = fromWindow ? 'window' : 'daemon';
  const { startup } = perf.snapshot();
  const fields: Record<string, unknown> = { daemonReadyMs: startup.daemonReadyMs, launchMs: startup.launchMs };
  for (const phase of startup.phases) fields[`${phase.from}→${phase.to}`] = phase.ms;
  log().info('perf', fromWindow ? 'launch, to a usable window' : 'launch, to the first answer', fields);
}

/* ------------------------------------------------------------------ */
/* Memory                                                              */
/* ------------------------------------------------------------------ */

/** Read this process's memory into the counters. A few microseconds. */
export function sampleMemory(): void {
  const m = process.memoryUsage();
  perf.sampleMemory({
    rssBytes: m.rss,
    heapUsedBytes: m.heapUsed,
    heapTotalBytes: m.heapTotal,
    externalBytes: m.external,
  });
}

/** How often memory is read while nothing asks for it. */
const SAMPLE_EVERY_MS = 2000;
let sampler: ReturnType<typeof setInterval> | null = null;

/**
 * Read memory every two seconds for as long as the daemon runs. The timer
 * never keeps the process alive, and a reading is also taken whenever a run
 * starts or ends (orchestrator.ts), so a short run still has a peak.
 */
export function startMemorySampler(everyMs = SAMPLE_EVERY_MS): () => void {
  if (sampler) clearInterval(sampler);
  sampleMemory();
  sampler = setInterval(sampleMemory, everyMs);
  sampler.unref();
  return () => {
    if (sampler) clearInterval(sampler);
    sampler = null;
  };
}

/* ------------------------------------------------------------------ */
/* The snapshot                                                        */
/* ------------------------------------------------------------------ */

export function perfSnapshot(about: { daemonVersion: string; engine: string }): PerfSnapshot {
  sampleMemory();
  return {
    ...perf.snapshot(),
    process: {
      daemonVersion: about.daemonVersion,
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
      cpus: cpus().length,
      packaged: process.env.HARNESS_PACKAGED === '1',
      engine: about.engine,
    },
  };
}

/** For tests: forget that a launch was logged. */
export function resetPerfForTests(): void {
  launchLogged = 'none';
  perf.reset();
}
