#!/usr/bin/env node
/**
 * Phase 0 of local models: can a model running on this computer do real
 * agent work in the app? Runs 20 tasks and writes a report.
 *
 *   node scripts/local-eval/run.mjs --base-url http://127.0.0.1:8080/v1 --model qwen3.8-27b
 *
 * What it does, in order:
 *   1. checks the model server answers, and installs the app's packages if
 *      this checkout has never had them (first run only)
 *   2. starts the app's own daemon with no window, in a throwaway folder, and
 *      points it at the model server through Settings' "own key" engine
 *      (OpenAI-compatible, the base URL, a dummy key) -- no code changes
 *   3. for each task: a fresh workspace, an agent on that model, the task's
 *      starting files (a git project), tables, routines and teammates; sends
 *      the prompt; answers approvals the way the task says; waits for every
 *      run to end; then checks what is actually there
 *   4. writes local-eval-report-<model>-<date>.md and .json
 *
 * Options:
 *   --debug               print every event the app sends, as it happens
 *   --base-url=URL        the model server, ending in /v1 (default http://127.0.0.1:8080/v1)
 *   --model=NAME          the name for the report and the agents; default: what the server reports
 *   --tasks=01,08         only these tasks (by number or id)
 *   --task-timeout=MIN    minutes before a task is stopped (default 15)
 *   --gate=70             the pass mark, in percent (default 70)
 *   --out=DIR             where the report goes (default: the current folder)
 *   --keep                keep the throwaway folder afterwards, to look inside
 *
 * Nothing is sent anywhere but the model server you name.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, openSocket, startDaemon } from './lib/daemon.mjs';
import { startMeter, summariseModelUse } from './lib/meter.mjs';
import { runChecks, taskProblems } from './lib/checks.mjs';
import { buildReport, slug } from './lib/report.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');

/* ------------------------------------------------------------------ */
/* Options: `--name=value` and `--name value` both work                */
/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2);
function flag(name, fallback) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith(`--${name}=`)) return argv[i].slice(name.length + 3);
    if (argv[i] === `--${name}` && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  }
  return fallback;
}
const BASE_URL = flag('base-url', 'http://127.0.0.1:8080/v1').replace(/\/+$/, '');
const ONLY = flag('tasks', '').split(',').map((s) => s.trim()).filter(Boolean);
const TIMEOUT_MIN = Math.max(1, Number(flag('task-timeout', '15')));
const GATE = Math.min(100, Math.max(1, Number(flag('gate', '70'))));
const OUT = resolve(flag('out', process.cwd()));
const KEEP = argv.includes('--keep');
const DEBUG = argv.includes('--debug');

const say = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stop = (msg) => {
  console.error(`\n${msg}\n`);
  process.exit(1);
};

/* ------------------------------------------------------------------ */
/* Before anything: Node, git, packages, the model server              */
/* ------------------------------------------------------------------ */

/** The daemon's packages are there: what it is started with, and what it talks over. */
function installed() {
  try {
    const req = createRequire(join(ROOT, 'packages/server/package.json'));
    req.resolve('tsx/cli');
    req.resolve('ws');
    createRequire(join(ROOT, 'packages/store/package.json')).resolve('better-sqlite3');
    return true;
  } catch {
    return false;
  }
}

function preflight() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 20 || (major === 20 && minor < 11)) stop(`This needs Node.js 20.11 or newer; this is ${process.version}. Install the LTS version from nodejs.org.`);
  const git = spawnSync('git', ['--version'], { encoding: 'utf8', windowsHide: true });
  if (git.status !== 0) stop('Git is not installed (or not on the PATH). Install it from git-scm.com, then open a new terminal.');

  if (!installed()) {
    say('First run: installing the app\'s packages. This takes a few minutes and only happens once...');
    const res = spawnSync('npx', ['-y', 'pnpm@10.28.0', 'install', '--frozen-lockfile'], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      windowsHide: true,
    });
    if (res.status !== 0 || !installed()) {
      stop('Installing the packages did not work. Scroll up for the error; a common cause is no internet on this first run.');
    }
  }
}

/** The model server still answers (a few tries, so a busy server is not taken for a dead one). */
async function serverAnswers() {
  for (let i = 0; i < 6; i += 1) {
    try {
      if ((await fetch(`${BASE_URL}/models`, { signal: AbortSignal.timeout(10_000) })).ok) return true;
    } catch {
      // try again
    }
    await sleep(5000);
  }
  return false;
}

async function modelServer() {
  let models;
  try {
    const res = await fetch(`${BASE_URL}/models`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    models = await res.json();
  } catch (err) {
    stop(
      `I can't reach the model server at ${BASE_URL} (${err instanceof Error ? err.message : err}).\n` +
        'Is llama-server running in another window? Start it first (see the guide, step 4), wait until it says\n' +
        '"listening on", then run this again.',
    );
  }
  // llama-server names the model by its file path; the file name alone reads better in a report.
  const id = models?.data?.[0]?.id ?? null;
  const reported = id ? id.split(/[\\/]/).pop().replace(/\.gguf$/i, '') : null;
  // llama-server's own page about itself: the model file and context size. Optional.
  let props = null;
  try {
    const res = await fetch(`${BASE_URL.replace(/\/v1$/, '')}/props`, { signal: AbortSignal.timeout(5000) });
    if (res.ok) props = await res.json();
  } catch {
    // not llama-server, or an older one
  }
  const modelPath = props?.model_path ?? null;
  return {
    reported,
    modelFile: modelPath ? modelPath.split(/[\\/]/).pop() : null,
    contextSize: props?.default_generation_settings?.n_ctx ?? props?.n_ctx ?? null,
  };
}

function machine() {
  const cpu = cpus();
  const ramGb = Math.round(totalmem() / 1024 ** 3);
  let gpu = null;
  const smi = spawnSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  if (smi.status === 0 && smi.stdout.trim()) gpu = smi.stdout.trim().split('\n')[0].trim();
  const os = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[platform()] ?? platform();
  const cpuName = cpu[0]?.model?.trim() ?? 'unknown processor';
  return {
    os,
    osRelease: release(),
    cpu: cpuName,
    cores: cpu.length,
    ramGb,
    gpu,
    node: process.version,
    summary: `${os}, ${cpuName}, ${ramGb} GB memory${gpu ? `, ${gpu}` : ''}`,
  };
}

/* ------------------------------------------------------------------ */
/* Tasks                                                               */
/* ------------------------------------------------------------------ */

function loadTasks() {
  const dir = join(HERE, 'tasks');
  const all = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
  for (const t of all) {
    const problems = taskProblems(t);
    if (problems.length) stop(`Task file ${t.id ?? '?'} is broken: ${problems.join(', ')}.`);
  }
  if (!ONLY.length) return all;
  return all.filter((t) => ONLY.some((o) => t.id === o || t.id.split('-')[0] === o.padStart(2, '0')));
}

function git(cwd, args, env = {}) {
  const res = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, ...env },
  });
  if (res.status !== 0) throw new Error(`git ${args[0]} failed: ${(res.stderr || res.stdout).trim()}`);
}

function writeFiles(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    const abs = join(dir, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
}

/** The task's starting files as a git project with history, as a person's repo would be. */
function makeProject(dir, fixture) {
  mkdirSync(dir, { recursive: true });
  writeFiles(dir, fixture.files ?? {});
  const who = { GIT_AUTHOR_NAME: 'Eval Setup', GIT_AUTHOR_EMAIL: 'setup@example.com', GIT_COMMITTER_NAME: 'Eval Setup', GIT_COMMITTER_EMAIL: 'setup@example.com' };
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '--allow-empty', '-m', 'Starting files'], who);
  for (const c of fixture.commits ?? []) {
    writeFiles(dir, c.files ?? {});
    const m = /^(.*?)\s*<(.+)>$/.exec(c.author);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '--allow-empty', '-m', c.message], {
      ...who,
      GIT_AUTHOR_NAME: m?.[1] ?? c.author,
      GIT_AUTHOR_EMAIL: m?.[2] ?? 'someone@example.com',
    });
  }
}

/** `<data>/workspaces/<ws>/repos/<repo>/wt/<thread>`, wherever the daemon put the workspace. */
function findWorktree(dataDir, repoId, threadId) {
  const root = join(dataDir, 'workspaces');
  if (!existsSync(root)) return null;
  for (const ws of readdirSync(root)) {
    const p = join(root, ws, 'repos', repoId, 'wt', threadId);
    if (existsSync(p)) return p;
  }
  const flat = join(dataDir, 'repos', repoId, 'wt', threadId);
  return existsSync(flat) ? flat : null;
}

const ACTIVE = new Set(['queued', 'running', 'awaiting_approval']);

function decideApproval(task, approval) {
  const rules = task.approvals?.rules ?? [];
  const text = `${approval.target}\n${approval.intention}\n${approval.detail ?? ''}`;
  const rule = rules.find((r) => (!r.kind || r.kind === approval.kind) && (!r.target || new RegExp(r.target, 'i').test(text)));
  return rule?.decision ?? task.approvals?.default ?? 'approve';
}

async function runTask(ctx, task, index, total) {
  const { socket, meter, model, dataDir, scratch } = ctx;
  const started = Date.now();
  const result = {
    id: task.id,
    title: task.title,
    kind: task.kind,
    passed: false,
    checks: [],
    runStatus: null,
    runError: null,
    timedOut: false,
    timeoutMinutes: TIMEOUT_MIN,
    setupError: null,
    approvals: [],
    toolCalls: [],
    tools: { made: 0, worked: 0, countable: 0, refusedOnPurpose: 0 },
    malformedCalls: 0,
    tokensPerSec: null,
    outputTokens: 0,
    modelRequests: 0,
    modelErrors: [],
    ms: 0,
  };
  process.stdout.write(`Task ${index + 1} of ${total}: ${task.title} ... `);

  const bots = new Map(); // id -> name
  const runs = new Map(); // id -> { botId, status, error }
  const calls = new Map(); // id -> toolCall
  let lastEventAt = Date.now();
  const off = socket.on((event, data) => {
    if (DEBUG) console.log(`  [${((Date.now() - started) / 1000).toFixed(1)}s] ${event}${data?.run ? ` ${data.run.status}` : ''}${data?.toolCall ? ` ${data.toolCall.tool} ${data.toolCall.ok}` : ''}`);
    if (event === 'run.updated' && data?.run && bots.has(data.run.botId)) {
      runs.set(data.run.id, { botId: data.run.botId, status: data.run.status, error: data.run.error });
      lastEventAt = Date.now();
    } else if ((event === 'step.created' || event === 'step.updated') && data?.toolCall && runs.has(data.toolCall.runId)) {
      calls.set(data.toolCall.id, data.toolCall);
      lastEventAt = Date.now();
    } else if (event === 'approval.requested' && data?.approval && bots.has(data.approval.botId)) {
      const a = data.approval;
      const decision = decideApproval(task, a);
      result.approvals.push({ kind: a.kind, target: a.target, intention: a.intention, detail: String(a.detail ?? '').slice(0, 2000), decision });
      lastEventAt = Date.now();
      socket.call('approval.decide', { approvalId: a.id, decision: decision === 'deny' ? 'deny' : 'approve_once' }).catch(() => undefined);
    } else if (event === 'message.delta' || event === 'message.created') {
      lastEventAt = Date.now();
    }
  });

  const fixture = task.fixture ?? {};
  const projectDir = join(scratch, task.id, 'project');
  let mainRunId = null;
  let threadId = null;
  let repoId = null;
  meter.setTask(task.id);
  try {
    /* A fresh workspace: its own database, agents, tables and routines. */
    await socket.call('workspace.create', { name: `Eval ${task.id}` });
    const policy = { primary: model, light: model };
    const main = await socket.call('bot.create', {
      name: 'Helper',
      role: 'Does the work it is asked to do',
      systemPrompt: 'You are Helper, an agent in this workspace. Do what you are asked using your tools, then say briefly what you did.',
    });
    bots.set(main.id, main.name);
    await socket.call('bot.update', { botId: main.id, patch: { modelPolicy: policy } });
    for (const mate of fixture.teammates ?? []) {
      const b = await socket.call('bot.create', { name: mate.name, role: mate.role, systemPrompt: mate.systemPrompt });
      bots.set(b.id, b.name);
      await socket.call('bot.update', { botId: b.id, patch: { modelPolicy: policy } });
    }

    if (fixture.files || fixture.commits) {
      makeProject(projectDir, fixture);
      const repo = await socket.call('repo.add', { name: 'project', kind: 'local', remoteUrl: projectDir });
      repoId = repo.id;
      for (let i = 0; i < 150; i += 1) {
        const list = await socket.call('repo.list', {});
        const r = (Array.isArray(list) ? list : (list.repos ?? [])).find((x) => x.id === repo.id);
        if (r?.state === 'ready') break;
        if (r?.state === 'error') throw new Error(`the app could not open the project: ${r.error}`);
        if (i === 149) throw new Error('the app did not finish opening the project in 30 seconds');
        await sleep(200);
      }
      await socket.call('bot.update', { botId: main.id, patch: { repoId: repo.id } });
    }

    for (const t of fixture.tables ?? []) {
      const table = await socket.call('table.create', { name: t.name, description: t.description ?? '', columns: t.columns });
      if (t.rows?.length) await socket.call('table.addRows', { tableId: table.id, rows: t.rows });
      await socket.call('table.setAccess', { tableId: table.id, botId: main.id, mode: 'write' });
    }
    for (const r of fixture.routines ?? []) {
      await socket.call('routine.create', { botId: main.id, name: r.name, instructionMd: r.instructionMd, scheduleCron: r.scheduleCron ?? null });
    }

    const boot = await socket.call('system.bootstrap', {});
    const channel = boot.channels.find((c) => c.kind === 'dm' && (c.botId === main.id || c.memberBotIds?.includes?.(main.id) || c.botIds?.includes?.(main.id)));
    if (!channel) throw new Error('the new agent has no conversation');
    const thread = await socket.call('thread.create', { channelId: channel.id, botId: main.id, title: task.title });
    threadId = thread.id;

    if (DEBUG) console.log(`  [${((Date.now() - started) / 1000).toFixed(1)}s] set up, sending the prompt`);
    const sent = await socket.call('message.send', { threadId: thread.id, body: task.prompt, botId: main.id });
    mainRunId = sent.runId;
    if (!mainRunId) throw new Error('sending the message started no run');
    if (!runs.has(mainRunId)) runs.set(mainRunId, { botId: main.id, status: 'queued', error: null });

    /* Wait until every run this task started has ended, and things have been quiet a moment. */
    const deadline = started + TIMEOUT_MIN * 60_000;
    for (;;) {
      const busy = [...runs.values()].some((r) => ACTIVE.has(r.status));
      if (!busy && Date.now() - lastEventAt > 4000) break;
      if (Date.now() > deadline) {
        result.timedOut = true;
        break;
      }
      await sleep(500);
    }
  } catch (err) {
    result.setupError = err instanceof Error ? err.message : String(err);
  }

  /* Stop anything still going, so it cannot touch the next task. */
  for (const [id, r] of runs) {
    if (ACTIVE.has(r.status)) await socket.call('run.interrupt', { runId: id }).catch(() => undefined);
  }
  off();

  /* What is there now. */
  const state = { worktree: null, fixtureDir: existsSync(projectDir) ? projectDir : null, tables: [], routines: [], artifacts: [], toolCalls: [], approvals: result.approvals, runs: [] };
  if (!result.setupError) {
    try {
      if (repoId && threadId) state.worktree = findWorktree(dataDir, repoId, threadId);
      for (const summary of await socket.call('table.list', {})) {
        const got = await socket.call('table.get', { tableId: summary.id });
        const names = new Map(got.table.columns.map((c) => [c.id, c.name]));
        state.tables.push({
          name: got.table.name,
          columns: got.table.columns,
          rows: got.rows.map((r) => Object.fromEntries(Object.entries(r.cells).map(([k, v]) => [names.get(k) ?? k, v]))),
        });
      }
      state.routines = await socket.call('routine.list', {});
      state.artifacts = (await socket.call('artifact.list', { kind: 'all', limit: 200 }).catch(() => [])).map((e) => e.artifact ?? e);
    } catch (err) {
      result.setupError = `reading the result failed: ${err instanceof Error ? err.message : err}`;
    }
  }
  state.toolCalls = [...calls.values()].map((c) => ({ ...c, botName: bots.get(runs.get(c.runId)?.botId) ?? null }));
  state.runs = [...runs.entries()].map(([id, r]) => ({ id, botName: bots.get(r.botId) ?? null, status: r.status }));

  const main = runs.get(mainRunId);
  result.runStatus = main?.status ?? null;
  result.runError = main?.error ?? null;
  result.checks = result.setupError ? [] : runChecks(task.checks, state);
  result.passed = !result.setupError && result.checks.length > 0 && result.checks.every((c) => c.ok);

  /* Tool calls: made, worked, and those a task's approval script refused on purpose (not the model's fault). */
  const finished = state.toolCalls.filter((c) => c.ok !== null);
  const refused = result.approvals.filter((a) => a.decision === 'deny').length;
  result.tools.made = state.toolCalls.length;
  result.tools.worked = finished.filter((c) => c.ok === true).length;
  result.tools.refusedOnPurpose = refused;
  result.tools.countable = Math.max(result.tools.worked, finished.length - refused);
  result.toolCalls = state.toolCalls.map((c) => ({ by: c.botName, tool: c.tool, ok: c.ok, args: String(c.argsJson ?? '').slice(0, 500), result: String(c.resultJson ?? '').slice(0, 500) }));

  const use = summariseModelUse(meter.recordsFor(task.id));
  result.tokensPerSec = use.tokensPerSec;
  result.outputTokens = use.outputTokens;
  result.modelRequests = use.modelRequests;
  result.malformedCalls = use.toolCallsMalformed;
  result.modelErrors = use.modelErrors;
  result.ms = Date.now() - started;

  say(`${result.passed ? 'passed' : 'FAILED'} (${Math.round(result.ms / 1000)} s)`);
  return result;
}

/* ------------------------------------------------------------------ */
/* Go                                                                  */
/* ------------------------------------------------------------------ */

async function main() {
  preflight();
  const tasks = loadTasks();
  if (!tasks.length) stop(`No task matches --tasks=${ONLY.join(',')}.`);
  const server = await modelServer();
  const model = flag('model', server.reported ?? 'local-model');
  const appVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

  say(`\nTesting ${model} on ${tasks.length} task${tasks.length === 1 ? '' : 's'}. Model server: ${BASE_URL}`);
  say('Starting the app in the background (this takes a few seconds)...\n');

  const scratch = mkdtempSync(join(tmpdir(), 'lobstack-local-eval-'));
  const dataDir = join(scratch, 'app-data');
  const workDir = join(scratch, 'work');
  mkdirSync(workDir, { recursive: true });
  const meter = await startMeter({ target: BASE_URL, port: await freePort(18640) });
  let daemon = null;
  let socket = null;
  const results = [];
  let stoppedEarly = null;
  try {
    const port = await freePort(18740);
    daemon = await startDaemon({ root: ROOT, dataDir, workDir, port });
    /* Ctrl+C, or the window closing: stop the app this started, not leave it running. */
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.once(signal, () => {
        say('\nStopping...');
        void daemon.stop().finally(() => {
          if (!KEEP) {
            try {
              rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
            } catch {
              // left for the operating system's temp cleanup
            }
          }
          process.exit(130);
        });
      });
    }
    socket = await openSocket({ root: ROOT, port, token: daemon.token });
    /* Settings -> engine -> "Use your own key": OpenAI-compatible, this address, a dummy key. */
    await socket.call('provider.set', { engine: 'byok', vendor: 'openai', baseUrl: meter.url, apiKey: 'local-eval-dummy-key' });

    for (let i = 0; i < tasks.length; i += 1) {
      if (!(await serverAnswers())) {
        say(`\nThe model server at ${BASE_URL} stopped answering, so the run stops here.`);
        say('Check its window for an error (often "out of memory"). The report covers the tasks done so far.');
        stoppedEarly = `The model server stopped answering after ${i} of ${tasks.length} tasks.`;
        break;
      }
      results.push(await runTask({ socket, meter, model, dataDir, scratch }, tasks[i], i, tasks.length));
    }
  } catch (err) {
    console.error(`\nThe run stopped early: ${err instanceof Error ? err.message : err}`);
    if (daemon) console.error(`\nThe app's last words:\n${daemon.output().slice(-2000)}`);
  } finally {
    socket?.close();
    await daemon?.stop();
    await meter.close();
    if (!KEEP) {
      try {
        rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
      } catch {
        say(`\n(Could not delete the working folder ${scratch}; Windows may still have a file open. It is safe to delete by hand.)`);
      }
    }
    else say(`\nKept the working folder: ${scratch}`);
  }
  if (!results.length) process.exit(1);

  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const { md, json } = buildReport({
    model,
    baseUrl: BASE_URL,
    server,
    date,
    machine: machine(),
    appVersion,
    gatePercent: GATE,
    taskTimeoutMinutes: TIMEOUT_MIN,
    tasksPlanned: tasks.length,
    stoppedEarly,
    tasks: results,
  });
  mkdirSync(OUT, { recursive: true });
  const base = join(OUT, `local-eval-report-${slug(model)}-${date}`);
  writeFileSync(`${base}.md`, md);
  writeFileSync(`${base}.json`, JSON.stringify(json, null, 2));
  say(`\n${json.verdict}.`);
  say(`\nReport: ${base}.md`);
  say(`Data:   ${base}.json\n`);
}

await main();
