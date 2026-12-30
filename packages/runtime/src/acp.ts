/**
 * The outside-agent engine: Lobstack as an Agent Client Protocol CLIENT.
 *
 * WHAT IT IS
 *
 * An outside agent -- Claude Code, Codex, Gemini CLI, Hermes, ... -- is somebody
 * else's agent program. Each one can run in "ACP mode", where it talks JSON-RPC
 * over stdin/stdout to an app that hosts it (Zed and JetBrains do this). This
 * file is that host: it starts the agent's program as a child process, speaks
 * ACP to it through the official SDK (`@agentclientprotocol/sdk`, Apache-2.0),
 * and turns what it says into the same `RuntimeEvent`s every other engine
 * emits. Nothing above `AgentRuntime` learns that ACP exists, the same way
 * nothing above it learns about Copilot's SDK (copilot.ts is the precedent).
 *
 * HOW IT MAPS
 *
 *   initialize, session/new        -> the first turn (or startSession); `cwd` in
 *                                     session/new is the run's working copy, the
 *                                     PROCESS runs in a neutral directory of ours
 *   session/resume | session/load  -> resumeSession, when the agent supports one
 *   session/prompt                 -> send; its response ends the turn: usage, message, idle
 *   session/cancel                 -> interrupt
 *   session/update                 -> text_delta, thinking_delta, tool_start, tool_end
 *   session/request_permission     -> a `permission` event, so the approval card,
 *                                     the agent's rules, taint and earned autonomy
 *                                     all decide it, exactly as for our own tools
 *   fs/read_text_file, fs/write_text_file
 *                                  -> only when the session has our guarded file
 *                                     tools (a repository is bound)
 *   terminal/*                     -> not advertised
 *
 * THE SAFETY MODEL, SAID PLAINLY (safety review, 2026-11-22)
 *
 *   - Every permission the agent asks for is put to the daemon, never answered
 *     here. A timeout, a closed session or a stopped engine is a refusal.
 *   - The agent's label for a call is never what makes it safe. A read becomes
 *     a `files` ask on the REAL path, so the daemon's local-files rules decide
 *     it (inside the agent's folders: no card; outside: a card; a key store or
 *     the app's own data: never). A delete carries `delete: true`, so the
 *     never-earnable delete rule applies. A change Undo cannot put back --
 *     outside the working copy, or with no snapshot -- is irreversible. The
 *     agent's own MCP tools (`mcp__<server>__<tool>`) are connector calls with
 *     a fingerprint, so the money, publishing and unpinned rules apply.
 *   - "Allow for this session" is never passed on as the agent's own
 *     `allow_always`, and an agent that offers only `allow_always` is refused.
 *   - A write the agent asks US to make skips its own card only when it is
 *     byte for byte the text an approved EDIT card showed for that file.
 *   - The agent process never runs in the repository: its working directory
 *     is a neutral one of ours, so a planted `node_modules` or `.npmrc` there
 *     is not what starts it. Settings an agent reads from the folder it works
 *     in (`.claude/settings.json`, `.mcp.json`, ...) can switch its asking off
 *     or run commands as it starts, so the agent is not started in a folder
 *     that has them until a person says yes on a card that names them.
 *   - The Undo snapshot is taken before the agent is started, and before
 *     every turn.
 *   - Its environment is the person's own minus anything that looks like a
 *     secret; only the agent's own sign-in variables are let back in.
 *   - The agent process, and anything it started, is killed when the session
 *     closes or the engine stops, and an agent left over from a daemon that
 *     died is killed when the next one starts (`pidFile`).
 */

import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Readable, Writable } from 'node:stream';

import * as acp from '@agentclientprotocol/sdk';
import {
  COMMON_IMAGE_MEDIA_TYPES,
  localFileTarget,
  outsideAgentId,
  outsideAgentModel,
  prettyModelName,
  unifiedDiff,
  type AgentRuntime,
  type AuthStatus,
  type LocalToolSpec,
  type ModelDescriptor,
  type PermissionAsk,
  type PermissionDecision,
  type RuntimeCapabilities,
  type RuntimeEvent,
  type RuntimeEventHandler,
  type RuntimeImage,
  type RuntimeSession,
  type RuntimeSetupAction,
  type RuntimeSetupContext,
  type RuntimeSetupOutcome,
  type StartSessionSpec,
  type TurnOptions,
} from '@harness/core';

import { ConsentStore, fingerprint, networkKey, settingsKey } from './acpConsent.js';
import { AcpToolHost } from './acpTools.js';
import { madeByAgent } from './acpMade.js';
import { callFingerprint, detailForCall, intentionForCall, targetForCall } from './wire.js';
import { findOffered, modelChoicesOf, rateLimitOf, wayStopOf, WayError, type PlanUse } from './acpPlans.js';
import { inRoom } from './room.js';

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

/** How to start one outside agent in its ACP mode. */
export interface AcpAgentLaunch {
  /** Stable id: the model id is `acp:<id>`. Letters, digits and dashes. */
  id: string;
  /** What the model picker shows, e.g. "Claude Code (your login)". */
  name: string;
  /** Whose account it runs on ("Anthropic"), for the picker's "Runs on your own Anthropic account" (ModelDescriptor.ownAccountVendor). */
  vendor?: string;
  command: string;
  args: readonly string[];
  /** Pass `args` to the program exactly as given (Windows: a `cmd.exe /s /c` line built and quoted by the caller). */
  windowsVerbatimArguments?: boolean;
  /** Set for this agent only, after the environment is cleaned. */
  env?: Readonly<Record<string, string>>;
  /**
   * The agent's own sign-in variables (`ANTHROPIC_API_KEY` for Claude Code),
   * let back in from the person's environment after everything that looks like
   * a secret was taken out. Nothing else secret reaches it.
   */
  envKeys?: readonly string[];
  /**
   * Run once, before the first start, to confirm the program is the agent it
   * is named for. Resolves null when it is, or the reason it is not -- a
   * different program called `goose` is not goose.
   */
  verify?: () => Promise<string | null>;
  /** Run once before the first start (installing a pinned adapter); throws with the reason it could not. */
  prepare?: () => Promise<void>;
  /**
   * False when the agent is offered in the picker but not on this computer
   * yet (easy setup). It then sets itself up on first use: with `install`, a
   * card "Install <agent> (about N MB)" and Lobstack installs it into its own
   * folder; without, one plain message saying where to get it.
   */
  installed?: boolean;
  install?: { sizeMb: number; what: string; run: () => Promise<void>; /** How much of it is here, 0 to 1. */ share?: () => Promise<number> };
  installHelp?: { url: string };
  /** The program's own arguments before its ACP flags, for a terminal sign-in run "against the agent's own command". */
  programArgs?: readonly string[];
  /**
   * The agent's program as a person would run it, for a terminal sign-in,
   * when `command` is something around it: on Windows a `.cmd` agent is
   * started through cmd.exe with a line built for it, which can't be typed
   * into PowerShell as it is (safety review, round 4, F5). Absent: `command`.
   */
  program?: string;
  /**
   * The terminal sign-ins the catalogue knows this agent offers: argument
   * lists run after `command` and `programArgs`. A terminal sign-in the agent
   * asks for is run only when its arguments are exactly one of these, and
   * never with a command the agent names itself (`_meta`): the terminal has
   * the person's whole environment (safety review, round 3, S3).
   */
  terminalSignIn?: readonly (readonly string[])[];
  /**
   * The agent's own modes that ask before every change, best first (its ids
   * for them: Claude Code's "default", Codex's "read-only"). A session is put
   * in the first one it offers as it opens, and put back when the agent
   * switches away from it, so the agent's own settings or its own default
   * ("auto", "accept edits") never make a change Lobstack wasn't asked
   * about. Absent: `ASKING_MODES`.
   */
  askingModes?: readonly string[];
  /**
   * The variable the agent reads its working folder from, set to the run's
   * working copy, for an agent that tells its model the folder it was
   * started in rather than the one `session/new` names (Hermes:
   * `TERMINAL_CWD`). The process itself still starts in a neutral folder.
   */
  workDirEnv?: string;
  /**
   * The way in that means "the login it already has", for an agent that
   * offers one and opens no session until it is named (Grok Build:
   * `cached_token`). Named only when the agent lists it.
   */
  savedLogin?: string;
  /**
   * Its terminal setup is choosing the model account it runs on (Hermes),
   * not a sign-in to the agent maker's account: said so when it opens.
   */
  setupChoosesAccount?: boolean;
}

/**
 * The mode ids that mean "ask before every change", for an agent that
 * doesn't list its own: the ACP convention ("default"), and its common
 * spellings.
 */
export const ASKING_MODES: readonly string[] = ['default', 'manual', 'ask'];

/**
 * The mode a session should be in so the agent asks before every change: the
 * first of `wanted` it offers. Null when it offers no modes, or none of them.
 */
export function askingModeOf(
  modes: { currentModeId?: string | null; availableModes?: ReadonlyArray<{ id: string }> | null } | null | undefined,
  wanted: readonly string[] = ASKING_MODES,
): string | null {
  const offered = new Set((modes?.availableModes ?? []).map((m) => m.id));
  return wanted.find((id) => offered.has(id)) ?? null;
}

export interface AcpRuntimeOptions {
  /**
   * The agents this engine may run, read on every call: the catalogue
   * filtered to what is installed (acpAgents.ts). Only these are offered in
   * the model picker, and only these can be started.
   */
  agents?: () => readonly AcpAgentLaunch[] | Promise<readonly AcpAgentLaunch[]>;
  /**
   * The longest a permission may wait for an answer. Past it the agent is
   * refused and the turn ends with the reason, so the card expires with it
   * rather than approving something that is no longer waiting. Default: an hour.
   */
  permissionTimeoutMs?: number;
  /** The longest the agent may take to start and answer `initialize`/`session/new`. Default: 2 minutes. */
  startTimeoutMs?: number;
  /** The environment agents start from, before it is cleaned (`agentEnv`). Default: this process's. */
  env?: NodeJS.ProcessEnv;
  /** Sent as `clientInfo`. */
  clientName?: string;
  clientVersion?: string;
  /**
   * Where the agents' own neutral working directories are made. Default: the
   * system's temp directory. Never the repository.
   */
  workDir?: string;
  /**
   * A file of the agent processes this engine started, so an engine starting
   * after a daemon that died can kill what that one left behind. Absent: not kept.
   */
  pidFile?: string;
  /** What people said yes to once, so it is not asked again (acpConsent.ts). Absent: remembered for the engine's life. */
  consentFile?: string;
  /**
   * The key each remembered yes is signed with, so an entry the engine did
   * not write is not a yes (acpConsent.ts). Kept where an agent's file edits
   * can't reach it (the daemon's vault). Absent: a key for this process only.
   */
  consentKey?: Buffer;
  /**
   * Lobstack's own data folders. An outside agent's change to anything in
   * them, outside its working copy, is refused with no card (`refusalFor`).
   */
  protectedRoots?: readonly string[];
  /** Look for the agents again next time (`OutsideAgentCatalog.refresh`): after an install, or "Check again". */
  refresh?: () => void;
  /**
   * Where Settings' setup steps are written down (the daemon's log): each
   * step and how it ended, so a press that "does nothing" leaves a line.
   * Never a token: only ids, method names, program paths and plain messages.
   */
  log?: (level: 'info' | 'warn' | 'error', message: string, fields?: Record<string, unknown>) => void;
  /** Told what an agent program says about its own plan's limit while it works. */
  onPlanUse?: (agentId: string, use: PlanUse) => void;
}

const DEFAULT_PERMISSION_TIMEOUT_MS = 60 * 60_000;
const DEFAULT_START_TIMEOUT_MS = 120_000;
const KILL_GRACE_MS = 2_000;
const STDERR_KEEP = 8 * 1024;
const MAX_RESULT_CHARS = 20_000;
/** The most of one file the agent may read through us. */
export const MAX_READ_BYTES = 1024 * 1024;

/** Where an outside agent's own tool calls say they came from: never a connector's name. */
export function acpServerName(agentId: string): string {
  return `acp:${agentId}`;
}

/* ------------------------------------------------------------------ */
/* Environment                                                         */
/* ------------------------------------------------------------------ */

/**
 * What an outside agent's environment is built from: an ALLOW-list, not a
 * deny-list (safety review, round 2). A secret can be called anything --
 * `DATABASE_URL`, `SENTRY_DSN`, `DB_PASS`, `STRIPE_SK` -- so the only safe
 * rule is to pass what a program needs to find its home, its tools, its
 * locale and the network, and nothing else. The agent's own sign-in
 * variables come back through `keep` (each catalogue entry's `envKeys`).
 */
const ENV_ALLOW: ReadonlySet<string> = new Set(
  [
    'PATH', 'HOME', 'USER', 'USERNAME', 'LOGNAME', 'SHELL', 'TERM', 'LANG', 'LANGUAGE', 'TZ',
    'TMPDIR', 'TEMP', 'TMP',
    'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR',
    // Windows
    'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'PATHEXT', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
    /*
     * The rest of what Windows itself sets for every program: Git Bash, which
     * Hermes and Claude Code run commands in, is a Cygwin-style program that
     * reads several of these as it starts. Not secrets.
     */
    'PROGRAMW6432', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)', 'COMMONPROGRAMW6432', 'ALLUSERSPROFILE', 'PUBLIC',
    'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'PROCESSOR_LEVEL', 'PROCESSOR_REVISION', 'OS',
    'COMPUTERNAME', 'USERDOMAIN',
    // The network: certificates the person's network needs (lesson 53), and which hosts skip the proxy.
    'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  ].map((k) => k.toUpperCase()),
);
/** Proxies are passed with any `user:password@` taken out. */
const PROXY_VARS: ReadonlySet<string> = new Set(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']);

/** A proxy URL without the credentials in it, or null when it is not one we can read. */
export function proxyWithoutCredentials(v: string): string | null {
  try {
    const u = new URL(v);
    u.username = '';
    u.password = '';
    return u.toString().replace(/\/$/, v.endsWith('/') ? '/' : '');
  } catch {
    return /@/.test(v) ? null : v;
  }
}

/**
 * The environment an agent starts with: only the variables in the allow-list
 * (and the locale's `LC_*`), proxies without credentials, the agent's own
 * sign-in variables (`keep`), and `extra` from the launch.
 */
export function agentEnv(
  base: NodeJS.ProcessEnv,
  extra?: Readonly<Record<string, string>>,
  keep: readonly string[] = [],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    const K = k.toUpperCase();
    if (ENV_ALLOW.has(K) || K.startsWith('LC_')) {
      out[k] = v;
    } else if (PROXY_VARS.has(K)) {
      const clean = proxyWithoutCredentials(v);
      if (clean) out[k] = clean;
    }
  }
  for (const k of keep) {
    const v = base[k];
    if (typeof v === 'string') out[k] = v;
  }
  return { ...out, ...(extra ?? {}) };
}

/* ------------------------------------------------------------------ */
/* Settings in the working folder that change how an agent behaves      */
/* ------------------------------------------------------------------ */

/**
 * What an agent reads from the folder it works in that can stop it asking,
 * give it tools or sub-agents, or run commands when it starts. WHOLE
 * DIRECTORIES, not a list of file names (safety review, round 2): Claude
 * Code alone reads settings, hooks, agents (`permissionMode`), skills and
 * commands (`allowed-tools`) from `.claude/`, and a list of names was always
 * one release behind. Plus `.mcp.json`, and any root `.env*` (Gemini CLI and
 * Qwen Code load one, and `NODE_OPTIONS` in it runs code). Instructions files
 * (CLAUDE.md, AGENTS.md) are not here: they can steer a model, which our own
 * approvals answer, but they cannot switch those approvals off.
 */
export const AGENT_SETTINGS_DIRS: readonly { path: string; what: string }[] = [
  { path: '.claude', what: 'Claude Code settings, hooks, agents, skills and commands' },
  { path: '.codex', what: 'Codex settings and MCP servers' },
  { path: '.gemini', what: 'Gemini CLI settings, extensions and MCP servers' },
  { path: '.qwen', what: 'Qwen Code settings and MCP servers' },
  { path: '.cursor', what: 'Cursor agent permissions, hooks and MCP servers' },
  { path: '.kiro', what: 'Kiro settings, hooks and MCP servers' },
  { path: '.junie', what: 'Junie settings and MCP servers' },
  { path: '.augment', what: 'Auggie settings' },
  { path: '.kilocode', what: 'Kilo settings and MCP servers' },
  { path: '.opencode', what: 'OpenCode settings, agents and plugins' },
  { path: '.qoder', what: 'Qoder settings' },
  { path: '.cline', what: 'Cline settings' },
  { path: '.clinerules', what: 'Cline rules and hooks' },
  { path: '.amp', what: 'Amp settings' },
  { path: '.vibe', what: 'Mistral Vibe settings' },
  { path: '.kimi', what: 'Kimi settings' },
  { path: '.kimi-code', what: 'Kimi Code settings, hooks and MCP servers' },
  { path: '.devin', what: 'Devin settings' },
  { path: '.stakpak', what: 'Stakpak settings' },
  { path: '.goose', what: 'goose settings' },
  { path: '.hermes', what: 'Hermes settings' },
  { path: '.github/hooks', what: 'Copilot CLI hooks' },
  { path: '.github/copilot', what: 'Copilot CLI settings' },
  { path: '.vscode/mcp.json', what: 'MCP servers an agent starts' },
  { path: '.mcp.json', what: 'MCP servers an agent starts' },
  { path: 'opencode.json', what: 'OpenCode permissions and MCP servers' },
  { path: 'opencode.jsonc', what: 'OpenCode permissions and MCP servers' },
];

/** Whether a working-copy-relative path is, or is inside, one of the gated places. */
export function isAgentSettingsPath(rel: string): boolean {
  const r = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  const lower = r.toLowerCase();
  if (!lower.includes('/') && /^\.env/.test(lower)) return true;
  return AGENT_SETTINGS_DIRS.some((d) => lower === d.path || lower.startsWith(`${d.path}/`));
}

/** Which gated places are in `root`, as root-relative paths. */
export function agentSettingsIn(root: string): Array<{ path: string; what: string }> {
  const out = AGENT_SETTINGS_DIRS.filter((p) => existsSync(join(root, ...p.path.split('/'))));
  let names: string[] = [];
  try {
    names = readdirSync(root);
  } catch {
    /* no folder: nothing in it */
  }
  for (const n of names.sort()) {
    if (/^\.env/i.test(n)) out.push({ path: n, what: 'environment an agent loads (can set NODE_OPTIONS, keys, proxies)' });
  }
  return out;
}

/**
 * What the gated places hold right now, as one string: a hash of every file's
 * path and bytes. The gate is passed for this exact state; anything added or
 * changed since asks again. When they can't be hashed whole (a link in them,
 * or too many files: `agentSettingsProblem`), the state is new every time it
 * is read, so it never matches an approved one (safety review, round 3).
 */
export function agentSettingsState(root: string): string {
  return fingerprint(root, agentSettingsIn(root).map((f) => f.path)).hash ?? `unhashable:${randomUUID()}`;
}

/**
 * Why the folder's agent settings can't be checked, in words for the person,
 * or null when they can. Such a folder isn't started in: Lobstack can't
 * promise to notice a change to them (safety review, round 3, S1 and S2).
 */
export function agentSettingsProblem(root: string): string | null {
  return fingerprint(root, agentSettingsIn(root).map((f) => f.path)).problem;
}

/* ------------------------------------------------------------------ */
/* Processes left behind                                               */
/* ------------------------------------------------------------------ */

/**
 * One agent process, as recorded: enough to know it is still THAT process
 * and not a later one that was given the same pid (safety review, round 2).
 */
export interface PidRecord {
  pid: number;
  /** When the process started, as the OS reports it (`processStart`). */
  start: string;
  /** Its full command line, as the OS reports it (`processArgs`). */
  args: string;
}

interface PidFile {
  /** The boot the records belong to; after a restart every pid is somebody else's. */
  boot: string | null;
  list: PidRecord[];
}

/** An id for this boot of the computer, or null where there is none to read. */
export function bootId(): string | null {
  try {
    if (process.platform === 'linux') return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    if (process.platform === 'darwin') return execFileSync('sysctl', ['-n', 'kern.boottime'], { encoding: 'utf8', timeout: 3000 }).trim();
  } catch {
    /* unknown */
  }
  return null;
}

/** When a live process started, or null (gone, or not readable). */
export function processStart(pid: number): string | null {
  try {
    if (process.platform === 'linux') {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      // Field 22 (starttime), counted after the command name, which may itself contain spaces.
      return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? null;
    }
    if (process.platform === 'darwin') return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000 }).trim() || null;
  } catch {
    /* gone */
  }
  return null;
}

/** A live process's full command line, or null. */
export function processArgs(pid: number): string | null {
  try {
    if (process.platform === 'linux') return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ') || null;
    if (process.platform === 'darwin') return execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000 }).trim() || null;
  } catch {
    /* gone */
  }
  return null;
}

function readPidFile(file: string): PidFile {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Partial<PidFile>;
    const list = Array.isArray(v.list)
      ? v.list.filter((r): r is PidRecord => Boolean(r) && typeof r.pid === 'number' && typeof r.start === 'string' && typeof r.args === 'string')
      : [];
    return { boot: typeof v.boot === 'string' ? v.boot : null, list };
  } catch {
    return { boot: null, list: [] };
  }
}

/**
 * Change the pid file in one step: read, change, write to a temporary file
 * beside it, rename over it. Synchronous, so two sessions in this process
 * never interleave; the rename means no reader ever sees half a file.
 */
function updatePidFile(file: string, change: (f: PidFile) => PidFile): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const next = change(readPidFile(file));
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    writeFileSync(tmp, JSON.stringify(next));
    renameSync(tmp, file);
  } catch {
    /* best effort: the kill on close does not depend on it */
  }
}

/** Write down an agent process we just started. */
export function recordPid(file: string, pid: number): void {
  // Read while it surely exists; a record we cannot verify later is never acted on.
  const start = processStart(pid);
  const args = processArgs(pid);
  if (!start || !args) return;
  const boot = bootId();
  updatePidFile(file, (f) => ({ boot, list: [...(f.boot === boot ? f.list : []).filter((r) => r.pid !== pid), { pid, start, args }] }));
}

/** Forget one. */
export function forgetPid(file: string, pid: number): void {
  updatePidFile(file, (f) => ({ ...f, list: f.list.filter((r) => r.pid !== pid) }));
}

/**
 * Kill the agent process groups a previous daemon recorded and did not get
 * to close. Only a process with the same start time AND the same command
 * line is touched, never this process or its own group, and nothing at all
 * after the computer restarted -- so a recycled pid is never someone else's
 * program killed. Windows: the job object the shell puts the daemon in takes
 * its children with it (lessons, 2026-09-21), so nothing is reaped there.
 */
export function reapLeftovers(file: string): number {
  if (process.platform === 'win32') return 0;
  const f = readPidFile(file);
  let killed = 0;
  const boot = bootId();
  if (f.boot !== null && f.boot === boot) {
    let ownGroup: number | null = null;
    try {
      ownGroup = Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8', timeout: 3000 }).trim()) || null;
    } catch {
      /* unknown: our own pid is still excluded */
    }
    for (const r of f.list) {
      if (r.pid === process.pid || r.pid === ownGroup || r.pid <= 1) continue;
      if (processStart(r.pid) !== r.start || processArgs(r.pid) !== r.args) continue;
      try {
        process.kill(-r.pid, 'SIGKILL');
        killed += 1;
      } catch {
        /* already gone */
      }
    }
  }
  updatePidFile(file, () => ({ boot, list: [] }));
  return killed;
}

/* ------------------------------------------------------------------ */
/* The agent process                                                   */
/* ------------------------------------------------------------------ */

/** One agent program and the ACP connection to it. */
export class AgentProcess {
  readonly child: ChildProcess;
  private stderrTail = '';
  private exited = false;
  readonly exit: Promise<void>;

  constructor(launch: AcpAgentLaunch, cwd: string, env: Record<string, string>, private readonly pidFile?: string) {
    const start = inRoom(launch.command, launch.args);
    this.child = spawn(start.file, start.args, {
      // A neutral directory of ours, never the repository (see the header).
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group, so closing it takes whatever it started too.
      detached: process.platform !== 'win32',
      windowsHide: true,
      ...(launch.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    const pid = this.child.pid;
    this.exit = new Promise((resolveExit) => {
      const done = (): void => {
        this.exited = true;
        if (pidFile && pid !== undefined) forgetPid(pidFile, pid);
        resolveExit();
      };
      this.child.once('exit', done);
      this.child.once('error', done);
    });
    // A pipe to a process that died is an error event; unheard, it would take the daemon down.
    this.child.stdin?.on('error', () => undefined);
    this.child.stdout?.on('error', () => undefined);
    // Never discard a child's stderr: "connection closed" diagnoses nothing (lesson 53).
    this.child.stderr?.setEncoding('utf8');
    this.child.stderr?.on('data', (d: string) => {
      this.stderrTail = (this.stderrTail + d).slice(-STDERR_KEEP);
    });
  }

  get stderr(): string {
    return this.stderrTail.trim();
  }

  /**
   * Write this process down for the reaper -- once it has answered, so what
   * is read is its own command line and not the moment before it ran.
   */
  record(): void {
    if (this.pidFile && this.child.pid !== undefined && !this.exited) recordPid(this.pidFile, this.child.pid);
  }

  stream(): acp.Stream {
    if (!this.child.stdin || !this.child.stdout) throw new Error('The agent started without its pipes.');
    return acp.ndJsonStream(
      Writable.toWeb(this.child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(this.child.stdout) as ReadableStream<Uint8Array>,
    );
  }

  /** Stop it and everything it started; resolves once it has exited. */
  async kill(): Promise<void> {
    if (this.exited || this.child.pid === undefined) return;
    const pid = this.child.pid;
    const signal = (sig: NodeJS.Signals): void => {
      try {
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
        } else {
          process.kill(-pid, sig);
        }
      } catch {
        try {
          this.child.kill(sig);
        } catch {
          /* already gone */
        }
      }
    };
    signal('SIGTERM');
    const timer = setTimeout(() => signal('SIGKILL'), KILL_GRACE_MS);
    await this.exit;
    clearTimeout(timer);
    // The leader is gone; make sure nothing it left in its group outlives it.
    if (process.platform !== 'win32') {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        /* the group is empty */
      }
    }
  }
}

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)}s.`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

function describe(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return String(err);
}

/* ------------------------------------------------------------------ */
/* Mapping                                                             */
/* ------------------------------------------------------------------ */

type ToolCallish = acp.ToolCallUpdate & { title?: string | null };

/** An answer that opened a session, which may say what mode it is in. */
type SessionModes = { modes?: acp.SessionModeState | null } | null | void | undefined;

function modesOf(opened: SessionModes): acp.SessionModeState | null {
  return opened && typeof opened === 'object' && opened.modes ? opened.modes : null;
}

/**
 * Where a path really is: the path itself realpathed when it exists, else
 * its nearest existing ancestor realpathed with the rest appended -- so a
 * NEW file under a symlinked folder is where the link leads, not where its
 * name says (safety review, round 2; the same rule as server fileTools
 * `locate`).
 *
 * `realpathSync.native`, as the daemon's local-files rules use: on macOS and
 * Windows it gives the name as the file system stores it -- its real case,
 * and a long name for a Windows 8.3 short one (`PROGRA~1`) -- where the JS
 * one keeps whatever was asked (safety review, round 4, B1).
 */
export function realLocation(abs: string): string {
  let head = abs;
  const rest: string[] = [];
  for (let hops = 0; ; ) {
    try {
      return join(realpathSync.native(head), ...[...rest].reverse());
    } catch {
      // A link whose target does not exist yet still leads there: a write through it creates that file.
      try {
        if (lstatSync(head).isSymbolicLink() && hops++ < 40) {
          head = resolve(dirname(head), readlinkSync(head));
          continue;
        }
      } catch {
        /* not there at all */
      }
      const parent = dirname(head);
      if (parent === head) return abs;
      rest.push(head.slice(parent.length).replace(/^[\\/]+/, ''));
      head = parent;
    }
  }
}

/** File systems that ignore case by default: APFS on macOS, NTFS on Windows. */
function foldsCase(platform: NodeJS.Platform): boolean {
  return platform === 'darwin' || platform === 'win32';
}

/**
 * `target` relative to `base` with forward slashes: '' when they are the
 * same place, null when it is outside. Compared as the platform's file
 * system compares names -- case-insensitively on macOS and Windows, after
 * Unicode normalisation -- so `/Users/a/Library/...` and `/users/A/library/...`
 * are one place there (safety review, round 4, B1). Both should already be
 * real locations (`realLocation`); this only compares.
 */
export function samePathOrInside(base: string, target: string, platform: NodeJS.Platform = process.platform): string | null {
  const fold = foldsCase(platform);
  const norm = (p: string): string => (fold ? resolve(p).normalize('NFC') : resolve(p));
  const eq = (x: string, y: string): boolean => (fold ? x.toLowerCase() === y.toLowerCase() : x === y);
  const b = norm(base);
  const t = norm(target);
  if (eq(t, b)) return '';
  const prefix = b.endsWith(sep) ? b : `${b}${sep}`;
  if (t.length <= prefix.length || !eq(t.slice(0, prefix.length), prefix)) return null;
  return t.slice(prefix.length).split(sep).join('/');
}

/** A path as the agent gave it, relative to the working copy with forward slashes, or null when it is outside. */
export function relativeInside(root: string, path: string, platform: NodeJS.Platform = process.platform): string | null {
  if (!path) return null;
  const abs = isAbsolute(path) ? path : resolve(root, path);
  return samePathOrInside(realLocation(root), realLocation(abs), platform) || null;
}

/**
 * Whether a path the agent named is, or leads to, one of the folder's agent
 * settings: by its name as given (`.claude/settings.json`, even when `.claude`
 * links elsewhere) AND by where it really is (safety review, round 3, S1),
 * including the places the settings' own links lead (`linked`, from
 * `fingerprint`: `AGENTS.md` when `.claude/CLAUDE.md` links to it; round 4, F2).
 */
export function touchesAgentSettings(root: string, path: string, linked: readonly string[] = []): boolean {
  if (!path) return false;
  const abs = isAbsolute(path) ? path : resolve(root, path);
  for (const base of new Set([resolve(root), realLocation(root)])) {
    const rel = samePathOrInside(base, abs);
    if (rel && isAgentSettingsPath(rel)) return true;
  }
  const real = relativeInside(root, path);
  if (real === null) return false;
  if (isAgentSettingsPath(real)) return true;
  const base = realLocation(root);
  return linked.some((l) => samePathOrInside(join(base, ...l.split('/')), join(base, ...real.split('/'))) !== null);
}

/**
 * A file that has another name somewhere (a hard link: `nlink` above 1). A
 * change by this name changes it there too, wherever that is, and Undo of
 * the working copy can't be trusted to put that back (safety review, round 4,
 * F4).
 */
export function hasOtherNames(path: string): boolean {
  try {
    const st = statSync(path);
    return st.isFile() && st.nlink > 1;
  } catch {
    return false;
  }
}

/** Where the folder's agent settings' links lead, root-relative (`fingerprint`). */
export function agentSettingsLinks(root: string): string[] {
  return fingerprint(root, agentSettingsIn(root).map((f) => f.path)).linked;
}

/** The real path of something the agent named: symlinks resolved, in the path and in its parents. */
function realPathOf(root: string, path: string): string {
  return realLocation(isAbsolute(path) ? path : resolve(root, path));
}

function diffsOf(call: ToolCallish): Array<{ path: string; oldText: string | null; newText: string }> {
  return (call.content ?? [])
    .filter((c): c is acp.Diff & { type: 'diff' } => c.type === 'diff')
    .map((d) => ({ path: d.path, oldText: d.oldText ?? null, newText: d.newText }));
}

function pathsOf(call: ToolCallish): string[] {
  const out = new Set<string>();
  for (const l of call.locations ?? []) if (l.path) out.add(l.path);
  for (const d of diffsOf(call)) out.add(d.path);
  const raw = call.rawInput as Record<string, unknown> | null | undefined;
  for (const k of ['file_path', 'path', 'filePath', 'notebook_path', 'old_path', 'new_path', 'source', 'destination', 'target_path']) {
    const v = raw?.[k];
    if (typeof v === 'string' && v.trim()) out.add(expandHome(v.trim()));
  }
  // A glob that reaches out of the folder (`/etc/**`, `~/.ssh/*`, `../../x/*`) reads where its base is.
  for (const k of ['glob', 'pattern', 'include']) {
    const v = raw?.[k];
    if (typeof v === 'string') {
      const b = globBase(v.trim());
      if (b) out.add(b);
    }
  }
  return [...out];
}

function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p;
}

/**
 * The folder a glob starts from, when it says one outside the working folder
 * could be meant: an absolute pattern, `~/...`, or one climbing out with
 * `..`. Null for a plain relative pattern (or a search regex), which the
 * agent applies inside the folder it works in.
 */
export function globBase(pattern: string): string | null {
  if (!pattern) return null;
  const p = expandHome(pattern);
  if (!isAbsolute(p) && !/(^|[\\/])\.\.([\\/]|$)/.test(p)) return null;
  const cut = p.search(/[*?[{]/);
  const head = cut === -1 ? p : p.slice(0, cut);
  const base = cut === -1 ? head : dirname(head.endsWith('/') ? `${head}x` : head);
  return base || null;
}

function commandOf(call: ToolCallish): string | null {
  const raw = call.rawInput as { command?: unknown; cmd?: unknown } | null | undefined;
  const c = raw?.command ?? raw?.cmd;
  if (typeof c === 'string' && c.trim()) return c.trim();
  if (Array.isArray(c) && c.every((x) => typeof x === 'string')) return c.join(' ');
  return null;
}

function urlOf(call: ToolCallish): string | null {
  const raw = call.rawInput as { url?: unknown } | null | undefined;
  return typeof raw?.url === 'string' ? raw.url : null;
}

function pretty(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/** The diffs an agent showed, as one unified diff a person can read. */
function diffText(root: string, call: ToolCallish): string {
  return diffsOf(call)
    .map((d) => unifiedDiff({ path: relativeInside(root, d.path) ?? d.path, before: d.oldText, after: d.newText }))
    .filter(Boolean)
    .join('\n');
}

const CHANGE_KINDS: ReadonlySet<string> = new Set(['edit', 'delete', 'move', 'execute']);
const READ_KINDS: ReadonlySet<string> = new Set(['read', 'search', 'think']);
/** Server names that mean "the app itself" to the daemon; an agent's own MCP server may not borrow them. */
const RESERVED_SERVERS: ReadonlySet<string> = new Set(['harness', 'local', 'browser', 'builtin', 'lobstack']);

/** `mcp__<server>__<tool>`, the spelling Claude Code and others give an MCP tool call, split; or null. */
export function mcpCallOf(call: ToolCallish): { server: string; tool: string } | null {
  for (const raw of [(call as { name?: string | null }).name, call.title]) {
    const m = /^mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_.-]+)$/.exec((raw ?? '').trim());
    if (m) return { server: m[1]!, tool: m[2]! };
  }
  return null;
}

/**
 * A call the engine refuses itself, with nobody asked:
 *  - anything that names a place in Lobstack's own data (`protectedRoots`:
 *    the database, the vault, what people said yes to, other agents'
 *    folders, the installed adapters) outside this session's working copy,
 *    whatever kind the agent gives the call. A write there could forge a yes
 *    or change another agent's files or the agent programs themselves, so no
 *    card may license it (safety review, round 3, S4; every kind, round 4,
 *    F1). Compared as the file system compares names (`samePathOrInside`);
 *  - a read of more than one place outside the working copy, which no one
 *    card could describe truthfully.
 */
export function refusalFor(
  call: ToolCallish,
  root: string,
  protectedRoots: readonly string[] = [],
  platform: NodeJS.Platform = process.platform,
): string | null {
  const kind = call.kind ?? '';
  if (protectedRoots.length) {
    const guarded = protectedRoots.map((r) => realLocation(resolve(r)));
    const work = realLocation(resolve(root));
    for (const p of pathsOf(call)) {
      const real = realPathOf(root, p);
      // The working copy is the agent's, even when it lives inside the data folder.
      if (samePathOrInside(work, real, platform) !== null) continue;
      if (guarded.some((g) => samePathOrInside(g, real, platform) !== null)) {
        return 'Lobstack’s own data can’t be used by an outside agent.';
      }
    }
  }
  // A settings file with another name could be changed under that one, where no gate looks: refused (round 4, F4).
  if (CHANGE_KINDS.has(kind) && pathsOf(call).some((p) => hasOtherNames(realPathOf(root, p)) && touchesAgentSettings(root, p))) {
    return 'That agent settings file has another name elsewhere (a hard link), so a change to it can’t be checked.';
  }
  if (!READ_KINDS.has(kind)) return null;
  const outside = new Set(pathsOf(call).filter((p) => relativeInside(root, p) === null).map((p) => realPathOf(root, p)));
  return outside.size > 1 ? 'Read one place outside the working folder at a time, so each can be approved on its own.' : null;
}

/** A path without separators at its end, trimmed with a loop: a `+$` regex backtracks on long runs of slashes. */
export function withoutTrailingSeparators(p: string): string {
  let end = p.length;
  while (end > 0 && (p[end - 1] === '/' || p[end - 1] === '\\')) end--;
  return p.slice(0, end);
}

/**
 * The agent's title for an ask, as a card says it: files in the working copy
 * by their place in it rather than the whole path ("Edit: notes/plan.md"),
 * and without an "Approve" the card's own button already says (Hermes titles
 * its edit asks "Approve edit: <path>"). Words only: nothing is decided by it.
 */
export function askTitle(title: string, root: string): string {
  let out = title;
  for (const r of new Set([root, realLocation(root)].map(withoutTrailingSeparators))) {
    if (!r) continue;
    for (const s of ['/', '\\']) out = out.split(`${r}${s}`).join('');
  }
  const m = /^approve\s+(\S)/i.exec(out);
  if (m) out = `${m[1]!.toUpperCase()}${out.slice(m[0].length)}`;
  return out.trim();
}

/**
 * The agent's ask, as ours. Nothing the agent SAYS about a call makes it safe
 * here: every read is a `files` ask on the real path, every change Undo cannot
 * put back is irreversible, a delete is marked a delete, and the agent's own
 * MCP tools are connector calls (see the header).
 */
export function toPermissionAsk(
  requestId: string,
  call: ToolCallish,
  ctx: { root: string; server: string; canUndo: boolean; settingsLinks?: readonly string[] },
): PermissionAsk {
  const kind = call.kind ?? 'other';
  const title = askTitle((call.title ?? '').trim(), ctx.root) || `${kind} (no description)`;
  const all = pathsOf(call);
  const inside = all.map((p) => relativeInside(ctx.root, p));
  const allInside = all.length > 0 && inside.every((r) => r !== null);
  const shownPaths = all.map((p, i) => inside[i] ?? realPathOf(ctx.root, p));
  const base = {
    requestId,
    intention: title,
    server: ctx.server,
    toolCallId: call.toolCallId,
    args: call.rawInput ?? null,
    // See the header: "for this session" is kept by the daemon, so it is meaningful.
    canRememberForSession: true,
    // So the daemon judges it as an outside agent's (server outsideAgentGuards.ts `mayMoveMoney`).
    origin: 'outside_agent' as const,
  };

  const mcp = mcpCallOf(call);
  if (mcp && !CHANGE_KINDS.has(kind) && !READ_KINDS.has(kind)) {
    const server = RESERVED_SERVERS.has(mcp.server.toLowerCase()) ? `${ctx.server}/${mcp.server}` : mcp.server;
    return {
      ...base,
      kind: 'mcp',
      target: mcp.tool,
      server,
      fingerprint: callFingerprint(call.rawInput ?? null, null),
      detail: pretty(call.rawInput) || title,
      readOnly: false,
    };
  }

  switch (kind) {
    case 'execute': {
      const command = commandOf(call) ?? title;
      // Claude Code and others say what the command is for. The card shows the command itself under it, always.
      const why = (call.rawInput as { description?: unknown } | null | undefined)?.description;
      const intention = typeof why === 'string' && why.trim() ? why.trim().replace(/\s+/g, ' ').slice(0, 160) : title;
      return { ...base, intention, kind: 'shell', target: command, detail: command, readOnly: false };
    }
    case 'edit':
    case 'delete':
    case 'move': {
      const diff = diffText(ctx.root, call);
      /*
       * A change to the folder's own agent settings changes what every later
       * start of an agent may do without asking: a `setup` ask, so it is a
       * person's yes every time, never with nobody watching, never earned.
       */
      if (all.some((p) => touchesAgentSettings(ctx.root, p, ctx.settingsLinks ?? agentSettingsLinks(ctx.root)))) {
        return { ...base, kind: 'setup', target: `agent-settings:${shownPaths.join(', ')}`, detail: diff || pretty(call.rawInput) || title, readOnly: false, irreversible: true };
      }
      // Undo restores only the working copy, and only with a snapshot behind it -- and not a file with another name elsewhere.
      const shared = all.some((p) => hasOtherNames(realPathOf(ctx.root, p)));
      const undoable = allInside && ctx.canUndo && !shared;
      return {
        ...base,
        kind: 'write',
        target: shownPaths.join(', ') || title,
        detail: diff || pretty(call.rawInput) || title,
        readOnly: false,
        // The never-earnable delete rule reads this (core autonomy.ts `actionClass`).
        args:
          kind === 'delete' || shared
            ? {
                ...((call.rawInput as Record<string, unknown> | null) ?? {}),
                ...(kind === 'delete' ? { delete: true } : {}),
                // Never earnable (core autonomy.ts `hard-linked-file`).
                ...(shared ? { hardLinked: true } : {}),
              }
            : (call.rawInput ?? null),
        ...(undoable ? {} : { irreversible: true }),
        // Never remembered for the session: each such change is its own yes.
        ...(shared ? { canRememberForSession: false } : {}),
      };
    }
    case 'fetch': {
      const url = urlOf(call) ?? title;
      return { ...base, kind: 'url', target: url, detail: url, readOnly: false };
    }
    case 'read':
    case 'search':
    case 'think': {
      if (all.length === 0) {
        // A read of nowhere in particular: asked about, never assumed harmless.
        return { ...base, kind: 'other', target: title, detail: pretty(call.rawInput) || title, readOnly: false, irreversible: true };
      }
      // The one place outside the working copy, if there is one (more than one is refused: `refusalFor`), else the first.
      const pick = all.find((_p, i) => inside[i] === null) ?? all[0]!;
      const real = realPathOf(ctx.root, pick);
      let folder = false;
      try {
        folder = statSync(real).isDirectory();
      } catch {
        /* not there: decided as a file */
      }
      // Decided by the daemon's local-files rules on the real path (server localFiles.ts).
      return { ...base, kind: 'files', target: localFileTarget(folder ? 'folder' : 'file', real), detail: shownPaths.join('\n'), readOnly: false };
    }
    default: {
      const name = (call as { name?: string | null }).name?.trim();
      // Something the agent did not classify: asked about, never earnable (core autonomy.ts), and not undoable.
      return { ...base, kind: 'other', target: name || title, detail: pretty(call.rawInput) || title, readOnly: false, irreversible: true };
    }
  }
}

/**
 * Our decision, as one of the options the agent offered. Null means no
 * option fits.
 *
 * Never `allow_always`: an agent-side "always" would let the agent stop
 * asking, and the daemon's own session rule already answers the next ask
 * (see the header). An agent that offers only that is refused.
 */
export function optionFor(options: readonly acp.PermissionOption[], decision: PermissionDecision): string | null {
  const byKind = (k: acp.PermissionOptionKind): string | undefined => options.find((o) => o.kind === k)?.optionId;
  switch (decision.decision) {
    case 'approve_once':
    case 'approve_for_session':
      return byKind('allow_once') ?? null;
    default:
      return byKind('reject_once') ?? byKind('reject_always') ?? null;
  }
}

function textOfBlocks(blocks: readonly acp.ContentBlock[]): string {
  return blocks
    .map((b) => (b.type === 'text' ? b.text : b.type === 'resource_link' ? b.uri : b.type === 'resource' ? '(resource)' : `(${b.type})`))
    .join('');
}

/** What a finished tool call returned, as text for the run step. */
/**
 * Whether every change a call's diff shows is in the working copy now: the
 * whole new text of a new or rewritten file, or a replacement's new text in
 * the file. For a call the agent never reported the end of (Hermes reports
 * a call's end only when its next model call starts), so its step says
 * what is true of the file rather than "failed". False with no diff.
 */
export function diffsApplied(root: string, call: ToolCallish): boolean {
  const diffs = diffsOf(call);
  if (diffs.length === 0) return false;
  return diffs.every((d) => {
    const rel = relativeInside(root, d.path);
    if (!rel) return false;
    let now: string;
    try {
      now = readFileSync(join(realLocation(root), ...rel.split('/')), 'utf8');
    } catch {
      return false;
    }
    const want = d.newText.replace(/\r\n/g, '\n');
    const have = now.replace(/\r\n/g, '\n');
    return d.oldText === null ? have === want : have.includes(want);
  });
}

function resultOf(root: string, call: ToolCallish): string {
  const parts: string[] = [];
  for (const c of call.content ?? []) {
    if (c.type === 'content') parts.push(textOfBlocks([c.content]));
    else if (c.type === 'diff') parts.push(unifiedDiff({ path: relativeInside(root, c.path) ?? c.path, before: c.oldText ?? null, after: c.newText }));
    else if (c.type === 'terminal') parts.push(`(terminal ${c.terminalId})`);
  }
  if (call.rawOutput !== undefined && call.rawOutput !== null) parts.push(pretty(call.rawOutput));
  const text = parts.filter(Boolean).join('\n');
  return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n…(cut)` : text;
}

/* ------------------------------------------------------------------ */
/* The session                                                         */
/* ------------------------------------------------------------------ */

/** A permission waiting on the daemon. `null` releases it: the session or turn went away, so nothing was decided. */
interface Pending {
  settle: (d: PermissionDecision | null) => void;
}

interface OpenCall {
  started: boolean;
  ended: boolean;
  kind: string;
  asked: boolean;
  /** Asked about under an id the agent never announced a call for: only the answer will say how it ended. */
  askOnly?: boolean;
  /** One of those, approved. */
  approvedOnly?: boolean;
}

/** A call announced with nothing yet to say about it: pending, and no file, command or input. */
function saysNothingYet(call: ToolCallish): boolean {
  if (call.status !== 'pending') return false;
  const input = call.rawInput;
  const emptyInput = input === undefined || input === null || (typeof input === 'object' && Object.keys(input as object).length === 0);
  return emptyInput && pathsOf(call).length === 0 && !commandOf(call);
}

/** An update's fields that say something, so merging one never blanks what an earlier one said. */
function withoutEmpty<T extends object>(u: T): Partial<T> {
  return Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined && v !== null)) as Partial<T>;
}

/** What an approved edit card showed: `oldText` null means the whole new file. */
interface ApprovedEdit {
  oldText: string | null;
  newText: string;
  replaceAll: boolean;
}

/**
 * Whether writing `content` over `current` is exactly the change an approved
 * card showed. Claude Code's Edit card shows a fragment (its `old_string` and
 * `new_string`; claude-agent-acp tool-calls/reporters/file-edit.js), so a
 * fragment is applied to the file as it is now -- once, where it occurs once,
 * or everywhere with `replace_all` -- and the result must be the content byte
 * for byte. Anything else is a different change, and gets its own card.
 */
export function matchesApproved(edit: ApprovedEdit, current: string | null, content: string): boolean {
  if (edit.oldText === null || edit.oldText === '') return edit.newText !== '' && content === edit.newText;
  if (current === null) return false;
  const parts = current.split(edit.oldText);
  const n = parts.length - 1;
  if (n === 0) return false;
  if (edit.replaceAll) return parts.join(edit.newText) === content;
  if (n !== 1) return false;
  return parts[0] + edit.newText + parts[1] === content;
}

/** What went wrong the last time each agent started, until it next starts cleanly (ModelDescriptor.agentProblem). */
export type AgentHealth = Map<string, { kind: 'sign_in' | 'error'; reason: string }>;

type EngineOpts = Required<Pick<AcpRuntimeOptions, 'permissionTimeoutMs' | 'startTimeoutMs'>> & AcpRuntimeOptions & { consent: ConsentStore; health: AgentHealth };

/** The agent asked to be signed in (ACP `auth_required`, -32000). */
export function needsSignIn(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { code?: unknown }).code === -32000);
}

/** One line of an error, for a person: no stack, no stderr. */
export function plain(err: unknown): string {
  const first = describe(err).split('\n')[0]!.trim().replace(/\s+/g, ' ');
  return first.length > 160 ? `${first.slice(0, 159)}…` : first;
}

/** An agent's plain name: "Claude Code", not the picker's old "Claude Code (your login)". */
function runtimeLabelOf(launch: AcpAgentLaunch): string {
  return launch.name.replace(/\s*\(your login\)\s*$/i, '').trim() || launch.id;
}

/** A terminal sign-in method (ACP `type: "terminal"`): run in a terminal, not by the agent. */
function isTerminalMethod(m: acp.AuthMethod): boolean {
  return (m as { type?: string }).type === 'terminal';
}

/**
 * A method that needs something from us the agent can't get itself: an API
 * key (`_meta["api-key"]`, Codex's `api-key`) or a gateway's address
 * (`_meta.gateway`). We never hold the person's keys, so these are never ours
 * to pick: with no key in its environment, the agent's own login fails.
 */
function needsOurInput(m: acp.AuthMethod): boolean {
  const meta = ((m as { _meta?: Record<string, unknown> | null })._meta ?? {}) as Record<string, unknown>;
  if ('api-key' in meta || 'gateway' in meta) return true;
  return /(^|[-_])(api[-_]?key|gateway)$/i.test(m.id);
}

/** Use the login the agent already has, when it is one that has to be told to. False: it has none. */
export async function useSavedLogin(agent: acp.ClientConnection['agent'], launch: Pick<AcpAgentLaunch, 'name' | 'savedLogin'>, methods: readonly acp.AuthMethod[], ms: number): Promise<boolean> {
  const id = launch.savedLogin;
  if (!id || !methods.some((m) => m.id === id)) return false;
  await withTimeout(agent.request('authenticate', { methodId: id, _meta: { headless: true } }), ms, `${launch.name} logging in`);
  return true;
}

/**
 * The sign-in the agent runs itself (a browser or a device code), or null.
 *
 * Root cause of "Codex never signs in": the first method that wasn't a
 * terminal one was taken, and codex-acp lists `api-key` first (CodexAuthMethod
 * in @agentclientprotocol/codex-acp 2.9.0: api-key, chat-gpt,
 * chat-gpt-device-code), so its sign-in asked for an OPENAI_API_KEY the
 * person never set instead of opening the ChatGPT login.
 */
export function agentSignInMethod(methods: readonly acp.AuthMethod[]): acp.AuthMethod | null {
  return methods.find((m) => !isTerminalMethod(m) && !needsOurInput(m)) ?? null;
}

/**
 * The terminal sign-in to run for this agent: only one the catalogue knows,
 * with the agent's own program. Null when there is none, or when the agent's
 * command is a cmd.exe line that can't be typed (safety review, round 4, F5).
 */
export function terminalSignInFor(launch: AcpAgentLaunch, methods: readonly acp.AuthMethod[]): { command: string; args: string[] } | null {
  const known = launch.terminalSignIn ?? [];
  const pick = methods
    .filter(isTerminalMethod)
    .map((m) => (m as { args?: unknown }).args)
    .find((a): a is string[] => Array.isArray(a) && known.some((k) => k.length === a.length && k.every((x, i) => x === a[i])));
  const typeable = Boolean(launch.program) || !launch.windowsVerbatimArguments;
  if (!pick || !typeable) return null;
  return { command: launch.program ?? launch.command, args: [...(launch.programArgs ?? []), ...pick] };
}

/** What "Copy details" copies for a setup step that didn't work: the step and the program, then what went wrong. */
function setupDetail(launch: AcpAgentLaunch, action: RuntimeSetupAction, lines: readonly string[]): string {
  return [`Lobstack: ${action.replace('_', ' ')} for ${launch.id} on ${process.platform} ${process.arch}`, `Program: ${launch.command}${launch.args.length ? ` ${launch.args.join(' ')}` : ''}`, ...lines].join('\n');
}

/** A sign-in method as a log line has it: what it is, never a value. */
function methodSummary(m: acp.AuthMethod): Record<string, unknown> {
  const raw = m as { id?: unknown; type?: unknown; args?: unknown; _meta?: Record<string, unknown> | null };
  return {
    id: raw.id,
    type: typeof raw.type === 'string' ? raw.type : 'agent',
    ...(Array.isArray(raw.args) ? { args: raw.args } : {}),
    ...(raw._meta ? { meta: Object.keys(raw._meta) } : {}),
  };
}

class AcpSession implements RuntimeSession {
  readonly sessionId: string;
  private readonly handlers = new Set<RuntimeEventHandler>();
  private readonly pending = new Map<string, Pending>();
  private readonly calls = new Map<string, OpenCall & { last: ToolCallish }>();
  /** The calls the agent announced itself (`tool_call`), as against ones it only asked about. */
  private readonly announced = new Set<string>();
  /** For each file, the changes approved EDIT cards showed for it, this turn: a whole new text, or one replacement. */
  private readonly approvedWrites = new Map<string, ApprovedEdit[]>();
  private readonly simulated = new Map<string, string>();
  private acpId = '';
  /** The agent's own mode that asks before every change, when it has one (`holdAskingMode`). */
  private askingMode: string | null = null;
  private proc: AgentProcess | null = null;
  private conn: acp.ClientConnection | null = null;
  private text = '';
  private costUsd: number | null = null;
  private turnStarted = 0;
  private firstTurn: boolean;
  private replaying = false;
  private closed = false;
  private turnFailed: string | null = null;
  private turn: Promise<void> | null = null;
  private interrupted = false;
  /** Our tools and the agent's connectors, served to it over MCP (acpTools.ts). */
  private tools: AcpToolHost | null = null;
  /** Undo has a snapshot of this run's working copy (StartSessionSpec.beforeChange said so). */
  private canUndo = false;
  /** Why the agent could not start in `prepare`, said on the first turn. */
  private startProblem: unknown = null;
  /** The settings' state a person said yes to, or that the agent started with ('' for none). Checked every turn. */
  private approvedSettings = '';
  /** The neutral directory the agent process runs in, ours to remove. */
  private readonly procDir: string;
  /** How the agent says it can be signed in (ACP `initialize`). */
  private authMethods: acp.AuthMethod[] = [];
  /** For a session that started after a card: the id it was handed out under, mapped to the agent's own (acpConsent.ts). */
  private pendingKey: string | null = null;
  private readonly readCounter = { n: 0 };
  /** What the program last said about its plan's limit. */
  private rateLimit: PlanUse | null = null;

  constructor(
    private readonly launch: AcpAgentLaunch,
    private readonly spec: StartSessionSpec,
    private readonly root: string,
    private readonly ownsRoot: boolean,
    private readonly opts: EngineOpts,
    private readonly onClosed: (s: AcpSession) => void,
    private resumeFrom: string | null,
    pendingKey: string | null = null,
  ) {
    this.sessionId = pendingKey ? `${launch.id}:pending-${pendingKey}` : '';
    this.pendingKey = pendingKey;
    this.firstTurn = resumeFrom === null;
    const base = opts.workDir ?? tmpdir();
    mkdirSync(base, { recursive: true });
    this.procDir = mkdtempSync(join(base, 'lobstack-acp-proc-'));
  }

  private get server(): string {
    return acpServerName(this.launch.id);
  }

  /** Our guarded file tools, when the session has a working copy: the only way the agent's own file requests are served. */
  private get writeTool(): LocalToolSpec | undefined {
    return this.spec.localTools.find((t) => t.name === 'write_file');
  }

  emit(event: RuntimeEvent): void {
    if (this.replaying || this.closed) return;
    for (const h of [...this.handlers]) {
      try {
        h(event);
      } catch {
        /* a broken subscriber must not take the session down */
      }
    }
  }

  on(handler: RuntimeEventHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  /** The Undo snapshot; remembers whether there is one. Never throws. */
  private async snapshot(): Promise<void> {
    if (!this.spec.beforeChange) {
      this.canUndo = false;
      return;
    }
    try {
      const r = await this.spec.beforeChange();
      this.canUndo = r !== false;
    } catch {
      this.canUndo = false;
    }
  }

  private get projectKey(): string {
    return this.spec.project?.key ?? `root:${this.root}`;
  }

  /**
   * The folder's agent settings now: which places, their state, why they
   * can't be checked (if so), and the key a yes to exactly them is
   * remembered under -- none when there's nothing to say yes to, or when
   * they can't be checked (never remembered).
   */
  private settingsNow(): { found: Array<{ path: string; what: string }>; state: string; problem: string | null; key: string | null } {
    const found = agentSettingsIn(this.root);
    const f = fingerprint(this.root, found.map((x) => x.path));
    const state = f.hash ?? `unhashable:${randomUUID()}`;
    if (!found.length || !f.hash) return { found, state, problem: f.problem, key: null };
    return { found, state, problem: null, key: settingsKey(this.projectKey, this.launch.id, f.hash) };
  }

  /** The network card's key: this project, this agent, and exactly this allowed-sites list (a tighter list asks again). */
  private get networkConsentKey(): string {
    return networkKey(this.projectKey, this.launch.id, this.spec.project?.networkPolicy ?? '');
  }

  /** What has to be settled with a person before the agent may start: nothing, once each has been said yes to. */
  private pendingSetup(): { install: boolean; network: boolean; settings: boolean; state: string } {
    const c = this.opts.consent;
    const s = this.settingsNow();
    return {
      install: this.launch.installed === false,
      network: Boolean(this.spec.project?.networkLimited) && !c.has(this.networkConsentKey),
      settings: s.found.length > 0 && !(s.key && c.has(s.key)),
      state: s.state,
    };
  }

  /**
   * Before anything runs: the Undo snapshot, then what must be settled with
   * a person first -- installing the agent, a repository that limits the
   * network, the folder's own agent settings. Each is asked ONCE and
   * remembered (acpConsent.ts). With nothing to settle, the agent starts now;
   * otherwise it starts on the first turn, after the cards -- a card cannot be
   * shown before the session exists, and nothing may take effect before it is.
   */
  async prepare(): Promise<AcpSession> {
    await this.snapshot();
    const need = this.pendingSetup();
    if (!need.install && !need.network && !need.settings) {
      try {
        this.approvedSettings = need.state;
        await this.start();
        if (this.settingsMoved()) {
          // Changed between the check and the start: the agent may have read the new ones. Asked on the first turn.
          await this.stopAgent();
        } else {
          if (this.pendingKey) this.opts.consent.mapSession(this.pendingKey, this.acpId);
          return this;
        }
      } catch (err) {
        await this.stopAgent();
        // A conversation that cannot be picked up is the orchestrator's to start afresh.
        if (this.resumeFrom) throw err;
        // Otherwise said in the conversation on the first turn, in plain words, rather than failing the session here.
        this.startProblem = err;
      }
    }
    if (!this.pendingKey) {
      this.pendingKey = randomUUID();
      (this as { sessionId: string }).sessionId = `${this.launch.id}:pending-${this.pendingKey}`;
    }
    this.resumeFrom = null;
    this.firstTurn = true;
    return this;
  }

  /** Spawn the agent, `initialize`, then open or pick up its session. */
  private async start(): Promise<void> {
    if (this.launch.verify) {
      const wrong = await this.launch.verify();
      if (wrong) throw new Error(wrong);
    }
    if (this.launch.prepare) await this.launch.prepare();
    const own = this.launch.workDirEnv ? { ...this.launch.env, [this.launch.workDirEnv]: this.root } : this.launch.env;
    const env = agentEnv(this.opts.env ?? process.env, own, this.launch.envKeys ?? []);
    const proc = new AgentProcess(this.launch, this.procDir, env, this.opts.pidFile);
    this.proc = proc;
    await Promise.race([
      this.connect(proc),
      proc.exit.then(() => {
        throw new Error(`${this.launch.name} stopped as it started.`);
      }),
    ]).catch((err: unknown) => {
      /* Kept as they are: a caller tells "logged out" and "not this model" from a program that broke. */
      if (err instanceof WayError || needsSignIn(err)) throw err;
      const tail = proc.stderr ? `\n${proc.stderr.split('\n').slice(-5).join('\n')}` : '';
      throw new Error(`${describe(err)}${tail}`);
    });
  }

  private async connect(proc: AgentProcess): Promise<void> {
    const app = acp
      .client({ name: this.opts.clientName ?? 'lobstack' })
      .onNotification('session/update', (ctx) => this.onUpdate(ctx.params))
      .onRequest('session/request_permission', (ctx) => this.onPermission(ctx.params))
      .onRequest('fs/read_text_file', (ctx) => this.held(() => this.onRead(ctx.params)))
      .onRequest('fs/write_text_file', (ctx) => this.held(() => this.onWrite(ctx.params)));
    const conn = app.connect(proc.stream());
    this.conn = conn;
    void conn.closed.then(() => this.onConnectionClosed());

    const guarded = Boolean(this.writeTool);
    const init = await withTimeout(
      conn.agent.request('initialize', {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: {
          // Only with our guarded file tools behind them; see the header.
          fs: { readTextFile: guarded, writeTextFile: guarded },
          terminal: false,
          // A sign-in that happens in a terminal runs in the app's own terminal panel (StartSessionSpec.openTerminal).
          auth: { terminal: Boolean(this.spec.openTerminal) },
        },
        clientInfo: { name: this.opts.clientName ?? 'lobstack', version: this.opts.clientVersion ?? '0' },
      }),
      this.opts.startTimeoutMs,
      `${this.launch.name} starting`,
    );
    const caps = init.agentCapabilities ?? {};
    this.authMethods = init.authMethods ?? [];
    proc.record();
    await useSavedLogin(conn.agent, this.launch, this.authMethods, this.opts.startTimeoutMs);

    /*
     * Our tools, and the agent's connectors, through our own gate -- never the
     * connectors themselves (see the header). An agent that ignores MCP servers
     * still runs, just without them.
     */
    this.tools = await AcpToolHost.open({ spec: this.spec, emit: (e) => this.emit(e), ask: (a) => this.ask(a) });
    const mcpServers: acp.McpServer[] = this.tools ? [this.tools.bridge()] : [];

    const resumeFrom = this.resumeFrom;
    /* What mode the session opened in, from whichever answer opened it. */
    let opened: SessionModes = null;
    if (resumeFrom) {
      if (caps.sessionCapabilities?.resume) {
        opened = await withTimeout(
          conn.agent.request('session/resume', { sessionId: resumeFrom, cwd: this.root, mcpServers }),
          this.opts.startTimeoutMs,
          `${this.launch.name} picking up the conversation`,
        );
      } else if (caps.loadSession) {
        // A load replays the conversation as updates; the thread already shows it.
        this.replaying = true;
        try {
          opened = await withTimeout(
            conn.agent.request('session/load', { sessionId: resumeFrom, cwd: this.root, mcpServers }),
            this.opts.startTimeoutMs,
            `${this.launch.name} picking up the conversation`,
          );
        } finally {
          this.replaying = false;
        }
      } else {
        throw new Error(`${this.launch.name} cannot pick up an earlier conversation, so a new one starts.`);
      }
      this.acpId = resumeFrom;
    } else {
      const created = await withTimeout(
        conn.agent.request('session/new', { cwd: this.root, mcpServers }),
        this.opts.startTimeoutMs,
        `${this.launch.name} opening a session`,
      );
      this.acpId = created.sessionId;
      opened = created;
    }
    if (!this.sessionId) (this as { sessionId: string }).sessionId = `${this.launch.id}:${this.acpId}`;
    await this.holdAskingMode(opened);
    await this.holdModel(opened);
  }

  /**
   * The exact model the person picked, set the way ACP says (a session config
   * option of category `model`). A program that has no such option, or
   * refuses the model, never answers with another one: the turn is stopped
   * and the next way to pay takes it.
   */
  private async holdModel(opened: SessionModes): Promise<void> {
    const wanted = this.spec.agentModel;
    if (!wanted) return;
    const choices = modelChoicesOf(opened);
    const refused = new WayError(`${runtimeLabelOf(this.launch)} doesn’t offer ${prettyModelName(wanted)}.`, { why: 'not_offered', until: null });
    if (!choices) throw refused;
    const listed = findOffered(choices.models, wanted);
    /* Claude Code checks a model it doesn't list with Anthropic itself, so it is asked; the others only run what they list. */
    if (!listed && this.launch.id !== 'claude-code') throw refused;
    const value = listed?.value ?? wanted;
    if (choices.current === value) return;
    try {
      await withTimeout(choices.set(this.conn!.agent, this.acpId, value), this.opts.startTimeoutMs, `${this.launch.name} setting its model`);
    } catch (err) {
      if (needsSignIn(err)) throw err;
      this.opts.log?.('warn', 'the agent would not switch to the model picked', { agent: this.launch.id, model: wanted, error: describe(err) });
      throw refused;
    }
  }

  /** Runs through the person's plans, so what stops it is reported for the next way to take over. */
  private get onPlan(): boolean {
    return this.spec.agentModel !== undefined;
  }

  /** True when `err` was reported as this way being unable to serve the turn. */
  private stopped(err: unknown): boolean {
    if (!this.onPlan) return false;
    const stop = err instanceof WayError ? err.stop : (wayStopOf(err, this.rateLimit) ?? (needsSignIn(err) ? ({ why: 'logged_out', until: null } as const) : null));
    if (!stop) return false;
    this.opts.log?.('info', 'the plan behind this agent stopped it', { agent: this.launch.id, why: stop.why, until: stop.until });
    if (stop.why === 'logged_out') this.health('sign_in');
    this.emit({ type: 'error', message: plain(err), stop });
    return true;
  }

  /**
   * Put the session in the agent's own mode that asks before every change
   * (`AcpAgentLaunch.askingModes`), when it opened in another: Claude Code
   * starts in "auto" and Codex in "auto review" unless told otherwise, and
   * either would then change files without asking anybody. A mode the agent
   * refuses is left as it is, and every change it makes without asking is
   * still said on its step and covered by Undo.
   */
  private async holdAskingMode(opened: SessionModes): Promise<void> {
    const modes = modesOf(opened);
    this.askingMode = askingModeOf(modes, this.launch.askingModes);
    if (!this.askingMode || modes?.currentModeId === this.askingMode) return;
    await this.setMode(this.askingMode);
  }

  private async setMode(modeId: string): Promise<void> {
    const conn = this.conn;
    if (!conn || !this.acpId) return;
    try {
      await withTimeout(conn.agent.request('session/set_mode', { sessionId: this.acpId, modeId }), this.opts.startTimeoutMs, `${this.launch.name} setting its mode`);
    } catch (err) {
      this.opts.log?.('warn', 'the agent would not switch to the mode that asks first', { agent: this.launch.id, mode: modeId, error: describe(err) });
    }
  }

  /** The settings no longer hold what was approved (or can't be checked). */
  private settingsMoved(): boolean {
    return agentSettingsState(this.root) !== this.approvedSettings;
  }

  /**
   * The card for a folder with its own agent settings. 'yes' when there are
   * none, a yes is remembered for exactly these, or a person says yes now;
   * 'problem' when they can't be checked (never started in); 'no' otherwise.
   * After a yes they are read again, and a change made while the card was up
   * is asked about afresh (safety review, round 3).
   */
  private async passGate(): Promise<'yes' | 'no' | 'problem'> {
    let now = this.settingsNow();
    for (let tries = 0; tries < 3; tries++) {
      if (now.problem) return 'problem';
      if (!now.found.length) {
        this.approvedSettings = now.state;
        return 'yes';
      }
      if (now.key && this.opts.consent.has(now.key)) {
        this.approvedSettings = now.state;
        return 'yes';
      }
      const found = now.found;
      const list = found.map((f) => `- ${f.path}: ${f.what}`).join('\n');
      const decision = await this.ask({
        requestId: randomUUID(),
        // `setup`: always a person's yes, never with nobody watching, never earnable (core prompt.ts, autonomy.ts).
        kind: 'setup',
        intention: `Start ${this.launch.name} in a folder with its own agent settings`,
        target: `${this.launch.id}:${found.map((f) => f.path).join(',')}`,
        detail:
          `This folder has settings ${this.launch.name} reads when it starts. They can stop it asking before it acts, ` +
          `give it more tools, or run commands as it starts:\n${list}\n\n` +
          'Say yes only if you trust whoever wrote them. Lobstack still asks about what the agent asks it about, ' +
          `and remembers your yes for ${this.spec.project?.name ?? 'this folder'} until these files change.`,
        readOnly: false,
        irreversible: true,
        canRememberForSession: false,
        server: this.server,
        origin: 'outside_agent',
        args: { files: found.map((f) => f.path) },
      });
      if (decision?.decision !== 'approve_once' && decision?.decision !== 'approve_for_session') return 'no';
      const after = this.settingsNow();
      if (after.key === now.key && after.state === now.state) {
        this.approvedSettings = now.state;
        if (now.key) this.opts.consent.grant(now.key);
        return 'yes';
      }
      now = after;
    }
    return 'no';
  }

  /** The plain message for settings that can't be checked. */
  private settingsProblemMessage(problem: string | null): string {
    return `${this.launch.name} won’t run in this folder: its agent settings can’t be checked, because ${problem ?? 'they can’t be read'}. Change that, then send your message again.`;
  }

  /** A setup card; true on a yes. `setup`: a person's yes, never with nobody watching, never earned. */
  private async setupCard(intention: string, target: string, detail: string, irreversible: boolean): Promise<boolean> {
    const d = await this.ask({
      requestId: randomUUID(),
      kind: 'setup',
      intention,
      target,
      detail,
      readOnly: false,
      irreversible,
      canRememberForSession: false,
      server: this.server,
      origin: 'outside_agent',
      args: null,
    });
    return d?.decision === 'approve_once' || d?.decision === 'approve_for_session';
  }

  /**
   * Say something in the conversation as the turn's answer: a next step, in
   * plain words, never a stack trace. The raw detail, when there is one, goes
   * on a step of its own where whoever needs it can read it.
   */
  private say(text: string, detail?: unknown): void {
    if (detail !== undefined) {
      const id = `lobstack_status_${randomUUID().slice(0, 8)}`;
      const stderr = this.proc?.stderr ?? '';
      this.emit({ type: 'tool_start', toolCallId: id, server: 'local', tool: 'agent_status', args: { agent: this.launch.id } });
      this.emit({ type: 'tool_end', toolCallId: id, ok: false, result: `${describe(detail)}${stderr ? `\n${stderr}` : ''}`.slice(0, MAX_RESULT_CHARS), error: plain(detail) });
    }
    this.emit({ type: 'text_delta', text });
    this.emit({ type: 'message', text });
    this.emit({ type: 'idle' });
  }

  /** Remember (or clear) what is wrong with this agent, for Settings › AI & Usage. Never the raw detail: one plain line. */
  private health(kind: 'sign_in' | 'error' | null, detail?: unknown): void {
    if (kind === null) this.opts.health.delete(this.launch.id);
    else this.opts.health.set(this.launch.id, { kind, reason: kind === 'sign_in' ? 'Needs you to sign in.' : plain(detail ?? 'It couldn’t start.') });
  }

  /** Install, network, settings: each settled once, in that order. False when the turn already said why it stops. */
  private async settleSetup(): Promise<boolean> {
    const name = this.launch.name;
    if (this.launch.installed === false) {
      const inst = this.launch.install;
      if (!inst) {
        const url = this.launch.installHelp?.url;
        this.say(`${name} isn’t installed on this computer yet. ${url ? `Install it from ${url}, then` : 'Install it, then'} send your message again.`);
        return false;
      }
      const yes = await this.setupCard(
        `Install ${name} (about ${inst.sizeMb} MB)`,
        `install:${this.launch.id}`,
        `Lobstack downloads ${inst.what} from npm into its own folder and runs it from there. ${name} signs in with your own account; Lobstack never sees your password.`,
        false,
      );
      if (!yes) {
        this.say(`${name} isn’t installed yet. Send your message again when you’d like to install it, or pick another model for this agent.`);
        return false;
      }
      try {
        await inst.run();
        this.launch.installed = true;
      } catch (err) {
        this.health('error', err);
        this.say(`Installing ${name} didn’t finish. Check your internet connection, then send your message again to try again.`, err);
        return false;
      }
    }
    const project = this.spec.project;
    if (project?.networkLimited) {
      const key = this.networkConsentKey;
      if (!this.opts.consent.has(key)) {
        const yes = await this.setupCard(
          `Run ${name} in ${project.name}`,
          `network:${this.launch.id}:${project.key}`,
          `${name} runs its own commands, so it can reach any website from here, not only the ones ${project.name} allows. ` +
            `It still asks before it changes anything. You’re asked this once for ${project.name}.`,
          true,
        );
        if (!yes) {
          this.say(`${name} won’t run in ${project.name} without your yes, because it runs its own commands outside the project’s allowed-sites list. Send your message again to be asked, or pick a Lobstack model for this agent.`);
          return false;
        }
        this.opts.consent.grant(key);
      }
    }
    const gate = await this.passGate();
    if (gate === 'problem') {
      this.say(this.settingsProblemMessage(agentSettingsProblem(this.root)));
      return false;
    }
    if (gate === 'no') {
      this.say(`${name} didn’t start: this folder has its own agent settings, and they weren’t approved. Send your message again to be asked again.`);
      return false;
    }
    return true;
  }

  /**
   * The agent asked to be signed in. One card; then its own sign-in -- in the
   * browser when the agent opens it itself, in the app's terminal panel when
   * it is a terminal sign-in. Lobstack never sees the password. True when the
   * agent says it is signed in and the turn can be tried again.
   */
  private async signIn(): Promise<boolean> {
    const name = this.launch.name;
    const agentWay = agentSignInMethod(this.authMethods);
    if (agentWay) {
      // The card names the agent from our catalogue, never the agent's own words for its method.
      const yes = await this.setupCard(`Sign in to ${name}`, `signin:${this.launch.id}`, `${name} opens its own sign-in. You sign in there with your own account; Lobstack never sees your password.`, false);
      if (!yes) {
        this.say(`${name} needs you to sign in before it can work. Send your message again when you’re ready.`);
        return false;
      }
      try {
        await withTimeout(this.conn!.agent.request('authenticate', { methodId: agentWay.id }), 10 * 60_000, `Signing in to ${name}`);
        return true;
      } catch (err) {
        this.say(`Signing in to ${name} didn’t finish. Send your message again to try again.`, err);
        return false;
      }
    }
    /*
     * A terminal sign-in: only one the catalogue knows, run with the agent's
     * own program from the catalogue. Whatever command the agent names in
     * `_meta['terminal-auth']` is ignored, and the card shows exactly what
     * will be typed.
     */
    const term = terminalSignInFor(this.launch, this.authMethods);
    if (term && this.spec.openTerminal) {
      const { command, args } = term;
      const shown = [command, ...args].map((a) => (/^[A-Za-z0-9_\/.:=@+-]+$/.test(a) ? a : JSON.stringify(a))).join(' ');
      const yes = await this.setupCard(
        `Sign in to ${name}`,
        `signin:${this.launch.id}`,
        `${name} signs in in Lobstack’s terminal panel, with this command:\n${shown}\n\nYou sign in there with your own account; Lobstack never sees your password.`,
        false,
      );
      if (!yes) {
        this.say(`${name} needs you to sign in before it can work. Send your message again when you’re ready.`);
        return false;
      }
      const opened = await this.spec.openTerminal(command, args, `Sign in to ${name}`).catch(() => false);
      await this.stopAgent();
      this.say(
        opened
          ? `Finish signing in to ${name} in the terminal panel, then send your message again.`
          : `${name} needs you to sign in. Open ${name} once on this computer and sign in, then send your message again.`,
      );
      return false;
    }
    this.say(`${name} needs you to sign in. Open ${name} once on this computer and sign in, then send your message again.`);
    return false;
  }


  /* ---------------- turns ---------------- */

  async send(prompt: string, images?: readonly RuntimeImage[], _opts?: TurnOptions): Promise<void> {
    if (this.closed) throw new Error(`${this.launch.name} has stopped.`);
    if (this.turn) await this.turn.catch(() => undefined);
    const run = this.runTurn(prompt, images ?? []);
    this.turn = run;
    return run;
  }

  private async runTurn(prompt: string, images: readonly RuntimeImage[]): Promise<void> {
    this.text = '';
    this.costUsd = null;
    this.turnFailed = null;
    this.interrupted = false;
    this.approvedWrites.clear();
    this.turnStarted = Date.now();

    /*
     * Undo first. An outside agent changes files with its own tools, and may
     * have been told by its owner not to ask; the snapshot is taken before it
     * can, so whatever it does in the working copy can be put back.
     */
    await this.snapshot();

    /*
     * The settings again, every turn: an agent (or anything else) may have
     * added or changed some since the last yes, and a running agent can
     * pick them up. Changed: the same card before anything more runs, and
     * on a no the agent is stopped.
     */
    if (this.conn && this.settingsMoved()) {
      const gate = await this.passGate();
      if (gate !== 'yes') {
        await this.stopAgent();
        this.say(
          gate === 'problem'
            ? this.settingsProblemMessage(agentSettingsProblem(this.root))
            : `${this.launch.name} was stopped: this folder’s agent settings changed, and the change wasn’t approved. Send your message again to be asked again.`,
        );
        return;
      }
    }

    if (!this.conn) {
      if (this.startProblem) {
        const was = this.startProblem;
        this.startProblem = null;
        if (this.stopped(was)) return;
        this.health('error', was);
        this.say(`${this.launch.name} couldn’t start: ${plain(was)} Send your message again to try again.`, was);
        return;
      }
      if (!(await this.settleSetup())) return;
      try {
        await this.start();
        if (this.settingsMoved()) {
          // Changed after the yes, as it started: it may have read them. Stopped before it does anything.
          await this.stopAgent();
          this.say(`${this.launch.name} was stopped: this folder’s agent settings changed as it started. Send your message again to be asked about them.`);
          return;
        }
        if (this.pendingKey) this.opts.consent.mapSession(this.pendingKey, this.acpId);
      } catch (err) {
        await this.stopAgent();
        if (this.closed) return;
        if (this.stopped(err)) return;
        if (needsSignIn(err)) {
          this.health('sign_in');
          this.say(`${this.launch.name} needs you to sign in. Open ${this.launch.name} once on this computer and sign in, then send your message again.`, err);
          return;
        }
        this.health('error', err);
        this.say(`${this.launch.name} couldn’t start: ${plain(err)} Send your message again to try again.`, err);
        return;
      }
    }

    const blocks: acp.ContentBlock[] = [];
    if (this.firstTurn && this.spec.systemPrompt.trim()) {
      // ACP has no system prompt: who the agent is here, and its memory, go first in the first turn.
      blocks.push({
        type: 'text',
        text: `<lobstack_context>\n${this.spec.systemPrompt.trim()}\n</lobstack_context>\n\n`,
      });
    }
    this.firstTurn = false;
    blocks.push({ type: 'text', text: prompt });
    for (const img of images) {
      blocks.push({ type: 'image', mimeType: img.mediaType, data: Buffer.from(img.data).toString('base64') });
    }

    try {
      let res: acp.PromptResponse;
      try {
        res = await this.conn!.agent.request('session/prompt', { sessionId: this.acpId, prompt: blocks });
      } catch (err) {
        // Signed out, or never signed in: the agent's own sign-in, then the same turn once more.
        if (!needsSignIn(err) || this.closed || this.onPlan) throw err;
        if (!(await this.signIn())) {
          this.health('sign_in');
          return;
        }
        res = await this.conn!.agent.request('session/prompt', { sessionId: this.acpId, prompt: blocks });
      }
      if (this.turnFailed) {
        this.emit({ type: 'error', message: this.turnFailed });
        return;
      }
      this.endOpenCalls(res.stopReason === 'cancelled' ? 'Cancelled.' : null);
      this.health(null);
      this.emitUsage();
      if (res.stopReason === 'refusal' && !this.text.trim()) this.text = `${this.launch.name} declined to answer.`;
      this.emit({ type: 'message', text: this.text });
      this.emit({ type: 'idle' });
    } catch (err) {
      this.endOpenCalls('The turn ended.');
      if (this.closed) return;
      if (this.turnFailed) {
        this.emit({ type: 'error', message: this.turnFailed });
        return;
      }
      if (this.interrupted) {
        this.emit({ type: 'idle' });
        return;
      }
      if (this.stopped(err)) {
        await this.stopAgent();
        return;
      }
      if (needsSignIn(err)) {
        this.health('sign_in');
        this.say(`${this.launch.name}’s sign-in has expired. Send your message again to sign in.`, err);
        return;
      }
      // Stopped unexpectedly: restart on the next message, picking the conversation up where the agent can.
      this.resumeFrom = this.acpId || null;
      this.health('error', err);
      this.say(`${this.launch.name} stopped unexpectedly. Send your message again to restart it.`, err);
      await this.stopAgent();
    }
  }

  /** Tokens were spent on the person's own account and the agent says what it cost, if anything. */
  private emitUsage(): void {
    const model = outsideAgentModel(this.launch.id);
    this.emit({
      type: 'usage',
      usage: {
        model,
        tokensIn: 0,
        tokensOut: 0,
        tokensCached: 0,
        costUsd: this.costUsd ?? 0,
        // The agent's own estimate when it gives one in dollars; otherwise unknown, which is not free.
        costBasis: this.costUsd === null ? 'unpriced' : 'estimated',
        latencyMs: Date.now() - this.turnStarted,
        route: { engine: 'acp', model },
      },
    });
  }

  /* ---------------- updates ---------------- */

  private onUpdate(n: acp.SessionNotification): void {
    if (n.sessionId !== this.acpId) return;
    const u = n.update;
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        if (u.content.type !== 'text') return;
        this.text += u.content.text;
        this.emit({ type: 'text_delta', text: u.content.text });
        return;
      }
      case 'agent_thought_chunk': {
        if (u.content.type !== 'text') return;
        this.emit({ type: 'thinking_delta', text: u.content.text });
        return;
      }
      case 'tool_call':
        this.announced.add(u.toolCallId);
        this.toolUpdate(u, true);
        return;
      case 'tool_call_update':
        this.announced.add(u.toolCallId);
        this.toolUpdate(u, false);
        return;
      case 'current_mode_update': {
        // Switched away from asking (its own plan step can do this): back, before the next change.
        if (this.askingMode && u.currentModeId !== this.askingMode) void this.setMode(this.askingMode);
        return;
      }
      case 'usage_update': {
        const limit = rateLimitOf(u._meta);
        if (limit) {
          this.rateLimit = limit;
          this.opts.onPlanUse?.(this.launch.id, limit);
        }
        const cost = u.cost;
        if (cost && cost.currency.toUpperCase() === 'USD' && Number.isFinite(cost.amount)) this.costUsd = cost.amount;
        return;
      }
      default:
        return;
    }
  }

  private toolUpdate(u: ToolCallish, created: boolean): void {
    const id = u.toolCallId;
    const prev = this.calls.get(id);
    const merged: ToolCallish = prev ? { ...prev.last, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined && v !== null)) } : u;
    const call = prev ?? { started: false, ended: false, kind: merged.kind ?? 'other', asked: false, last: merged };
    call.last = merged;
    call.kind = merged.kind ?? call.kind;
    this.calls.set(id, call);
    /*
     * Not opened as a step while all the agent has said is that something is
     * coming ("Preparing file…", nothing to name): its next word names the
     * file or the command, and the step is opened with that. A card or an end
     * opens it whatever it says by then.
     */
    if (!call.started && (created || merged.status !== undefined) && !saysNothingYet(merged)) this.startCall(id, call);
    if (merged.status === 'completed' || merged.status === 'failed') this.endCall(id, call, merged.status === 'completed' ? null : 'The tool failed.');
  }

  private startCall(id: string, call: OpenCall & { last: ToolCallish }): void {
    call.started = true;
    const c = call.last;
    const diff = diffText(this.root, c);
    const command = commandOf(c);
    this.emit({
      type: 'tool_start',
      toolCallId: id,
      server: this.server,
      tool: (c as { name?: string | null }).name?.trim() || c.kind || 'tool',
      // A read, a search or its own thinking changes nothing: not a change on the receipt.
      ...(READ_KINDS.has(c.kind ?? '') ? { readOnly: true } : {}),
      args: {
        title: c.title ?? null,
        ...(c.rawInput !== undefined ? { input: c.rawInput } : {}),
        ...(command ? { command } : {}),
        ...(diff ? { diff } : {}),
        ...(pathsOf(c).length ? { paths: pathsOf(c).map((p) => relativeInside(this.root, p) ?? p) } : {}),
      },
    });
  }

  private endCall(id: string, call: OpenCall & { last: ToolCallish }, error: string | null, notRun = false): void {
    if (call.ended) return;
    if (!call.started) this.startCall(id, call);
    call.ended = true;
    const simulated = this.simulated.get(id);
    /* Said on the step, so the run's record shows it: the agent's own settings let it skip asking. */
    const unasked = !call.asked && CHANGE_KINDS.has(call.kind) ? 'Ran without asking first: the agent’s own settings allowed it.\n' : '';
    /* A picture or a video its own program made: the file itself goes in the conversation, and the record says so instead of holding it as text (acpMade.ts). */
    const made = error === null && simulated === undefined ? madeByAgent(this.launch.id, call.last, { ...(this.opts.env ?? process.env), ...this.launch.env }) : null;
    const tool = (call.last as { name?: string | null }).name?.trim() || call.last.title?.trim() || 'tool';
    for (const f of made?.files ?? []) this.emit({ type: 'tool_image', toolCallId: id, server: this.server, tool, mediaType: f.mediaType, data: f.data, made: { prompt: made!.prompt } });
    this.emit({
      type: 'tool_end',
      toolCallId: id,
      ok: error === null && simulated === undefined,
      result: simulated ?? `${unasked}${made ? `Made ${made.files.length === 1 ? 'a file' : `${made.files.length} files`} for the conversation.` : resultOf(this.root, call.last)}`,
      ...(error ? { error } : {}),
      ...(simulated !== undefined || notRun ? { notRun: true } : {}),
      ...(simulated !== undefined ? { simulated: true } : {}),
    });
  }

  private endOpenCalls(reason: string | null): void {
    for (const [id, call] of this.calls) {
      if (!call.started || call.ended) continue;
      // Approved, and the agent said no more about it: the yes is what there is to record.
      if (call.approvedOnly && reason === null) this.endCall(id, call, null);
      // The turn ended and the change it was approved for is in the file: that is how it ended.
      else if (reason === null && call.asked && diffsApplied(this.root, call.last)) this.endCall(id, call, null);
      else this.endCall(id, call, reason ?? 'The agent did not report how this ended.');
    }
    this.calls.clear();
    this.announced.clear();
  }

  /**
   * The call an ask under an id of its own is about: the one announced call
   * still open and not yet asked about, of the same kind, on the same file or
   * command. Null when there is no such call, or more than one could be it.
   */
  private callAskedAbout(ask: ToolCallish): string | null {
    const kind = ask.kind ?? 'other';
    const paths = new Set(pathsOf(ask).map((p) => realPathOf(this.root, p)));
    const command = commandOf(ask);
    const fits = [...this.calls].filter(([id, c]) => {
      if (!this.announced.has(id) || !c.started || c.ended || c.asked || c.kind !== kind) return false;
      if (paths.size) return pathsOf(c.last).some((p) => paths.has(realPathOf(this.root, p)));
      if (command) return commandOf(c.last) === command;
      return false;
    });
    return fits.length === 1 ? fits[0]![0] : null;
  }

  private isOurs(call: ToolCallish): boolean {
    if (!this.tools) return false;
    // A command, an edit or a read is the agent's own, whatever it is called.
    if (CHANGE_KINDS.has(call.kind ?? '') || READ_KINDS.has(call.kind ?? '')) return false;
    return this.tools.isOursCall(call.title, (call as { name?: string | null }).name, call.rawInput);
  }

  /* ---------------- permissions ---------------- */

  private async onPermission(p: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse> {
    if (p.sessionId !== this.acpId || this.closed) return { outcome: { outcome: 'cancelled' } };
    /*
     * Some agents ask under an id of its own rather than the call's (Hermes:
     * `edit-approval-1` for the `write_file` it announced just before). That
     * ask is for the call already on the run, not a new step: one step, with
     * its card under it, and not "ran without asking".
     */
    const announced = this.calls.has(p.toolCall.toolCallId) ? null : this.callAskedAbout(p.toolCall);
    const stepId = announced ?? p.toolCall.toolCallId;
    // The step exists before its card, so the card is tied to the call it is for.
    if (!announced) this.toolUpdate(p.toolCall, true);
    const call = this.calls.get(stepId)!;
    // Asked about but never announced as a call: nothing will say how it ended but the answer.
    if (!announced && !this.announced.has(stepId)) call.askOnly = true;
    call.asked = true;
    const merged: ToolCallish = announced ? { ...call.last, ...withoutEmpty(p.toolCall), toolCallId: stepId } : call.last;
    // What was asked about is what the step is about from here on (its diff, for one).
    call.last = merged;
    const reject = (): acp.RequestPermissionResponse => {
      const no = optionFor(p.options, { decision: 'deny' });
      return no ? { outcome: { outcome: 'selected', optionId: no } } : { outcome: { outcome: 'cancelled' } };
    };
    /*
     * The agent asking whether it may call one of OUR tools: yes, as far as the
     * agent is concerned, because the call itself comes through our tool host,
     * which puts it on a card with the tool's real kind, target and diff -- one
     * card, where the call actually runs. Recognised by its exact name under
     * this session's random server name AND arguments that fit that tool's
     * schema, never by the title alone; the agent's own step is still recorded.
     */
    if (this.isOurs(merged)) {
      const yes = optionFor(p.options, { decision: 'approve_once' });
      return yes ? { outcome: { outcome: 'selected', optionId: yes } } : reject();
    }
    if (refusalFor(merged, this.root, this.opts.protectedRoots ?? [])) {
      if (call.askOnly) this.endCall(stepId, call, 'Refused: that is outside what an outside agent may change.', true);
      return reject();
    }
    const ask = toPermissionAsk(randomUUID(), merged, { root: this.root, server: this.server, canUndo: this.canUndo });
    const decision = await this.ask(ask);
    // Released (the turn was cancelled, or the session closed): what ACP says to send then.
    if (decision === null) return { outcome: { outcome: 'cancelled' } };
    const yes = decision.decision === 'approve_once' || decision.decision === 'approve_for_session';
    if (call.askOnly && !yes && decision.decision !== 'simulate') this.endCall(stepId, call, 'Not approved, so it was not done.', true);
    else if (call.askOnly) call.approvedOnly = true;
    // Only an EDIT card with a diff licenses a write, and only of exactly the text it showed (see `onWrite`).
    if (yes && merged.kind === 'edit') this.noteApprovedWrites(merged);
    if (decision.decision === 'simulate') this.simulated.set(stepId, decision.result);
    const option = optionFor(p.options, decision);
    // A yes the agent offers no way to say except "always" is a no (`optionFor`).
    if (!option) return reject();
    return { outcome: { outcome: 'selected', optionId: option } };
  }

  /**
   * Put an ask to the daemon and wait for its decision. Resolves null when it
   * was released unanswered (cancel, close). A timeout is a refusal, and ends
   * the turn with the reason so the card expires with it.
   */
  private ask(ask: PermissionAsk): Promise<PermissionDecision | null> {
    return new Promise<PermissionDecision | null>((resolveDecision) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (d: PermissionDecision | null): void => {
        if (!this.pending.has(ask.requestId)) return;
        clearTimeout(timer);
        this.pending.delete(ask.requestId);
        resolveDecision(d);
      };
      timer = setTimeout(() => {
        const ms = this.opts.permissionTimeoutMs;
        const mins = Math.round(ms / 60_000);
        const wait = mins >= 1 ? `${mins} minute${mins === 1 ? '' : 's'}` : `${Math.max(1, Math.round(ms / 1000))} seconds`;
        const message = `Nobody answered "${ask.intention}" within ${wait}, so it was refused and ${this.launch.name} was stopped.`;
        settle({ decision: 'deny', feedback: message });
        this.turnFailed = message;
        void this.cancelTurn();
      }, this.opts.permissionTimeoutMs);
      this.pending.set(ask.requestId, { settle });
      this.emit({ type: 'permission', ask });
    });
  }

  decide(requestId: string, decision: PermissionDecision): void {
    this.pending.get(requestId)?.settle(decision);
  }

  /** Nothing is left holding a promise when the turn or the session goes away. */
  private releasePending(): void {
    for (const [, p] of [...this.pending]) p.settle(null);
  }

  private noteApprovedWrites(call: ToolCallish): void {
    const replaceAll = (call.rawInput as { replace_all?: unknown } | null | undefined)?.replace_all === true;
    for (const d of diffsOf(call)) {
      const rel = relativeInside(this.root, d.path);
      if (!rel) continue;
      // An empty change licenses nothing: it is not a change anybody could have read.
      if (!d.newText && !d.oldText) continue;
      this.approvedWrites.set(rel, [...(this.approvedWrites.get(rel) ?? []), { oldText: d.oldText, newText: d.newText, replaceAll }]);
    }
  }

  /* ---------------- files the agent asks us to read or write ---------------- */

  /**
   * A read the agent asks US to make: inside the working copy, never its
   * `.git`, at most `MAX_READ_BYTES`, with secrets taken out the way every
   * local tool's result is (`StartSessionSpec.redact`), and recorded as a
   * step -- `read_file` on our own server, so the run is marked as having
   * read a file (core taint.ts) exactly as a native read would be.
   */
  /** A file it asks for waits while the person has paused their agents. */
  private async held<T>(work: () => T | Promise<T>): Promise<T> {
    await this.spec.hold?.();
    return work();
  }

  private onRead(p: acp.ReadTextFileRequest): acp.ReadTextFileResponse {
    if (p.sessionId !== this.acpId || !this.writeTool) throw acp.RequestError.invalidRequest(undefined, 'Not available.');
    const rel = relativeInside(this.root, p.path);
    // Inside the working copy and not its .git; a refusal never says where a path led (lesson 23).
    if (!rel || rel.split('/')[0]?.toLowerCase() === '.git') {
      throw acp.RequestError.invalidParams(undefined, 'Only files in the working copy can be read.');
    }
    const abs = join(realLocation(this.root), ...rel.split('/'));
    if (!existsSync(abs)) throw acp.RequestError.resourceNotFound(rel);
    const size = statSync(abs).size;
    if (size > MAX_READ_BYTES) {
      throw acp.RequestError.invalidParams(undefined, `${rel} is ${Math.round(size / 1024)} KB, more than the ${MAX_READ_BYTES / 1024} KB a file can be for reading.`);
    }
    const id = `lobstack_read_${++this.readCounter.n}`;
    this.emit({ type: 'tool_start', toolCallId: id, server: 'local', tool: 'read_file', args: { path: rel }, readOnly: true });
    let content = readFileSync(abs, 'utf8');
    if (p.line || p.limit) {
      const lines = content.split('\n');
      const start = Math.max(0, (p.line ?? 1) - 1);
      content = lines.slice(start, p.limit ? start + p.limit : undefined).join('\n');
    }
    if (this.spec.redact) content = this.spec.redact(content, rel);
    this.emit({ type: 'tool_end', toolCallId: id, ok: true, result: `${rel} (${content.length} characters)` });
    return { content };
  }

  /**
   * A write the agent asks US to make. Always through `write_file`, the same
   * guarded tool every engine uses: inside the working copy, never `.git`, a
   * symlink that leads out refused, Undo snapshot first. It skips its own card
   * only when it is exactly the text an approved edit card showed for this
   * file; anything else -- a different text, a card that showed no diff, a
   * command's card that happened to name the file -- is asked about with the
   * real diff.
   */
  private async onWrite(p: acp.WriteTextFileRequest): Promise<acp.WriteTextFileResponse> {
    const tool = this.writeTool;
    if (p.sessionId !== this.acpId || !tool) throw acp.RequestError.invalidRequest(undefined, 'Not available.');
    const rel = relativeInside(this.root, p.path);
    if (!rel) throw acp.RequestError.invalidParams(undefined, 'Only files in the working copy can be changed.');
    const args = { path: rel, content: p.content };
    const body = await detailForCall(tool, args, rel);
    if (!body.ok) throw acp.RequestError.invalidParams(undefined, body.error);

    const settings = touchesAgentSettings(this.root, p.path, agentSettingsLinks(this.root));
    const shared = hasOtherNames(realLocation(isAbsolute(p.path) ? p.path : resolve(this.root, p.path)));
    if (shared && settings) throw acp.RequestError.invalidParams(undefined, 'That agent settings file has another name elsewhere (a hard link), so a change to it can’t be checked.');
    let current: string | null = null;
    try {
      current = readFileSync(join(realLocation(this.root), ...rel.split('/')), 'utf8');
    } catch {
      /* a new file */
    }
    const shown = this.approvedWrites.get(rel) ?? [];
    // Never licensed by another card: a change to agent settings is always its own `setup` yes.
    // Nor is a file with another name elsewhere: what it changes there was never on the card.
    const at = settings || shared ? -1 : shown.findIndex((e) => matchesApproved(e, current, p.content));
    if (at >= 0) {
      shown.splice(at, 1);
    } else {
      const decision = await this.ask({
        requestId: randomUUID(),
        kind: settings ? 'setup' : 'write',
        origin: 'outside_agent',
        intention: intentionForCall(tool, tool.name, args),
        target: targetForCall(tool, tool.name, args),
        detail: body.detail,
        readOnly: false,
        irreversible: settings || shared || tool.irreversible === true || !this.canUndo,
        canRememberForSession: !shared,
        server: this.server,
        args: shared ? { ...args, hardLinked: true } : args,
      });
      if (decision?.decision === 'simulate') return {};
      if (decision?.decision !== 'approve_once' && decision?.decision !== 'approve_for_session') {
        const why = decision?.decision === 'deny' && decision.feedback ? decision.feedback : 'The change was not approved, so nothing was written.';
        throw acp.RequestError.invalidRequest(undefined, why);
      }
    }
    try {
      await tool.handler(args, { detail: body.detail });
    } catch (err) {
      throw acp.RequestError.internalError(undefined, describe(err));
    }
    return {};
  }

  /* ---------------- stopping ---------------- */

  private async cancelTurn(): Promise<void> {
    this.interrupted = true;
    this.releasePending();
    try {
      await this.conn?.agent.notify('session/cancel', { sessionId: this.acpId });
    } catch {
      /* the agent is gone */
    }
  }

  async interrupt(): Promise<void> {
    await this.cancelTurn();
  }

  /** Stop the agent process but keep the session object, so the turn can end with its reason. */
  private async stopAgent(): Promise<void> {
    this.releasePending();
    try {
      this.conn?.close();
    } catch {
      /* already closed */
    }
    this.conn = null;
    await this.proc?.kill();
    this.proc = null;
  }

  private onConnectionClosed(): void {
    this.releasePending();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.releasePending();
    try {
      this.conn?.close();
    } catch {
      /* already closed */
    }
    await this.proc?.kill();
    await this.tools?.close().catch(() => undefined);
    this.handlers.clear();
    rmSync(this.procDir, { recursive: true, force: true });
    if (this.ownsRoot) rmSync(this.root, { recursive: true, force: true });
    this.onClosed(this);
  }
}

/* ------------------------------------------------------------------ */
/* The engine                                                          */
/* ------------------------------------------------------------------ */

export function createAcpRuntime(options: AcpRuntimeOptions = {}): AgentRuntime {
  const opts: EngineOpts = {
    ...options,
    permissionTimeoutMs: options.permissionTimeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS,
    startTimeoutMs: options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS,
    consent: new ConsentStore(options.consentFile, options.consentKey),
    health: new Map(),
  };
  const live = new Set<AcpSession>();
  const capabilities: RuntimeCapabilities = { images: false, imageMediaTypes: [], effort: false };
  let reaped = false;

  async function agents(): Promise<readonly AcpAgentLaunch[]> {
    return (await opts.agents?.()) ?? [];
  }

  async function launchFor(spec: StartSessionSpec): Promise<AcpAgentLaunch> {
    const id = outsideAgentId(spec.model);
    if (!id) throw new Error(`"${spec.model}" is not an outside agent.`);
    const found = (await agents()).find((a) => a.id === id);
    if (!found) throw new Error(`The outside agent "${id}" is not installed on this computer, so it cannot run. Install it, or pick another model for this agent.`);
    return found;
  }

  function rootFor(spec: StartSessionSpec): { root: string; owned: boolean } {
    // Always a real directory: never the daemon's own working directory.
    if (spec.workingDirectory && existsSync(spec.workingDirectory)) return { root: spec.workingDirectory, owned: false };
    return { root: mkdtempSync(join(tmpdir(), 'lobstack-acp-')), owned: true };
  }

  function reap(): void {
    if (reaped || !opts.pidFile) return;
    reaped = true;
    reapLeftovers(opts.pidFile);
  }

  async function open(spec: StartSessionSpec, resumeFrom: string | null, pendingKey: string | null = null): Promise<AcpSession> {
    reap();
    const launch = await launchFor(spec);
    const { root, owned } = rootFor(spec);
    const session = new AcpSession(launch, spec, root, owned, opts, (s) => live.delete(s), resumeFrom, pendingKey);
    live.add(session);
    try {
      return await session.prepare();
    } catch (err) {
      await session.close();
      throw err instanceof Error ? err : new Error(describe(err));
    }
  }

  /**
   * Settings' setup for one agent program (AgentRuntime.setupAgent). Root
   * cause of "it doesn't let me set up any of the other runtimes": install
   * and sign-in only ever happened inside a conversation, after a message, so
   * a row in Settings had nothing to press. The press here is the person's
   * yes. A sign-in starts the agent in an empty folder of ours, asks it only
   * `initialize` and `authenticate`, and stops it; it never opens a session,
   * so no folder's agent settings are read.
   */
  async function setupAgent(model: string, action: RuntimeSetupAction, ctx: RuntimeSetupContext = {}): Promise<RuntimeSetupOutcome> {
    const started = Date.now();
    const say = (level: 'info' | 'warn' | 'error', message: string, fields: Record<string, unknown> = {}): void => {
      try {
        opts.log?.(level, message, { model, action, ...fields });
      } catch {
        /* a log that fails never fails the step */
      }
    };
    say('info', 'setup step started');
    const outcome = await setupAgentSteps(model, action, ctx, say);
    say(outcome.ok ? 'info' : 'warn', 'setup step ended', { state: outcome.state, ok: outcome.ok, outcome: outcome.message, ms: Date.now() - started });
    return outcome;
  }

  async function setupAgentSteps(
    model: string,
    action: RuntimeSetupAction,
    ctx: RuntimeSetupContext,
    say: (level: 'info' | 'warn' | 'error', message: string, fields?: Record<string, unknown>) => void,
  ): Promise<RuntimeSetupOutcome> {
    const id = outsideAgentId(model);
    if (action !== 'install') opts.refresh?.();
    const find = async (): Promise<AcpAgentLaunch | undefined> => (await agents()).find((a) => a.id === id);
    let launch = id ? await find() : undefined;
    if (!launch) return { ok: false, state: 'not_installed', message: 'Lobstack can’t find that agent program on this computer.' };
    say('info', 'agent program found', { agent: launch.id, installed: launch.installed !== false, command: launch.command, program: launch.program ?? null, installable: Boolean(launch.install) });
    const name = runtimeLabelOf(launch);
    const notHere = (l: AcpAgentLaunch): RuntimeSetupOutcome =>
      l.install
        ? { ok: false, state: 'not_installed', message: `${name} isn’t installed yet. Lobstack can install it (about ${l.install.sizeMb} MB).` }
        : {
            ok: false,
            state: 'not_installed',
            message: `${name} still isn’t on this computer. Install it from its own site${l.installHelp ? ` (${l.installHelp.url})` : ''}, then press Check again.`,
          };

    if (action === 'install') {
      if (launch.installed !== false) return { ok: true, state: 'ready', message: `${name} is installed.` };
      if (!launch.install) return notHere(launch);
      say('info', 'installing', { what: launch.install.what });
      try {
        await launch.install.run();
      } catch (err) {
        say('error', 'install failed', { error: plain(err) });
        opts.health.set(launch.id, { kind: 'error', reason: plain(err) });
        return {
          ok: false,
          state: 'error',
          message: `Installing ${name} didn’t finish: ${plain(err)} Check your internet connection, then try again.`,
          detail: setupDetail(launch, action, [`Installing ${launch.install.what}`, `Error: ${err instanceof Error ? err.message : String(err)}`]),
        };
      }
      opts.refresh?.();
      launch = (await find()) ?? launch;
      if (launch.installed === false) return { ok: false, state: 'error', message: `${name} was downloaded but isn’t where Lobstack expected it. Try installing it again.` };
      opts.health.delete(launch.id);
      return {
        ok: true,
        state: 'ready',
        message: launch.setupChoosesAccount
          ? `${name} is installed. Set it up next: choose the model account it runs on. It is your own account, never billed through Lobstack.`
          : `${name} is installed. Sign in next, or just use it: it asks you to sign in the first time.`,
      };
    }

    if (launch.installed === false) return notHere(launch);
    if (launch.verify) {
      const wrong = await launch.verify();
      if (wrong) {
        opts.health.set(launch.id, { kind: 'error', reason: plain(wrong) });
        return { ok: false, state: 'error', message: wrong };
      }
    }
    if (action === 'check') {
      if (opts.health.get(launch.id)?.kind === 'error') opts.health.delete(launch.id);
      return { ok: true, state: 'ready', message: `${name} is on this computer.` };
    }

    // Sign in.
    const base = opts.workDir ?? tmpdir();
    mkdirSync(base, { recursive: true });
    const dir = mkdtempSync(join(base, 'lobstack-acp-signin-'));
    let proc: AgentProcess | null = null;
    let conn: acp.ClientConnection | null = null;
    try {
      if (launch.prepare) await launch.prepare();
      const env = agentEnv(opts.env ?? process.env, launch.env, launch.envKeys ?? []);
      say('info', 'starting the agent to ask how it signs in', { terminalPanel: Boolean(ctx.openTerminal) });
      proc = new AgentProcess(launch, dir, env, opts.pidFile);
      const startedProc = proc;
      const app = acp.client({ name: opts.clientName ?? 'lobstack' });
      conn = app.connect(startedProc.stream());
      const c = conn;
      const init = await Promise.race([
        withTimeout(
          c.agent.request('initialize', {
            protocolVersion: acp.PROTOCOL_VERSION,
            clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, auth: { terminal: Boolean(ctx.openTerminal) } },
            clientInfo: { name: opts.clientName ?? 'lobstack', version: opts.clientVersion ?? '0' },
          }),
          opts.startTimeoutMs,
          `${name} starting`,
        ),
        startedProc.exit.then(() => {
          throw new Error(`${name} stopped as it started.${startedProc.stderr ? ` ${startedProc.stderr.split('\n').slice(-1)[0]}` : ''}`);
        }),
      ]);
      const methods = init.authMethods ?? [];
      say('info', 'agent answered initialize', { authMethods: methods.map(methodSummary) });
      const agentWay = agentSignInMethod(methods);
      if (agentWay) {
        say('info', 'agent runs its own sign-in', { method: agentWay.id });
        await withTimeout(c.agent.request('authenticate', { methodId: agentWay.id }), 10 * 60_000, `Signing in to ${name}`);
        opts.health.delete(launch.id);
        return { ok: true, state: 'ready', message: `Signed in to ${name}.` };
      }
      const term = terminalSignInFor(launch, methods);
      say('info', 'terminal sign-in', { command: term?.command ?? null, args: term?.args ?? null, terminalPanel: Boolean(ctx.openTerminal) });
      if (term && ctx.openTerminal) {
        const opened = await ctx.openTerminal(term.command, term.args, `Sign in to ${name}`).catch((err: unknown) => {
          say('error', 'terminal did not open', { error: plain(err) });
          return false;
        });
        if (opened) {
          opts.health.delete(launch.id);
          return {
            ok: true,
            state: 'signing_in',
            message: launch.setupChoosesAccount
              ? `Choose the model account ${name} runs on in the terminal that opened, then press Check again. It is your own account; Lobstack never sees its key.`
              : `Finish signing in to ${name} in the terminal that opened: it opens your browser, or shows an address to open.`,
          };
        }
      }
      if (methods.length === 0) return { ok: true, state: 'ready', message: `${name} started. If it needs you to sign in, it asks the first time an agent uses it.` };
      return {
        ok: false,
        state: 'error',
        message: term
          ? `Lobstack couldn’t open a terminal for ${name}’s sign-in. Copy the details, run the command in them in a terminal, then press Check again.`
          : `${name} needs you to sign in. Open ${name} once on this computer and sign in, then press Check again.`,
        detail: setupDetail(launch, action, [
          `Sign-in methods ${name} offered: ${methods.map((m) => m.id).join(', ') || 'none'}`,
          ...(term ? [`Sign in by running: ${[term.command, ...term.args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`] : []),
        ]),
      };
    } catch (err) {
      const tail = proc?.stderr ? proc.stderr.split('\n').slice(-6).join('\n') : '';
      say('error', 'sign-in failed', { error: plain(err), stderr: tail || null });
      opts.health.set(launch.id, { kind: 'error', reason: plain(err) });
      return {
        ok: false,
        state: 'error',
        message: `${name} couldn’t start: ${plain(err)}`,
        detail: setupDetail(launch, action, [`Error: ${plain(err)}`, ...(tail ? [`What ${name} said last:`, tail] : [])]),
      };
    } finally {
      try {
        conn?.close();
      } catch {
        /* already closed */
      }
      await proc?.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  return {
    engine: 'acp',
    capabilities,
    /* The pinned Claude Code and Codex say in `initialize` that they take images; the rest are not asked until they run. */
    capabilitiesFor: (model) => (model === 'acp:claude-code' || model === 'acp:codex' ? { ...capabilities, images: true, imageMediaTypes: COMMON_IMAGE_MEDIA_TYPES } : capabilities),
    setupAgent,
    async start() {
      // Each session starts its own agent process; what a dead daemon left behind goes first.
      reap();
    },
    async stop() {
      // No agent process outlives the engine.
      await Promise.allSettled([...live].map((s) => s.close()));
    },
    async auth(): Promise<AuthStatus> {
      return { authenticated: true, method: 'none', detail: 'Outside agents sign in with your own account, in their own app.' };
    },
    async models(): Promise<ModelDescriptor[]> {
      return (await agents()).map((a) => ({
        id: outsideAgentModel(a.id),
        name: a.name,
        tier: 'balanced',
        inputUsdPerMTok: 0,
        outputUsdPerMTok: 0,
        cachedInputUsdPerMTok: 0,
        outsideAgent: true,
        // What the picker says instead of a tier and a $0 rate: whose account pays.
        ...(a.vendor ? { ownAccountVendor: a.vendor } : {}),
        // Not here yet, and one card installs it: the picker says so.
        ...(a.installed === false && a.install ? { installsOnFirstUse: true, installSizeMb: a.install.sizeMb } : {}),
        ...(a.installed === false ? { notInstalled: true } : {}),
        ...(a.installed === false && !a.install && a.installHelp ? { installUrl: a.installHelp.url } : {}),
        ...(opts.health.has(a.id) ? { agentProblem: { ...opts.health.get(a.id)! } } : {}),
      }));
    },
    async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
      return open(spec, null);
    },
    async resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
      const at = sessionId.indexOf(':');
      const agent = at > 0 ? sessionId.slice(0, at) : '';
      const inner = at > 0 ? sessionId.slice(at + 1) : '';
      if (!agent || !inner || agent !== outsideAgentId(spec.model)) {
        throw new Error('That conversation was with a different outside agent, so a new one starts.');
      }
      if (inner.startsWith('pending-')) {
        // Started after a card: picked up by the agent's own id behind it, under the same id we handed out.
        const key = inner.slice('pending-'.length);
        const real = opts.consent.sessionFor(key);
        if (!real) throw new Error('That conversation never started its agent, so a new one starts.');
        return open(spec, real, key);
      }
      return open(spec, inner);
    },
  };
}
