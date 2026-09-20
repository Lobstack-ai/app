/**
 * Getting a browser onto the machine, when the installer did not bring one.
 *
 * WHY THE INSTALLER DOES NOT BRING ONE
 *
 * Playwright plus a Chromium is larger than the rest of this application put
 * together. `scripts/package-daemon.mjs` puts it in only behind
 * `--with-browser`, so the default build ships `browser-server.mjs` — eight
 * hundred kilobytes of bundle whose first statement imports a package that is
 * not beside it — and records the fact in `manifest.json`.
 *
 * Nothing read that manifest, so the daemon spawned a process that died on
 * module resolution and the user was told "Could not start it", which points
 * at their allowed-domain list, where nothing is wrong.
 *
 * WHY IT IS INSTALLED HERE RATHER THAN SHIPPED
 *
 * Because most people will never turn this connector on, and trebling every
 * installer for a feature most people skip is a bad trade. It is also how
 * every other connector in the catalogue already works: they are all
 * `npx -y <server>`, fetched the first time they run. This is the same bargain
 * — you pay for what you switch on — it is just bigger, so it says so.
 *
 * WHERE IT GOES, AND WHY NOT BESIDE THE DAEMON
 *
 * `resourceDir()` is inside the installed app: Program Files, /Applications.
 * Read-only to the user on both, and on macOS writing into it breaks the code
 * signature. So the engine goes in the data directory, and — this is the part
 * that is easy to get wrong — the SERVER goes there with it.
 *
 * Node resolves a bare `import 'playwright'` by walking up from the importing
 * FILE's directory. `NODE_PATH` does not apply to ES modules, so pointing the
 * bundled `<resources>/browser-server.mjs` at a node_modules somewhere else is
 * not possible. Copying the server next to the installed package is: the
 * engine directory ends up holding both, and resolution works the ordinary way
 * with nothing clever in it.
 */

import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { engineDir, loadProduct, resourceDir } from '../config.js';

/** Where the browsers themselves are downloaded. Beside the package. */
export function browsersPath(): string {
  return join(engineDir(), 'browsers');
}

/** The server to spawn once the engine is installed. */
export function installedServerPath(): string {
  return join(engineDir(), 'browser-server.mjs');
}

/**
 * Is a usable browser engine on this machine?
 *
 * Three different yeses, and they are checked in the order that makes the
 * cheapest one first:
 *
 *   - a source checkout, where `playwright` is a workspace dependency;
 *   - a build made with `--with-browser`, where it shipped;
 *   - an engine installed later by `installBrowserEngine` below.
 */
export function engineState(): 'source' | 'bundled' | 'installed' | 'missing' {
  const dir = resourceDir();
  // No resource directory means a source checkout, where `playwright` is a
  // workspace dependency and the question does not arise.
  if (!dir) return 'source';

  /*
   * THE FILESYSTEM IS THE TRUTH; THE MANIFEST IS THE SHORTCUT.
   *
   * `--with-browser` copies `playwright` into `<resources>/node_modules`, and
   * it writes `"playwright": true` into the manifest. Reading only the
   * manifest made an unreadable or older one mean "unknown" — and an unknown
   * had to be treated as permission, because refusing wrongly tells somebody
   * their browser is missing when it is sitting right there.
   *
   * Checking the directory removes the guess entirely. There is no unknown
   * state left to be generous about: either the package is on disk or it is
   * not, and both answers are correct in every build shape.
   */
  try {
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
      playwright?: unknown;
    };
    if (manifest.playwright === true) return 'bundled';
  } catch {
    /* Fall through to the direct check, which does not need it. */
  }
  if (existsSync(join(dir, 'node_modules', 'playwright'))) return 'bundled';

  if (existsSync(join(engineDir(), 'node_modules', 'playwright')) && existsSync(installedServerPath())) {
    return 'installed';
  }
  return 'missing';
}

/**
 * The line worth showing out of a failed command's output.
 *
 * WHAT THIS REPLACED, AND WHY IT MATTERED
 *
 * This used to be `tail.trim().split('\n').filter(Boolean).pop()`, under a
 * comment saying the useful sentence is always at the end. It is not. When the
 * failing tool throws, the end of its output is a STACK TRACE, and the last
 * line is a frame.
 *
 * Watched, not guessed: running the install behind a proxy that blocks
 * `cdn.playwright.dev` produced
 *
 *     Could not download Chromium:     at ChildProcess._handle.onexit
 *     (node:internal/child_process:293:12)
 *
 * while four lines above it Playwright had printed exactly what happened —
 * "Download failed: server returned code 403 body 'request blocked: no rule or
 * allowlist entry allows host cdn.playwright.dev'". A person told the first
 * sentence checks their network; a person told the second reads a Node
 * internal and has nowhere to go. This is the one message the whole install
 * path produces when it goes wrong, so it is the one that has to be right.
 *
 * Frames go, npm's own chatter goes, and of the lines that remain the FIRST
 * one announcing an error wins — not the last. That order is the second thing
 * this got wrong: taking the last error line turned the frame into
 * "Error: Download failure, code=1", which is true, tidy and still says
 * nothing, because Playwright prints its cause and then summarises it. The
 * cause is the half worth keeping.
 */
export function failureLine(
  output: string,
  code: number | null,
  /** True when `output` is the tail of something longer, so line one is a fragment. */
  truncated = false,
): string {
  const all = output
    // Progress bars and colour. `\u001b[2m…\u001b[22m` appears mid-sentence in
    // Playwright's download lines, so this runs before anything is matched.
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter(Boolean)
    .filter((l) => !/^\s*at\s/.test(l))
    .filter((l) => !/^npm (warn|notice|http)\b/i.test(l));

  // Only when the buffer overflowed. On a short output the first line is whole
  // and is often the only thing there is.
  const lines = truncated && all.length > 1 ? all.slice(1) : all;

  const errors = lines.filter((l) => /\berror\b|\bfailed\b|\bcannot\b/i.test(l));
  const chosen = errors[0] ?? lines.at(-1) ?? `exit ${code ?? '?'}`;
  return chosen.trim().slice(0, 300);
}

/** How much of a failing command's output is kept to explain it. */
const TAIL_BYTES = 4000;

/** Run one command to completion, keeping only enough output to explain a failure. */
function run(
  command: string,
  args: string[],
  opts: { cwd: string; env?: NodeJS.ProcessEnv; timeoutMs: number },
): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let tail = '';
    let truncated = false;
    const keep = (chunk: Buffer) => {
      /*
       * The last few kilobytes. npm and Playwright both print a great deal.
       *
       * This was 2000 and is now twice that, because the reason and the stack
       * trace that buries it arrive together: Playwright's download failure
       * prints its cause and then four retries of the same trace, and 2000
       * bytes held the traces and lost the sentence.
       */
      const next = tail + chunk.toString();
      if (next.length > TAIL_BYTES) truncated = true;
      tail = next.slice(-TAIL_BYTES);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ ok: false, detail: 'it took too long and was stopped' });
    }, opts.timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, detail: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve({ ok: true, detail: '' });
      resolve({ ok: false, detail: failureLine(tail, code, truncated) });
    });
  });
}

/** The npm that ships beside the daemon, or whatever is on PATH. */
function npmCommand(): string {
  const packaged = resourceDir();
  if (packaged) {
    const local = join(packaged, 'runtime', process.platform === 'win32' ? 'npm.cmd' : 'bin/npm');
    if (existsSync(local)) return local;
  }
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

/**
 * Install Playwright and a Chromium into the data directory.
 *
 * Two steps, and both are slow, so `onProgress` exists to say which one is
 * running. A silent ten-minute pause is indistinguishable from a hang, and the
 * person watching has already been told once that this connector does not
 * work.
 *
 * Idempotent: an engine that is already there is reported as such without a
 * network call, so pressing the button twice costs nothing.
 */
export async function installBrowserEngine(
  onProgress: (message: string) => void,
): Promise<{ ok: boolean; message: string }> {
  const state = engineState();
  if (state !== 'missing') {
    return { ok: true, message: 'The browser engine is already available.' };
  }

  const dir = engineDir();
  const resources = resourceDir();
  const bundledServer = resources ? join(resources, 'browser-server.mjs') : null;
  if (!bundledServer || !existsSync(bundledServer)) {
    return {
      ok: false,
      message: 'This build does not contain the browser server, so there is nothing to install it for.',
    };
  }

  try {
    mkdirSync(dir, { recursive: true });
    mkdirSync(browsersPath(), { recursive: true });
    /*
     * A package.json, so npm installs INTO this directory rather than walking
     * up looking for a project and installing into one somewhere else. The
     * private flag keeps npm from ever trying to publish it if a person runs a
     * command in here by hand.
     */
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify(
        { name: `${loadProduct().id}-browser-engine`, private: true, version: '0.0.0' },
        null,
        2,
      ),
    );
  } catch (err) {
    return { ok: false, message: `Could not prepare ${dir}: ${(err as Error).message}` };
  }

  onProgress('Downloading the browser engine…');
  const pkg = await run(npmCommand(), ['install', '--no-audit', '--no-fund', 'playwright'], {
    cwd: dir,
    timeoutMs: 10 * 60_000,
  });
  if (!pkg.ok) return { ok: false, message: `Could not install the browser engine: ${pkg.detail}` };

  /*
   * Chromium, into our own directory rather than the shared per-user cache.
   *
   * Contained, so uninstalling the app removes it, and so two installs cannot
   * disagree about which build is there. The SAME variable is passed when the
   * server is spawned — see the browser recipe — because Playwright looks the
   * browser up the same way at launch as it does at download, and setting it
   * for one and not the other is a download into a directory nothing reads.
   */
  onProgress('Downloading Chromium — this is the large part…');
  const browser = await run(
    npmCommand(),
    ['exec', '--yes', '--', 'playwright', 'install', 'chromium'],
    { cwd: dir, env: { PLAYWRIGHT_BROWSERS_PATH: browsersPath() }, timeoutMs: 20 * 60_000 },
  );
  if (!browser.ok) return { ok: false, message: `Could not download Chromium: ${browser.detail}` };

  try {
    // The server moves in beside the package it imports. See the header.
    mkdirSync(dirname(installedServerPath()), { recursive: true });
    copyFileSync(bundledServer, installedServerPath());
  } catch (err) {
    return { ok: false, message: `Could not place the browser server: ${(err as Error).message}` };
  }

  return engineState() === 'installed'
    ? { ok: true, message: 'The browser engine is installed.' }
    : { ok: false, message: 'The install finished but the engine is still not where it should be.' };
}
