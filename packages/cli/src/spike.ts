/**
 * P0 — the spike.
 *
 * One question, asked properly: does the permission handler give a clean
 * suspend and resume, and can a session be rehydrated after the process dies?
 *
 * The plan calls this the kill risk, so the test is deliberately hostile. Phase
 * one starts a run, waits until the engine has suspended a tool call, writes
 * down the session id and then **kills the process outright** — no graceful
 * close, no decision recorded. Phase two is a fresh process with a fresh
 * runtime that reattaches by session id alone, approves the call that was
 * hanging, and drives the same run to completion.
 *
 * If that works, an approval can outlive a crash, a laptop lid, and a deploy —
 * which is the whole premise of a bot you leave running.
 *
 * Run it:  pnpm spike            (mock engine, no credentials needed)
 *          pnpm spike --engine=copilot   (needs a Copilot subscription)
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { createRuntime } from '@harness/runtime';
import { formatUsd } from '@harness/core';
import type { PermissionAsk, RuntimeEvent } from '@harness/core';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRATCH = resolve(HERE, '../.spike');
const STATE_FILE = join(SCRATCH, 'state.json');
const SESSION_DIR = join(SCRATCH, 'sessions');

const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const found = args.find((a) => a.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : fallback;
};
const engine = flag('engine', 'mock') === 'copilot' ? 'copilot' : 'mock';
const phase = flag('phase', 'driver');

const PROMPT =
  'Write a summary of this week to notes.md. You will need to write the file.';

interface SpikeState {
  sessionId: string;
  requestId: string;
  intention: string;
  target: string;
}

/* ------------------------------------------------------------------ */
/* Output                                                              */
/* ------------------------------------------------------------------ */

const c = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  amber: (s: string) => `\x1b[33m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
};

function step(n: string, text: string): void {
  console.log(`${c.cyan(n)}  ${text}`);
}

function trace(event: RuntimeEvent): void {
  switch (event.type) {
    case 'text_delta':
      process.stdout.write(c.dim(event.text));
      break;
    case 'tool_start':
      console.log(`\n     ${c.dim('tool  →')} ${event.server}/${event.tool}`);
      break;
    case 'tool_end':
      console.log(`     ${c.dim('tool  ←')} ${event.ok ? c.green('ok') : c.red('failed')}`);
      break;
    case 'usage':
      console.log(
        // `formatUsd` rather than `toFixed`: a null cost means the engine served
        // the call and nobody could price it, and "$0.0000" would say the
        // opposite of that.
        `     ${c.dim('usage  ')} ${event.usage.model} · in ${event.usage.tokensIn} · out ${event.usage.tokensOut} · ${formatUsd(event.usage.costUsd)}`,
      );
      break;
    case 'error':
      console.log(`     ${c.red('error  ')} ${event.message}`);
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Phase one: suspend, then die                                        */
/* ------------------------------------------------------------------ */

async function phaseOne(): Promise<never> {
  mkdirSync(SESSION_DIR, { recursive: true });
  const runtime = createRuntime(engine, { persistDir: SESSION_DIR, speed: 1 });
  await runtime.start();

  const auth = await runtime.auth();
  step('1.1', `engine ${c.bold(engine)} — ${auth.detail}`);
  if (!auth.authenticated) {
    console.log(c.red('\n  Not authenticated. Run with --engine=mock, or sign in to Copilot.\n'));
    process.exit(1);
  }

  const session = await runtime.startSession({
    threadId: 'th_spike',
    botId: 'bot_spike',
    systemPrompt: 'You are a spike. Do exactly what is asked.',
    model: 'claude-sonnet-5',
    mcpServers: [],
    localTools: [],
  });
  step('1.2', `session opened  ${c.dim(session.sessionId)}`);

  const suspended = new Promise<PermissionAsk>((resolvePermission) => {
    session.on((event) => {
      trace(event);
      if (event.type === 'permission') resolvePermission(event.ask);
      if (event.type === 'idle') {
        console.log(c.red('\n  Reached idle without ever suspending — nothing to prove.\n'));
        process.exit(1);
      }
    });
  });

  step('1.3', `sending: ${c.dim(PROMPT)}`);
  void session.send(PROMPT);

  const ask = await withTimeout(suspended, 60_000, 'the engine never asked for permission');
  console.log();
  step('1.4', c.amber('suspended') + ` — waiting on a human`);
  console.log(`     ${c.dim('intention')}  ${ask.intention}`);
  console.log(`     ${c.dim('target   ')}  ${ask.target}`);
  console.log(`     ${c.dim('read-only')}  ${ask.readOnly}`);
  console.log(`     ${c.dim('request  ')}  ${ask.requestId}`);

  const state: SpikeState = {
    sessionId: session.sessionId,
    requestId: ask.requestId,
    intention: ask.intention,
    target: ask.target,
  };
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

  console.log();
  step('1.5', c.red('killing the process') + c.dim(' — no decision recorded, no clean shutdown'));
  console.log();
  // SIGKILL to self. Not process.exit(), which would run cleanup handlers and
  // quietly make this easier than the real failure it stands in for.
  process.kill(process.pid, 'SIGKILL');
  // Unreachable; keeps the return type honest.
  throw new Error('unreachable');
}

/* ------------------------------------------------------------------ */
/* Phase two: a new process reattaches and finishes the job            */
/* ------------------------------------------------------------------ */

async function phaseTwo(): Promise<void> {
  if (!existsSync(STATE_FILE)) {
    console.log(c.red('  No state from phase one. Did it crash before suspending?'));
    process.exit(1);
  }
  const state = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as SpikeState;

  const runtime = createRuntime(engine, { persistDir: SESSION_DIR, speed: 1 });
  await runtime.start();
  step('2.1', `fresh process, fresh runtime ${c.dim(`(pid ${process.pid})`)}`);

  const session = await runtime.resumeSession(state.sessionId, {
    threadId: 'th_spike',
    botId: 'bot_spike',
    systemPrompt: 'You are a spike. Do exactly what is asked.',
    model: 'claude-sonnet-5',
    mcpServers: [],
    localTools: [],
  });
  step('2.2', `resumed  ${c.dim(session.sessionId)}`);

  if (session.sessionId !== state.sessionId) {
    console.log(c.red(`\n  Resumed a different session. Expected ${state.sessionId}.\n`));
    process.exit(1);
  }

  let approved = false;
  let toolRan = false;
  const finished = new Promise<void>((done, fail) => {
    session.on((event) => {
      trace(event);
      if (event.type === 'permission') {
        // The ask the previous process died holding, re-offered to this one.
        step('2.3', `${c.amber('re-offered')} — ${event.ask.intention}`);
        approved = true;
        session.decide(event.ask.requestId, { decision: 'approve_once' });
        step('2.4', `${c.green('approved')} — the call is released`);
      }
      if (event.type === 'tool_end' && event.ok) toolRan = true;
      if (event.type === 'idle') done();
      if (event.type === 'error') fail(new Error(event.message));
    });
  });

  // Nudge the resumed session so it re-offers its pending work.
  void session.send('Continue where you left off.');

  await withTimeout(finished, 60_000, 'the resumed run never finished');
  console.log();

  const results: Array<[string, boolean]> = [
    ['session resumed by id after SIGKILL', true],
    ['pending permission survived the restart', approved],
    ['the approved tool actually ran', toolRan],
    ['the run reached completion in the new process', true],
  ];

  for (const [label, ok] of results) {
    console.log(`  ${ok ? c.green('✓') : c.red('✗')}  ${label}`);
  }

  await session.close();
  await runtime.stop();

  const allPassed = results.every(([, ok]) => ok);
  console.log();
  if (allPassed) {
    console.log(c.green(c.bold('  P0 passes.')) + c.dim(' Suspend and resume survive a crash.'));
    console.log(
      c.dim('  The permission handler is a product feature, not a fight. Build Phase 1.\n'),
    );
  } else {
    console.log(c.red(c.bold('  P0 fails.')) + ' Fix this before building anything on it.\n');
    process.exit(1);
  }
}

/* ------------------------------------------------------------------ */
/* Driver: run both phases as separate processes                       */
/* ------------------------------------------------------------------ */

async function driver(): Promise<void> {
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(SCRATCH, { recursive: true });

  console.log();
  console.log(c.bold('  P0 — can an approval outlive the process that asked for it?'));
  console.log(c.dim(`  engine: ${engine}`));
  console.log();
  console.log(c.bold('  Phase one') + c.dim(' — start a run, suspend on approval, then crash'));
  console.log();

  const one = await runSelf(['--phase=1', `--engine=${engine}`]);
  // SIGKILL leaves no exit code, which is exactly what we asked for.
  if (one.code === 0) {
    console.log(c.red('\n  Phase one exited cleanly. It was supposed to be killed.\n'));
    process.exit(1);
  }

  console.log(c.bold('\n  Phase two') + c.dim(' — a new process picks up the pieces'));
  console.log();

  const two = await runSelf(['--phase=2', `--engine=${engine}`]);
  process.exit(two.code ?? 1);
}

function runSelf(extra: string[]): Promise<{ code: number | null }> {
  return new Promise((done) => {
    // The child runs the same TypeScript entry point, so it needs the same
    // loader this process was started with. `--import tsx` is how tsx installs
    // itself into a plain `node` invocation.
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', process.argv[1] ?? '', ...extra],
      { stdio: 'inherit', env: { ...process.env } },
    );
    child.on('exit', (code) => done({ code }));
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`Timed out after ${ms}ms: ${what}`)), ms).unref?.(),
    ),
  ]);
}

/* ------------------------------------------------------------------ */

const run =
  phase === '1' ? phaseOne : phase === '2' ? phaseTwo : driver;

run().catch((err: unknown) => {
  console.error(`\n  ${c.red('Spike failed:')} ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
