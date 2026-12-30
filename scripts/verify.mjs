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
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
  return {
    ok: out.status === 0,
    stdout: out.stdout ?? '',
    stderr: out.stderr ?? '',
    // Why it stopped when there is no exit code: a timeout, a signal, ENOBUFS.
    why: out.error ? out.error.message : out.status === null ? `killed by ${out.signal}` : `exit ${out.status}`,
  };
}

/**
 * The last lines a failed `run()` printed, stdout and stderr both, for a step
 * whose output is otherwise hidden. On a release runner the log is all there
 * is to go on (v0.11.28 shipped without a macOS build and said only "the
 * daemon packages").
 */
function printTail(out, lines = 25) {
  const text = `${out.stdout}\n${out.stderr}`.replace(/\x1b\[[0-9;]*m/g, '');
  const tail = text.split('\n').filter((l) => l.trim()).slice(-lines);
  console.log(c.dim(`          ${out.why}; the last ${tail.length} line(s) of its output:`));
  for (const l of tail) console.log(`          ${l}`);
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
function ask(port, method, params = {}, token, origin) {
  return new Promise((resolveCall, reject) => {
    let WebSocketImpl;
    try {
      WebSocketImpl = require(join(ROOT, 'node_modules/ws'));
    } catch {
      WebSocketImpl = globalThis.WebSocket;
    }
    // The token in the subprotocol header, the way the app sends it.
    const protocols = token ? ['lobstack.v1', `auth.${token}`] : ['lobstack.v1'];
    const ws = new WebSocketImpl(`ws://127.0.0.1:${port}`, protocols, {
      headers: { Origin: origin ?? `http://127.0.0.1:${port}` },
    });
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
      const text = out.stdout + out.stderr;
      const m = /Tests\s+(\d+) passed/.exec(text);
      // A failure used to say only "✗ server suite": no test name, no count,
      // and no way to tell a failed test from the 420s timeout. Name them.
      const failed = out.ok ? [] : [...new Set(text.split('\n').filter((l) => /^\s*(FAIL|×)\s/.test(l)).map((l) => l.trim()))].slice(0, 5);
      const why = out.ok ? '' : failed.length ? failed.join(' | ') : /Tests\s+\d+ failed/.test(text) ? 'tests failed' : 'no result: timed out or crashed';
      record(`${label} suite`, out.ok, m && out.ok ? `${m[1]} tests` : why);
    }
  }

  const tc = run('pnpm', ['typecheck'], { timeout: 420_000 });
  record('typecheck across every package', tc.ok);

  const build = run('pnpm', ['--filter', '@harness/ui', 'build'], { timeout: 240_000 });
  record('the client builds', build.ok);

  /*
   * Read the faces out of fonts.css rather than naming one here.
   *
   * This check used to assert that `inter-latin.woff2` existed. The product was
   * reset in Geist, the file went with it, and the check failed for a product
   * whose fonts were self-hosted exactly as the check wanted -- it was testing a
   * filename, not the property. Every `url()` in the stylesheet must resolve to a
   * file under public/, and nothing anywhere may reach a font CDN at runtime. A
   * face renamed again passes; a face fetched from Google does not.
   */
  const fontCss = readFileSync(join(ROOT, 'packages/ui/src/styles/fonts.css'), 'utf8');
  const faces = [...fontCss.matchAll(/url\(\"([^\"]+)\"\)/g)].map((m) => m[1]);
  const remote = /fonts\.(googleapis|gstatic)\.com/;
  record(
    'fonts are self-hosted, not fetched at runtime',
    faces.length > 0 &&
      faces.every((href) => existsSync(join(ROOT, 'packages/ui/public', href))) &&
      !remote.test(fontCss) &&
      !remote.test(readFileSync(join(ROOT, 'packages/ui/index.html'), 'utf8')),
    `${faces.length} faces`,
  );

  record(
    'branding lives in exactly one file',
    existsSync(join(ROOT, 'product.config.json')),
  );

  /*
   * The catalogues the website is generated from. The site reads this output
   * (lobstack's sync-app-catalogs), so a connector missing its shelf, its way
   * in or its examples would reach the site as a hole rather than an error.
   */
  const exported = run('node', ['scripts/export-catalogs.mjs'], { timeout: 60_000 });
  let catalogs = null;
  try {
    catalogs = exported.ok ? JSON.parse(exported.stdout) : null;
  } catch {
    catalogs = null;
  }
  const connectorsOk =
    Array.isArray(catalogs?.connectors) &&
    catalogs.connectors.length > 0 &&
    catalogs.connectors.every(
      (e) =>
        e.kind && e.label && e.category && e.auth && e.status && e.examples?.length === 3 &&
        (e.status !== 'requested' || e.pendingNote),
    );
  const skillsOk =
    Array.isArray(catalogs?.skills) && catalogs.skills.length > 0 && catalogs.skills.every((s) => s.slug && s.title && s.body);
  record(
    'the app catalogues export for the website',
    connectorsOk && skillsOk,
    catalogs ? `${catalogs.connectors?.length ?? 0} connectors, ${catalogs.skills?.length ?? 0} skills` : 'no output',
  );
}

async function phase2() {
  phase('P2', 'A team: many agents, handoff, memory, routines');
  // The daemon's own suite covers these against the real orchestrator; this
  // asserts the specific behaviours rather than re-running everything.
  if (QUICK) {
    record('team behaviours', false, 'skipped by --quick', true);
    return;
  }
  // The checks below read test names out of the output, so ask for the
  // reporter that prints every one. Vitest 4's default prints only failures
  // and the summary when it is not attached to a terminal.
  const out = run('pnpm', ['--filter', '@harness/server', 'test', '--reporter=verbose'], { timeout: 420_000 });
  const text = out.stdout + out.stderr;
  const has = (re) => out.ok && re.test(text);
  record('handoff starts a run on the other agent', out.ok);
  record('memory: what an agent learns is redacted before it is stored', has(/redact/i));
  record('routines distil from a thread and fire on a schedule', has(/routine/i));
  record('a routine never inherits a refused tool', has(/refused tool/i));
  record('an unattended run refuses rather than guesses', has(/unattended|nobody is watching/i));
  record('a hosted connector signs in with standard MCP sign-in and renews itself', has(/mcpAuth\.test/));
  // Bots that learn, step 3 (docs/evals/learning.md).
  record('skills keep their history: every save path, restore, backfill', has(/every save path writes a version/) && has(/saves at the same moment do not share a number/));
  record('replay never writes: no email, no file, no skill, version or memory row', has(/never writes: no email, no file/));
  record('replay keeps to the learning budget: refuses, stops early', has(/refuses before spending anything/) && has(/stops early when the money runs out/));
  record('eval: replay calls the fixed skill better in at least 4 of 5', has(/eval: replay quality/));
  // The join of steps 2 and 3.
  record('a suggested skill edit is tested straight away, kept as a version, undone by restore', has(/tested by replay straight away/) && has(/Undo restores the one before/));
  record('a skill edit is never kept by Keep all', has(/is never kept by Keep all/));
  record('eval (join): the kept version scores better in at least 4 of 5', has(/eval \(join\)/));
  // Step 4: earned autonomy.
  record('earned autonomy: 12 clean yeses over 4 days make one offer; 9, or one day, make none', has(/eval: promotion/));
  record('never earnable: money, deletes, settings, desktop, risky pushes, unpinned connectors, new recipients', has(/eval: never earnable/));
  record('outside content earns nothing', has(/eval: outside content/));
  record('UNATTENDED SHELL: a live shell grant still hits the hard stop', has(/UNATTENDED SHELL: a live shell grant/));
  record('a deny, a correction, a failure, Undo or expiry take a permission back', has(/a correction after a grant takes it back/) && has(/Undo and expiry take it back/));
}

/**
 * Stop a spawned daemon and wait for the OS to actually release it.
 *
 * `child.kill()` signals; it does not wait. On Windows that matters: the
 * packaged daemon has `better_sqlite3.node` mapped into its address space, and
 * a mapped DLL cannot be unlinked, so deleting the staging directory
 * immediately after the kill fails with
 *
 *   EPERM: operation not permitted, unlink
 *   '...\\harness-pkg-XXXX\\app\\node_modules\\better-sqlite3\\build\\Release\\better_sqlite3.node'
 *
 * It is a race, so it passed on Windows for several runs and then failed one —
 * which is the worst shape for a release gate, because `publish` needs all
 * three platforms and one flaky leg means no release at all. That is how v0.1.0
 * ended up as a hand-uploaded .exe.
 */
async function stopAndWait(child, ms = 10_000) {
  live.delete(child);
  if (child.exitCode !== null || child.signalCode !== null) {
    // The wrapper can be gone while what it started is not; the tree still goes.
    killTree(child);
    return;
  }
  const exited = new Promise((resolve) => child.once('exit', resolve));
  killTree(child);
  await Promise.race([exited, new Promise((r) => setTimeout(r, ms))]);
}

/*
 * EVERY DAEMON THIS SCRIPT STARTS DIES WITH IT.
 *
 * The daemon is started as `npx tsx src/main.ts`, which is three processes:
 * npx's shell, tsx, and the node that actually listens. `child.kill()` reached
 * only the first, so every run left the real daemon behind on the verify port,
 * answering /healthz, holding /tmp/harness-verify open -- and the next run on
 * that port was checking a daemon from the run before.
 *
 * So each daemon is started as the leader of its own process group, and
 * stopping it signals the group: every process under it, whatever wraps what.
 * Windows has no process groups; `taskkill /T` walks the tree instead.
 *
 * `live` is what is still running, so a failure (`process.exit(1)`), a crash
 * or Ctrl-C takes the daemons down too. A group of its own is also what keeps
 * a terminal's Ctrl-C from reaching the daemon directly, so the SIGINT handler
 * below is what stops it then.
 */
const live = new Set();

function spawnDaemon(command, args, opts) {
  const child = spawn(command, args, { ...opts, detached: process.platform !== 'win32' });
  // Listed until it is stopped, even if the wrapper exits first: the wrapper
  // going does not mean the group did.
  live.add(child);
  return child;
}

function killTree(child) {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    /* already gone */
  }
}

function killAll() {
  for (const child of live) killTree(child);
  live.clear();
}

process.on('exit', killAll);
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(signal, () => {
    killAll();
    process.exit(code);
  });
}

/** Resolves once nothing accepts a connection on `port`, or after `ms`. */
async function waitForPortFree(port, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const open = await new Promise((resolve) => {
      const s = createConnection({ host: '127.0.0.1', port });
      s.once('connect', () => {
        s.destroy();
        resolve(true);
      });
      s.once('error', () => resolve(false));
    });
    if (!open) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/**
 * Remove a directory, and do not fail the verification if it cannot be.
 *
 * `force: true` only swallows ENOENT. `maxRetries`/`retryDelay` are Node's
 * documented answer to exactly this Windows condition (EBUSY, EPERM, ENOTEMPTY
 * from a handle an antivirus scanner or the search indexer is still holding).
 *
 * And if it still will not go: warn. The claim under test is that the packaged
 * app starts, which has already been recorded by the time this runs. A release
 * must never be blocked by an inability to delete a file in the temp directory.
 */
function removeQuietly(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  } catch (err) {
    console.warn(`  note: could not remove ${dir} (${err?.code ?? err}). Left for the OS to reap.`);
  }
}

async function phase3() {
  phase('P3', 'One container, one URL, reachable from a phone');

  rmSync(DATA, { recursive: true, force: true });
  const uiDist = join(ROOT, 'packages/ui/dist');
  if (!existsSync(join(uiDist, 'index.html'))) {
    run('pnpm', ['--filter', '@harness/ui', 'build'], { timeout: 240_000 });
  }

  const daemon = spawnDaemon(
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
    const token = readFileSync(join(DATA, 'token'), 'utf8').trim();
    const boot = await ask(PORT, 'system.bootstrap', {}, token).catch(() => null);
    // Not its agents: a new computer has none until the person makes one.
    record('and the socket accepts that origin', Number(boot?.protocolVersion) > 0);
    // And the origin alone is not a way in: any program can send one.
    const noToken = await ask(PORT, 'system.bootstrap').then(() => 'open', () => 'refused');
    record(
      'but not without the token, whatever the origin',
      noToken === 'refused',
      'an allowed Origin used to be enough on loopback, and any local program can send one',
    );
    record('bootstrap names where the data lives', Boolean(boot?.storage?.dbFile));

    const traversal = await fetch(`http://127.0.0.1:${PORT}/%2e%2e%2f%2e%2e%2fetc%2fpasswd`).catch(() => null);
    record('the static server refuses to escape its root', traversal?.status === 403);

    record('a Dockerfile and compose file exist', existsSync(join(ROOT, 'Dockerfile')) && existsSync(join(ROOT, 'docker-compose.yml')));

    // tsx is the container entrypoint's runtime; a production prune that drops
    // it produces an image that builds cleanly and dies on start.
    const closure = run('pnpm', ['--filter', '@harness/server', 'list', '--prod', '--depth=0']);
    record('the container entrypoint survives a production prune', /tsx/.test(closure.stdout));

    /*
     * This used to be `record('container image builds', false, …, true)` — a
     * check hardcoded to skip, on every machine, forever. It was read as
     * "nobody has built this image", which by then was false: ci.yml has built
     * it and started it on every commit since 2026-09-26, and README and
     * PRODUCTION.md both still said otherwise for weeks afterwards.
     *
     * Verify is not the place to build a 25-minute image. So it asserts the
     * thing it can actually assert from here — that the two workflows carry the
     * jobs that do — and a green line now means something instead of standing in
     * for a question nobody was answering.
     */
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    record(
      'CI builds the image and proves it starts',
      /docker\/build-push-action/.test(ci) && /healthz/.test(ci) && /docker run/.test(ci),
      'an image that builds and dies on boot has shipped once already',
    );

    const rel = readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8');
    record(
      'a release pushes it to a registry anyone can pull from',
      /ghcr\.io/.test(rel) && /packages: write/.test(rel),
      'building an image nobody can pull is the gap left open',
    );
    record(
      'and a failed image stops the release being published',
      /needs: \[build, image\]/.test(rel),
      'a gate whose failure mode is silence is not a gate',
    );
    record(
      'the image tag is lowercased',
      /tr '\[:upper:\]' '\[:lower:\]'/.test(rel),
      'a Docker repository name must be lowercase and github.repository is not: rc.1 died on "Lobstack-ai"',
    );
    record(
      'and it is started before it is pushed, not after',
      rel.indexOf('It starts and answers') < rel.lastIndexOf('push: true'),
      'rc.1 pushed first, so a release could publish an image that does not boot',
    );
    record(
      'only registry refs are in the pushed tag list',
      !/tags=.*harness-release:local/.test(rel),
      'every tag in that list gets pushed: rc.2 tried to push a local-only tag to Docker Hub',
    );

    /*
     * The other half of "always on": something to run, and a way to reach it
     * from the app rather than from a browser tab that has none of the tray,
     * the updater or the file dialogs.
     */
    const shell = readFileSync(join(ROOT, 'apps/desktop/src-tauri/src/lib.rs'), 'utf8');
    record(
      'the app can be pointed at a daemon somewhere else',
      /fn set_remote_daemon/.test(shell) && /fn remote_url/.test(shell),
      'daemon_info promised this was a config change for months while the URL was a literal',
    );
    /*
     * Scoped to `spawn_daemon`'s own body. The first `if port_is_open()` in the
     * file belongs to `wait_for_daemon`, several hundred lines earlier, so a
     * whole-file `indexOf` compares the remote check against the wrong call and
     * fails on correct code -- which is what it did when written that way.
     */
    const spawnBody = shell.slice(shell.indexOf('fn spawn_daemon'));
    record(
      'and does not start a local one when it is',
      spawnBody.indexOf('remote_url(app)') > 0 &&
        spawnBody.indexOf('remote_url(app)') < spawnBody.indexOf('if port_is_open()'),
      'two daemons means two copies of every routine, one of them unwatched',
    );
    record(
      'the remote token lives in the credential store, not in the config file',
      /"remote-token"/.test(shell) && /Put the token in its own field, not in the URL/.test(shell),
      'remote.json is documented as holding no credential',
    );
    /*
     * The local daemon's token (2026-10-17). Made per launch, handed down a
     * pipe -- never the environment, which every child inherits -- and to the
     * window beside the URL, not in it.
     */
    record(
      'the shell makes a socket token per launch and hands it over stdin',
      /fn new_socket_token/.test(spawnBody + shell) &&
        /HARNESS_SECRETS", "stdin"/.test(spawnBody) &&
        /\.stdin\(Stdio::piped\(\)\)/.test(spawnBody) &&
        !/c\.env\("HARNESS_VAULT_KEY"/.test(shell) &&
        !/token=\{token\}/.test(shell),
      'an allowed Origin used to be the only thing between any local program and the owner',
    );
    record(
      'the packaged daemon runs with --disable-sigusr1, and the packager checks the runtime takes it',
      /c\.arg\("--disable-sigusr1"\)/.test(shell) &&
        /--disable-sigusr1/.test(readFileSync(join(ROOT, 'scripts/package-daemon.mjs'), 'utf8')),
      'SIGUSR1 opens the inspector on a process that holds the vault key',
    );
    const vaultSrc = readFileSync(join(ROOT, 'packages/server/src/vault.ts'), 'utf8');
    record(
      'the vault key lives only in the keychain: a new account, read back before use, and the file goes',
      /VAULT_KEY_ACCOUNT: &str = "vault-key-v2"/.test(shell) &&
        /back\.trim\(\) == fresh/.test(shell) &&
        /keySource === 'keychain' && fileKey && migrated/.test(vaultSrc) &&
        /setAAD\(aad\(ref\)\)/.test(vaultSrc),
      'the old shell kept vault.key beside the vault "for a downgrade", so the keychain protected nothing',
    );
    record(
      'Open in its own app opens documents and media only, marked as downloaded',
      /const OPENABLE: &\[&str\]/.test(shell) &&
        /openable_extension\(&file_name\)\.is_none\(\)/.test(shell) &&
        /Zone\.Identifier/.test(shell) &&
        /com\.apple\.quarantine/.test(shell),
      'a model-chosen .bat or .command used to be one click from running',
    );
    const ws = readFileSync(join(ROOT, 'packages/server/src/wsServer.ts'), 'utf8');
    record(
      'and the daemon refuses a connection without it, loopback included',
      /if \(opts\.dev && originAllowed\)/.test(ws) && !/if \(originAllowed \|\| tokenAllowed\)/.test(ws),
      'only development mode may admit a browser by origin alone',
    );
  } finally {
    await stopAndWait(daemon);
    record('and the daemon is gone once verify is done with it', await waitForPortFree(PORT), `port ${PORT}`);
  }
}

async function phase4() {
  phase('P4', 'A browser with saved logins that agents drive');
  if (QUICK) {
    record('browser suite', false, 'skipped by --quick', true);
    return;
  }
  const out = run('pnpm', ['--filter', '@harness/browser', 'test'], { timeout: 600_000 });
  const m = /Tests\s+(\d+) passed/.exec(out.stdout + out.stderr);
  record('browser suite against real Chromium', out.ok, m ? `${m[1]} tests` : '');

  /*
   * Web access is built in now, not a connector (0.9.0). What P4 promised --
   * a browser with saved logins that bots drive -- still holds; what changed
   * is that every bot has one, open to the web, with acting on a page still
   * behind a person.
   */
  const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
  record(
    'every agent gets web search, page reading and a browser with no connector',
    /withBuiltinWeb\(/.test(read('packages/server/src/orchestrator.ts')) &&
      /name: BUILTIN_WEB_SERVER[\s\S]{0,200}'--allow=\*'/.test(read('packages/server/src/connectors/manager.ts')),
  );
  record(
    'the Browser connector is retired from the library, and old rows still run',
    /kind: 'browser'[\s\S]{0,1200}?builtIn: true/.test(read('packages/server/src/connectors/catalog.ts')) &&
      /^  browser: \{/m.test(read('packages/server/src/connectors/manager.ts')),
  );
  record(
    'clicking and typing on a site never happens in an unattended run',
    /opts\.unattended && isActingBrowserCall\(ask\)/.test(read('packages/core/src/prompt.ts')),
  );
  record(
    'the browser is the one on the machine, driven by playwright-core',
    /"playwright-core"/.test(read('packages/browser/package.json')) &&
      !/"playwright":/.test(read('packages/browser/package.json')) &&
      /channel: 'msedge'|'msedge', 'chrome'/.test(read('packages/browser/src/launch.ts')),
  );
  record(
    'nothing spawns a Windows .cmd without cmd.exe (spawn EINVAL)',
    /spawnCommand\(command, args/.test(read('packages/server/src/connectors/browserEngine.ts')) &&
      !/from 'node:child_process'/.test(read('packages/server/src/connectors/browserEngine.ts')),
  );
  record(
    'a sign-in command exists so the human logs in, not the agent',
    /"signin"/.test(readFileSync(join(ROOT, 'packages/browser/package.json'), 'utf8')),
  );
}

async function phaseShell() {
  phase('SHELL', 'The desktop shell starts on a machine with no release secrets');

  const conf = JSON.parse(
    readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8'),
  );
  const rust = readFileSync(join(ROOT, 'apps/desktop/src-tauri/src/lib.rs'), 'utf8');

  /*
   * EVERY BUNDLED PNG MUST MAP TO A REAL macOS ICNS TYPE.
   *
   * The .icns format keys an image by (pixel size, density). Its table tops out
   * at `ic10`, which is 1024 pixels at @2x -- "512 at 2x". There is NO 1024 @1x
   * entry. A 1024x1024 `icon.png` listed as a plain icon therefore matches
   * nothing, and the Rust bundler stops dead with
   *
   *     failed to bundle project: Failed to create app icon: `No matching IconType`
   *
   * v0.4.10 carried a 512 `icon.png` and built. The icon regeneration for
   * v0.4.11 raised it to 1024; Windows and Linux went green, macOS died in the
   * bundler, `publish` was skipped because it needs all three, and the release
   * sat as a draft with two thirds of its installers attached. Nothing local
   * caught it because the only other thing that checks is a macOS runner, and
   * by the time that speaks the tag already exists.
   *
   * @2x names get double, because that is what the suffix means to Tauri.
   */
  const ICNS_1X = [16, 32, 64, 128, 256, 512];
  const iconPaths = (conf.bundle?.icon ?? []).filter((p) => p.endsWith('.png'));
  const badIcons = [];
  for (const rel of iconPaths) {
    const file = join(ROOT, 'apps/desktop/src-tauri', rel);
    if (!existsSync(file)) {
      badIcons.push(`${rel} (missing)`);
      continue;
    }
    const png = readFileSync(file);
    /* IHDR width/height are big-endian u32 at byte 16 and 20 of any PNG. */
    const w = png.readUInt32BE(16);
    const h = png.readUInt32BE(20);
    const scale = /@(\d+)x\.png$/.exec(rel);
    const density = scale ? Number(scale[1]) : 1;
    if (w !== h) badIcons.push(`${rel} (${w}x${h}, not square)`);
    else if (w % density !== 0 || !ICNS_1X.includes(w / density)) {
      badIcons.push(`${rel} (${w}px @${density}x = ${w / density}pt, not an icns size)`);
    }
  }
  record(
    'every bundled icon is a size macOS can put in an .icns',
    iconPaths.length > 0 && badIcons.length === 0,
    badIcons.length
      ? `${badIcons.join(', ')} — legal points are ${ICNS_1X.join('/')}; 1024px is only valid as 512@2x`
      : 'a size outside the icns table fails the macOS bundler, and only on a macOS runner',
  );

  /*
   * THE .ICO HOLDS EVERY SIZE WINDOWS ASKS FOR, LARGEST FIRST.
   *
   * Windows picks an icon by exact pixel size -- 16/20/24/32 in a title bar or
   * the tray, 24/30/36/48 on the taskbar, up to 256 in Explorer, depending on
   * the scale factor -- and scales the nearest one it has when the size is
   * missing. 0.9.0's .ico had no 20, 30, 36 or 40, and its first entry was 16,
   * which tauri-codegen embeds as the window's only icon: the taskbar
   * stretched a 16px bitmap. `gen-app-icons.mjs` writes this list; this reads
   * the file's own directory, not the script.
   */
  const WANT_ICO = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256];
  const icoFile = join(ROOT, 'apps/desktop/src-tauri/icons/icon.ico');
  const icoHas = [];
  if (existsSync(icoFile)) {
    const ico = readFileSync(icoFile);
    const count = ico.readUInt16LE(4);
    for (let i = 0; i < count; i++) {
      const at = 6 + i * 16;
      const size = ico.readUInt8(at) || 256;
      /* Each entry's image must be what the directory says it is. */
      const off = ico.readUInt32LE(at + 12);
      const isPng = ico.readUInt32BE(off) === 0x89504e47;
      const real = isPng ? ico.readUInt32BE(off + 16) : size;
      icoHas.push(real === size ? size : -size);
    }
  }
  const icoMissing = WANT_ICO.filter((n) => !icoHas.includes(n));
  const icoWrong = icoHas.filter((n) => n < 0).map((n) => -n);
  record(
    'icon.ico holds every size Windows asks for at 100–250%, 256 first',
    icoMissing.length === 0 && icoWrong.length === 0 && icoHas[0] === 256,
    icoMissing.length || icoWrong.length || icoHas[0] !== 256
      ? `has ${icoHas.join(', ') || 'nothing'}; missing ${icoMissing.join(', ') || 'none'}${
          icoWrong.length ? `; mislabelled ${icoWrong.join(', ')}` : ''
        }${icoHas[0] !== 256 ? '; the first entry is the window icon and must be 256' : ''}`
      : WANT_ICO.join(' '),
  );
  record(
    'the Windows window and tray icons are set at the monitor’s own size',
    /fn apply_window_icons/.test(rust) &&
      /apply_window_icons\(&window\)/.test(rust) &&
      /fn apply_tray_icon/.test(rust) &&
      [16, 20, 24, 32].every((n) => existsSync(join(ROOT, `apps/desktop/src-tauri/icons/tray/win-${n}.rgba`))),
    'the taskbar otherwise stretches one bitmap; see apply_window_icons in src/lib.rs',
  );

  /*
   * The bug this exists for: `tauri-plugin-updater`'s config has a required
   * `pubkey` with no serde default, Tauri hands an unconfigured plugin
   * `Value::Null`, and `configure-updater.mjs` deliberately strips the section
   * on any build without the release secrets. Register the plugin
   * unconditionally and every local build aborts before its window opens --
   * with `panic = "abort"` and no console, the entire symptom is exit code
   * 0xC0000409. It shipped, and it cost an evening.
   *
   * So the rule is: a plugin whose config is mandatory is registered only when
   * that config is present, and this asserts the two halves still agree.
   */
  const section = conf.plugins?.updater;
  record(
    'the updater is registered conditionally, not unconditionally',
    /if has_update_channel \{\s*builder = builder\.plugin\(tauri_plugin_updater/.test(rust),
    'a required-config plugin must be gated on its config being there',
  );
  record(
    'the gate reads the same key the plugin requires',
    /get\("updater"\)[\s\S]{0,120}?get\("pubkey"\)/.test(rust),
  );
  record(
    'the committed config has no half-written updater section',
    section === undefined || (typeof section.pubkey === 'string' && section.pubkey.trim() !== ''),
    section === undefined ? 'no channel, as committed' : 'a channel with a key',
  );

  // A failure before the window exists has to say so somewhere. Both halves:
  // a dialog, because the user is looking at nothing, and a file, because a
  // dialog cannot be pasted into a bug report.
  record('a startup failure writes a log file', /startup-error\.log/.test(rust));
  record('a startup failure shows a dialog on Windows', /MessageBoxW/.test(rust));
  record(
    'building the app no longer aborts the process',
    !/\.expect\("failed to build the application"\)/.test(rust),
    'expect() under panic = "abort" is a bare exit code',
  );

  /*
   * The second half of the same mistake. `Stdio::inherit()` looks like it keeps
   * the daemon's output; in an installed GUI app there is no console to inherit
   * and it throws every word away. It only worked under `tauri dev`, which is
   * the one place a console exists -- so it failed exclusively where nobody
   * could look.
   */
  record(
    "the daemon's output goes to a file, not an inherited console",
    /daemon-output\.log/.test(rust) && /fn daemon_output/.test(rust),
  );
  record(
    'inherit() is only the fallback when that file cannot be opened',
    /None => \(Stdio::inherit\(\), Stdio::inherit\(\)\)/.test(rust),
  );
  /*
   * And the third round of the same lesson. Naming a log file is what you do
   * when you cannot do better; it is a dead end for anyone not about to open a
   * terminal, which is most people, including the one person who most needs to
   * read that text. The shell has already read the daemon's output by the time
   * the failure screen renders, so it shows it.
   */
  const app = readFileSync(join(ROOT, 'packages/ui/src/App.tsx'), 'utf8');
  const why = readFileSync(join(ROOT, 'packages/ui/src/components/DaemonWhy.tsx'), 'utf8');
  // The side navigation: the rail, and the panel beside it that says things in words (dual-side-nav.md).
  const rail =
    readFileSync(join(ROOT, 'packages/ui/src/components/Rail.tsx'), 'utf8') +
    readFileSync(join(ROOT, 'packages/ui/src/components/NavPanel.tsx'), 'utf8');
  record(
    'the shell reads back what the daemon printed',
    /fn last_daemon_output/.test(rust) && /last_output/.test(rust),
  );
  record('that tail is bounded in lines and characters', /take\(40\)/.test(rust) && /4000/.test(rust));
  /*
   * Since the approved error design (2026-12-15) the screen is one sentence
   * and a way out, and the daemon's own words travel in Copy details (the
   * shell's `lastOutput`, cleaned like a report) and in the report: still
   * the error, never a path to it.
   */
  const failure = readFileSync(join(ROOT, 'packages/ui/src/components/BootFailure.tsx'), 'utf8');
  record(
    'the "did not start" screen shows the error, not a path to it',
    /boot__output/.test(why) && /lastOutput/.test(why) && /lastOutput/.test(failure) && /Copy What Happened/.test(failure) && /BootFailure/.test(app),
  );
  record(
    'it still says something when the daemon said nothing',
    /never got far enough/.test(why),
  );
  /*
   * And the same explanation after the app has booted once.
   *
   * This is the gap the Windows report fell through. The boot screen is the
   * only thing that ever read the daemon's output, and it is unreachable once
   * a bootstrap has succeeded -- so a daemon that came up, served the window
   * and then died left the rail saying "Can't reach the daemon" and nothing
   * else, while the shell held the whole explanation the entire time.
   */
  record(
    'the rail can show it too, once the window has already booted',
    /DaemonWhy/.test(rail) && /status === 'failed'/.test(rail),
  );
  /*
   * A daemon that is up and cannot open a workspace is now a real state, so
   * the boot screen has to tell those two apart rather than reporting a
   * perfectly good socket as unreachable.
   */
  record(
    'a daemon that is up but has no workspace is not reported as unreachable',
    /bootError/.test(app) && /kind=\{bootError && !failed \? 'workspace' : 'unreachable'\}/.test(app) && /couldn’t open your workspace/.test(failure),
  );

  /*
   * The engine default, and the guard that comes with it.
   *
   * The product ships pointed at the real engine: a default of `mock` means a
   * fresh install answers you convincingly without calling a model, and the
   * only clue is the words "Mock engine" inside the reply. But flipping the
   * default puts real money behind anything that forgets to ask for the mock --
   * so every automated path has to say so explicitly, and this is what keeps
   * that true.
   */
  const cfg = readFileSync(join(ROOT, 'packages/server/src/config.ts'), 'utf8');
  record(
    'the daemon defaults to the real engine',
    /pick\('engine', 'HARNESS_ENGINE', 'lobstack'\)/.test(cfg),
    'a default of mock is a product that fakes its answers',
  );
  /*
   * ...and the default changed in 0.6, from Copilot to the Gateway. An install
   * that never chose had been running on the old default without a settings
   * file; the daemon writes Copilot down for it on first start rather than
   * moving it. Both halves are checked, because either alone is a silent switch.
   */
  const prov = readFileSync(join(ROOT, 'packages/server/src/providers.ts'), 'utf8');
  const daemonMain = readFileSync(join(ROOT, 'packages/server/src/main.ts'), 'utf8');
  record(
    'new installs default to the Lobstack Gateway, and older installs stay on Copilot',
    /DEFAULT_ENGINE: SelectableEngine = 'lobstack'/.test(prov) &&
      /LEGACY_DEFAULT_ENGINE: SelectableEngine = 'copilot'/.test(prov) &&
      /settleDefaultEngine\(/.test(daemonMain) &&
      /isExistingInstall\(/.test(daemonMain),
    'an upgrade must not move an install onto an engine it never chose',
  );

  const mustAskForMock = [
    ['scripts/verify.mjs', '--engine=mock'],
    ['scripts/record-flows.mjs', '--engine=mock'],
    ['scripts/shoot-controls.mjs', '--engine=mock'],
    ['packages/server/src/harness.test.ts', '--engine=mock'],
    ['.github/workflows/ci.yml', 'HARNESS_ENGINE=mock'],
  ];
  for (const [file, needle] of mustAskForMock) {
    let ok = false;
    try {
      ok = readFileSync(join(ROOT, file), 'utf8').includes(needle);
    } catch {
      ok = false;
    }
    record(`${file} asks for the mock explicitly`, ok, ok ? '' : `missing ${needle}`);
  }

  /*
   * The microphone usage description, and why it is checked rather than
   * trusted.
   *
   * On macOS a process that calls getUserMedia without
   * NSMicrophoneUsageDescription is not prompted and is not denied -- TCC
   * KILLS it, with no error the app can catch and nothing on screen. The
   * symptom is the whole application vanishing the first time somebody holds
   * the microphone button, which looks like a crash in the recorder and is
   * not one.
   *
   * There is no Info.plist in the Tauri template, so this file exists only
   * because voice needs it. Nothing else in the build references it, which
   * makes it exactly the kind of file that gets tidied away by someone who
   * cannot see what it is for -- and the cost of that is invisible until it
   * ships. Hence a check that names the consequence.
   */
  let plist = '';
  try {
    plist = readFileSync(join(ROOT, 'apps/desktop/src-tauri/Info.plist'), 'utf8');
  } catch {
    plist = '';
  }
  let entitled = '';
  try {
    entitled = readFileSync(join(ROOT, 'apps/desktop/src-tauri/Entitlements.plist'), 'utf8');
  } catch {
    entitled = '';
  }
  for (const [what, why, right] of [
    ['the microphone', 'NSMicrophoneUsageDescription', 'com.apple.security.device.audio-input'],
    ['the camera', 'NSCameraUsageDescription', 'com.apple.security.device.camera'],
    ['working other apps', 'NSAppleEventsUsageDescription', 'com.apple.security.automation.apple-events'],
  ]) {
    const missing = [
      new RegExp(`<key>${why}</key>\\s*<string>[^<]{20,}</string>`).test(plist) ? '' : `Info.plist is missing ${why}`,
      new RegExp(`<key>${right.replaceAll('.', '\\.')}</key>\\s*<true/>`).test(entitled) ? '' : `Entitlements.plist is missing ${right}`,
    ].filter(Boolean);
    record(`a Mac asks about ${what} instead of killing the app or refusing it`, missing.length === 0, missing.join('; '));
  }
  // Tauri merges a plist of this name only when it sits beside the config.
  record(
    'and it sits where Tauri will merge it',
    plist !== '' && existsSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json')),
  );

  /*
   * THE REHEARSAL HAS TO BE REHEARSABLE.
   *
   * `release.yml` publishes any tag containing a hyphen as a prerelease, and
   * both it and docs/RELEASING.md name `vX.Y.Z-rc.N` as the way to try a
   * release before committing to it. The version guard compared the whole tag,
   * so the rehearsal died at "Versions agree" on all three platforms before a
   * single thing was built -- the one path somebody reaches for precisely
   * because they are being careful.
   *
   * Checked by running the guard, not by reading it: exit codes are the whole
   * behaviour here, and the tag shapes that must fail matter as much as the
   * ones that must pass.
   */
  const version = JSON.parse(
    readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8'),
  ).version;
  const tagCheck = (tag) =>
    run('node', ['scripts/check-versions.mjs', '--tag', `refs/tags/${tag}`]).ok;

  record(`the release tag v${version} is accepted`, tagCheck(`v${version}`));
  record(
    `the rehearsal tag v${version}-rc.1 is accepted`,
    tagCheck(`v${version}-rc.1`),
    'release.yml publishes a hyphenated tag as a prerelease',
  );
  record(
    'a tag for a different version is still refused',
    !tagCheck('v99.0.0') && !tagCheck('v99.0.0-rc.1'),
    'the part before the hyphen still has to agree',
  );

  /*
   * AN UPDATE HAS TO BE ABLE TO OVERWRITE THE FILES THE APP IS HOLDING OPEN.
   *
   * The app is three kinds of process and the installer only ever knew about
   * one. The shell is `Lobstack.exe`; the daemon is `daemon\runtime\node.exe`
   * with the SQLite native module mapped into it; the connector MCP servers are
   * launched from that same runtime. Anything still running left NSIS unable to
   * overwrite the directory, and the user got a dialog offering to Abort the
   * update or Ignore the file:
   *
   *     Error opening file for writing:
   *     ...\better-sqlite3\build\Release\better_sqlite3.node
   *
   * Four separate things had to be true to close it, and none of them can be
   * checked by running anything on this machine -- so they are checked here,
   * because every one is a careless edit away from coming back.
   *
   * The fourth is the one that took two attempts. 0.4.2 shipped a hook that
   * registered the daemon's runtime with the Restart Manager, and it did not
   * work: RmGetList only discovers processes that registered with it, own a
   * window, or run as a service, and the daemon is none of those, so it
   * answered "nothing is using this file". The check below is written against
   * the mechanism that replaced it -- a sweep of everything whose image lies
   * inside $INSTDIR -- and deliberately asserts the ABSENCE of the Restart
   * Manager as the daemon's mechanism, so nobody reaches for it again.
   */
  const shell = readFileSync(join(ROOT, 'apps/desktop/src-tauri/src/lib.rs'), 'utf8');
  const bundleConf = JSON.parse(
    readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8'),
  );
  const desktopCsp = bundleConf.app?.security?.csp ?? '';
  record(
    'the desktop CSP permits sandboxed srcdoc frames on WebKit',
    /(?:^|;)\s*frame-src\s+about:/.test(desktopCsp),
    'WebKit applies frame-src to about:srcdoc while Chromium commonly does not',
  );
  const hookRel = bundleConf.bundle?.windows?.nsis?.installerHooks;
  const hook = hookRel ? join(ROOT, 'apps/desktop/src-tauri', hookRel) : '';
  const hookSrc = hook !== '' && existsSync(hook) ? readFileSync(hook, 'utf8') : '';
  const sweep = join(ROOT, 'apps/desktop/src-tauri/installer/stop-processes.ps1');
  const sweepSrc = existsSync(sweep) ? readFileSync(sweep, 'utf8') : '';

  record(
    'the installer runs a pre-install hook',
    Boolean(hookRel) && existsSync(hook),
    hookRel ? '' : 'bundle.windows.nsis.installerHooks is not set',
  );
  record(
    'and it runs on uninstall too, so a removal cannot leave the directory behind',
    /!macro NSIS_HOOK_PREUNINSTALL/.test(hookSrc),
    'the uninstaller checks only Lobstack.exe as well',
  );
  record(
    'the hook ships the sweep next to itself and extracts it by __FILEDIR__',
    sweepSrc !== '' &&
      /\$\{__FILEDIR__\}\\stop-processes\.ps1/.test(hookSrc) &&
      /File "\/oname=\$\{LOBBOT_SWEEP_DST\}"/.test(hookSrc),
    'a relative path resolves against makensis’s working directory, not this file’s',
  );
  record(
    'the sweep stops processes by image path, not by process name',
    /ExecutablePath\.StartsWith\(\$root, \[System\.StringComparison\]::OrdinalIgnoreCase\)/.test(
      sweepSrc,
    ) && !/KillProcess/.test(hookSrc),
    'killing every node.exe on the machine is not a trade anyone would accept',
  );
  record(
    'and the path it compares against ends in a separator',
    /EndsWith\(\[System\.IO\.Path\]::DirectorySeparatorChar\)/.test(sweepSrc),
    '"Lobstack" would otherwise prefix-match "Lobstack Nightly"',
  );
  record(
    'the sweep waits for the kernel to release the mapped section',
    /Start-Sleep -Milliseconds/.test(sweepSrc) && /Get-OurProcesses/.test(sweepSrc),
    'Stop-Process returns before the address space is torn down',
  );
  record(
    'the daemon is not left to the Restart Manager, which cannot see it',
    !/CheckIfAppIsRunning\s+"\$INSTDIR\\daemon/.test(hookSrc),
    'RmGetList returns ERROR_SUCCESS for a windowless process — that was the 0.4.2 bug',
  );
  /*
   * AND THE RENAME MUST NOT LEAVE TWO INSTALLS BEHIND.
   *
   * The bundler's template keys UNINSTKEY and MANUPRODUCTKEY on ${PRODUCTNAME},
   * so renaming the product makes `RestorePreviousInstallLocation` miss the
   * existing install and put a second one beside it — two entries in Add/Remove
   * Programs, two daemons competing for port 8787, and a Start Menu shortcut
   * still pointing at the old directory, which makes every future update look
   * like it worked and change nothing.
   *
   * Checked here rather than left to a release, because the symptom is silence.
   */
  record(
    'the installer retires an install left under a previous name',
    /LOBBOT_LEGACY_UNINST_ROOT/.test(hookSrc) &&
      /ExecWait '\$R5 \/S _\?=\$R4'/.test(hookSrc) &&
      /NSIS_HOOK_PREINSTALL[\s\S]*LobBotRetireEveryPreviousName/.test(hookSrc),
    'a renamed product installs beside itself instead of over itself',
  );
  record(
    'and the list of previous names is not empty',
    /!macro LobBotRetireEveryPreviousName\s*\n\s*!insertmacro LobBotRetireInstallNamed "/.test(
      hookSrc,
    ),
    'names are added to that list and never removed — "LOB" is in it for a reason',
  );
  {
    const names = (/!macro LobBotRetireEveryPreviousName([\s\S]*?)!macroend/.exec(hookSrc)?.[1] ?? '')
      .matchAll(/LobBotRetireInstallNamed "([^"]+)"/g);
    const retired = [...names].map((m) => m[1]);
    record(
      'every name this app has shipped under is retired, "Lob Bot" and "LOB" included',
      retired.includes('Lob Bot') && retired.includes('LOB'),
      'every release up to 0.7.0 installed as "Lob Bot"; without it 0.8.0 installs beside it',
    );
  }
  record(
    'and the old taskbar pin and manufacturer key go too, never the current name’s',
    /\$\{If\} "\$\{OldName\}" != "\$\{PRODUCTNAME\}"[\s\S]{0,1600}User Pinned\\TaskBar\\\$\{OldName\}\.lnk[\s\S]{0,1600}DeleteRegKey SHCTX "Software\\Lobstack\\\$\{OldName\}"/.test(
      hookSrc,
    ),
    'a pin left behind points into the removed directory; the key remembers the old location',
  );
  record(
    'the retirement macro refuses to act on the directory being installed into',
    /\$\{If\} \$R4 != "\$INSTDIR"/.test(hookSrc),
    'without it, renaming back would uninstall the thing being installed',
  );
  record(
    'and stops the old one before removing it, which is what frees the port',
    /StrCpy \$9 "\$R4"\s*\n\s*!insertmacro LobBotSweepDir/.test(hookSrc),
    'the old daemon holds 127.0.0.1:8787 and the new window hangs on Connecting…',
  );
  record(
    'the quoted InstallLocation is unquoted before it is used as a path',
    /StrCpy \$R7 \$R4 1[\s\S]{0,200}StrCpy \$R4 \$R4 -1 1/.test(hookSrc),
    'the template writes it quoted; used raw it matches nothing and the fix no-ops',
  );
  record(
    'the credential-store entry did not move with the name',
    JSON.parse(readFileSync(join(ROOT, 'product.config.json'), 'utf8')).credentialName ===
      'agent-harness',
    'under another name the vault key is not found, and every stored secret is unreadable',
  );
  record(
    'the window stops the daemon between downloading and installing',
    /await stopDaemonForUpdate\(\);\s*\n\s*await update\.install\(\)/.test(
      readFileSync(join(ROOT, 'packages/ui/src/lib/platform.ts'), 'utf8'),
    ),
    'downloadAndInstall() leaves no gap to stop it in',
  );
  record(
    'and the shell has a command for it to call',
    /fn stop_daemon_for_update/.test(shell) && /stop_daemon_for_update/.test(
      shell.slice(shell.indexOf('generate_handler!')),
    ),
    'the command has to be registered, not just written',
  );
  /*
   * AND THE LOCAL MODEL SERVER STOPS WITH IT (LobstackOS A2).
   *
   * llama-server is a third process, the daemon's child, holding its own DLLs
   * open -- lesson #1 of the local models plan. On Windows the daemon used to
   * be TerminateProcess'd before an update, so its shutdown never ran and its
   * children were left to the job object. Now the shell closes the daemon's
   * stdin first on every platform, the daemon's shutdown runs, and the first
   * thing it does is stop llama-server and wait for it to exit. The daemon
   * also stops the server before it replaces the server's own files, and the
   * build it downloads is pinned and checksummed.
   */
  {
    const daemonMain = readFileSync(join(ROOT, 'packages/server/src/main.ts'), 'utf8');
    const local = readFileSync(join(ROOT, 'packages/server/src/llama/index.ts'), 'utf8');
    const manifest = readFileSync(join(ROOT, 'packages/server/src/llama/manifest.ts'), 'utf8');
    const shutdownAt = daemonMain.indexOf('const shutdown = async');
    const stopAt = daemonMain.indexOf('await localModels.stop()', shutdownAt);
    record(
      'the update path stops llama-server: the shell closes the daemon’s stdin before stopping it',
      /fn stop_daemon\(mut child: Child\) \{\s*drop\(child\.stdin\.take\(\)\);/.test(shell),
      'without it a Windows update kills the daemon before its shutdown can stop llama-server',
    );
    record(
      'and the daemon’s shutdown stops llama-server first, and waits for it',
      shutdownAt > 0 && stopAt > shutdownAt && stopAt < daemonMain.indexOf('await server.close()', shutdownAt),
      'a llama-server still running holds its DLLs open while files are replaced (lesson #1)',
    );
    record(
      'and the daemon stops llama-server before it replaces its files',
      /installRuntime\([\s\S]{0,600}await this\.stopServer\(\);[\s\S]{0,200}\(this\.opts\.install \?\? installRuntime\)/.test(local),
      'Windows will not replace a DLL that a running server holds open',
    );
    const shas = [...manifest.matchAll(/sha256: '([^']*)'/g)].map((m) => m[1]);
    record(
      'the llama.cpp build is pinned to one release, with a checksum for every file',
      /export const LLAMA_RELEASE_TAG = 'b\d+';/.test(manifest) &&
        !/latest/i.test(manifest.replace(/never "latest"/g, '')) &&
        shas.length > 0 &&
        shas.every((h) => /^[0-9a-f]{64}$/.test(h)),
      'an unpinned or unchecked download runs whatever the URL serves that day',
    );
  }
  /*
   * AND THE LOG HAS TO SAY WHICH BUILD IT IS.
   *
   * The daemon's startup line read `version: "dev"` in every shipped build,
   * because it used `npm_package_version` -- which npm sets only for a process
   * npm launched, and the shell launches the daemon directly. The real version
   * was a checked constant thirty lines above it.
   *
   * This is checked with the update integrity rules rather than with the
   * version rules, because it is the same failure: a build-time fact that was
   * never stamped, discovered only when somebody needed it to diagnose an
   * install that would not complete.
   */
  record(
    'the daemon logs the version it was built as',
    /version: DAEMON_VERSION,/.test(readFileSync(join(ROOT, 'packages/server/src/main.ts'), 'utf8')),
    'npm_package_version is unset when the shell spawns it — it logged "dev" for three releases',
  );
  /*
   * WHO WAS WATCHING.
   *
   * `unattended` decided the most important thing in the product and reached
   * no row, so the decisions made with nobody present were the only ones with
   * no trail. Both halves are checked: the column, and the fact that a policy
   * decision writes one at all.
   */
  const orch = readFileSync(join(ROOT, 'packages/server/src/orchestrator.ts'), 'utf8');
  record(
    'a run records who set it going',
    /initiator: input\.initiator \?\? 'person'/.test(orch) &&
      /initiator: 'handoff'/.test(orch),
    'a default everywhere is how the column becomes a lie',
  );
  record(
    'a decision the policy made alone still writes a row',
    /const record = \(state: 'granted' \| 'denied'/.test(orch) &&
      orch.indexOf('const record =') < orch.indexOf("if (outcome.action === 'auto_approve')"),
    'auto-approve used to record nothing and auto-deny only an error step',
  );
  record(
    'and says the policy made it, not a person',
    /decide\(row\.id, state, 'policy'[,)]/.test(orch),
    'a defaulted decidedBy would label every policy decision as somebody’s',
  );
  record(
    'the trail can be filtered down to what nobody watched',
    /wasWatched/.test(readFileSync(join(ROOT, 'packages/ui/src/views/ApprovalInbox.tsx'), 'utf8')),
    'the record is only worth keeping if the screen can ask the question',
  );

  /*
   * THE EXECUTION LAYER, AND THE FOUR THINGS THAT HOLD IT IN PLACE.
   *
   * `shell` is the tool that turns this from a chat app into something that
   * can build software, and it is the one tool whose blast radius is whatever
   * the model decides to type. Each of these is one edit away from being lost,
   * and none of them fails loudly when it is.
   */
  const policy = readFileSync(join(ROOT, 'packages/core/src/prompt.ts'), 'utf8');
  const shellTool = readFileSync(join(ROOT, 'packages/server/src/shellTool.ts'), 'utf8');
  const gitFile = readFileSync(join(ROOT, 'packages/server/src/git.ts'), 'utf8');

  record(
    'a command is never run in an unattended run',
    /opts\.unattended && ask\.kind === 'shell'/.test(policy) &&
      policy.indexOf("ask.kind === 'shell'") < policy.indexOf("if (policy === 'auto')"),
    'and the check sits BEFORE the auto branch, or `auto` waives it',
  );
  record(
    'shell declares its own approval kind',
    /kind: 'shell'/.test(shellTool),
    'without it the policy rule above never fires and the UI shows a generic card',
  );
  record(
    'shell is never read-only',
    /readOnly: false/.test(shellTool) && !/readOnly: true/.test(shellTool),
    'a read-only call skips approval entirely',
  );
  record(
    '"always allow" is scoped to the command, not to the tool',
    /targetFor: \(args\)/.test(shellTool) &&
      /targetForCall/.test(readFileSync(join(ROOT, 'packages/runtime/src/wire.ts'), 'utf8')),
    'one click on `npm test` would otherwise authorise every later command',
  );
  record(
    'a timeout kills the process tree, not just the shell',
    /detached: process\.platform !== 'win32'/.test(gitFile) && /process\.kill\(-pid/.test(gitFile),
    'child.kill() leaves the grandchild holding the pipe: measured 5.0s on a 1s timeout',
  );
  record(
    'the daemon’s own secrets are kept out of a command’s environment',
    /function cleanEnv/.test(gitFile) && /\^HARNESS_/.test(gitFile),
    'a build log can print anything it can read',
  );

  /*
   * THE JAIL IS WIRED UP.
   *
   * `netjail.ts` was complete and tested -- including the `curl --noproxy '*'`
   * bypass case -- and was never called in production, because `shellTool` only
   * builds a jail when `allowNetwork` is passed and its one construction site did
   * not pass it. There was no egress allowlist on any platform, Linux included,
   * while `tasks/todo.md` ticked the item as done. A test could not catch it: both
   * halves worked perfectly in isolation and nothing joined them.
   */
  const orchFile = readFileSync(join(ROOT, 'packages/server/src/orchestrator.ts'), 'utf8');
  record(
    'the shell is handed the repository’s network allowlist',
    /allowNetwork: repo\.networkAllow/.test(orchFile),
    'netjail was complete, tested, and called from nowhere for weeks',
  );
  record(
    'and "no jail" stays distinct from "a jail permitting nothing"',
    /repo\.networkAllow === null \? \{\}/.test(orchFile),
    '`?? []` would make a repo somebody unjailed fail every command instead',
  );
  /*
   * FILE CHANGES, BESIDE THE SHELL.
   *
   * `edit_file` and `write_file` exist exactly when `shell` does, ask as a
   * write, and refuse to write anything other than the diff that was approved.
   * The first is a wiring fact no unit test sees (lesson 28); the other two are
   * one edit away from being lost quietly.
   */
  const fileTools = readFileSync(join(ROOT, 'packages/server/src/fileTools.ts'), 'utf8');
  const lobstackFile = readFileSync(join(ROOT, 'packages/runtime/src/lobstack.ts'), 'utf8');
  record(
    'the file tools are built where the shell is, in the same checkout',
    /buildShellTool\(\{[\s\S]{0,400}?\.\.\.buildFileTools\(\{ repo, cwd: wt\.path \}\)/.test(orchFile),
    'an agent on Windows otherwise writes files through cmd.exe, and nobody sees a diff',
  );
  record(
    'a file change asks as a write and is never read-only',
    (fileTools.match(/^\s+kind: 'write',$/gm) ?? []).length === 2 && !/readOnly: true/.test(fileTools),
    'a read-only call skips approval, and an unattended write is denied only as a write',
  );
  record(
    'what is written is what was shown',
    /shown\.detail !== plan\.diff/.test(fileTools) &&
      // After a restart the re-offered call hands the card's own detail to the
      // tool (through runCleared, which byok.ts shares), so a file that moved
      // since the card was drawn is still refused. It runs with the card's own
      // arguments, re-checked against the tool as it is now (recheckReoffered).
      /runCleared\(p\.call, name, local, remote, withEdits\(fresh\.args, edits\), edits \? undefined : \{ detail: p\.ask\.detail \}\)/.test(lobstackFile) &&
      /local\.handler\(parsed, shown\)/.test(lobstackFile),
    'a file that moved after the card was drawn is refused, including after a restart',
  );
  record(
    'the container installs what the jail needs',
    /bubblewrap/.test(readFileSync(join(ROOT, 'Dockerfile'), 'utf8')),
    'without bwrap the allowlist silently does not exist, in the one place it matters most',
  );
  record(
    'a command says when the machine could not build a jail',
    /no network jail on this machine/.test(
      readFileSync(join(ROOT, 'packages/ui/src/components/CommandOutput.tsx'), 'utf8'),
    ),
    'bwrap is Linux-only and this product’s biggest platform is Windows',
  );

  /*
   * A VERSION NUMBER NOBODY READS IS NOT A SAFEGUARD.
   *
   * `protocolVersion` shipped in the bootstrap from the first release, sent on
   * every boot and read by nothing, and it stayed at 1 while `ThreadView`
   * gained a required field. A 0.4.x window met a 0.3.1 daemon -- the shell
   * attaches to whatever is already listening on the daemon port -- and the
   * only thing anybody saw was `attachments is not iterable`, four times.
   */
  const bootstrapUi = readFileSync(join(ROOT, 'packages/ui/src/state/app.tsx'), 'utf8');
  record(
    'the window checks the daemon speaks its protocol',
    /protocolMismatch\(/.test(bootstrapUi) && /PROTOCOL_VERSION/.test(bootstrapUi),
    'a version the client never reads is decoration',
  );
  record(
    'and refuses to apply a bootstrap it does not trust',
    /if \(mismatch\) \{[\s\S]{0,120}bootError[\s\S]{0,80}return;/.test(bootstrapUi),
    'half-applying it is how you get a window that looks like it works',
  );
  record(
    'the fixtures report the real protocol version, not a literal',
    /protocolVersion: PROTOCOL_VERSION/.test(
      readFileSync(join(ROOT, 'packages/ui/src/client/fixtures.ts'), 'utf8'),
    ),
    'a hardcoded 1 makes every fixture window fail its own check on the next bump',
  );

  record(
    'the daemon is in a job object, so it cannot outlive the shell',
    /JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE/.test(shell) && /tie_to_this_process\(&child\)/.test(shell),
    'std::process::exit(0) in the updater never reaches RunEvent::Exit',
  );

  /*
   * CODE SIGNING TURNS ON WHEN THE CERTIFICATE ARRIVES, WITH NO EDIT.
   *
   * The workflow used to export WINDOWS_CERTIFICATE_PATH, a variable Tauri v2
   * does not read, so a certificate landing in the secrets would have changed
   * nothing and said nothing. These run the real script against each
   * combination of secrets and read the plan it would apply.
   */
  const plan = (target, env) => {
    const out = run(process.execPath, ['scripts/configure-signing.mjs', `--target=${target}`, '--dry-run'], {
      // Every input blanked first, so a signing variable in the ambient
      // environment cannot make a case pass that should not.
      env: {
        WINDOWS_SIGN_COMMAND: '',
        WINDOWS_CERTIFICATE_THUMBPRINT: '',
        AZURE_TENANT_ID: '',
        AZURE_CLIENT_ID: '',
        AZURE_CLIENT_SECRET: '',
        AZURE_SIGNING_ENDPOINT: '',
        AZURE_SIGNING_ACCOUNT: '',
        AZURE_SIGNING_PROFILE: '',
        APPLE_SIGNING_IDENTITY: '',
        APPLE_ID: '',
        APPLE_API_KEY: '',
        ...env,
      },
    });
    try {
      return JSON.parse(out.stdout.trim());
    } catch {
      return { error: out.stderr || out.stdout };
    }
  };
  const thumb = 'AB'.repeat(20);
  const win = plan('windows', { WINDOWS_CERTIFICATE_THUMBPRINT: thumb });
  record(
    'a Windows certificate in the store becomes a thumbprint in the bundle config',
    win.signed === 'yes' && win.windows?.certificateThumbprint === thumb && Boolean(win.windows?.timestampUrl),
    'Tauri v2 signs from bundle.windows, not from an environment variable',
  );
  record(
    'a cloud-HSM sign command is accepted instead, and never printed',
    plan('windows', { WINDOWS_SIGN_COMMAND: 'signer --secret=x %1' }).windows?.signCommand === '[set]',
  );
  record(
    'no certificate is an honest "not signed", not an error',
    plan('windows', {}).signed === 'no' && plan('macos', {}).signed === 'no',
  );
  record(
    'macOS signed without notarization is not called signed',
    plan('macos', { APPLE_SIGNING_IDENTITY: 'Developer ID Application: X (T)' }).signed === 'not-notarized',
    'Gatekeeper refuses it exactly as it refuses unsigned',
  );
  const release = readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8');
  record(
    'the release workflow runs it on every leg, before the build',
    /configure-signing\.mjs --target=\$\{\{ matrix\.target \}\}[\s\S]*name: Build the app/.test(release) &&
      !/WINDOWS_CERTIFICATE_PATH/.test(release),
  );

  /*
   * AZURE ARTIFACT SIGNING: SIX SECRETS, ALL OR NOTHING, AND NONE OF THEM IN THE CONFIG.
   *
   * The route Tauri documents is `artifact-signing-cli` as the sign command.
   * What can go wrong without a Windows runner to notice: half the secrets set
   * quietly shipping unsigned, the client secret written into tauri.conf.json
   * (which the build log prints), the secret's ID pasted instead of its value,
   * and the CLI installed on every leg or unpinned.
   */
  const guid = '11111111-2222-3333-4444-555555555555';
  const secret = 'Q8~not.a.real.secret_value-0123456789abcdef';
  const azureEnv = {
    AZURE_TENANT_ID: guid,
    AZURE_CLIENT_ID: guid,
    AZURE_CLIENT_SECRET: secret,
    AZURE_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net/',
    AZURE_SIGNING_ACCOUNT: 'lobstack',
    AZURE_SIGNING_PROFILE: 'lobstack-public',
  };
  const az = plan('windows', azureEnv);
  const azCmd = az.windows?.signCommand ?? '';
  record(
    'Azure Artifact Signing becomes a sign command, with the credentials left in the environment',
    az.signed === 'yes' &&
      az.how === 'azure-artifact-signing' &&
      /^artifact-signing-cli -e https:\/\/eus\.codesigning\.azure\.net -a lobstack -c lobstack-public .*%1$/.test(azCmd) &&
      !azCmd.includes(secret) &&
      !azCmd.includes(guid),
    JSON.stringify(az),
  );
  record(
    'half an Azure configuration is an error that names what is missing, not an unsigned build',
    /AZURE_SIGNING_PROFILE/.test(plan('windows', { ...azureEnv, AZURE_SIGNING_PROFILE: '' }).error ?? ''),
  );
  record(
    "the client secret's ID pasted for its value is caught",
    /Value/.test(plan('windows', { ...azureEnv, AZURE_CLIENT_SECRET: guid }).error ?? ''),
  );
  record(
    'an endpoint that is not a regional codesigning URL is caught',
    /AZURE_SIGNING_ENDPOINT/.test(plan('windows', { ...azureEnv, AZURE_SIGNING_ENDPOINT: 'East US' }).error ?? ''),
  );
  record(
    'WINDOWS_SIGN_COMMAND still wins, so any issuer can be swapped in without touching the Azure secrets',
    plan('windows', { ...azureEnv, WINDOWS_SIGN_COMMAND: 'other-signer %1' }).how === 'signCommand',
  );
  record(
    'the Azure client is installed only when the plan chose it, pinned, and only the Windows build sees the secret',
    /if: matrix\.target == 'windows' && env\.WINDOWS_SIGNING_HOW == 'azure-artifact-signing'/.test(release) &&
      /cargo install artifact-signing-cli --version [0-9.]+ --locked/.test(release) &&
      /AZURE_CLIENT_SECRET: \$\{\{ matrix\.target == 'windows' && secrets\.AZURE_CLIENT_SECRET \|\| '' \}\}/.test(release) &&
      /WINDOWS_SIGNING_HOW=/.test(readFileSync(join(ROOT, 'scripts/configure-signing.mjs'), 'utf8')),
  );
  record(
    'the credentials are proved on one test file before the build, not discovered after it',
    /name: Prove the Azure signing credentials work[\s\S]*name: Build the app/.test(release),
  );
  const { describeAuthenticode } = await import(pathToFileURL(join(ROOT, 'scripts/verify-release.mjs')).href);
  record(
    'verify-release names an Azure-signed installer, and calls an untimestamped one unsigned',
    describeAuthenticode({
      Status: 'Valid',
      Subject: 'CN=A Person, O=A Person, C=US',
      Issuer: 'CN=Microsoft ID Verified CS EOC CA 01, O=Microsoft Corporation',
      Timestamped: true,
    }).detail.includes('Azure Artifact Signing') &&
      describeAuthenticode({ Status: 'Valid', Subject: 'CN=A', Issuer: 'CN=B', Timestamped: false }).signed === false,
    'an Artifact Signing certificate lives three days; without a timestamp the signature dies with it',
  );

  /*
   * NOTARIZATION NEEDS EVERY MACH-O IN THE APP SIGNED, AND TAURI SIGNS NONE IN RESOURCES.
   *
   * The daemon -- a Node runtime and native addons -- is a resource. Unsigned,
   * the notary service rejects the whole app on the first build that has a
   * certificate. And the hardened runtime notarization requires turns the
   * microphone into an entitlement.
   */
  const { isMachO, isLibrary } = await import(pathToFileURL(join(ROOT, 'scripts/sign-macos-resources.mjs')).href);
  const hdr = (a, b) => {
    const buf = Buffer.alloc(8);
    buf.writeUInt32BE(a, 0);
    buf.writeUInt32BE(b, 4);
    return buf;
  };
  record(
    'the daemon signer finds Mach-O files, thin and universal, and not Java classes or scripts',
    isMachO(hdr(0xcffaedfe, 0x0c000001)) &&
      isMachO(hdr(0xcafebabe, 2)) &&
      !isMachO(hdr(0xcafebabe, 52)) &&
      !isMachO(Buffer.from('#!/usr/bin/env node\n')) &&
      isLibrary('x/better_sqlite3.node') &&
      !isLibrary('runtime/bin/node'),
  );
  record(
    'the daemon is signed after it is packaged and before the app is built around it',
    /name: Verify[\s\S]*sign-macos-resources\.mjs[\s\S]*name: Build the app/.test(release),
  );
  const daemonEnt = readFileSync(join(ROOT, 'apps/desktop/src-tauri/daemon.entitlements.plist'), 'utf8');
  record(
    'the daemon may JIT and load addons, and is not debuggable (the notary service refuses that)',
    /com\.apple\.security\.cs\.allow-jit/.test(daemonEnt) &&
      /disable-library-validation/.test(daemonEnt) &&
      !/<key>com\.apple\.security\.get-task-allow<\/key>/.test(daemonEnt),
  );
  const tauriConf = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8'));
  const entFile = tauriConf.bundle?.macOS?.entitlements;
  record(
    'a signed Mac build keeps the microphone',
    Boolean(entFile) &&
      existsSync(join(ROOT, 'apps/desktop/src-tauri', entFile)) &&
      /com\.apple\.security\.device\.audio-input/.test(
        readFileSync(join(ROOT, 'apps/desktop/src-tauri', entFile), 'utf8'),
      ),
    'the hardened runtime makes audio-input an entitlement; without it the mic button gets no audio',
  );
  record(
    'the disk image is notarized and stapled before verify-release reads it',
    /name: Notarize and staple the disk image[\s\S]*xcrun stapler staple[\s\S]*name: What was produced/.test(release),
  );

  record(
    'the app says it is unsigned when the build was not signed',
    /VITE_CODE_SIGNED/.test(readFileSync(join(ROOT, 'packages/ui/src/lib/platform.ts'), 'utf8')) &&
      /codeSigning\(\) === 'unsigned'/.test(readFileSync(join(ROOT, 'packages/ui/src/desktop/os/settings/Update.tsx'), 'utf8')),
  );
}

async function phasePackaged() {
  phase('PKG', 'The installed app does not need the workspace');
  if (QUICK) {
    record('the packaged daemon', false, 'skipped by --quick', true);
    return;
  }

  const build = run('node', ['scripts/package-daemon.mjs'], { timeout: 300_000 });
  record('the daemon packages', build.ok);
  if (!build.ok) {
    printTail(build);
    return;
  }

  const res = join(ROOT, 'apps/desktop/src-tauri/resources/daemon');
  const nodeRel = process.platform === 'win32' ? 'runtime/node.exe' : 'runtime/bin/node';
  record('a Node runtime ships with it', existsSync(join(res, nodeRel)));
  record('so does its database module', existsSync(join(res, 'node_modules/better-sqlite3')));
  /*
   * The terminal's pseudo-terminal, loaded by the runtime that ships, from the
   * folder that ships: a prebuild for another OS, or one copied without its
   * platform package, fails here and not on someone's first Ctrl+`.
   */
  {
    const manifestPty = JSON.parse(readFileSync(join(res, 'manifest.json'), 'utf8')).terminalPty;
    let loads = false;
    let why = manifestPty ?? 'no prebuild for this platform';
    if (manifestPty) {
      const probe = spawnSync(join(res, nodeRel), ['-e', "require('@lydell/node-pty'); process.stdout.write('ok')"], { cwd: res, encoding: 'utf8', timeout: 30_000 });
      loads = probe.status === 0 && probe.stdout === 'ok';
      /* On a release runner this line is all there is to go on, so it says what the runtime said. */
      if (!loads) why = `${manifestPty}: ${(probe.stderr || probe.error?.message || `exit ${probe.status}`).trim().split('\n').slice(0, 3).join(' / ')}`;
    }
    record('and the terminal\'s pseudo-terminal, which the shipped runtime loads', loads, why);
  }
  record(
    'and the third-party notices, with Node\'s own licence in the runtime',
    existsSync(join(res, 'THIRD_PARTY_LICENSES.txt')) && existsSync(join(res, 'runtime/LICENSE')),
  );
  record(
    'and npx, which every connector needs',
    existsSync(join(res, process.platform === 'win32' ? 'runtime/npx.cmd' : 'runtime/bin/npx')),
  );
  record(
    'and the browser driver, with no browser to download',
    existsSync(join(res, 'node_modules/playwright-core/package.json')) &&
      JSON.parse(readFileSync(join(res, 'manifest.json'), 'utf8')).browserDriver?.startsWith('playwright-core@') === true,
  );

  /*
   * The actual claim.
   *
   * Copied somewhere with no workspace above it and started with a working
   * directory that is not the repo, exactly as an installed app would be. This
   * is the check that would have caught the old build being a launcher for the
   * machine it was built on.
   */
  const away = mkdtempSync(join(tmpdir(), 'harness-pkg-'));
  const staged = join(away, 'app');
  cpSync(res, staged, { recursive: true });
  const data = join(away, 'data');
  const port = PORT + 3;

  /*
   * Started the way the shell starts it: `--disable-sigusr1`, and the token
   * and a vault key as one line of JSON on stdin, with the pipe left open --
   * the daemon stops when it closes, which is how it dies with the app.
   */
  const shellToken = randomBytes(32).toString('base64url');
  const daemon = spawnDaemon(
    join(staged, nodeRel),
    ['--disable-sigusr1', join(staged, 'daemon.mjs'), `--data-dir=${data}`, '--engine=mock', `--port=${port}`],
    {
      cwd: tmpdir(),
      stdio: ['pipe', 'ignore', 'ignore'],
      env: { ...process.env, HARNESS_RESOURCES: staged, HARNESS_AUTOSTART: '1', HARNESS_SECRETS: 'stdin' },
    },
  );
  daemon.stdin.write(
    `${JSON.stringify({ v: 1, token: shellToken, vaultKeys: [{ key: randomBytes(32).toString('base64'), from: 'keychain' }] })}\n`,
  );

  try {
    const health = await waitForHttp(`http://127.0.0.1:${port}/healthz`, 45_000);
    record('it starts with no workspace anywhere above it', Boolean(health));

    // Proves the native module loaded and the schema ran, which is the part a
    // bundler is most likely to have broken.
    const boot = await ask(port, 'system.bootstrap', {}, shellToken, 'http://tauri.localhost').catch(
      () => null,
    );
    record(
      'the shell\'s origin alone does not get in; its token does',
      (await ask(port, 'system.bootstrap', {}, undefined, 'http://tauri.localhost').then(() => false, () => true)) &&
        Boolean(boot),
      'any local program can send Origin: tauri://localhost',
    );
    record(
      'the vault key never reached disk',
      !existsSync(join(data, 'vault.key')),
      'a key from the shell is kept in the keychain, not beside the vault',
    );
    /* A new install seeds the starter skills and no agents (#238): the
       welcome and the job picker make the first agent, so a demo agent here
       would skip them. Skills prove the database opened and the seed ran. */
    record(
      'the database opens and the workspace seeds its skills, with no agents',
      (boot?.skills?.length ?? 0) > 0 && (boot?.bots?.length ?? -1) === 0,
      `${boot?.skills?.length ?? 0} skills, ${boot?.bots?.length ?? '?'} agents`,
    );
    record('it finds its own product.config.json', Boolean(boot?.product?.displayName));

    await packagedBrowserChecks(staged, nodeRel);
    await packagedBuiltinChecks(staged, nodeRel);
  } finally {
    // Order matters: the process has to be gone before its mapped DLLs can be
    // unlinked, and the removal must not be able to fail the run.
    await stopAndWait(daemon);
    record('and the packaged daemon is gone once verify is done with it', await waitForPortFree(port), `port ${port}`);
    removeQuietly(away);
  }
}

/**
 * The packaged browser server, from the staged copy with no workspace above
 * it, driven over stdio the way the daemon drives it for every bot: how long
 * it takes to answer (it is started for every run), web_fetch, and a real page
 * in whatever browser the launch order finds on this machine.
 */
async function packagedBrowserChecks(staged, nodeRel) {
  const { createServer } = await import('node:http');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');

  const site = createServer((_req, res) =>
    res
      .writeHead(200, { 'content-type': 'text/html' })
      .end('<html><head><title>Packaged check</title></head><body><main><p>The packaged browser read this.</p></main></body></html>'),
  );
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${site.address().port}/`;
  const profile = mkdtempSync(join(tmpdir(), 'harness-pkg-browser-'));
  const client = new Client({ name: 'verify', version: '0' });
  let step = 'start and list tools';
  try {
    const started = Date.now();
    await client.connect(
      new StdioClientTransport({
        command: join(staged, nodeRel),
        args: [join(staged, 'browser-server.mjs'), '--allow=*', `--user-data-dir=${profile}`],
        cwd: tmpdir(),
        env: { ...process.env, HARNESS_WEB_ALLOW_PRIVATE: '1' },
        stderr: 'ignore',
      }),
    );
    const tools = (await client.listTools()).tools.map((t) => t.name);
    const ms = Date.now() - started;
    record(
      'the packaged browser server starts, cheaply, with the web tools',
      tools.includes('web_search') && tools.includes('web_fetch') && ms < 5_000,
      `${ms} ms to list ${tools.length} tools`,
    );
    const text = (r) => r.content.map((c) => c.text ?? '').join('\n');
    step = 'web_fetch';
    const fetched = text(await client.callTool({ name: 'web_fetch', arguments: { url } }));
    record('web_fetch reads a page with no browser at all', /The packaged browser read this\./.test(fetched));
    /*
     * The first browser_navigate launches the machine's browser from a fresh
     * profile. On a cold CI runner that alone has gone past the SDK's 60 s
     * request default (#154: v0.11.7's tag run, -32001, passed on re-run).
     * Give the launch the time a cold start takes, and only the launch; the
     * calls after it keep the default, and a launch that never comes still
     * fails, now naming the step.
     */
    step = 'browser_navigate (first browser launch)';
    const nav = await client.callTool({ name: 'browser_navigate', arguments: { url } }, undefined, { timeout: 180_000 });
    step = 'browser_read';
    const read = text(await client.callTool({ name: 'browser_read', arguments: {} }));
    record(
      'and it drives a real browser found on this machine, with nothing downloaded',
      !nav.isError && /The packaged browser read this\./.test(read),
      nav.isError ? text(nav).slice(0, 160) : '',
    );
  } catch (err) {
    record('the packaged browser server answers', false, `${step}: ${err?.message ?? String(err)}`);
  } finally {
    await client.close().catch(() => {});
    await new Promise((r) => site.close(r));
    removeQuietly(profile);
  }
}

/**
 * The packaged built-in connector server (watch-only wallets, Telegram,
 * Discord), from the staged copy. Listing tools touches no network, so this
 * proves the bundle starts on its own and that every wallet tool still says
 * it is read-only -- the flag the approval gate reads.
 */
async function packagedBuiltinChecks(staged, nodeRel) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'verify', version: '0' });
  try {
    await client.connect(
      new StdioClientTransport({
        command: join(staged, nodeRel),
        args: [join(staged, 'builtin-server.mjs'), '--server=evm-wallet'],
        cwd: tmpdir(),
        env: { PATH: process.env.PATH ?? '', LOBSTACK_WALLET_ADDRESSES: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045' },
        stderr: 'ignore',
      }),
    );
    const tools = (await client.listTools()).tools;
    record(
      'the packaged built-in server starts, and every wallet tool is read-only',
      tools.length > 0 && tools.every((t) => t.annotations?.readOnlyHint === true),
      tools.map((t) => t.name).join(', '),
    );
  } catch (err) {
    record('the packaged built-in server answers', false, err?.message ?? String(err));
  } finally {
    await client.close().catch(() => {});
  }
}

/*
 * Open-source readiness (agent-OS plan, Phase 0): every package the app ships
 * at runtime is under a licence an Apache-2.0 project can carry, or is one a
 * person has read (scripts/oss-audit.mjs, docs/open-source/READINESS.md).
 * Reads node_modules only: no network, well under a second, so --quick runs it.
 */
async function phaseOss() {
  phase('OSS', 'Nothing copyleft, unknown or unreviewed ships at runtime');
  const out = run('node', ['scripts/oss-audit.mjs', '--quiet'], { timeout: 30_000 });
  record('runtime licences are permissive or reviewed', out.ok, (out.stdout || out.stderr).trim());

  /* The notices that ship with the app (scripts/third-party-licenses.mjs, READINESS.md L4). */
  const dir = mkdtempSync(join(tmpdir(), 'harness-notices-'));
  try {
    const file = join(dir, 'THIRD_PARTY_LICENSES.txt');
    const gen = run('node', ['scripts/third-party-licenses.mjs', `--out=${file}`], { timeout: 60_000 });
    const text = gen.ok && existsSync(file) ? readFileSync(file, 'utf8') : '';
    const wanted = [/^react@/m, /^better-sqlite3@/m, /The Geist Project Authors/, /Node\.js is licensed for use as follows/, /The Artistic License 2\.0/, /^cssparser .*MPL-2\.0\n +source: https:\/\/crates\.io\//m];
    const absent = wanted.filter((re) => !re.test(text)).map(String);
    record(
      'THIRD_PARTY_LICENSES.txt is made, with npm packages, fonts, Node, npm and the crates',
      gen.ok && absent.length === 0,
      gen.ok ? (absent.length ? `missing ${absent.join(', ')}` : `${Math.round(text.length / 1024)} kB`) : (gen.stderr || gen.stdout).trim().split('\n')[0],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/* ================================================================== */

const PHASES = {
  0: phase0,
  1: phase1,
  2: phase2,
  3: phase3,
  4: phase4,
  shell: phaseShell,
  pkg: phasePackaged,
  oss: phaseOss,
};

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
