#!/usr/bin/env node
/**
 * Press Settings › Runtime's buttons for real, the way the installed app does,
 * and print what happened at every step.
 *
 *   node scripts/diagnose-runtime-signin.mjs --packaged                 # as the installed app: its own Node only
 *   node scripts/diagnose-runtime-signin.mjs --packaged --only=claude-code
 *   node scripts/diagnose-runtime-signin.mjs --packaged --no-git        # also as a computer without Git for Windows
 *
 * WHY. "I press Sign in on Claude Code and nothing happens" (Brandon, 0.11.32
 * on Windows) was answered once with unit tests that never ran on Windows
 * (#346). This runs the real path: the `runtimes.setup` handler the window
 * calls (server rpcOutsideAgents.ts), the real outside-agent engine
 * (server outsideAgents.ts, runtime acp.ts `setupAgent`), the pinned adapters
 * installed with the app's own npm, and the real terminal hub on a real
 * pseudo-terminal running PowerShell, which is what the terminal panel shows.
 * CI runs it on windows-latest (.github/workflows/runtime-signin-windows.yml).
 *
 * For each agent: Check again, Install (when it isn't there), then Sign in.
 * A terminal sign-in's terminal is read back for what the login printed, and
 * the command it typed is resolved the way PowerShell resolves it
 * (`Get-Command`), and once the terminal is closed, nothing of the login it
 * ran may still be running. An agent-run sign-in is given a while to show its login
 * page, then stopped: nobody is there to finish it.
 *
 * Nothing here signs in anywhere. A printed sign-in address keeps its host
 * and path only; everything after `?` is cut, so no state or code is shown.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'tsx/esm/api';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
register();

const args = process.argv.slice(2);
const PACKAGED = args.includes('--packaged');
const NO_GIT = args.includes('--no-git');
// As a build whose terminal panel has no pseudo-terminal: the sign-in must open in a window of its own.
const NO_PTY = args.includes('--no-pty');
const ONLY = (args.find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? 'claude-code,codex,gemini').split(',').filter(Boolean);
const scratch = mkdtempSync(join(tmpdir(), 'lobstack-signin-'));

if (PACKAGED) {
  // As sweep-connectors.mjs: the Node running this laid out as the app's bundled runtime, and every other Node off PATH.
  const nodeDir = dirname(process.execPath);
  const distribution = process.platform === 'win32' ? nodeDir : dirname(nodeDir);
  const resources = join(scratch, 'resources');
  mkdirSync(resources, { recursive: true });
  const runtime = join(resources, 'runtime');
  try {
    symlinkSync(distribution, runtime, process.platform === 'win32' ? 'junction' : 'dir');
  } catch {
    cpSync(distribution, runtime, { recursive: true });
  }
  process.env.HARNESS_RESOURCES = resources;
  const isNodeDir = (d) => Boolean(d) && (resolve(d) === resolve(nodeDir) || existsSync(join(d, process.platform === 'win32' ? 'node.exe' : 'node')));
  for (const key of Object.keys(process.env)) {
    if (key.toUpperCase() !== 'PATH') continue;
    process.env[key] = (process.env[key] ?? '').split(delimiter).filter((d) => !isNodeDir(d)).join(delimiter);
  }
}
// The person's shell as their computer has it, decided before --no-git hides Program Files.
const ORIGINAL_ENV = { ...process.env };
if (NO_GIT) {
  // A computer without Git for Windows: no git on PATH, and nothing in its usual folders.
  for (const key of Object.keys(process.env)) {
    if (key.toUpperCase() !== 'PATH') continue;
    process.env[key] = (process.env[key] ?? '').split(delimiter).filter((d) => !existsSync(join(d, 'git.exe')) && !/\\Git\\/i.test(d)).join(delimiter);
  }
  const empty = join(scratch, 'no-programs');
  mkdirSync(empty, { recursive: true });
  for (const k of ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)']) process.env[k] = empty;
  delete process.env.CLAUDE_CODE_GIT_BASH_PATH;
}

const load = (p) => import(pathToFileURL(join(ROOT, p)).href);
const { setLogger } = await load('packages/server/src/logger.ts');
// Every log line the daemon would write to daemon.log, printed whole, so the run shows what Brandon's log would.
const logLine = (level) => (scope, message, fields) => console.log(`[log ${level}] ${scope}: ${message}${fields ? ` ${JSON.stringify(fields)}` : ''}`);
setLogger({ debug: () => {}, info: logLine('info'), warn: logLine('warn'), error: logLine('error'), dir: null, file: null });
const { outsideAgentRuntime } = await load('packages/server/src/outsideAgents.ts');
const { TerminalHub, defaultShell, loadPty } = await load('packages/server/src/terminal.ts');
const { outsideAgentHandlers } = await load('packages/server/src/rpcOutsideAgents.ts');

const line = (s = '') => console.log(s);
/* Where the run is, said every minute: a step that hangs on the runner says where, instead of nothing. */
let phase = 'starting';
const t00 = Date.now();
const at = (p) => {
  phase = p;
};
setInterval(() => console.log(`(still running at ${Math.round((Date.now() - t00) / 1000)}s: ${phase})`), 60_000).unref();
const head = (s) => line(`\n===== ${s} =====`);

/** ANSI codes out, and every URL cut at its `?`: a sign-in address's state and code are nobody's business. */
function clean(text) {
  return text
    // A terminal hyperlink (OSC 8) keeps its address: Claude Code prints its sign-in address as one.
    .replace(/\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]*)(?:\x07|\x1b\\)/g, ' $1 ')
    .replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[()][A-Za-z0-9]/g, '')
    .replace(/(https?:\/\/[^\s?"'<>]+)\?[^\s"'<>]*/g, '$1?…')
    .replace(/\r/g, '');
}

const dataDir = join(scratch, 'data');
mkdirSync(dataDir, { recursive: true });
const events = [];
const bus = { emit: (type, payload) => events.push({ type, payload }) };
const pty = NO_PTY ? null : await loadPty();
/*
 * --no-git hides Program Files, which would also hide PowerShell 7 and drop
 * the panel to Windows PowerShell 5.1. The sign-in runs fine there (an
 * earlier run of this job showed it), but node-pty then held the runner's
 * step open after the script ended. The shell stays the one the computer has.
 */
const shell = defaultShell(ORIGINAL_ENV);
const hub = new TerminalHub(bus, pty, { shell: () => shell });
const typed = new Map();
const input = hub.input.bind(hub);
hub.input = (id, data) => {
  typed.set(id, (typed.get(id) ?? '') + data);
  return input(id, data);
};
const runtime = outsideAgentRuntime('lobstack', 'diagnose', dataDir);
const deps = { runtime, terminal: hub };
// What the window would do with a terminal the daemon opened: it has to be marked as a sign-in, or the panel stays shut.
const signInTerminals = () => events.filter((e) => e.type === 'terminal.opened' && e.payload.terminal.signIn).map((e) => e.payload.terminal.terminalId);
const press = (agent, action) => outsideAgentHandlers['runtimes.setup']({ runtime: `acp:${agent}`, action }, deps);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

head('Where this runs');
line(`platform ${process.platform} ${process.arch}, node ${process.version}, packaged ${PACKAGED}, no git ${NO_GIT}`);
line(`HARNESS_RESOURCES ${process.env.HARNESS_RESOURCES ?? '(none)'}`);
line(`pseudo-terminal (node-pty) loaded: ${pty !== null}${NO_PTY ? ' (left out on purpose: --no-pty)' : ''}`);
line(`data ${dataDir}`);

const verdicts = [];
// What was running before this script started anything, so the end stops only what it started.
const STARTED_WITH = new Map(['claude.exe', 'node.exe', 'powershell.exe', 'pwsh.exe', 'codex.exe', 'msedge.exe', 'chrome.exe', 'OpenConsole.exe', 'conhost.exe'].map((i) => [i, pidsOf(i)]));

/** What a terminal sign-in printed, read for a while: a login address, a prompt, or an error. */
async function watchTerminal(terminalId, ms) {
  const until = Date.now() + ms;
  let screen = '';
  while (Date.now() < until) {
    await sleep(1000);
    const t = hub.list().find((x) => x.terminalId === terminalId);
    screen = clean(t?.scrollback ?? '');
    if (/https:\/\/\S*(claude\.ai|anthropic\.com|console\.anthropic)\S*/i.test(screen) || /error|not recognized|cannot|requires git-bash/i.test(screen.split('\n').slice(2).join('\n'))) {
      await sleep(3000);
      screen = clean(hub.list().find((x) => x.terminalId === terminalId)?.scrollback ?? '');
      break;
    }
  }
  return screen;
}

/** The ids of the running processes with this image name (tasklist: quick, and no command lines, so nothing private). */
function pidsOf(image) {
  if (process.platform !== 'win32') return new Set();
  try {
    const out = execFileSync('tasklist.exe', ['/fo', 'csv', '/nh', '/fi', `imagename eq ${image}`], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] });
    return new Set([...out.matchAll(/^"[^"]+","(\d+)"/gm)].map((m) => Number(m[1])));
  } catch {
    return new Set();
  }
}
const BROWSERS = ['msedge.exe', 'chrome.exe', 'firefox.exe'];
/** What a terminal sign-in's login runs as: the adapter's node.exe, and the claude.exe it starts. */
const LOGIN_IMAGES = ['node.exe', 'claude.exe'];
const browserPids = () => new Set(BROWSERS.flatMap((b) => [...pidsOf(b)].map((pid) => `${b}:${pid}`)));
const newSince = (before, now) => [...now].filter((p) => !before.has(p));

/**
 * How the panel's own shell resolves the typed command: `Get-Command` typed
 * into another terminal of the same hub, so it is the same PowerShell, with
 * the same PATH and profile, that the sign-in ran in.
 */
async function resolveInPanelShell(command) {
  const t = hub.open({ title: 'resolve' });
  const quoted = command.replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&');
  hub.input(t.terminalId, `Get-Command -Name '${quoted}' -CommandType Application | Format-List CommandType,Source\r`);
  let screen = '';
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    screen = clean(hub.list().find((x) => x.terminalId === t.terminalId)?.scrollback ?? '');
    if (/Source\s*:/.test(screen) || /not recognized|CommandNotFoundException|Cannot find/i.test(screen)) break;
  }
  at('closing the Get-Command terminal');
  await hub.close(t.terminalId);
  return (
    screen
      .split('\n')
      .filter((l) => /^\s*(CommandType|Source)\s*:|not recognized|Cannot find/i.test(l))
      .slice(0, 4)
      .join('\n') || '(no answer from the shell)'
  );
}

for (const agent of ONLY) {
  head(`${agent}`);
  const models = await runtime.models();
  const row = models.find((m) => m.id === `acp:${agent}`);
  line(`row: ${JSON.stringify(row ? { name: row.name, notInstalled: row.notInstalled ?? false, installsOnFirstUse: row.installsOnFirstUse ?? false, agentProblem: row.agentProblem ?? null } : null)}`);
  at(`${agent}: Check again`);
  let outcome = await press(agent, 'check');
  line(`Check again -> ${JSON.stringify({ ok: outcome.ok, state: outcome.state, message: outcome.message })}`);
  if (outcome.state === 'not_installed') {
    const t0 = Date.now();
    at(`${agent}: Install`);
    outcome = await press(agent, 'install');
    line(`Install -> ${JSON.stringify({ ok: outcome.ok, state: outcome.state, message: outcome.message })} in ${Math.round((Date.now() - t0) / 1000)}s`);
    if (!outcome.ok) {
      verdicts.push({ agent, ok: false, why: `install failed: ${outcome.message}` });
      continue;
    }
  }
  const before = new Set(hub.list().map((t) => t.terminalId));
  const browsersBefore = browserPids();
  const claudeBefore = pidsOf('claude.exe');
  const nodeBefore = pidsOf('node.exe');
  const t0 = Date.now();
  at(`${agent}: Sign in`);
  const signIn = press(agent, 'sign_in').then((o) => ({ done: true, o }));
  const waited = await Promise.race([signIn, sleep(120_000).then(() => ({ done: false }))]);
  if (!waited.done) {
    line(`Sign in -> still waiting after 120s: the agent is running its own sign-in, which nobody here finishes.`);
    const opened = newSince(browsersBefore, browserPids());
    line(`browser processes started since the press: ${opened.length ? opened.join(', ') : 'none'}`);
    verdicts.push({ agent, ok: opened.length > 0, why: opened.length > 0 ? 'the agent is waiting on its own sign-in and opened the browser for it' : 'waiting, but no browser opened' });
    continue;
  }
  const o = waited.o;
  line(`Sign in -> ${JSON.stringify({ ok: o.ok, state: o.state, message: o.message, terminalId: o.terminalId ?? null, window: o.window ?? false })} in ${Math.round((Date.now() - t0) / 1000)}s`);
  if (o.detail) line(`Copy details would copy:\n${o.detail}`);
  if (o.window) {
    await sleep(8000);
    const own = newSince(claudeBefore, pidsOf('claude.exe')).map((pid) => ({ name: 'claude.exe', pid }));
    for (const p of own) line(`window's sign-in process: ${p.name} pid ${p.pid}`);
    verdicts.push({ agent, ok: own.length > 0, why: own.length > 0 ? 'the sign-in is running in a window of its own' : 'the outcome said a window opened, but no sign-in process is running' });
    for (const p of own) {
      try {
        process.kill(p.pid);
      } catch {
        /* already gone */
      }
    }
    continue;
  }
  const opened = hub.list().filter((t) => !before.has(t.terminalId));
  if (opened.length === 0) {
    line('No terminal was opened.');
    verdicts.push({ agent, ok: o.ok && o.state !== 'error', why: o.message });
    continue;
  }
  if (o.state === 'signing_in' && o.terminalId !== opened[0].terminalId) {
    verdicts.push({ agent, ok: false, why: 'a terminal opened, but the answer did not name it, so the window cannot bring the panel up on it' });
  }
  for (const t of opened) {
    line(`terminal ${t.terminalId} "${t.title}" shell ${t.shell}; announced as a sign-in (the window brings the panel up): ${signInTerminals().includes(t.terminalId)}`);
    if (!signInTerminals().includes(t.terminalId)) verdicts.push({ agent, ok: false, why: 'the terminal was not announced as a sign-in, so the panel stays shut' });
    line(`typed: ${clean(typed.get(t.terminalId) ?? '(nothing)')}`);
    at(`${agent}: reading the sign-in terminal`);
    const screen = await watchTerminal(t.terminalId, 60_000);
    line('--- what the terminal shows ---');
    line(screen.split('\n').filter((l) => l.trim()).slice(-25).join('\n'));
    line('--- end ---');
    const cmd = /^&\s+'((?:[^']|'')+)'/.exec(clean(typed.get(t.terminalId) ?? ''))?.[1]?.replace(/''/g, "'");
    at(`${agent}: Get-Command in the panel's shell`);
    if (cmd) line(`The panel's PowerShell resolves the command as:\n${await resolveInPanelShell(cmd)}`);
    const loginShown = /https:\/\/\S+/.test(screen) || /Opening browser to sign in/i.test(screen);
    const opened = newSince(browsersBefore, browserPids());
    line(`browser processes started since the press: ${opened.length ? opened.join(', ') : 'none'}`);
    verdicts.push({ agent, ok: loginShown, why: loginShown ? `the login is running in the terminal${opened.length ? ' and opened the browser' : ''}` : 'the terminal shows no login' });
    // The login started in it: what runs now that didn't before the press (the probe the press started has already been stopped).
    const login = LOGIN_IMAGES.flatMap((image) => newSince(image === 'claude.exe' ? claudeBefore : nodeBefore, pidsOf(image)).map((pid) => `${image}:${pid}`));
    at(`${agent}: closing the sign-in terminal`);
    await hub.close(t.terminalId);
    line(`(closed ${t.terminalId})`);
    if (process.platform === 'win32') {
      // Closing a sign-in terminal stops its whole tree: no login may outlive it (PR #355's runs showed one that did).
      at(`${agent}: checking the login stopped with its terminal`);
      let left = login;
      for (let i = 0; i < 10 && left.length; i++) {
        await sleep(500);
        const now = new Set(LOGIN_IMAGES.flatMap((image) => [...pidsOf(image)].map((pid) => `${image}:${pid}`)));
        left = left.filter((p) => now.has(p));
      }
      line(`login processes while the terminal was open: ${login.length ? login.join(', ') : 'none seen'}; still running after it closed: ${left.length ? left.join(', ') : 'none'}`);
      if (left.length) verdicts.push({ agent, ok: false, why: `the login outlived its closed terminal (${left.join(', ')})` });
    }
  }
}

head('Verdicts');
for (const v of verdicts) line(`${v.ok ? 'OK  ' : 'FAIL'} ${v.agent}: ${v.why}`);
at('closing every terminal');
await hub.closeAll?.();
line('(all terminals closed)');
/*
 * A login still waiting for its browser (claude.exe auth login, Codex's,
 * Gemini's) outlives its closed terminal on the runner and holds the step
 * open. Stop what this script started -- and only that.
 */
const passed = verdicts.every((v) => v.ok);
// The verdict is written before the clean-up below, which can stall on a runner (it did with Program Files hidden).
if (process.env.SIGNIN_RESULT_FILE) writeFileSync(process.env.SIGNIN_RESULT_FILE, passed ? 'passed\n' : 'failed\n');
if (process.platform === 'win32') {
  const cleanupEnds = Date.now() + 60_000;
  stopping: for (const [image, before] of STARTED_WITH) {
    const pids = [...newSince(before, pidsOf(image))].filter((pid) => pid !== process.pid);
    if (pids.length === 0) continue;
    if (Date.now() > cleanupEnds) {
      line('(clean-up ran out of time; leaving the rest to the runner)');
      break stopping;
    }
    try {
      // One taskkill per program, for every process of it this run started.
      execFileSync('taskkill.exe', [...pids.flatMap((pid) => ['/pid', String(pid)]), '/t', '/f'], { stdio: 'ignore', timeout: 15_000 });
    } catch {
      /* some were already gone */
    }
    line(`(stopped ${image} ${pids.join(', ')}, started by this run)`);
  }
}
process.exit(passed ? 0 : 1);
