#!/usr/bin/env node
/**
 * Measure how fast the app is, on this machine, and write the numbers down.
 *
 * It starts the app's real daemon with no window, on the mock engine, in a
 * throwaway data folder, and runs one fixed scenario:
 *
 *   1. first launch, several times   a new data folder each time: the database
 *                                    is created and every migration runs
 *   2. later launch, several times   the same data folder again: what opening
 *                                    the app costs every day after the first
 *   3. connect and ask for the first screen (system.bootstrap)
 *   4. make and open a workspace, make an agent, open a conversation
 *   5. N turns, a mix of plain answers, reads, searches and a write that
 *      needs an approval (the script approves it)
 *   6. the requests a window makes while it is open: list the conversations,
 *      open one, the home page, spend, approvals
 *
 * The daemon measures itself (packages/core/src/perf.ts) and this script asks
 * it for the numbers (`perf.snapshot`), adds what only an outside stopwatch can
 * see (process spawn to the port answering), and writes:
 *
 *   perf/out/baseline.json   every number, and the daemon's full snapshot
 *   perf/out/baseline.md     the same numbers as a table
 *
 * No network, no GPU, no browser: it runs in a container and in CI. Nothing
 * is sent anywhere, and the data folder is deleted afterwards.
 *
 *   node scripts/perf-baseline.mjs                  # the bundled daemon (what ships)
 *   node scripts/perf-baseline.mjs --daemon=source  # from source through tsx (slower to start)
 *   node scripts/perf-baseline.mjs --turns=40 --launches=7
 *   node scripts/perf-baseline.mjs --write-budgets  # also record perf/budgets.json from this run
 *
 * What it cannot see: the desktop shell and the window. Those two report
 * their own moments to the daemon when the real app runs, and Settings ›
 * Updates shows the result. See docs/performance.md.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { cpus, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { bundle, DAEMON_EXTERNALS } from './bundle-entry.mjs';
import { budgetsFromRun, metricsFrom, metricsMarkdown, metricsTable, PERF_RUN_VERSION, round } from './perf-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const MODE = flag('daemon', 'bundle');
const TURNS = Math.max(1, Number(flag('turns', '20')));
const LAUNCHES = Math.max(1, Number(flag('launches', '5')));
const PORT = Number(flag('port', '8797'));
const OUT = resolve(ROOT, flag('out', 'perf/out'));
const WRITE_BUDGETS = argv.includes('--write-budgets');
const QUIET = argv.includes('--quiet');

if (MODE !== 'bundle' && MODE !== 'source') {
  console.error(`--daemon is "bundle" or "source", not "${MODE}".`);
  process.exit(2);
}

const say = (...a) => {
  if (!QUIET) console.log(...a);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* The daemon                                                          */
/* ------------------------------------------------------------------ */

/**
 * Where an external module the bundle left on disk lives. The bundle goes in
 * a temporary folder, so each one is linked beside it the way
 * package-daemon.mjs copies them beside the shipped daemon.
 */
const EXTERNAL_HOMES = {
  'better-sqlite3': 'packages/store',
  'playwright-core': 'packages/browser',
  '@lydell/node-pty': 'packages/server',
};

async function buildBundle(dir) {
  const file = join(dir, 'daemon.mjs');
  const bytes = await bundle(join(ROOT, 'packages/server/src/main.ts'), file, { external: DAEMON_EXTERNALS });
  for (const [name, home] of Object.entries(EXTERNAL_HOMES)) {
    // Asked of the package that depends on it, so it is found however the install laid things out.
    let from;
    try {
      from = dirname(createRequire(join(ROOT, home, 'package.json')).resolve(`${name}/package.json`));
    } catch {
      continue;
    }
    const to = join(dir, 'node_modules', name);
    mkdirSync(dirname(to), { recursive: true });
    symlinkSync(from, to, 'junction');
  }
  // Read at boot from beside the daemon, as in an installed app.
  writeFileSync(join(dir, 'product.config.json'), readFileSync(join(ROOT, 'product.config.json')));
  return { file, bytes };
}

function portOpen(port) {
  return new Promise((done) => {
    const socket = connect({ host: '127.0.0.1', port });
    const finish = (ok) => {
      socket.destroy();
      done(ok);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(250, () => finish(false));
  });
}

async function waitUntil(test, ms, every = 5) {
  const deadline = performance.now() + ms;
  while (performance.now() < deadline) {
    if (await test()) return true;
    await sleep(every);
  }
  return false;
}

/** Start the daemon and time, from outside, how long until it answers /healthz. */
async function launch(daemon, dataDir) {
  if (await portOpen(PORT)) throw new Error(`Port ${PORT} is already in use. Pass --port=<another>.`);
  const env = { ...process.env, HARNESS_DATA_DIR: dataDir, HARNESS_PRODUCT_CONFIG: join(ROOT, 'product.config.json') };
  // Nothing inherited may point this daemon at a real install, a real key or a shell.
  for (const key of Object.keys(env)) {
    if (/^(HARNESS_(TOKEN|VAULT_KEY|SECRETS|DEV|DB|ENGINE|SHELL_.*|PACKAGED|NOTIFY.*|PUBLIC_URL)|LOBSTACK_.*)$/.test(key)) delete env[key];
  }
  const args = [`--data-dir=${dataDir}`, '--engine=mock', `--port=${PORT}`];
  const [command, commandArgs, cwd] =
    daemon.mode === 'bundle'
      ? [process.execPath, [daemon.file, ...args], dirname(daemon.file)]
      : [process.execPath, [daemon.tsx, 'src/main.ts', ...args], join(ROOT, 'packages/server')];

  const started = performance.now();
  const child = spawn(command, commandArgs, { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + String(chunk)).slice(-4000);
  });
  let exited = null;
  child.once('exit', (code, signal) => {
    exited = { code, signal };
  });

  const up = await waitUntil(async () => {
    if (exited) return true;
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/healthz`, { signal: AbortSignal.timeout(500) });
      return res.ok;
    } catch {
      return false;
    }
  }, 60_000);
  const outsideMs = performance.now() - started;
  if (!up || exited) {
    if (!exited) child.kill('SIGKILL');
    throw new Error(`The daemon did not start${exited ? ` (exit ${exited.code ?? exited.signal})` : ' within 60 seconds'}.\n${stderr}`);
  }

  const stop = async () => {
    if (exited) return;
    child.kill('SIGTERM');
    if (!(await waitUntil(() => exited !== null, 10_000, 20))) child.kill('SIGKILL');
    await waitUntil(async () => !(await portOpen(PORT)), 5_000, 20);
  };
  return { child, outsideMs, stop, token: readFileSync(join(dataDir, 'token'), 'utf8').trim() };
}

/* ------------------------------------------------------------------ */
/* The socket, the way the window uses it                              */
/* ------------------------------------------------------------------ */

const WebSocket = createRequire(join(ROOT, 'packages/server/package.json'))('ws');

function openSocket(token) {
  return new Promise((resolveOpen, reject) => {
    // The token in the subprotocol, as the app sends it, and no Origin: this is not a browser.
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, ['lobstack.v1', `auth.${token}`]);
    const pending = new Map();
    const listeners = new Set();
    let next = 0;
    ws.on('message', (data) => {
      const frame = JSON.parse(String(data));
      if (frame.t === 'res') {
        const waiter = pending.get(frame.id);
        pending.delete(frame.id);
        if (!waiter) return;
        if (frame.ok) waiter.resolve(frame.result);
        else waiter.reject(new Error(`${waiter.method}: ${frame.error?.message ?? 'failed'}`));
      } else if (frame.t === 'evt') {
        for (const listener of listeners) listener(frame.event, frame.data);
      }
    });
    ws.once('error', reject);
    ws.once('open', () =>
      resolveOpen({
        call(method, params = {}) {
          return new Promise((res, rej) => {
            const id = String((next += 1));
            const timer = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`${method}: no answer in 30 seconds`));
            }, 30_000);
            pending.set(id, {
              method,
              resolve: (v) => {
                clearTimeout(timer);
                res(v);
              },
              reject: (e) => {
                clearTimeout(timer);
                rej(e);
              },
            });
            ws.send(JSON.stringify({ t: 'req', id, method, params }));
          });
        },
        on(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        close() {
          ws.close();
        },
      }),
    );
  });
}

/** One launch, measured: the outside stopwatch, and the daemon's own marks. */
async function measuredLaunch(daemon, dataDir) {
  const run = await launch(daemon, dataDir);
  try {
    const socket = await openSocket(run.token);
    await socket.call('system.bootstrap', {});
    const snapshot = await socket.call('perf.snapshot', {});
    socket.close();
    return { outsideMs: round(run.outsideMs), marks: snapshot.startup.marks, phases: snapshot.startup.phases };
  } finally {
    await run.stop();
  }
}

/* ------------------------------------------------------------------ */
/* The scenario                                                        */
/* ------------------------------------------------------------------ */

/**
 * What each turn asks. The mock engine picks what to do from the words: a
 * plain answer, a read, a search, a directory listing, and a write that stops
 * for an approval.
 */
const PROMPTS = [
  'Say hello and tell me what you can help with.',
  'Please read the project notes and summarise them.',
  'Please search the workspace for the release date.',
  'Please list what is in this folder.',
  'Please write the summary to notes.md.',
];

async function scenario(daemon, dataDir) {
  const run = await launch(daemon, dataDir);
  try {
    const connectStarted = performance.now();
    const socket = await openSocket(run.token);
    await socket.call('system.bootstrap', {});
    const firstRpcMs = performance.now() - connectStarted;

    // Memory at rest: let the sampler take a reading with nothing going on.
    await sleep(2500);
    const idle = await socket.call('perf.snapshot', {});

    /* Open a workspace, as the switcher does: create it, which makes it the one on screen. */
    await socket.call('workspace.create', { name: 'Perf baseline' });
    await socket.call('system.bootstrap', {});
    const bot = await socket.call('bot.create', {
      name: 'Baseline',
      role: 'Measures the app',
      systemPrompt: 'You are a helpful assistant used to measure the app.',
    });
    const boot = await socket.call('system.bootstrap', {});
    const channel = boot.channels.find((c) => c.kind === 'dm' && (c.botId === bot.id || c.botIds?.includes?.(bot.id))) ?? boot.channels[0];
    if (!channel) throw new Error('The new agent has no conversation channel.');
    const thread = await socket.call('thread.create', { channelId: channel.id, botId: bot.id, title: 'Perf baseline' });

    /* The turns. Each waits for its run to end; an approval is answered at once. */
    const finished = new Map();
    const waiters = new Map();
    socket.on((event, data) => {
      if (event === 'approval.requested' && data?.approval?.id) {
        void socket.call('approval.decide', { approvalId: data.approval.id, decision: 'approve_once' }).catch(() => undefined);
      }
      if (event === 'run.updated' && data?.run && ['done', 'failed', 'cancelled', 'blocked'].includes(data.run.status)) {
        finished.set(data.run.id, data.run.status);
        waiters.get(data.run.id)?.();
      }
    });
    const before = await socket.call('perf.snapshot', {});
    const runIds = [];
    const kinds = [];
    for (let i = 0; i < TURNS; i += 1) {
      const body = PROMPTS[i % PROMPTS.length];
      const sent = await socket.call('message.send', { threadId: thread.id, body, botId: bot.id });
      if (!sent.runId) throw new Error('message.send started no run.');
      if (!finished.has(sent.runId)) {
        await Promise.race([
          new Promise((done) => waiters.set(sent.runId, done)),
          sleep(60_000).then(() => {
            throw new Error(`Turn ${i + 1} did not finish in 60 seconds.`);
          }),
        ]);
      }
      runIds.push(sent.runId);
      kinds.push(body);
    }
    const after = await socket.call('perf.snapshot', {});

    /* What an open window asks for, over and over. */
    for (let i = 0; i < 20; i += 1) {
      await socket.call('thread.list', { channelId: channel.id });
      await socket.call('thread.get', { threadId: thread.id });
    }
    for (let i = 0; i < 5; i += 1) {
      await socket.call('system.bootstrap', {});
      await socket.call('home.overview', {}).catch(() => undefined);
      await socket.call('spend.summary', {}).catch(() => undefined);
      await socket.call('approval.list', {}).catch(() => undefined);
    }
    await sleep(2500);
    const final = await socket.call('perf.snapshot', {});
    socket.close();

    const turnRuns = runIds.map((id) => after.runs.recent.find((r) => r.runId === id)).filter(Boolean);
    const statuses = runIds.map((id) => finished.get(id));
    return {
      firstRpcMs,
      idle,
      final: {
        ...final,
        turnDb: { count: after.db.count - before.db.count, totalMs: round(after.db.totalMs - before.db.totalMs, 2) },
      },
      turnRuns,
      turns: runIds.map((id, i) => ({ prompt: kinds[i], status: statuses[i], ...(turnRuns.find((r) => r.runId === id) ?? {}) })),
    };
  } finally {
    await run.stop();
  }
}

/* ------------------------------------------------------------------ */
/* Go                                                                  */
/* ------------------------------------------------------------------ */

function machine() {
  const cpu = cpus();
  return {
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    cpus: cpu.length,
    cpuModel: cpu[0]?.model?.trim() ?? 'unknown',
    memoryGb: Math.round(totalmem() / 1024 ** 3),
    ci: Boolean(process.env.CI),
  };
}

function topTable(title, rows, columns) {
  if (!rows?.length) return '';
  const width = Math.max(...rows.map((r) => r.name.length), 8);
  const head = `  ${'name'.padEnd(width)}  ${columns.map((c) => c.label.padStart(c.width ?? 9)).join(' ')}`;
  const body = rows.map((r) => `  ${r.name.padEnd(width)}  ${columns.map((c) => String(c.value(r)).padStart(c.width ?? 9)).join(' ')}`);
  return [title, head, ...body].join('\n');
}

async function main() {
  const work = mkdtempSync(join(tmpdir(), 'lobstack-perf-'));
  const daemon = { mode: MODE };
  let bundleBytes = null;
  try {
    if (MODE === 'bundle') {
      say('Bundling the daemon the way an installed app has it…');
      const built = await buildBundle(join(work, 'daemon'));
      daemon.file = built.file;
      bundleBytes = built.bytes;
    } else {
      daemon.tsx = createRequire(join(ROOT, 'packages/server/package.json')).resolve('tsx/cli');
    }

    say(`First launch, ${LAUNCHES} times (a new data folder each time)…`);
    const first = [];
    for (let i = 0; i < LAUNCHES; i += 1) {
      const dir = join(work, `first-${i}`);
      first.push(await measuredLaunch(daemon, dir));
    }

    say(`Later launch, ${LAUNCHES} times (the same data folder)…`);
    const later = [];
    const again = join(work, 'first-0');
    for (let i = 0; i < LAUNCHES; i += 1) later.push(await measuredLaunch(daemon, again));

    say(`The scenario: a workspace, an agent, ${TURNS} turns, then the requests an open window makes…`);
    const result = await scenario(daemon, again);
    const failed = result.turns.filter((t) => t.status !== 'done');
    if (failed.length > 0) {
      throw new Error(`${failed.length} of ${TURNS} turns did not finish as "done" (${[...new Set(failed.map((t) => t.status))].join(', ')}).`);
    }

    const metrics = metricsFrom({ first, later, firstRpcMs: result.firstRpcMs, idle: result.idle, final: result.final, bundleBytes, turnRuns: result.turnRuns });
    const report = {
      version: PERF_RUN_VERSION,
      takenAt: new Date().toISOString(),
      machine: machine(),
      daemon: MODE,
      turns: TURNS,
      launches: LAUNCHES,
      metrics,
      detail: {
        firstLaunches: first,
        laterLaunches: later,
        turns: result.turns,
        rpc: result.final.rpc,
        db: result.final.db,
        memory: result.final.memory,
        process: result.final.process,
      },
    };

    const ms = (n) => n.toFixed(2);
    const tables = [
      topTable('Store calls by total time', result.final.db.busiest.slice(0, 10), [
        { label: 'calls', value: (r) => r.count },
        { label: 'total ms', value: (r) => ms(r.totalMs) },
        { label: 'avg ms', value: (r) => ms(r.totalMs / r.count) },
        { label: 'max ms', value: (r) => ms(r.maxMs) },
      ]),
      topTable('Store calls by slowest single call', result.final.db.slowest.slice(0, 10), [
        { label: 'calls', value: (r) => r.count },
        { label: 'max ms', value: (r) => ms(r.maxMs) },
        { label: 'avg ms', value: (r) => ms(r.totalMs / r.count) },
      ]),
      topTable('Requests by total time', result.final.rpc.methods.slice(0, 12), [
        { label: 'calls', value: (r) => r.count },
        { label: 'avg ms', value: (r) => ms(r.totalMs / r.count) },
        { label: 'max ms', value: (r) => ms(r.maxMs) },
        { label: 'db calls', value: (r) => Math.round(r.dbCount / r.count) },
        { label: 'db ms', value: (r) => ms(r.dbMs / r.count) },
      ]),
    ].filter(Boolean);

    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'baseline.json'), `${JSON.stringify(report, null, 2)}\n`);
    const m = report.machine;
    const header = `${m.platform}, ${m.cpus} × ${m.cpuModel}, ${m.memoryGb} GB, Node ${m.node}; ${MODE} daemon, mock engine, ${TURNS} turns, median of ${LAUNCHES} launches`;
    writeFileSync(
      join(OUT, 'baseline.md'),
      [`# Performance baseline`, '', `${report.takenAt}. ${header}.`, '', metricsMarkdown(metrics), '', '```', tables.join('\n\n'), '```', ''].join('\n'),
    );

    say(`\n${header}\n`);
    say(metricsTable(metrics));
    say(`\n${tables.join('\n\n')}`);
    say(`\nWritten to ${join(OUT, 'baseline.json')} and ${join(OUT, 'baseline.md')}`);

    if (WRITE_BUDGETS) {
      const file = join(ROOT, 'perf/budgets.json');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(budgetsFromRun(report), null, 2)}\n`);
      say(`Budgets recorded in ${file}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`\nperf-baseline failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
