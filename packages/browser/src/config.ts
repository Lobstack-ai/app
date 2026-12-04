/**
 * Command line and environment for the browser server.
 *
 * Two callers matter. The daemon spawns this over stdio with flags built from
 * a connector row (`--allow=`, `--profile=`), and a human runs the `signin`
 * script with the same flags so that both end up pointing at the *same*
 * profile directory. If those two ever disagree the product breaks in the
 * least obvious way possible: the human signs in, the bot still sees a login
 * wall, and nobody can tell why. So profile resolution lives in one function
 * that both entry points call.
 */

import { homedir } from 'node:os';
import { join } from 'node:path';
import { isFile } from './launch.js';

export interface BrowserConfig {
  /** Raw allowed-domain spec, as written by the operator. */
  allow: string;
  /** Profile name. Distinct names give distinct logged-in identities. */
  profile: string;
  /** Chromium's user data directory. This is where the logins live. */
  userDataDir: string;
  headless: boolean;
  navigationTimeoutMs: number;
  actionTimeoutMs: number;
  /** Cap on the characters any one read returns. */
  maxTextChars: number;
  /**
   * An explicit browser binary (`--executable=` or HARNESS_BROWSER_EXECUTABLE),
   * tried before anything else. Undefined means "find one": see launch.ts.
   */
  executablePath: string | undefined;
  /** `--signin=<url>`: open a headed window for a person to sign in, instead of serving tools. */
  signinUrl: string | null;
  /** `--human-check`, with `--signin`: the window is for passing a site's human check, so the profile opens in a window afterwards. */
  signinForCheck: boolean;
  /**
   * How `web_search` and `web_fetch` reach the web. Environment only: the key
   * must never be on a command line, where any process listing shows it.
   */
  web: {
    /** LOBSTACK_SEARCH_URL: the Gateway's search endpoint, set when the bot runs on Lobstack. */
    searchUrl: string | undefined;
    /** LOBSTACK_API_KEY: the key for it. */
    apiKey: string | undefined;
    /** LOBSTACK_DEVICE: the `x-lobstack-device` line every Lobstack call carries (server device.ts). */
    device: string | undefined;
    /** HARNESS_BRAVE_API_KEY / HARNESS_TAVILY_API_KEY: the person's own search keys, tried first. */
    braveKey: string | undefined;
    tavilyKey: string | undefined;
    /** HARNESS_SEARCH_FALLBACK_URL: the results page the browser loads instead; `{query}` is replaced. */
    fallbackUrl: string | undefined;
    /** HARNESS_WEB_ALLOW_PRIVATE=1: let web_fetch reach loopback and private networks. Tests. */
    allowPrivate: boolean;
  };
}

const DEFAULTS = {
  profile: 'default',
  navigationTimeoutMs: 30_000,
  actionTimeoutMs: 15_000,
  maxTextChars: 20_000,
} as const;

export function parseArgs(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): BrowserConfig {
  const flags = new Map<string, string>();
  for (const arg of argv) {
    const match = /^--([a-z][a-z0-9-]*)(?:=(.*))?$/.exec(arg);
    if (match) flags.set(match[1] as string, match[2] ?? 'true');
  }

  // A flag beats the environment rather than merging with it. Merging would
  // let an inherited HARNESS_BROWSER_ALLOW quietly widen a policy that was
  // written explicitly on the command line, which is the wrong direction for
  // the one setting that decides where the user's cookies can be sent.
  const allow = flags.get('allow') ?? env.HARNESS_BROWSER_ALLOW ?? '';
  const profile = flags.get('profile') ?? env.HARNESS_BROWSER_PROFILE ?? DEFAULTS.profile;

  const userDataDir =
    flags.get('user-data-dir') ?? env.HARNESS_BROWSER_DATA_DIR ?? defaultProfileDir(profile);

  return {
    allow,
    profile,
    userDataDir,
    headless: !(flags.has('headed') || env.HARNESS_BROWSER_HEADED === '1'),
    navigationTimeoutMs: intOr(
      flags.get('timeout') ?? env.HARNESS_BROWSER_TIMEOUT_MS,
      DEFAULTS.navigationTimeoutMs,
    ),
    actionTimeoutMs: intOr(flags.get('action-timeout'), DEFAULTS.actionTimeoutMs),
    maxTextChars: intOr(flags.get('max-chars'), DEFAULTS.maxTextChars),
    executablePath: resolveExecutablePath(flags.get('executable'), env),
    // Set when the daemon starts this process to open a sign-in window
    // rather than serve tools. See `openSignInWindow`.
    signinUrl: flags.get('signin') ?? null,
    signinForCheck: flags.has('human-check'),
    web: {
      searchUrl: env.LOBSTACK_SEARCH_URL?.trim() || undefined,
      apiKey: env.LOBSTACK_API_KEY?.trim() || undefined,
      device: env.LOBSTACK_DEVICE?.trim() || undefined,
      braveKey: env.HARNESS_BRAVE_API_KEY?.trim() || undefined,
      tavilyKey: env.HARNESS_TAVILY_API_KEY?.trim() || undefined,
      fallbackUrl: env.HARNESS_SEARCH_FALLBACK_URL?.trim() || undefined,
      allowPrivate: env.HARNESS_WEB_ALLOW_PRIVATE === '1',
    },
  };
}

/** Positional arguments, for `signin <url>`. */
export function positionalArgs(argv: readonly string[] = process.argv.slice(2)): string[] {
  return argv.filter((arg) => !arg.startsWith('--'));
}

/**
 * Where a profile lives when nobody said otherwise.
 *
 * Under the same per-OS application data directory the daemon uses, in a
 * `browser-profiles` folder, one directory per profile name. Nothing about
 * this path is secret, but everything in it is: a Chromium profile is a
 * credential store, and it should be treated with the same care as the vault.
 */
/** What shipped before the product had a name. Kept as the fallback so a
 *  machine set up before a rename still finds its profiles. */
const LEGACY_DATA_DIR_NAME = 'agent-harness';

/**
 * The data directory name, from the environment the daemon sets, falling back
 * to the pre-branding name.
 *
 * This used to be the literal 'agent-harness' in all three platform branches,
 * while the daemon keyed its own directory on `dataDirName` from
 * product.config.json. Renaming that would have moved the workspace and left
 * the browser profiles — which are credential stores holding live logged-in
 * sessions — orphaned in a directory nothing pointed at any more.
 */
function dataDirName(): string {
  return process.env.HARNESS_DATA_DIR_NAME?.trim() || LEGACY_DATA_DIR_NAME;
}

export function defaultProfileDir(profile: string, home = homedir()): string {
  const safe = profile.replace(/[^A-Za-z0-9._-]/g, '-') || 'default';
  const name = dataDirName();
  const base =
    process.platform === 'win32'
      ? join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), name)
      : process.platform === 'darwin'
        ? join(home, 'Library', 'Application Support', name)
        : join(process.env.XDG_DATA_HOME ?? join(home, '.local', 'share'), name);
  return join(base, 'browser-profiles', safe);
}

/**
 * The browser binary somebody named explicitly, if it is a file.
 *
 * Only the explicit choice lives here now. Everything else -- the Edge or
 * Chrome already on the machine, a Chromium an image ships, one downloaded
 * later -- is the launch order in launch.ts, which tries each in turn.
 */
export function resolveExecutablePath(
  explicit: string | undefined = undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  for (const candidate of [explicit, env.HARNESS_BROWSER_EXECUTABLE]) {
    if (candidate && isFile(candidate)) return candidate;
  }
  return undefined;
}

function intOr(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
