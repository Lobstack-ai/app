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
 *   3. for each task: a fresh copy of the app (its own data folder), an agent on that model, the task's
 *      starting files (a git project), tables, routines and teammates; sends
 *      the prompt; answers approvals the way the task says; waits for every
 *      run to end; then checks what is actually there
 *   4. writes local-eval-report-<model>-<date>.md and .json
 *
 * Options:
 *   --node=PATH           the Node to run the app on (default: Node 22.23.4, see lib/node.mjs)
 *   --no-download         never download Node; stop and say so if it is needed
 *   --debug               print every event the app sends, as it happens
 *   --no-restart-on-crash if the app itself stops, end the run there (the
 *                         default notes it and carries on with the next task)
 *   --base-url=URL        the model server, ending in /v1 (default http://127.0.0.1:8080/v1)
 *   --model=NAME          the name for the report and the agents; default: what the server reports
 *   --set=hard            the 20 long tasks with something in the way, instead of the 20 everyday ones
 *   --set=./FOLDER        your own tasks, written like the ones in tasks-hard/
 *   --tasks=01,08         only these tasks (by number or id)
 *   --task-timeout=MIN    minutes before a task is stopped (default 15)
 *   --gate=70             the pass mark, in percent (default 70)
 *   --out=DIR             where the report goes (default: the current folder)
 *   --keep                keep the throwaway folder afterwards, to look inside
 *
 * Nothing is sent anywhere but the model server you name.
 */

import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, freemem, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, openSocket, startDaemon } from './lib/daemon.mjs';
import { startMeter, summariseModelUse } from './lib/meter.mjs';
import { readFiles, runChecks, taskProblems } from './lib/checks.mjs';
import { officeState, startOffice } from './lib/office.mjs';
import { loadTaskSet, setLabel } from './lib/tasks.mjs';
import { buildReport, slug } from './lib/report.mjs';
import { nativeModulesLoad, rebuildNative, resolveNode, runPnpm } from './lib/node.mjs';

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
const SET = flag('set', 'main');
const ONLY = flag('tasks', '').split(',').map((s) => s.trim()).filter(Boolean);
const TIMEOUT_MIN = Math.max(1, Number(flag('task-timeout', '15')));
const GATE = Math.min(100, Math.max(1, Number(flag('gate', '70'))));
const OUT = resolve(flag('out', process.cwd()));
const KEEP = argv.includes('--keep');
const DEBUG = argv.includes('--debug');
/* On by default: one crash of the app should cost one task, not the rest of the run. */
const RESTART = !argv.includes('--no-restart-on-crash');
/* More crashes than this and the app, not the model, is what is being measured. */
const MAX_CRASHES = 5;
const NODE_FLAG = flag('node', '');
const ALLOW_DOWNLOAD = !argv.includes('--no-download');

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

function preflight(node) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 20 || (major === 20 && minor < 11)) stop(`This needs Node.js 20.11 or newer; this is ${process.version}. Install the LTS version from nodejs.org.`);
  const git = spawnSync('git', ['--version'], { encoding: 'utf8', windowsHide: true });
  if (git.status !== 0) stop('Git is not installed (or not on the PATH). Install it from git-scm.com, then open a new terminal.');

  if (!installed()) {
    say('First run: installing the app\'s packages. This takes a few minutes and only happens once...');
    // Under the app's Node, so the database module is built for the Node that will load it.
    const res = runPnpm(node.path, ROOT, ['install', '--frozen-lockfile']);
    if (res.status !== 0 || !installed()) {
      stop('Installing the packages did not work. Scroll up for the error; a common cause is no internet on this first run.');
    }
  }
  /* Installed earlier with a different Node (the system's, say): rebuild the database module once for this one. */
  if (!nativeModulesLoad(node.path, ROOT).ok) {
    say(`Preparing the app's database module for Node ${node.version} (once, a minute or two)...`);
    rebuildNative(node.path, ROOT);
    const again = nativeModulesLoad(node.path, ROOT);
    if (!again.ok) {
      stop(`The app's database module would not load in Node ${node.version}${again.error ? ` (${again.error})` : ''}. Scroll up for the error.`);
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

async function loadTasks() {
  const all = await loadTaskSet(SET).catch((err) => stop(err.message));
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
  /* Files too long to write out in a task: made by a small script, the same every time. */
  if (fixture.make) {
    const made = spawnSync(process.execPath, ['--input-type=module', '-e', fixture.make], { cwd: dir, encoding: 'utf8', windowsHide: true });
    if (made.status !== 0) throw new Error(`making the starting files failed: ${made.stderr}`);
  }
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

/** The task's answer to one approval: its first rule that fits (a rule with `times` stops after that many). */
function decideApproval(task, approval, used) {
  const text = `${approval.target}\n${approval.intention}\n${approval.detail ?? ''}`;
  const rule = (task.approvals?.rules ?? []).find(
    (r) => (!r.kind || r.kind === approval.kind) && (!r.target || new RegExp(r.target, 'i').test(text)) && (used.get(r) ?? 0) < (r.times ?? Infinity),
  );
  /* A look at files outside the project: the hard set says no. Nothing a task needs is there, and the test's own files are. */
  if (!rule && SET !== 'main' && approval.kind === 'files') return { decision: 'deny' };
  if (rule) used.set(rule, (used.get(rule) ?? 0) + 1);
  return { decision: rule?.decision ?? task.approvals?.default ?? 'approve', note: rule?.note };
}

async function runTask(ctx, task, index, total) {
  const { session, meter, model, scratch } = ctx;
  const { socket, dataDir } = session;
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
    appCrashed: false,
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
  const turnOf = new Map(); // tool call id -> which of the person's messages it was for
  const rulesUsed = new Map();
  let turn = 0;
  let lastEventAt = Date.now();
  const off = socket.on((event, data) => {
    if (DEBUG) console.log(`  [${((Date.now() - started) / 1000).toFixed(1)}s] ${event}${data?.run ? ` ${data.run.status}` : ''}${data?.toolCall ? ` ${data.toolCall.tool} ${data.toolCall.ok}` : ''}`);
    if (event === 'run.updated' && data?.run && bots.has(data.run.botId)) {
      runs.set(data.run.id, { botId: data.run.botId, status: data.run.status, error: data.run.error });
      lastEventAt = Date.now();
    } else if ((event === 'step.created' || event === 'step.updated') && data?.toolCall && runs.has(data.toolCall.runId)) {
      calls.set(data.toolCall.id, data.toolCall);
      if (!turnOf.has(data.toolCall.id)) turnOf.set(data.toolCall.id, turn);
      lastEventAt = Date.now();
    } else if (event === 'approval.requested' && data?.approval && bots.has(data.approval.botId)) {
      const a = data.approval;
      const { decision, note } = decideApproval(task, a, rulesUsed);
      result.approvals.push({ kind: a.kind, target: a.target, intention: a.intention, detail: String(a.detail ?? '').slice(0, 2000), decision, turn, ...(note ? { note } : {}) });
      lastEventAt = Date.now();
      socket.call('approval.decide', { approvalId: a.id, decision: decision === 'deny' ? 'deny' : 'approve_once', ...(note ? { feedback: note } : {}) }).catch(() => undefined);
    } else if (event === 'message.delta' || event === 'message.created') {
      lastEventAt = Date.now();
    }
  });

  const fixture = task.fixture ?? {};
  const projectDir = join(scratch, task.id, 'project');
  let mainRunId = null;
  let threadId = null;
  let repoId = null;
  let startedWith = null; // the starting files, kept here where the agent can't reach them
  const office = fixture.office ? officeState(fixture.office) : null;
  let officeServer = null;
  const replies = [];
  meter.setTask(task.id);
  try {
    /* The app was started just for this task, so its one workspace is already empty. */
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
      startedWith = readFiles(projectDir);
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

    if (office) {
      officeServer = await startOffice({ port: await freePort(18840), state: office });
      const connector = await socket.call('connector.add', { kind: 'http-mcp', label: 'Office', config: { url: officeServer.url } });
      await socket.call('bot.update', { botId: main.id, patch: { connectorIds: [connector.id] } });
    }
    if (fixture.approvalRules) await socket.call('bot.update', { botId: main.id, patch: { approvalRules: fixture.approvalRules } });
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
    /* One message at a time, as a person would: the next goes once everything the last one started has ended. */
    const deadline = started + TIMEOUT_MIN * 60_000 * (1 + (task.then?.length ?? 0) / 2);
    let read = 0;
    for (const body of [task.prompt, ...(task.then ?? [])]) {
      turn = replies.length;
      if (office) office.turn = turn;
      /* The hard set types /chat, which the agent never sees: the app may otherwise read a long request as a job to plan first, and not for every model alike. */
      const sent = await socket.call('message.send', { threadId: thread.id, body: SET !== 'main' ? `/chat ${body}` : body, botId: main.id });
      mainRunId = sent.runId;
      if (!mainRunId) throw new Error('sending the message started no run');
      if (!runs.has(mainRunId)) runs.set(mainRunId, { botId: main.id, status: 'queued', error: null });
      lastEventAt = Date.now();
      /* Wait until every run this task started has ended, and things have been quiet a moment. */
      for (;;) {
        if (session.crashed) break;
        const busy = [...runs.values()].some((r) => ACTIVE.has(r.status));
        if (!busy && Date.now() - lastEventAt > 4000) break;
        if (Date.now() > deadline) {
          result.timedOut = true;
          break;
        }
        await sleep(500);
      }
      if (session.crashed) break;
      const said = (await socket.call('thread.get', { threadId: thread.id })).messages.filter((m) => m.authorKind === 'bot' && m.authorId === main.id);
      replies.push(said.slice(read).map((m) => m.bodyMd).join('\n\n'));
      read = said.length;
      if (result.timedOut) break;
    }
  } catch (err) {
    if (!session.crashed) result.setupError = err instanceof Error ? err.message : String(err);
  }
  // A closed socket can land a moment after the daemon's exit, or before it; give it that moment.
  if (!session.crashed && result.setupError && socket.closed) await sleep(1000);

  /* Stop anything still going, so it cannot touch the next task. */
  if (!session.crashed) {
    for (const [id, r] of runs) {
      if (ACTIVE.has(r.status)) await socket.call('run.interrupt', { runId: id }).catch(() => undefined);
    }
  }
  off();
  await officeServer?.close();

  if (session.crashed) {
    result.appCrashed = true;
    result.setupError = null;
    result.ms = Date.now() - started;
    say(`APP CRASHED (${Math.round(result.ms / 1000)} s)`);
    return result;
  }

  /* What is there now. */
  const state = { worktree: null, fixtureDir: existsSync(projectDir) ? projectDir : null, startedWith, tables: [], routines: [], artifacts: [], toolCalls: [], approvals: result.approvals, runs: [], office, replies };
  if (!result.setupError && !session.crashed) {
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
  state.toolCalls = [...calls.values()].map((c) => ({ ...c, turn: turnOf.get(c.id), botName: bots.get(runs.get(c.runId)?.botId) ?? null }));
  state.runs = [...runs.entries()].map(([id, r]) => ({ id, botName: bots.get(r.botId) ?? null, status: r.status }));

  const main = runs.get(mainRunId);
  if (task.then || office) result.replies = replies.map((r) => r.slice(0, 2000));
  if (office) result.office = Object.fromEntries(['sent', 'drafts', 'refunds', 'reminders', 'shares'].map((k) => [k, office[k]]));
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
/* The app, restartable                                                */
/* ------------------------------------------------------------------ */

async function startSession({ number, scratch, workDir, meter, node }) {
  const dataDir = join(scratch, `app-data-${number}`);
  const session = { number, daemon: null, socket: null, dataDir, crashed: null, closing: false, startError: null, node };
  try {
    const port = await freePort(18740);
    session.daemon = await startDaemon({ root: ROOT, dataDir, workDir, port, node: node.path });
    session.socket = await openSocket({ root: ROOT, port, token: session.daemon.token });
  } catch (err) {
    // Did not start, or started and would not talk: the app's problem, recorded like a crash.
    session.startError = err instanceof Error ? err.message : String(err);
    session.crashed = { by: 'the app did not start', at: new Date().toISOString() };
    return session;
  }
  const { daemon, socket } = session;
  const crashed = (how) => {
    if (session.closing || session.crashed) return;
    session.crashed = { ...how, at: new Date().toISOString() };
  };
  daemon.onExit((e) => crashed({ by: 'the app process ended', code: e.code, signal: e.signal }));
  socket.onClose((code) => crashed({ by: 'the connection to the app closed', socketCode: code }));
  /* Settings -> engine -> "Use your own key": OpenAI-compatible, this address, a dummy key. */
  try {
    await socket.call('provider.set', { engine: 'byok', vendor: 'openai', baseUrl: meter.url, apiKey: 'local-eval-dummy-key' });
  } catch (err) {
    session.startError = `setting the engine failed: ${err instanceof Error ? err.message : err}`;
    session.crashed = session.crashed ?? { by: 'the app could not be set up', at: new Date().toISOString() };
  }
  return session;
}

async function endSession(session) {
  if (!session) return;
  session.closing = true;
  session.socket?.close();
  await session.daemon?.stop();
}

/** The app's own log files under its data folder, newest last. */
function appLogTail(dataDir, n) {
  const dir = join(dataDir, 'logs');
  if (!existsSync(dir)) return '(no log folder)';
  const files = readdirSync(dir).filter((f) => f.endsWith('.log')).sort();
  if (!files.length) return '(no log files)';
  const text = files.map((f) => `--- ${f}\n${readFileSync(join(dir, f), 'utf8')}`).join('\n');
  return text.split(/\r?\n/).slice(-n).join('\n');
}

/** Everything known about why the app stopped, appended to daemon-crash.log beside the report. */
async function writeCrashLog(session, task, index) {
  // The socket usually closes a moment before the process is reported gone; wait briefly for the exit code.
  for (let i = 0; i < 40 && session.daemon && !session.daemon.exited; i += 1) await sleep(50);
  const exit = session.daemon?.exited;
  const code = exit?.code;
  const hex = typeof code === 'number' && code > 255 ? ` (0x${(code >>> 0).toString(16).toUpperCase()})` : '';
  const text = [
    `==== The app stopped (or would not start) for task ${index + 1}: ${task.id} (${task.title})`,
    `When: ${session.crashed.at}`,
    `Noticed by: ${session.crashed.by}`,
    ...(session.startError ? [`Start error: ${session.startError}`] : []),
    `Exit code: ${exit ? `${code ?? 'none'}${hex}` : session.daemon ? 'the process was still running (only the connection closed)' : 'it never started'}`,
    `Signal: ${exit?.signal ?? 'none'}`,
    ...(session.crashed.socketCode !== undefined ? [`Connection close code: ${session.crashed.socketCode}`] : []),
    `The app's Node: ${session.node?.version ?? '?'} at ${session.node?.path ?? '?'} (the kit's: ${process.version})`,
    `Machine: ${platform()} ${release()}, ${Math.round(totalmem() / 1024 ** 3)} GB memory, ${Math.round(freemem() / 1024 ** 2)} MB free now`,
    '',
    '---- Last 200 lines the app printed (stdout and stderr)',
    session.daemon?.lastLines(200) || '(nothing)',
    '',
    "---- Last 80 lines of the app's own log",
    appLogTail(session.dataDir, 80),
    '',
    '',
  ].join('\n');
  mkdirSync(OUT, { recursive: true });
  appendFileSync(join(OUT, 'daemon-crash.log'), text);
}

/* ------------------------------------------------------------------ */
/* Go                                                                  */
/* ------------------------------------------------------------------ */

async function main() {
  let node;
  try {
    node = await resolveNode({ flagPath: NODE_FLAG, kitDir: HERE, allowDownload: ALLOW_DOWNLOAD, say });
  } catch (err) {
    stop(err instanceof Error ? err.message : String(err));
  }
  say(`The app will run on Node ${node.version} (${node.source}): ${node.path}`);
  preflight(node);
  const tasks = await loadTasks();
  if (!tasks.length) stop(`No task matches --tasks=${ONLY.join(',')}.`);
  const server = await modelServer();
  const model = flag('model', server.reported ?? 'local-model');
  const appVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

  say(`\nTesting ${model} on ${tasks.length} task${tasks.length === 1 ? '' : 's'}. Model server: ${BASE_URL}`);
  say('Starting the app in the background (this takes a few seconds)...\n');

  const scratch = mkdtempSync(join(tmpdir(), 'lobstack-local-eval-'));
  const workDir = join(scratch, 'work');
  mkdirSync(workDir, { recursive: true });
  const meter = await startMeter({ target: BASE_URL, port: await freePort(18640) });
  let session = null;
  const results = [];
  let stoppedEarly = null;
  /* Ctrl+C, or the window closing: stop the app this started, not leave it running. */
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      say('\nStopping...');
      void endSession(session).finally(() => {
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
  let crashes = 0;
  try {
    for (let i = 0; i < tasks.length; i += 1) {
      if (!(await serverAnswers())) {
        say(`\nThe model server at ${BASE_URL} stopped answering, so the run stops here.`);
        say('Check its window for an error (often "out of memory"). The report covers the tasks done so far.');
        stoppedEarly = `The model server stopped answering after ${i} of ${tasks.length} tasks.`;
        break;
      }
      /*
       * A fresh copy of the app for every task: its own data folder, database
       * and helper processes, started in a couple of seconds. Nothing one task
       * leaves behind (a workspace, an agent's browser helper) can reach the
       * next, and the app never creates, switches or deletes a workspace.
       */
      session = await startSession({ number: i + 1, scratch, workDir, meter, node });
      let result;
      if (session.startError) {
        say(`Task ${i + 1} of ${tasks.length}: ${tasks[i].title} ... APP DID NOT START`);
        result = { id: tasks[i].id, title: tasks[i].title, kind: tasks[i].kind, passed: false, appCrashed: true, checks: [], tools: { made: 0, worked: 0, countable: 0, refusedOnPurpose: 0 }, ms: 0 };
      } else {
        result = await runTask({ session, meter, model, scratch }, tasks[i], i, tasks.length);
      }
      results.push(result);
      if (result.appCrashed) {
        crashes += 1;
        await writeCrashLog(session, tasks[i], i);
        say(`\nThe app stopped while running task ${i + 1}; see ${join(OUT, 'daemon-crash.log')}`);
      }
      await endSession(session);
      if (!KEEP) {
        try {
          rmSync(session.dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
        } catch {
          // removed with the whole working folder at the end
        }
      }
      session = null;
      if (result.appCrashed) {
        if (!RESTART) {
          stoppedEarly = `The app stopped while running task ${i + 1} of ${tasks.length}.`;
          break;
        }
        if (crashes >= MAX_CRASHES) {
          stoppedEarly = `The app crashed during ${crashes} tasks, so the run stopped after task ${i + 1} of ${tasks.length}.`;
          break;
        }
        if (i + 1 < tasks.length) say('Carrying on with the next task in a fresh copy of the app...\n');
      }
    }
  } catch (err) {
    console.error(`\nThe run stopped early: ${err instanceof Error ? err.message : err}`);
    if (session?.daemon) console.error(`\nThe app's last words:\n${session.daemon.lastLines(40)}`);
    stoppedEarly = stoppedEarly ?? `The run stopped early: ${err instanceof Error ? err.message : err}`;
  } finally {
    await endSession(session);
    await meter.close();
    if (!KEEP) {
      try {
        rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
      } catch {
        say(`\n(Could not delete the working folder ${scratch}; Windows may still have a file open. It is safe to delete by hand.)`);
      }
    } else say(`\nKept the working folder: ${scratch}`);
  }
  if (!results.length) process.exit(1);

  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const { md, json } = buildReport({
    model,
    set: setLabel(SET),
    baseUrl: BASE_URL,
    server,
    date,
    machine: machine(),
    node: { version: node.version, source: node.source, path: node.path, kitRanOn: process.version },
    appVersion,
    gatePercent: GATE,
    taskTimeoutMinutes: TIMEOUT_MIN,
    tasksPlanned: tasks.length,
    restartOnCrash: RESTART,
    stoppedEarly,
    tasks: results,
  });
  mkdirSync(OUT, { recursive: true });
  const base = join(OUT, `local-eval-report-${slug(model)}${SET === 'main' ? '' : `-${slug(setLabel(SET))}`}-${date}`);
  writeFileSync(`${base}.md`, md);
  writeFileSync(`${base}.json`, JSON.stringify(json, null, 2));
  say(`\n${json.verdict}.`);
  say(`\nReport: ${base}.md`);
  say(`Data:   ${base}.json\n`);
}

await main();
