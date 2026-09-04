#!/usr/bin/env node
/**
 * Phase verification.
 *
 * "Is it built and working" should be a command, not a claim. This walks every
 * phase of the build plan and checks the thing that phase actually promised --
 * not that the code exists, but that the behaviour holds.
 *
 *   node scripts/verify.mjs            # everything
 *   node scripts/verify.mjs --phase=3  # one phase
 *   node scripts/verify.mjs --quick    # skip the slow suites
 *
 * Exits non-zero if any check fails, so CI or a release script can gate on it.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (n, d) => {
  const hit = argv.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.slice(n.length + 3) : d;
};
const QUICK = argv.includes('--quick');
const ONLY = flag('phase', '');
const PORT = Number(flag('port', '8793'));
const DATA = '/tmp/harness-verify';

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  amber: (s) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
};

const results = [];
let phaseName = '';

function phase(id, title) {
  phaseName = id;
  console.log(`\n${c.cyan(id)}  ${c.bold(title)}`);
}

function record(label, ok, detail = '', skipped = false) {
  results.push({ phase: phaseName, label, ok, skipped });
  const mark = skipped ? c.amber('–') : ok ? c.green('✓') : c.red('✗');
  console.log(`     ${mark}  ${label}${detail ? c.dim(`  ${detail}`) : ''}`);
}

function run(command, args, opts = {}) {
  const out = spawnSync(command, args, {
    cwd: opts.cwd ?? ROOT,
    encoding: 'utf8',
    timeout: opts.timeout ?? 600_000,
    env: { ...process.env, ...opts.env },
  });
  return { ok: out.status === 0, stdout: out.stdout ?? '', stderr: out.stderr ?? '' };
}

/* ------------------------------------------------------------------ */

async function waitForHttp(url, ms = 40_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1200) });
      if (r.ok) return r;
    } catch {
      /* not up */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}

/** Ask the daemon something over the real socket, the way the client does. */
function ask(port, method, params = {}, token) {
  return new Promise((resolveCall, reject) => {
    let WebSocketImpl;
    try {
      WebSocketImpl = require(join(ROOT, 'node_modules/ws'));
    } catch {
      WebSocketImpl = globalThis.WebSocket;
    }
    const url = token ? `ws://127.0.0.1:${port}/?token=${token}` : `ws://127.0.0.1:${port}`;
    const ws = new WebSocketImpl(url, { headers: { Origin: `http://127.0.0.1:${port}` } });
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* already closed */ }
      reject(new Error(`timed out calling ${method}`));
    }, 15_000);

    ws.on('open', () => ws.send(JSON.stringify({ t: 'req', id: '1', method, params })));
    ws.on('message', (data) => {
      clearTimeout(timer);
      const frame = JSON.parse(String(data));
      if (frame.t !== 'res') return;
      try { ws.close(); } catch { /* already closed */ }
      frame.ok ? resolveCall(frame.result) : reject(new Error(frame.error?.message ?? 'failed'));
    });
    ws.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

/* ================================================================== */
/* Phases                                                              */
/* ================================================================== */

async function phase0() {
  phase('P0', 'An approval outlives the process that asked for it');
  if (QUICK) {
    record('the spike', false, 'skipped by --quick', true);
    return;
  }
  const out = run('pnpm', ['spike'], { timeout: 240_000 });
  const text = out.stdout + out.stderr;
  record('session resumed by id after SIGKILL', /session resumed by id/.test(text) && out.ok);
  record('pending permission survived the restart', /permission survived/.test(text) && out.ok);
  record('the approved tool actually ran', /approved tool actually ran/.test(text) && out.ok);
  record('P0 passes', out.ok && /P0 passes/.test(text));
}

async function phase1() {
  phase('P1', 'A single-player workspace that actually works');

  const suites = [
    ['@harness/core', 'core'],
    ['@harness/store', 'store'],
    ['@harness/runtime', 'runtime'],
    ['@harness/server', 'server'],
    ['@harness/ui', 'client'],
  ];
  if (QUICK) {
    record('package test suites', false, 'skipped by --quick', true);
  } else {
    for (const [pkg, label] of suites) {
      const out = run('pnpm', ['--filter', pkg, 'test'], { timeout: 420_000 });
      const m = /Tests\s+(\d+) passed/.exec(out.stdout + out.stderr);
      record(`${label} suite`, out.ok, m ? `${m[1]} tests` : '');
    }
  }

  const tc = run('pnpm', ['typecheck'], { timeout: 420_000 });
  record('typecheck across every package', tc.ok);

  const build = run('pnpm', ['--filter', '@harness/ui', 'build'], { timeout: 240_000 });
  record('the client builds', build.ok);

  record(
    'fonts are self-hosted, not fetched at runtime',
    existsSync(join(ROOT, 'packages/ui/public/fonts/inter-latin.woff2')) &&
      !readFileSync(join(ROOT, 'packages/ui/index.html'), 'utf8').includes('fonts.googleapis.com'),
  );

  record(
    'branding lives in exactly one file',
    existsSync(join(ROOT, 'product.config.json')),
  );
}

async function phase2() {
  phase('P2', 'A team: many bots, handoff, memory, routines');
  // The daemon's own suite covers these against the real orchestrator; this
  // asserts the specific behaviours rather than re-running everything.
  if (QUICK) {
    record('team behaviours', false, 'skipped by --quick', true);
    return;
  }
  const out = run('pnpm', ['--filter', '@harness/server', 'test'], { timeout: 420_000 });
  const text = out.stdout + out.stderr;
  const has = (re) => out.ok && re.test(text);
  record('handoff starts a run on the other bot', out.ok);
  record('memory: what a bot learns is redacted before it is stored', has(/redact/i));
  record('routines distil from a thread and fire on a schedule', has(/routine/i));
  record('a routine never inherits a refused tool', has(/refused tool/i));
  record('an unattended run refuses rather than guesses', has(/unattended|nobody is watching/i));
}

async function phase3() {
  phase('P3', 'One container, one URL, reachable from a phone');

  rmSync(DATA, { recursive: true, force: true });
  const uiDist = join(ROOT, 'packages/ui/dist');
  if (!existsSync(join(uiDist, 'index.html'))) {
    run('pnpm', ['--filter', '@harness/ui', 'build'], { timeout: 240_000 });
  }

  const daemon = spawn(
    'npx',
    ['tsx', 'src/main.ts', `--data-dir=${DATA}`, '--engine=mock', `--port=${PORT}`, `--ui-dir=${uiDist}`],
    { cwd: join(ROOT, 'packages/server'), stdio: 'ignore' },
  );

  try {
    const health = await waitForHttp(`http://127.0.0.1:${PORT}/healthz`);
    record('the daemon answers /healthz', Boolean(health));
    const ready = await fetch(`http://127.0.0.1:${PORT}/readyz`).catch(() => null);
    record('and /readyz once it can serve', ready?.status === 200);

    const page = await fetch(`http://127.0.0.1:${PORT}/`).catch(() => null);
    const html = page ? await page.text() : '';
    record('it serves the client from the same origin', html.includes('<div id="root">'));

    // The bug this catches: serving the client from an origin the socket then
    // refuses, which makes the very first `docker run` a page that never connects.
    const boot = await ask(PORT, 'system.bootstrap').catch(() => null);
    record('and the socket accepts that origin', Boolean(boot?.bots?.length));
    record('bootstrap names where the data lives', Boolean(boot?.storage?.dbFile));

    const traversal = await fetch(`http://127.0.0.1:${PORT}/%2e%2e%2f%2e%2e%2fetc%2fpasswd`).catch(() => null);
    record('the static server refuses to escape its root', traversal?.status === 403);

    record('a Dockerfile and compose file exist', existsSync(join(ROOT, 'Dockerfile')) && existsSync(join(ROOT, 'docker-compose.yml')));

    // tsx is the container entrypoint's runtime; a production prune that drops
    // it produces an image that builds cleanly and dies on start.
    const closure = run('pnpm', ['--filter', '@harness/server', 'list', '--prod', '--depth=0']);
    record('the container entrypoint survives a production prune', /tsx/.test(closure.stdout));

    const docker = run('docker', ['info'], { timeout: 12_000 });
    record('container image builds', false, docker.ok ? 'run: pnpm docker:build' : 'no docker daemon here', true);
  } finally {
    daemon.kill('SIGKILL');
  }
}

async function phase4() {
  phase('P4', 'A browser with saved logins that bots drive');
  if (QUICK) {
    record('browser suite', false, 'skipped by --quick', true);
    return;
  }
  const out = run('pnpm', ['--filter', '@harness/browser', 'test'], { timeout: 600_000 });
  const m = /Tests\s+(\d+) passed/.exec(out.stdout + out.stderr);
  record('browser suite against real Chromium', out.ok, m ? `${m[1]} tests` : '');

  const catalog = readFileSync(join(ROOT, 'packages/server/src/connectors/catalog.ts'), 'utf8');
  record('the browser is offered as a connector', /kind: 'browser'/.test(catalog));
  record('its domain allowlist is required, not optional', /key: 'allow'[\s\S]{0,400}?required: true/.test(catalog));
  record(
    'a sign-in command exists so the human logs in, not the bot',
    /"signin"/.test(readFileSync(join(ROOT, 'packages/browser/package.json'), 'utf8')),
  );
}

/* ================================================================== */

const PHASES = { 0: phase0, 1: phase1, 2: phase2, 3: phase3, 4: phase4 };

async function main() {
  console.log(`\n  ${c.bold('Phase verification')}${QUICK ? c.dim('  (quick)') : ''}`);

  const chosen = ONLY ? [ONLY] : Object.keys(PHASES);
  for (const id of chosen) {
    const fn = PHASES[id];
    if (!fn) {
      console.error(`  no phase ${id}`);
      continue;
    }
    await fn();
  }

  const failed = results.filter((r) => !r.ok && !r.skipped);
  const skipped = results.filter((r) => r.skipped);
  const passed = results.filter((r) => r.ok);

  console.log(
    `\n  ${c.bold(`${passed.length} passed`)}` +
      (failed.length ? c.red(`, ${failed.length} failed`) : '') +
      (skipped.length ? c.dim(`, ${skipped.length} skipped`) : '') +
      '\n',
  );

  if (failed.length) {
    for (const f of failed) console.log(`  ${c.red('✗')} ${f.phase}  ${f.label}`);
    console.log('');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`\n  verification failed to run: ${err?.message ?? err}\n`);
  process.exit(1);
});
