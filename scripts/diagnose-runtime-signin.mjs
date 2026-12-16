#!/usr/bin/env node
/**
 * Press Settings › Runtime's buttons for real, the way the installed app does,
 * and print what happened at every step.
 *
 *   node scripts/diagnose-runtime-signin.mjs --packaged                 # as the installed app: its own Node only
 *   node scripts/diagnose-runtime-signin.mjs --packaged --only=claude-code
 *   node scripts/diagnose-runtime-signin.mjs --packaged --no-git        # also as a computer without Git for Windows
 *   node scripts/diagnose-runtime-signin.mjs --packaged --receipts      # every agent: install, set up, one change, its receipt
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
 *
 * --receipts (Track C: every agent, the same trust layer). For Claude Code,
 * Codex, GitHub Copilot and Hermes: Check again and Install from Settings,
 * Hermes's own setup ("Set up" opens `hermes acp --setup`), then one real
 * turn of the agent's own program inside Lobstack -- the real orchestrator,
 * a real repository -- asked to make one small file. A stand-in model on
 * this computer answers it (stub-model.mjs), so no account is needed: the
 * agent's own settings in a scratch home point it there. Passes when the
 * change was put on an approval card first, the file was made, and the
 * receipt has the step in plain words with the yes under it
 * (receipt-check.mjs). Copilot has no way to use a stand-in model and the
 * runner has no Copilot account, so its real turn is skipped and said so.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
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
const RECEIPTS = args.includes('--receipts');
const ONLY = (args.find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? (RECEIPTS ? 'claude-code,codex,copilot,hermes' : 'claude-code,codex,gemini')).split(',').filter(Boolean);
const scratch = mkdtempSync(join(tmpdir(), 'lobstack-signin-'));
/*
 * --receipts: the agents' own settings live in a home of the run's own, so
 * pointing them at the stand-in model touches nothing of the computer's.
 * Set before the engine is made: it starts agents with the environment it
 * was made with.
 */
const RECEIPT_HOME = join(scratch, 'home');
if (RECEIPTS) {
  mkdirSync(RECEIPT_HOME, { recursive: true });
  process.env.HOME = RECEIPT_HOME;
  process.env.USERPROFILE = RECEIPT_HOME;
}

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

/*
 * Hermes on Windows stopped in its first Git Bash start (its `_bash_starts`
 * probe, run with Python's subprocess, never returned: the stack dumps
 * showed it). That probe, made the way Hermes makes it -- from a Python
 * that Node started -- four ways: with the environment an agent gets
 * (acp.ts `agentEnv`) or the whole one, and with Python's stdin a pipe from
 * Node (as the agent's is) or nothing. Each is given 40 s; which ones hang
 * says why.
 */
async function gitBashProbes() {
  const { agentEnv } = await load('packages/runtime/src/acp.ts');
  const { spawn } = await import('node:child_process');
  const python = join(dataDir, 'acp-adapters', 'hermes-0.19.0', 'Scripts', 'python.exe');
  const bash = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe');
  if (!existsSync(python) || !existsSync(bash)) {
    line(`Git Bash probes skipped: python ${existsSync(python)}, bash ${existsSync(bash)}`);
    return;
  }
  const code = [
    'import subprocess, sys, time',
    't = time.time()',
    'try:',
    `    r = subprocess.run([r"${bash}", "--noprofile", "--norc", "-c", "/usr/bin/true; /usr/bin/cat --version >/dev/null"], capture_output=True, text=True, timeout=15, creationflags=0x08000000)`,
    '    print("exit", r.returncode, round(time.time() - t, 1), (r.stderr or "")[:300].replace("\\n", " | "))',
    'except Exception as e:',
    '    print("error", type(e).__name__, round(time.time() - t, 1), str(e)[:300])',
  ].join('\n');
  for (const [envName, env] of [['agent environment', agentEnv(process.env)], ['whole environment', { ...process.env }]]) {
    for (const stdin of ['pipe', 'ignore']) {
      const said = await new Promise((resolve) => {
        const child = spawn(python, ['-c', code], { env, stdio: [stdin, 'pipe', 'pipe'], windowsHide: true });
        let out = '';
        child.stdout.on('data', (d) => (out += d));
        child.stderr.on('data', (d) => (out += d));
        const timer = setTimeout(() => {
          try {
            execFileSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', timeout: 15_000 });
          } catch {
            /* gone */
          }
          resolve(`HUNG (no answer in 40 s) ${out.trim()}`);
        }, 40_000);
        child.on('exit', () => {
          clearTimeout(timer);
          resolve(out.trim() || '(nothing)');
        });
      });
      line(`Git Bash probe, ${envName}, stdin ${stdin}: ${said}`);
    }
  }
  /*
   * As Hermes really is: a thread blocked reading stdin (acp/stdio.py) while
   * the main thread starts Git Bash, which is handed that same stdin. Without
   * the guard Lobstack puts in its Hermes (hermesInstall.ts) the start waits
   * on the read; with it, it must not, and the reading thread must still get
   * the line Node sends afterwards.
   */
  const { ACP_STDIN_GUARD } = await load('packages/runtime/src/hermesInstall.ts');
  const hermesLike = (guard) =>
    [
      'import subprocess, sys, threading, time',
      ...(guard ? ["sys.argv = ['hermes', 'acp']", `exec(${JSON.stringify(ACP_STDIN_GUARD)})`] : []),
      'got = []',
      'threading.Thread(target=lambda: got.append(sys.stdin.buffer.readline()), daemon=True).start()',
      'time.sleep(1)',
      't = time.time()',
      'try:',
      `    r = subprocess.run([r"${bash}", "--noprofile", "--norc", "-c", "/usr/bin/true; /usr/bin/cat --version >/dev/null"], capture_output=True, text=True, timeout=15, creationflags=0x08000000)`,
      '    print("bash exit", r.returncode, round(time.time() - t, 1), flush=True)',
      'except Exception as e:',
      '    print("bash error", type(e).__name__, round(time.time() - t, 1), flush=True)',
      'for _ in range(100):',
      '    if got: break',
      '    time.sleep(0.1)',
      'print("stdin line", got[0] if got else None, flush=True)',
    ].join('\n');
  for (const guard of [false, true]) {
    const said = await new Promise((resolve) => {
      const child = spawn(python, ['-c', hermesLike(guard)], { env: agentEnv(process.env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      child.stdout.on('data', (d) => {
        out += d;
        // The line the reading thread waits for, once Git Bash has had its go.
        if (/bash (exit|error)/.test(out) && !child.stdin.writableEnded) child.stdin.end('{"hello":1}\n');
      });
      child.stderr.on('data', (d) => (out += d));
      const timer = setTimeout(() => {
        try {
          execFileSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', timeout: 15_000 });
        } catch {
          /* gone */
        }
        resolve(`HUNG (no answer in 40 s) ${out.trim().replace(/\s+/g, ' ')}`);
      }, 40_000);
      child.on('exit', () => {
        clearTimeout(timer);
        resolve(out.trim().replace(/\s+/g, ' ') || '(nothing)');
      });
    });
    line(`Git Bash start while another thread reads stdin, ${guard ? 'with' : 'without'} Lobstack's guard: ${said}`);
  }
  const kept = Object.keys(agentEnv(process.env)).sort();
  line(`the agent environment keeps: ${kept.join(', ')}`);
}

/*
 * --receipts: Settings' Install and Check again (and Hermes's Set up), then
 * one real turn to its receipt. See the header.
 */
if (RECEIPTS) {
  const { receiptCheck, pointAgentAtStub, haveGit, hermesStackDumps, FILE, TEXT } = await import(pathToFileURL(join(ROOT, 'scripts', 'receipt-check.mjs')).href);
  const { startStubModel } = await import(pathToFileURL(join(ROOT, 'scripts', 'stub-model.mjs')).href);
  if (!haveGit()) {
    verdicts.push({ agent: 'receipts', ok: false, why: 'Git is needed for the test repository and is not on this computer' });
  }
  for (const agent of ONLY) {
    if (!haveGit()) break;
    head(`${agent}: install, set up, one change, its receipt`);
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
    if (agent === 'copilot') {
      // No stand-in model for Copilot, and no Copilot account here.
      line('A real Copilot turn needs a GitHub Copilot sign-in, which this runner does not have, and Copilot cannot use a stand-in model.');
      line('Proved here: it installs from Settings. Proved by the tests: its turn, with recorded shapes (runtime acpRecorded.test.ts, server outsideAgentReceipts.test.ts).');
      verdicts.push({ agent, ok: true, why: 'installed from Settings; its real turn was not run (no Copilot account on this runner)' });
      continue;
    }
    if (agent === 'hermes') {
      // Hermes not set up yet: Set up opens its own setup, `hermes acp --setup`, where the person picks their model account.
      const before = new Set(hub.list().map((t) => t.terminalId));
      at('hermes: Set up');
      const o = await Promise.race([press(agent, 'sign_in'), sleep(120_000).then(() => null)]);
      line(`Set up -> ${JSON.stringify(o ? { ok: o.ok, state: o.state, message: o.message } : 'no answer in 120s')}`);
      const opened = hub.list().filter((t) => !before.has(t.terminalId));
      const typedLine = opened.map((t) => clean(typed.get(t.terminalId) ?? '')).join(' | ');
      line(`typed: ${typedLine || '(nothing)'}`);
      const setupOk = Boolean(o && o.ok && o.state === 'signing_in' && /--setup/.test(typedLine) && /model account/.test(o.message));
      verdicts.push({ agent: 'hermes setup', ok: setupOk, why: setupOk ? 'Set up opened Hermes’s own setup in the terminal, and said it is the person’s own model account' : 'Set up did not open `hermes acp --setup`' });
      for (const t of opened) hub.close(t.terminalId);
    }
    const stub = await startStubModel({ file: FILE, text: TEXT });
    const extra = pointAgentAtStub(agent, RECEIPT_HOME, stub.url);
    for (const [k, v] of Object.entries(extra)) process.env[k] = v;
    if (agent === 'hermes') {
      at('hermes: Check again, set up');
      const again = await press(agent, 'check');
      line(`Check again, set up -> ${JSON.stringify({ ok: again.ok, state: again.state, message: again.message })}`);
    }
    if (agent === 'hermes' && process.platform === 'win32') await gitBashProbes();
    if (agent === 'hermes') {
      const hooked = hermesStackDumps(join(dataDir, 'acp-adapters'));
      line(`Hermes stack dumps every 45s: ${hooked ? 'on' : 'could not be set up'}`);
    }
    at(`${agent}: one change, to its receipt`);
    const t0 = Date.now();
    const r = await receiptCheck({ agent, dataDir: scratch, log: line }).catch((err) => ({ ok: false, why: `the run could not be made: ${err?.stack ?? err}` }));
    line(`model calls the stand-in answered: ${stub.calls.length} (${[...new Set(stub.calls.map((c) => c.api))].join(', ')})`);
    await stub.close();
    if (r.receipt) {
      line(`--- the receipt (${Math.round((Date.now() - t0) / 1000)}s) ---`);
      line(`ran on: ${r.receipt.ranOn}; cost: ${r.receipt.plan ?? 'billed through Lobstack'}; time: ${r.receipt.time}`);
      for (const [i, st] of r.receipt.steps.entries()) line(`  ${i + 1}. ${st.title}${st.failed ? ' (did not work)' : ''}${st.approval ? ` -- ${st.approval}` : ''}`);
      line(`changed: ${r.receipt.changed}; approvals: ${r.receipt.approvals}`);
      line(`reply: ${String(r.receipt.reply).slice(0, 200)}`);
      if (r.receipt.error) line(`run error: ${r.receipt.error}`);
      line(`calls: ${r.receipt.raw.join(', ')}`);
      if (process.env.RECEIPTS_OUT) {
        mkdirSync(process.env.RECEIPTS_OUT, { recursive: true });
        writeFileSync(join(process.env.RECEIPTS_OUT, `${agent}.json`), JSON.stringify({ agent, ...r }, null, 2));
      }
    }
    verdicts.push({ agent, ok: r.ok, why: r.why });
    // Hermes keeps its own log (DEBUG here) and the stack dumps: printed when its turn didn't end, and kept with the receipts.
    if (agent === 'hermes' && extra.HERMES_HOME) {
      const logs = join(extra.HERMES_HOME, 'logs');
      if (process.env.RECEIPTS_OUT && existsSync(logs)) cpSync(logs, join(process.env.RECEIPTS_OUT, 'hermes-logs'), { recursive: true });
      if (!r.ok) {
        for (const [name, n] of [['errors.log', 40], ['agent.log', 80], ['stacks.txt', 120]]) {
          const f = join(logs, name);
          if (!existsSync(f)) continue;
          line(`--- Hermes's ${name}, last lines ---`);
          line(clean(readFileSync(f, 'utf8')).split('\n').filter((l) => l.trim() && !/hermes_cli\.plugins/.test(l)).slice(-n).join('\n'));
        }
      }
    }
  }
}

for (const agent of RECEIPTS ? [] : ONLY) {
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
