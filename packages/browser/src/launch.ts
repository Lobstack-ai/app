/**
 * Which browser to drive, and launching it.
 *
 * WHY THE BROWSER ON THE MACHINE COMES FIRST
 *
 * This package used to depend on `playwright` and launch the Chromium that
 * Playwright downloads — a few hundred megabytes nobody has, fetched by an npm
 * install that failed on every Windows machine (`spawn EINVAL`). But every
 * Windows machine already has Microsoft Edge, and most Macs and Linux desktops
 * have Chrome. `playwright-core` drives either, through the same API, with no
 * download at all.
 *
 * So the order is, first hit wins:
 *
 *   1. `--executable=` / `HARNESS_BROWSER_EXECUTABLE`, when it names a file;
 *   2. the installed browsers Playwright knows as channels — Edge then Chrome
 *      on Windows, Chrome then Edge elsewhere;
 *   3. any other Chrome/Chromium/Edge at a well-known path (a distro Chromium
 *      in /usr/bin, a Chromium.app);
 *   4. a Playwright Chromium already on disk: the one this app downloaded, the
 *      one an image ships under `PLAYWRIGHT_BROWSERS_PATH`, or Playwright's
 *      shared cache — found by scanning, so a revision mismatch between the
 *      Chromium present and the one this `playwright-core` expects does not
 *      matter;
 *   5. Playwright's own lookup, as the last word.
 *
 * Each is tried in turn when LAUNCHED, not merely checked: a channel whose
 * executable is missing throws "is not found", a copy that cannot start
 * throws something else, and either way the next candidate gets its turn. The
 * one error that stops the walk is a locked profile — every candidate would
 * hit the same lock, and "the bot's browser is already open" is the sentence
 * the person needs.
 *
 * When nothing works, the error lists what was tried. The daemon then offers
 * the on-demand Chromium download (server/connectors/browserEngine.ts), which
 * lands in step 4 on the next launch.
 */

import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, BrowserType } from 'playwright-core';

export type LaunchTarget =
  | { kind: 'executable'; executablePath: string; label: string }
  | { kind: 'channel'; channel: 'msedge' | 'chrome'; label: string }
  | { kind: 'playwright'; label: string };

type Exists = (path: string) => boolean;

export function isFile(path: string): boolean {
  try {
    // statSync follows a symlink, so a link to the real binary counts.
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Where Playwright's channels look, mirrored from playwright-core's registry. */
const CHANNEL_PATHS: Record<'msedge' | 'chrome', Partial<Record<NodeJS.Platform, string>>> = {
  msedge: {
    linux: '/opt/microsoft/msedge/msedge',
    darwin: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    win32: '\\Microsoft\\Edge\\Application\\msedge.exe',
  },
  chrome: {
    linux: '/opt/google/chrome/chrome',
    darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    win32: '\\Google\\Chrome\\Application\\chrome.exe',
  },
};

/** Every place a channel's executable could be, on this platform. */
export function channelPaths(
  channel: 'msedge' | 'chrome',
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const suffix = CHANNEL_PATHS[channel][platform];
  if (!suffix) return [];
  if (platform !== 'win32') return [suffix];
  const prefixes = [
    env.LOCALAPPDATA,
    env.PROGRAMFILES ?? env.ProgramFiles,
    env['PROGRAMFILES(X86)'] ?? env['ProgramFiles(x86)'],
    env.HOMEDRIVE ? `${env.HOMEDRIVE}\\Program Files` : undefined,
    env.HOMEDRIVE ? `${env.HOMEDRIVE}\\Program Files (x86)` : undefined,
  ].filter((p): p is string => Boolean(p));
  return prefixes.map((p) => `${p.replace(/\\+$/, '')}${suffix}`);
}

/** Chromium builds that are not a Playwright channel, at their usual homes. */
export function otherBrowserPaths(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'linux') {
    return [
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/microsoft-edge',
      '/usr/bin/microsoft-edge-stable',
    ];
  }
  if (platform === 'darwin') {
    return ['/Applications/Chromium.app/Contents/MacOS/Chromium'];
  }
  return [];
}

/** Channels in the order worth trying on this platform. */
function channelOrder(platform: NodeJS.Platform): Array<'msedge' | 'chrome'> {
  // Edge ships with Windows; Chrome is the likelier one everywhere else.
  return platform === 'win32' ? ['msedge', 'chrome'] : ['chrome', 'msedge'];
}

const CHANNEL_LABEL = { msedge: 'Microsoft Edge', chrome: 'Google Chrome' } as const;

/**
 * An Edge or Chrome installed on this machine, found by looking at the paths
 * alone — no process is started. The daemon uses this to say "the browser on
 * this computer" without launching anything.
 */
export function findSystemBrowser(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: Exists = isFile,
): string | null {
  for (const channel of channelOrder(platform)) {
    for (const path of channelPaths(channel, platform, env)) if (exists(path)) return path;
  }
  for (const path of otherBrowserPaths(platform)) if (exists(path)) return path;
  return null;
}

/** Playwright's shared download cache, per platform. */
export function playwrightCacheDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string {
  if (platform === 'win32') return join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'ms-playwright');
  if (platform === 'darwin') return join(home, 'Library', 'Caches', 'ms-playwright');
  return join(env.XDG_CACHE_HOME ?? join(home, '.cache'), 'ms-playwright');
}

/** The binary inside one `chromium-<rev>` directory, per platform layout. */
const CHROMIUM_LAYOUTS: Partial<Record<NodeJS.Platform, string[]>> = {
  linux: ['chrome-linux64/chrome', 'chrome-linux/chrome'],
  win32: ['chrome-win64\\chrome.exe', 'chrome-win\\chrome.exe'],
  darwin: [
    'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium',
    'chrome-mac-x64/Chromium.app/Contents/MacOS/Chromium',
    'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
  ],
};

/**
 * Playwright Chromium builds under one browsers directory, newest first.
 *
 * Found by scanning rather than by asking Playwright for "its" revision, so a
 * Chromium downloaded by an older release, or shipped by an image built for a
 * different Playwright, still counts.
 */
export function downloadedChromiums(
  dir: string,
  platform: NodeJS.Platform = process.platform,
  exists: Exists = isFile,
): string[] {
  const found: Array<{ rev: number; path: string }> = [];
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  for (const name of entries) {
    const m = /^chromium-(\d+)$/.exec(name);
    if (!m) continue;
    for (const layout of CHROMIUM_LAYOUTS[platform] ?? []) {
      const path = join(dir, name, ...layout.split(/[\\/]/));
      if (exists(path)) {
        found.push({ rev: Number(m[1]), path });
        break;
      }
    }
  }
  return found.sort((a, b) => b.rev - a.rev).map((f) => f.path);
}

/**
 * Everything worth trying, in order. Pure: the platform, the environment and
 * the filesystem check are parameters, so the order is testable anywhere.
 */
export function launchTargets(
  opts: {
    explicit?: string | undefined;
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    exists?: Exists;
    home?: string;
  } = {},
): LaunchTarget[] {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const exists = opts.exists ?? isFile;
  const targets: LaunchTarget[] = [];
  const seen = new Set<string>();
  const addPath = (path: string, label: string) => {
    if (seen.has(path) || !exists(path)) return;
    seen.add(path);
    targets.push({ kind: 'executable', executablePath: path, label });
  };

  for (const path of [opts.explicit, env.HARNESS_BROWSER_EXECUTABLE]) {
    if (path) addPath(path, `the browser at ${path}`);
  }

  for (const channel of channelOrder(platform)) {
    targets.push({ kind: 'channel', channel, label: CHANNEL_LABEL[channel] });
    // Its paths count as seen, so step 3 does not try the same binary twice.
    for (const path of channelPaths(channel, platform, env)) seen.add(path);
  }

  for (const path of otherBrowserPaths(platform)) addPath(path, `the browser at ${path}`);

  const dirs = [env.PLAYWRIGHT_BROWSERS_PATH, playwrightCacheDir(platform, env, opts.home)].filter(
    (d): d is string => Boolean(d),
  );
  for (const dir of dirs) {
    // An image may ship a bare `chromium` link at the top (ours does).
    addPath(join(dir, 'chromium'), `the Chromium at ${join(dir, 'chromium')}`);
    for (const path of downloadedChromiums(dir, platform, exists)) addPath(path, `the Chromium at ${path}`);
  }

  targets.push({ kind: 'playwright', label: 'a Playwright-managed Chromium' });
  return targets;
}

/** An error that means "this candidate is not on this machine", not "it broke". */
export function isNotInstalled(message: string): boolean {
  return /is not found|Executable doesn't exist|is not supported on|ENOENT|no such file/i.test(message);
}

/** An error every candidate would hit the same way, so there is no point trying the next. */
export function isProfileLocked(message: string): boolean {
  return /ProcessSingleton|SingletonLock|profile (appears to be|is) (in use|already in use)|already in use/i.test(message);
}

export type PersistentOptions = NonNullable<Parameters<BrowserType['launchPersistentContext']>[1]>;

/**
 * Launch the first candidate that starts, on a persistent profile.
 *
 * Returns which one it was, so a relaunch after a crash can go straight to it.
 */
export async function launchPersistent(
  chromium: Pick<BrowserType, 'launchPersistentContext'>,
  userDataDir: string,
  options: PersistentOptions,
  targets: readonly LaunchTarget[],
): Promise<{ context: BrowserContext; target: LaunchTarget }> {
  const tried: string[] = [];
  let lastError: Error | null = null;
  for (const target of targets) {
    try {
      const context = await chromium.launchPersistentContext(userDataDir, {
        ...options,
        ...(target.kind === 'executable' ? { executablePath: target.executablePath } : {}),
        ...(target.kind === 'channel' ? { channel: target.channel } : {}),
      });
      return { context, target };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isProfileLocked(message)) throw error;
      lastError = error instanceof Error ? error : new Error(message);
      tried.push(`${target.label} (${isNotInstalled(message) ? 'not installed' : firstLine(message)})`);
    }
  }
  const err = new Error(
    `No browser could be started. Tried: ${tried.join('; ')}. ` +
      `Install Microsoft Edge or Google Chrome, or let the app download a browser.`,
  );
  (err as Error & { cause?: unknown }).cause = lastError;
  throw err;
}

function firstLine(message: string): string {
  return (message.split('\n').find((l) => l.trim()) ?? message).trim().slice(0, 160);
}
