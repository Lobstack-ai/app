/**
 * Which browser the bots drive, and getting one onto the machine when there
 * is none.
 *
 * WHAT CHANGED, AND WHY
 *
 * This used to install `playwright` with `npm.cmd` and then download a
 * Chromium — a quarter of a gigabyte, behind a Test button on a Browser
 * connector — and on Windows the very first step died with `spawn EINVAL`,
 * because Node 22 will not spawn a `.cmd` without a shell. Nobody on Windows
 * ever got a browser.
 *
 * Now every build ships `playwright-core` beside `browser-server.mjs` (a few
 * megabytes of driver, no browser), and the browser server drives the Edge or
 * Chrome already on the machine — see `@harness/browser/launch` for the order.
 * Windows always has Edge. So the normal answer below is `system`, and nothing
 * is downloaded.
 *
 * The download survives only as the last resort, for a machine with no
 * Chromium-family browser at all: the Chromium that `playwright-core`'s own
 * CLI fetches, run with the Node beside the daemon (never npm), into the data
 * directory.
 *
 * WHERE IT GOES, AND WHY NOT BESIDE THE DAEMON
 *
 * `resourceDir()` is inside the installed app: Program Files, /Applications.
 * Read-only to the user on both, and on macOS writing into it breaks the code
 * signature. So a downloaded browser goes in the data directory, and the
 * server is told where with PLAYWRIGHT_BROWSERS_PATH.
 */

import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { downloadedChromiums, findSystemBrowser, isFile, playwrightCacheDir } from '@harness/browser/launch';

import { engineDir, resourceDir } from '../config.js';
import { spawnCommand } from '../spawnCommand.js';
import { cleanEnv } from '../git.js';

/** Where a downloaded browser goes. */
export function browsersPath(): string {
  return join(engineDir(), 'browsers');
}

/**
 * The `playwright-core` package the browser server imports, or null.
 *
 * Packaged, it sits in `<resources>/node_modules` beside `browser-server.mjs`
 * (package-daemon.mjs copies it by default). From source it is a workspace
 * dependency. Resolved from this module, which in a packaged build is
 * `<resources>/daemon.mjs`, so both cases are the same lookup.
 */
export function driverDir(): string | null {
  const packaged = resourceDir();
  if (packaged) {
    const dir = join(packaged, 'node_modules', 'playwright-core');
    return existsSync(join(dir, 'package.json')) ? dir : null;
  }
  try {
    return dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'));
  } catch {
    return null;
  }
}

export type EngineState = 'system' | 'bundled' | 'installed' | 'missing';

export interface EngineProbe {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** For tests: a fake filesystem check for browser executables. */
  exists?: (path: string) => boolean;
  /** For tests: where the downloaded browser would be. */
  browsers?: string;
  home?: string;
  /** For tests: whether the driver is present. */
  driver?: boolean;
}

/**
 * Is there a browser for the bots to drive, and what kind?
 *
 *   - `system`: an Edge, Chrome or Chromium installed on this machine (or one
 *     named by HARNESS_BROWSER_EXECUTABLE) — checked by path, nothing started;
 *   - `bundled`: a Chromium the environment ships, under the
 *     PLAYWRIGHT_BROWSERS_PATH it set (the Docker image does this);
 *   - `installed`: a Chromium downloaded earlier — by this app into the data
 *     directory, or into Playwright's shared cache;
 *   - `missing`: none of those, or no driver in this build to drive one with.
 */
export function engineState(probe: EngineProbe = {}): EngineState {
  const env = probe.env ?? process.env;
  const platform = probe.platform ?? process.platform;
  const exists = probe.exists ?? isFile;

  if (!(probe.driver ?? driverDir() !== null)) return 'missing';

  const explicit = env.HARNESS_BROWSER_EXECUTABLE?.trim();
  if ((explicit && exists(explicit)) || findSystemBrowser(platform, env, exists)) return 'system';

  const shipped = env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (shipped && (exists(join(shipped, 'chromium')) || downloadedChromiums(shipped, platform, exists).length > 0)) {
    return 'bundled';
  }

  const ours = probe.browsers ?? browsersPath();
  if (
    downloadedChromiums(ours, platform, exists).length > 0 ||
    downloadedChromiums(playwrightCacheDir(platform, env, probe.home), platform, exists).length > 0
  ) {
    return 'installed';
  }
  return 'missing';
}

/** True when the downloaded browser in the data directory is the one to point the server at. */
export function usesDownloadedBrowser(): boolean {
  return downloadedChromiums(browsersPath()).length > 0;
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

/**
 * Run one command to completion, keeping only enough output to explain a failure.
 * Exported for the test that holds it to a clean environment.
 */
export function run(
  command: string,
  args: string[],
  opts: { cwd: string; env?: NodeJS.ProcessEnv; timeoutMs: number },
): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    // Through spawnCommand: a `.cmd` on Windows is run by cmd.exe with its
    // arguments quoted, rather than refused with EINVAL.
    /*
     * `cleanEnv()`, never `process.env`. This was the one spawn site that
     * handed a child the daemon's whole environment -- which, until the
     * secrets moved to stdin, included the vault key. Playwright needs PATH,
     * HOME and the proxy settings, all of which `cleanEnv` keeps; the browsers
     * directory comes in through `opts.env`.
     */
    const child = spawnCommand(command, args, {
      cwd: opts.cwd,
      env: { ...cleanEnv(), ...opts.env },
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

/**
 * Download a Chromium into the data directory, for a machine with no browser.
 *
 * `playwright-core`'s own CLI, run by the Node that is running us — no npm,
 * no `.cmd`, nothing for Windows to refuse. `onProgress` says what is
 * happening, because a silent multi-minute pause is indistinguishable from a
 * hang.
 *
 * Idempotent: a machine that already has a browser is told so without a
 * network call, so pressing the button twice costs nothing.
 */
export async function installBrowserEngine(
  onProgress: (message: string) => void,
): Promise<{ ok: boolean; message: string }> {
  const driver = driverDir();
  if (!driver) {
    return {
      ok: false,
      message: 'This build does not contain the browser driver, so there is nothing to download a browser for.',
    };
  }
  if (engineState() !== 'missing') {
    return { ok: true, message: 'A browser is already available.' };
  }

  try {
    mkdirSync(browsersPath(), { recursive: true });
  } catch (err) {
    return { ok: false, message: `Could not prepare ${engineDir()}: ${(err as Error).message}` };
  }

  onProgress('No Edge or Chrome on this computer — downloading a browser (about 150 MB, once)…');
  /*
   * Into our own directory rather than the shared per-user cache: contained,
   * so uninstalling the app removes it. The SAME variable is passed when the
   * server is spawned (see the browser spec in manager.ts), because a
   * download into a directory the server is not told about is a download
   * nothing reads.
   */
  const result = await run(process.execPath, [join(driver, 'cli.js'), 'install', 'chromium'], {
    cwd: engineDir(),
    env: { PLAYWRIGHT_BROWSERS_PATH: browsersPath() },
    timeoutMs: 20 * 60_000,
  });
  if (!result.ok) return { ok: false, message: `Could not download a browser: ${result.detail}` };

  return engineState() === 'missing'
    ? { ok: false, message: 'The download finished but the browser is still not where it should be.' }
    : { ok: true, message: 'A browser is installed.' };
}
