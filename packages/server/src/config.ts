import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import type { RuntimeEngine } from '@harness/core';

/**
 * Product identity is read from product.config.json at the repo root and
 * carried to the client in the bootstrap payload. It is the only place a name
 * lives, so rebranding is one file.
 */
export interface ProductConfig {
  id: string;
  displayName: string;
  shortName: string;
  tagline: string;
  /**
   * White-label accent, both optional. Unset -- which is how Lobstack ships --
   * means the UI paints the design system's own accent: ink on the light
   * ground, paper on the dark one. That pair cannot be written as one hex,
   * which is why there are two of these and not one.
   */
  accentColor?: string;
  accentColorDark?: string;
  dataDirName: string;
  bundleIdentifier: string;
  /** The OAuth relay's origin, or null for a build with no one-click sign-in. */
  oauthRelay: string | null;
  /**
   * Where "Send report" posts, or null for a build that can only copy one.
   * https only. Nothing is ever sent here except from the report dialog's
   * Send button; see report.ts.
   */
  reportUrl: string | null;
  /**
   * Where install-to-first-answer goes when the person has turned "Share it
   * anonymously" on, or null for a build with nowhere to send it (then there
   * is no switch). https only. See firstAnswer.ts.
   */
  funnelUrl?: string | null;
  /**
   * The name the Gateway is told in `x-lobstack-client`, before the `/version`.
   * Unset, it is the display name as a slug. Lobstack sets it because its
   * display name is also the company's: a bare `lobstack/0.8.0` would read as
   * the website's own traffic, not the app's.
   */
  gatewayClient?: string;
}

import { folderNow, OLD_NAME, settleFolder } from './dataFolder.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));

/**
 * Where files that ship *beside* the daemon live.
 *
 * Two different worlds. Running from source, `import.meta.url` is this file
 * inside the workspace and everything is found by walking up from it. Packaged,
 * the daemon is one bundled file in the app's resource directory and there is
 * no workspace to walk up to -- so the shell sets HARNESS_RESOURCES to that
 * directory and this is where every lookup starts instead.
 *
 * Exported because the connector manager needs the same answer for the browser
 * server, and two implementations of "where am I" is how one of them goes
 * stale.
 */
export function resourceDir(): string | null {
  const dir = process.env.HARNESS_RESOURCES;
  return dir && dir.trim() ? dir : null;
}

/** Exported so a spawned child process can be told the data directory name;
 *  it cannot read product.config.json itself. */
export function loadProduct(): ProductConfig {
  const packaged = resourceDir();
  const candidates = [
    process.env.HARNESS_PRODUCT_CONFIG,
    packaged ? join(packaged, 'product.config.json') : null,
    resolve(HERE, '../../../product.config.json'),
    resolve(process.cwd(), 'product.config.json'),
  ].filter((p): p is string => Boolean(p));

  for (const path of candidates) {
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<ProductConfig>;
      return {
        id: raw.id ?? 'agent-harness',
        displayName: raw.displayName ?? 'Workspace',
        shortName: raw.shortName ?? raw.displayName ?? 'Workspace',
        tagline: raw.tagline ?? '',
        accentColor: raw.accentColor,
        accentColorDark: raw.accentColorDark,
        dataDirName: raw.dataDirName ?? OLD_NAME,
        bundleIdentifier: raw.bundleIdentifier ?? 'com.example.agent-harness',
        oauthRelay:
          typeof raw.oauthRelay === 'string' && /^https:\/\/[^/\s]+$/.test(raw.oauthRelay.replace(/\/+$/, ''))
            ? raw.oauthRelay.replace(/\/+$/, '')
            : null,
        reportUrl:
          typeof raw.reportUrl === 'string' && /^https:\/\/[^\s/]+\/\S+$/.test(raw.reportUrl.trim())
            ? raw.reportUrl.trim()
            : null,
        funnelUrl:
          typeof raw.funnelUrl === 'string' && /^https:\/\/[^\s/]+\/\S+$/.test(raw.funnelUrl.trim())
            ? raw.funnelUrl.trim()
            : null,
        gatewayClient:
          typeof raw.gatewayClient === 'string' && raw.gatewayClient.trim() ? raw.gatewayClient.trim() : undefined,
      };
    } catch {
      // try the next candidate
    }
  }
  throw new Error(
    `Could not read product.config.json. Looked in:\n  ${candidates.join('\n  ')}`,
  );
}

function parseLogLevel(raw: string): 'debug' | 'info' | 'warn' | 'error' | 'off' {
  const value = raw.trim().toLowerCase();
  return value === 'debug' || value === 'warn' || value === 'error' || value === 'off'
    ? value
    : 'info';
}

/** Where this computer keeps what programs keep. */
function dataRoot(): string {
  const home = homedir();
  if (process.platform === 'win32') return process.env.APPDATA ?? join(home, 'AppData', 'Roaming');
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support');
  return process.env.XDG_DATA_HOME ?? join(home, '.local', 'share');
}
/** Per-OS application data directory, so the database is not left in cwd. Looks, and moves nothing. */
export function defaultDataDir(): string {
  const root = dataRoot();
  return join(root, process.env.HARNESS_DATA_DIR_NAME?.trim() || folderNow(root, loadProduct().dataDirName));
}
/** The same, moved to its new name first if it still has the old one (dataFolder.ts). Only for the daemon as it starts. */
function settledDataDir(): string {
  const root = dataRoot();
  // From here on, everything this process starts is told the same name.
  process.env.HARNESS_DATA_DIR_NAME ||= settleFolder(root, loadProduct().dataDirName);
  return defaultDataDir();
}

/**
 * Where an engine we download at runtime is allowed to live.
 *
 * NOT beside the daemon. `resourceDir()` is inside the installed application —
 * Program Files on Windows, /Applications on macOS — and on both of those it
 * is read-only to the user the app runs as, and on macOS writing into it
 * breaks the code signature. Anything installed after the installer ran has to
 * go somewhere the user owns, and that is the data directory.
 *
 * Resolved the same way `resolveConfig` resolves `dataDir`, including the
 * HARNESS_DATA_DIR override, so a daemon told to keep its data somewhere else
 * keeps its downloaded engine there too rather than scattering it.
 */
export function engineDir(): string {
  const base = process.env.HARNESS_DATA_DIR?.trim() || defaultDataDir();
  return join(base, 'engine');
}

export interface ServerConfig {
  product: ProductConfig;
  dataDir: string;
  /**
   * The database the daemon would use if there were only one.
   *
   * Since workspaces, this is where an installed user's single database USED
   * to be: the registry adopts it into `<dataDir>/workspaces/<id>/harness.db`
   * on first boot and it stops existing. The live path is the active
   * workspace's, which only the workspace manager knows.
   */
  dbFile: string;
  /**
   * True when `--db=` or `HARNESS_DB` named a file explicitly.
   *
   * That is a deliberate instruction to run one specific database, so the
   * daemon honours it and runs single-workspace: nothing is adopted, nothing
   * is created beside it, and the workspace calls refuse with a sentence
   * rather than quietly ignoring the flag.
   */
  dbPinned: boolean;
  /** `<dataDir>/workspaces`. Where the registry and every workspace live. */
  workspacesDir: string;
  /**
   * The vault, and the engine's session files, are per install rather than per
   * workspace -- see the note in `main.ts`.
   */
  vaultFile: string;
  sessionDir: string;
  host: string;
  port: number;
  /**
   * The engine to fall back to when nothing is stored and nothing was asked
   * for. Not necessarily the engine that runs — see `engineOverride`.
   */
  engine: RuntimeEngine;
  /**
   * The engine a flag or environment variable demanded, or null when neither
   * did. Non-null means the stored provider setting is ignored and the UI's
   * picker is inert, which the UI is told so it can say so.
   */
  engineOverride: RuntimeEngine | null;
  /** Where the provider choice is stored. Secrets go in the vault, not here. */
  providerFile: string;
  /** Legacy Gateway credential flags. Still honoured; no longer the only way. */
  lobstackApiKey: string;
  lobstackBaseUrl: string;
  /**
   * End-to-end encrypted account sync (phase 1, accountSync/). Off by default
   * and nothing starts it yet: the keys (A4) and the routes (W3/W4) come
   * later. `--account-sync=true` or HARNESS_ACCOUNT_SYNC=1 turns the flag on.
   */
  accountSync?: boolean;
  /** Where the agent is allowed to treat files as its working directory. */
  workDir: string;
  /**
   * Shared secret for the socket. Generated on first run and written to
   * `token` in the data directory with owner-only permissions, so the desktop
   * shell (running as the same user) can read it and nothing else can.
   */
  token: string;
  /** Extra browser origins allowed to connect. */
  allowedOrigins: string[];
  /**
   * Development mode: `--dev` or `HARNESS_DEV=1`. `pnpm dev` and `pnpm daemon`
   * pass it, as does a debug build of the desktop shell; nothing packaged does.
   *
   * It lets the Vite UI on :5173/:4173 connect on loopback without the token,
   * which is how every build behaved before 2026-10-17 and is still the only
   * way a page served by Vite can connect -- it cannot read a token. Ignored
   * off loopback. See `wsServer.verifyClient`.
   */
  dev: boolean;
  /**
   * How much to write to the log file. `off` writes nothing to disk.
   *
   * The default is `info`, on, because the whole point is that a user who hits
   * a problem has something to send. Nothing sensitive goes in it -- see
   * logger.ts for what is deliberately kept out.
   */
  logLevel: 'debug' | 'info' | 'warn' | 'error' | 'off';
  /** Where the log file lives. Under the data directory, so it moves with it. */
  logDir: string;
  /**
   * Serve the built client from the daemon.
   *
   * This is what makes the container one URL rather than two deployments.
   * Empty means API only, which is how the desktop shell runs it.
   */
  uiDir: string | null;
  /** Public base URL, used to build links inside notifications. */
  publicUrl: string | null;
  /** POST notifications here. Works with ntfy, Slack, Discord, Pushover. */
  notifyWebhook: string | null;
  notifyHeaders: Record<string, string>;
  notifyOnFailure: boolean;
  /**
   * True when the daemon is listening on something other than loopback.
   * Tightens the socket: a token is then required on every connection.
   */
  remote: boolean;
  /**
   * What the owner -- whoever holds the daemon's own token -- is called in the
   * trail on a server several people use: "Started by Dan". Only shown
   * once somebody else has a token. `--owner-name` or `HARNESS_OWNER_NAME`.
   */
  ownerName: string;
  /**
   * Read the client's address from `X-Forwarded-For` when counting wrong
   * tokens. Only for a daemon behind a reverse proxy you control; see
   * authLimiter.ts. `--trust-proxy` or `HARNESS_TRUST_PROXY=true`.
   */
  trustProxy: boolean;
}

function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

/** `KEY: value, OTHER: value` -> an object. For webhook auth headers. */
function parseHeaders(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of raw.split(',')) {
    const idx = pair.indexOf(':');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    if (key && value) out[key] = value;
  }
  return out;
}

/**
 * The data directory, owner-only.
 *
 * Everything sensitive the daemon keeps is under it: the workspace databases,
 * the vault, the logs, the browser profiles. `mkdir` alone leaves it at the
 * umask -- 0755 on most systems -- so on a shared machine every other account
 * could read every conversation. One 0700 directory closes that for every file
 * beneath it, whatever mode each file was created with, and it is chmod-ed on
 * every start so an install from before this is fixed too.
 *
 * Deliberately NOT `process.umask(0o077)`: the umask is inherited by every
 * command a bot runs, and `npm install` or a build in somebody's repository
 * producing owner-only files is a surprise nobody would trace back here.
 *
 * Windows has no POSIX modes; %APPDATA% is already the user's own by ACL.
 */
export function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') return;
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Not ours to change (a mounted volume, say). The daemon still runs.
  }
}

/** Read the daemon token, creating one on first run. */
function loadToken(dataDir: string): string {
  const file = join(dataDir, 'token');
  try {
    const existing = readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    // fall through and mint one
  }
  const token = randomBytes(32).toString('base64url');
  writeFileSync(file, token, { mode: 0o600 });
  return token;
}

/** A port, or a reason in plain words before anything has started. 0 takes any free one. */
export function portOf(said: string): number {
  const port = /^\d{1,5}$/.test(said.trim()) ? Number(said) : NaN;
  if (!(port <= 65_535)) throw new Error(`"${said}" isn’t a port. Set --port or HARNESS_PORT to a whole number from 0 to 65535.`);
  return port;
}
const TOKEN_MIN = 16;
/**
 * A token somebody chose. Whoever has it can do everything the owner can, so an
 * empty or short one is refused, not used.
 */
export function tokenOf(said: string | null | undefined): string | null {
  if (said === null || said === undefined) return null;
  const token = said.trim();
  const why = !token ? 'is empty' : token.length < TOKEN_MIN ? `is too short to be safe (${token.length} characters, it needs ${TOKEN_MIN})` : null;
  if (why) throw new Error(`HARNESS_TOKEN ${why}. Make one with: openssl rand -base64 32. Or leave it unset, and one is made for you.`);
  return token;
}

function parseFlags(argv: string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (const arg of argv) {
    const m = /^--([^=]+)=(.*)$/.exec(arg);
    if (m && m[1] && m[2] !== undefined) flags.set(m[1], m[2]);
    else if (arg.startsWith('--')) flags.set(arg.slice(2), 'true');
  }
  return flags;
}

/**
 * The data directory, resolved exactly as the daemon resolves it -- for the
 * `lobstack-server` command, which must write the people file the running
 * daemon reads, and must not mint a token or open a database to find it.
 */
export function resolveDataDir(argv: string[] = []): string {
  const flags = parseFlags(argv);
  return flags.get('data-dir') ?? process.env.HARNESS_DATA_DIR ?? defaultDataDir();
}

/** The owner's name in the trail. Trimmed, and "Owner" when unset or blank. */
export function resolveOwnerName(argv: string[] = []): string {
  const raw = parseFlags(argv).get('owner-name') ?? process.env.HARNESS_OWNER_NAME ?? '';
  return raw.trim().slice(0, 32) || 'Owner';
}

/** What the desktop shell handed over at launch, which outranks env and files. */
export interface LaunchOverrides {
  /** The socket token for this run. See launchSecrets.ts. */
  token?: string | null;
}

export function loadConfig(argv = process.argv.slice(2), launch: LaunchOverrides = {}): ServerConfig {
  const product = loadProduct();
  const flags = parseFlags(argv);

  const pick = (flag: string, env: string, fallback: string): string =>
    flags.get(flag) ?? process.env[env] ?? fallback;

  const dataDir = flags.get('data-dir') ?? process.env.HARNESS_DATA_DIR ?? settledDataDir();
  const host = pick('host', 'HARNESS_HOST', '127.0.0.1');
  const uiDirRaw = pick('ui-dir', 'HARNESS_UI_DIR', '');
  const publicUrl = pick('public-url', 'HARNESS_PUBLIC_URL', '');
  const notifyWebhook = pick('notify-webhook', 'HARNESS_NOTIFY_WEBHOOK', '');
  /*
   * The real engine is the default. The mock is opt-in.
   *
   * It was the other way round, and that is how someone installs the app, opens
   * a bot, gets a reply, and only later notices the reply began "Mock engine,
   * turn 1". A product whose default is a simulator is lying by omission: the
   * window looks identical, the run succeeds, the cost line even shows a
   * number. Nothing tells you no model was called.
   *
   * With a real engine as the default, a machine without a credential gets
   * the sign-in gate instead -- which is the truth, and is already built. Every
   * test, script and CI path passes `--engine=mock` explicitly (there is a
   * check in `pnpm verify` that keeps it that way), so nothing that used to run
   * against the mock has quietly started spending money.
   *
   * The Lobstack Gateway since 0.7, reached by "Sign in with Lobstack". This
   * value is only the record of the fallback; the engine a fresh install runs
   * is written into `provider.json` on its first start, and an install from
   * before 0.7 gets Copilot written there instead -- see providers.ts.
   */
  const engineRaw = pick('engine', 'HARNESS_ENGINE', 'lobstack');
  if (
    engineRaw !== 'copilot' &&
    engineRaw !== 'lobstack' &&
    engineRaw !== 'byok' &&
    engineRaw !== 'local' &&
    engineRaw !== 'mock'
  ) {
    throw new Error(
      `Unknown engine "${engineRaw}". ` +
        'Use --engine=copilot, --engine=lobstack, --engine=byok, --engine=local or --engine=mock.',
    );
  }

  /*
   * Whether anyone actually ASKED for that engine, as opposed to getting the
   * fallback above.
   *
   * The engine is a stored setting now (see providers.ts), and a stored setting
   * has to sit somewhere in the precedence order. It sits below an explicit
   * flag or environment variable and above the shipped default — which is the
   * only arrangement that works, because every test, script and CI path in this
   * repo passes `--engine=mock` and `pnpm verify` asserts that they do. If a
   * settings file could outrank that, a developer's saved provider choice would
   * silently redirect the test suite at a paid engine.
   *
   * `pick` cannot answer this: its fallback is indistinguishable from someone
   * typing the fallback. So the raw sources are read again, unmerged.
   */
  const engineAsked = flags.get('engine') ?? process.env.HARNESS_ENGINE ?? null;
  const engineOverride = engineAsked ? engineRaw : null;

  /*
   * The Gateway key is read but never required here.
   *
   * A missing key must reach the sign-in screen, which says how to make one,
   * rather than stopping the daemon from starting -- the same rule the engine
   * itself follows. `auth()` reports it; `main.ts` carries on regardless.
   */
  const lobstackApiKey = pick('lobstack-key', 'LOBSTACK_API_KEY', '');
  const lobstackBaseUrl = pick('lobstack-url', 'LOBSTACK_BASE_URL', '');

  ensurePrivateDir(dataDir);
  const sessionDir = join(dataDir, 'sessions');
  mkdirSync(sessionDir, { recursive: true });
  const workDir = pick('work-dir', 'HARNESS_WORK_DIR', join(dataDir, 'work'));
  mkdirSync(workDir, { recursive: true });

  const dbAsked = flags.get('db') ?? process.env.HARNESS_DB ?? null;

  return {
    product,
    dataDir,
    dbFile: dbAsked ?? join(dataDir, 'harness.db'),
    dbPinned: dbAsked !== null,
    workspacesDir: join(dataDir, 'workspaces'),
    vaultFile: join(dataDir, 'vault.json'),
    sessionDir,
    host,
    port: portOf(pick('port', 'HARNESS_PORT', '8787')),
    engine: engineRaw,
    engineOverride,
    providerFile: join(dataDir, 'provider.json'),
    lobstackApiKey,
    lobstackBaseUrl,
    workDir,
    // The shell's per-launch token is never written down; the file is for a
    // daemon started any other way, which has nobody to hand it one.
    token: tokenOf(launch.token ?? process.env.HARNESS_TOKEN) ?? loadToken(dataDir),
    uiDir: uiDirRaw ? resolve(uiDirRaw) : null,
    publicUrl: publicUrl || null,
    notifyWebhook: notifyWebhook || null,
    notifyHeaders: parseHeaders(pick('notify-headers', 'HARNESS_NOTIFY_HEADERS', '')),
    notifyOnFailure: pick('notify-on-failure', 'HARNESS_NOTIFY_ON_FAILURE', '') === 'true',
    remote: !isLoopback(host),
    ownerName: resolveOwnerName(argv),
    trustProxy: pick('trust-proxy', 'HARNESS_TRUST_PROXY', '') === 'true',
    logLevel: parseLogLevel(pick('log-level', 'HARNESS_LOG_LEVEL', 'info')),
    logDir: join(dataDir, 'logs'),
    dev: flags.get('dev') === 'true' || process.env.HARNESS_DEV === '1',
    accountSync: flags.get('account-sync') === 'true' || process.env.HARNESS_ACCOUNT_SYNC === '1',
    allowedOrigins: (process.env.HARNESS_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  };
}
