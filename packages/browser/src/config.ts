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

import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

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
  /** Explicit Chromium binary, when the image ships one Playwright did not download. */
  executablePath: string | undefined;
  /** `--signin=<url>`: open a headed window for a person to sign in, instead of serving tools. */
  signinUrl: string | null;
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
 * Find the Chromium binary.
 *
 * Normally Playwright resolves its own download and this returns undefined.
 * The exception is an image that ships a browser Playwright did not put there
 * -- ours has one at `$PLAYWRIGHT_BROWSERS_PATH/chromium` -- where the
 * revision Playwright expects and the revision present need not match. Taking
 * the binary that is actually on disk is both faster and the only option when
 * `playwright install` is not available to us.
 */
export function resolveExecutablePath(
  explicit: string | undefined = undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const candidates = [explicit, env.HARNESS_BROWSER_EXECUTABLE].filter(
    (value): value is string => Boolean(value),
  );
  if (env.PLAYWRIGHT_BROWSERS_PATH) {
    candidates.push(join(env.PLAYWRIGHT_BROWSERS_PATH, 'chromium'));
  }

  for (const candidate of candidates) {
    try {
      // statSync follows the symlink, so a link to the real binary counts.
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not there; fall through to Playwright's own resolution.
    }
  }
  return undefined;
}

function intOr(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
