/**
 * The outside agents Lobstack can run, and which of them are installed here.
 *
 * WHERE THE LIST COMES FROM
 *
 * The official ACP registry (github.com/agentclientprotocol/registry, the list
 * Zed and JetBrains install agents from), read at commit 761c5a4 on
 * 2026-11-22, plus Hermes Agent from its own documentation (it is not in the
 * registry). Every entry's launch command is the one its source gives, and the
 * source is on the entry. An agent whose command could not be confirmed from
 * an official source is left out, not guessed at -- and so is one whose
 * program name is common enough to belong to something else (`goose`, `bob`,
 * `nova`, `grok`, `kilo`, ...; safety review, 2026-11-22), until there is a
 * way to tell them apart that does not mean running a stranger's program.
 *
 * WHAT "INSTALLED" MEANS
 *
 * We never install an agent and never ask for or store anybody's credentials
 * for one. An agent appears in the model picker only when its own program is
 * on this computer's PATH -- which is also the best sign the person has signed
 * in to it. Finding it starts no process. The first time a person actually
 * picks it, its documented check (`--version`, or `hermes acp --version`) is
 * run once and must succeed, so a different program with the same name is
 * refused rather than talked to.
 *
 * Claude Code and Codex run through the registry's official adapters, which
 * are installed from a pinned lockfile into a folder of ours (acpAdapters.ts)
 * -- never a floating `npx`.
 *
 * OUR TOOLS
 *
 * The ACP spec requires every agent to accept stdio MCP servers in
 * `session/new`, which is how our tools reach it (acpTools.ts). `mcp: true`
 * marks an agent whose own documentation says so as well; for the others it is
 * the spec's promise, not checked here. An agent that ignores them still runs,
 * only without our tools.
 */

import { execFile } from 'node:child_process';
import { constants, existsSync, promises as fsp, realpathSync } from 'node:fs';
import { dirname, join, posix, win32 } from 'node:path';

import type { AcpAgentLaunch } from './acp.js';
import { ADAPTERS, adapterBehind, adapterInstalled, adapterPaths, adapterShare, ensureAdapter, type PinnedAdapter } from './acpAdapters.js';
import { HERMES_PIN, findPython, hasGuardElsewhere, hermesInstalled, hermesPaths, installHermes, writeAcpStdinGuard } from './hermesInstall.js';
import { inRoom } from './room.js';

const REGISTRY = 'https://github.com/agentclientprotocol/registry/blob/761c5a48b9862f6ff7e537a28154818c78033a36';
const reg = (id: string): string => `${REGISTRY}/${id}/agent.json`;

export interface OutsideAgentEntry {
  /** Our id: the model id is `acp:<id>`. */
  id: string;
  /** The terminal sign-ins it offers, as argument lists after its own program (AcpAgentLaunch.terminalSignIn). Only these are ever run. */
  terminalSignIn?: readonly (readonly string[])[];
  /** The agent's name; the picker adds "(your login)". */
  name: string;
  /**
   * Whose account it runs on, for the picker's "Runs on your own <vendor>
   * account". Only where one company makes the agent and its sign-in; left
   * out for agents that take any provider (Hermes, OpenCode), which say "Runs
   * on your own account".
   */
  vendor?: string;
  homepage: string;
  /** Where the launch command below was confirmed. */
  source: string;
  /** Any one of these on PATH means it is installed; the first found is the one run. */
  detect: readonly string[];
  /**
   * How it starts in ACP mode. `bin`: the program found by `detect`, with these
   * arguments (or `variants[bin].args`). `adapter`: an official adapter,
   * installed from its pinned lock (acpAdapters.ts) and run with our Node.
   */
  launch: { kind: 'bin'; args: readonly string[] } | { kind: 'adapter'; adapter: keyof typeof ADAPTERS; args: readonly string[] };
  /** A found program whose start or check differs from the entry's. */
  variants?: Readonly<Record<string, { args: readonly string[]; check?: readonly string[] }>>;
  /** The documented command that must succeed before the first start. Default: `--version`. */
  check?: readonly string[];
  /**
   * What that command's output must match, so a program that merely exits 0
   * is not taken for the agent. Default: a version number.
   */
  identity?: RegExp;
  /** How it signs in. Always the person's own account or key, set up in the agent itself. */
  auth: string;
  /**
   * The agent's own sign-in variables, let into its environment when the
   * person has set them; every other secret-looking variable is kept out
   * (acp.ts `agentEnv`). The vendors' usual names, not verified per release.
   */
  envKeys?: readonly string[];
  /** Its own documentation says it takes the client's MCP servers (see the header). */
  mcp?: boolean;
  /**
   * Listed in the picker even when it is not on this computer (easy setup):
   * it sets itself up on first use, installed by us (`pinned`, or an adapter)
   * or with one message saying where to get it.
   */
  popular?: boolean;
  /** When it is not on PATH, the pinned npm package Lobstack installs for it instead (acpAdapters.ts). */
  pinned?: keyof typeof ADAPTERS;
  /** Run that pinned one even when the person has their own: theirs may be one Lobstack can't talk to. */
  ownCopy?: true;
  /** AcpAgentLaunch.savedLogin. */
  savedLogin?: string;
  /**
   * On Windows it runs its commands in Git Bash and finds it through `git` on
   * PATH, which a desktop app's PATH may not have (server git.ts). This is its
   * own variable for where that is, set to the one Git for Windows installed
   * when the person hasn't set it.
   */
  gitBash?: string;
  /**
   * Its own modes that ask before every change, best first (AcpAgentLaunch.askingModes).
   * Read from each adapter's own source at the pinned version.
   */
  askingModes?: readonly string[];
  /** The variable it reads its working folder from (AcpAgentLaunch.workDirEnv). */
  workDirEnv?: string;
  /** A Python program Lobstack installs itself when it is not on this computer (hermesInstall.ts). */
  python?: boolean;
}

const OWN = 'Uses your own sign-in or API key, set up in the agent itself. Lobstack never sees it.';

/** What a launch carries so the agent asks before every change, and works in the working copy. */
function askingOf(entry: OutsideAgentEntry): Pick<AcpAgentLaunch, 'askingModes' | 'workDirEnv' | 'savedLogin' | 'setupChoosesAccount'> {
  return {
    ...(entry.askingModes ? { askingModes: entry.askingModes } : {}),
    ...(entry.workDirEnv ? { workDirEnv: entry.workDirEnv } : {}),
    ...(entry.savedLogin ? { savedLogin: entry.savedLogin } : {}),
    // A Python agent that takes any provider (Hermes): its setup is choosing the person's own model account.
    ...(entry.python ? { setupChoosesAccount: true } : {}),
  };
}

/** Every outside agent, in the order the picker lists the installed ones. */
export const OUTSIDE_AGENTS: readonly OutsideAgentEntry[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    vendor: 'Anthropic',
    homepage: 'https://github.com/agentclientprotocol/claude-agent-acp',
    source: reg('claude-acp'),
    detect: ['claude'],
    launch: { kind: 'adapter', adapter: 'claude-code', args: [] },
    popular: true,
    /*
     * The adapter's own terminal sign-ins, run against its own program
     * (claude-agent-acp 0.109.1, dist/auth-methods.js): Claude subscription,
     * Anthropic Console, and `claude /login` on a remote machine.
     */
    terminalSignIn: [
      ['--cli', 'auth', 'login', '--claudeai'],
      ['--cli', 'auth', 'login', '--console'],
      ['--cli'],
    ],
    auth: 'Your Claude login (run `claude` once and sign in), or ANTHROPIC_API_KEY in your environment.',
    // CLAUDE_CODE_GIT_BASH_PATH: where Git Bash is on Windows. Not a secret, and without it Claude Code can't run a command there.
    envKeys: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_GIT_BASH_PATH'],
    gitBash: 'CLAUDE_CODE_GIT_BASH_PATH',
    /*
     * claude-agent-acp 0.109.1 starts a session in "auto" (Claude decides
     * what to ask) unless the person's settings name another; "default" is
     * its "Always ask before making changes" (dist/session-mode.js).
     */
    askingModes: ['default'],
  },
  {
    id: 'codex',
    name: 'Codex',
    vendor: 'OpenAI',
    homepage: 'https://github.com/agentclientprotocol/codex-acp',
    source: reg('codex-acp'),
    detect: ['codex'],
    launch: { kind: 'adapter', adapter: 'codex', args: [] },
    popular: true,
    auth: 'Your ChatGPT login (run `codex` once and sign in), or OPENAI_API_KEY in your environment.',
    /*
     * CODEX_HOME: where the person keeps Codex's own settings and sign-in. Not a
     * secret, and without it Codex on Windows reads the profile folder Windows
     * names, not the one the environment does (found on the Windows runner).
     */
    envKeys: ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_HOME'],
    /*
     * codex-acp 2.9.0 starts in "agent" (auto review: edits and commands in
     * the workspace without asking). "read-only" is its mode that asks before
     * every edit and every command that writes (src/AgentMode.ts).
     */
    askingModes: ['read-only'],
  },
  {
    id: 'hermes',
    name: 'Hermes Agent',
    homepage: 'https://hermes-agent.nousresearch.com',
    // Not in the registry; its own docs give `hermes acp` (or the `hermes-acp` launcher) and `hermes acp --version` as the check.
    source: 'https://hermes-agent.nousresearch.com/docs/user-guide/features/acp',
    detect: ['hermes-acp', 'hermes'],
    launch: { kind: 'bin', args: ['acp'] },
    // `hermes` is also the name of another program (a JavaScript engine): the documented check tells them apart.
    variants: { 'hermes-acp': { args: [], check: ['--version'] }, hermes: { args: ['acp'], check: ['acp', '--version'] } },
    auth: 'The provider you set up with `hermes model`. Needs the ACP extra installed (see its docs).',
    // HERMES_HOME: where the person keeps Hermes's own settings and model account (hermes_constants.py). Not a secret.
    envKeys: ['HERMES_HOME'],
    mcp: true,
    popular: true,
    /* hermes-agent 0.19.0 (acp_adapter/server.py): "default" asks before edits; "accept_edits" and "dont_ask" don't. */
    askingModes: ['default'],
    /*
     * Hermes tells its model, and resolves relative paths against, the folder
     * it was started in unless TERMINAL_CWD names another (agent/runtime_cwd.py);
     * started in our neutral folder, it would write there instead of the working copy.
     */
    workDirEnv: 'TERMINAL_CWD',
    // Installed into our folder with the person's Python when it isn't here (hermesInstall.ts).
    python: true,
    /* Its own terminal setup, `hermes acp --setup`: the model account it runs on (acp_adapter/auth.py). */
    terminalSignIn: [['--setup']],
  },
  { id: 'gemini', name: 'Gemini', vendor: 'Google', homepage: 'https://geminicli.com', source: reg('gemini'), detect: ['gemini'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN, envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], popular: true, pinned: 'gemini' },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    vendor: 'GitHub',
    homepage: 'https://github.com/features/copilot/cli/',
    source: reg('github-copilot-cli'),
    detect: ['copilot'],
    launch: { kind: 'bin', args: ['--acp'] },
    auth: OWN,
    envKeys: ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'],
    popular: true,
    pinned: 'copilot',
    /* Newer ones speak a protocol no published SDK of GitHub's does yet (acpAdapters.ts). */
    ownCopy: true,
  },
  {
    /*
     * xAI's own program. docs.grok.com/build/cli/headless-scripting#acp gives
     * `grok agent stdio` for other apps, on the login `grok login` saved.
     */
    id: 'grok-build',
    name: 'Grok Build',
    vendor: 'SpaceXSI',
    homepage: 'https://docs.grok.com/build/overview',
    source: reg('grok-build'),
    detect: [],
    launch: { kind: 'bin', args: ['--no-auto-update', '--permission-mode', 'default', 'agent', 'stdio'] },
    auth: 'Your Grok login: SuperGrok or X Premium+.',
    // Where the person keeps Grok's own settings and login. Not a secret. XAI_API_KEY stays out: with it, a plan would be billed by use.
    envKeys: ['GROK_HOME'],
    popular: true,
    pinned: 'grok',
    // `grok` is also the name of other people's programs, so it isn't looked for: only xAI's own, from its pinned package.
    ownCopy: true,
    savedLogin: 'cached_token',
  },
  { id: 'opencode', name: 'OpenCode', homepage: 'https://opencode.ai', source: reg('opencode'), detect: ['opencode'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN, popular: true },
  { id: 'cursor', name: 'Cursor', vendor: 'Cursor', homepage: 'https://cursor.com/docs/cli/acp', source: reg('cursor'), detect: ['cursor-agent'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN, envKeys: ['CURSOR_API_KEY'], popular: true },
  {
    id: 'qwen-code',
    name: 'Qwen Code',
    homepage: 'https://qwenlm.github.io/qwen-code-docs/en/users/overview',
    source: reg('qwen-code'),
    detect: ['qwen'],
    launch: { kind: 'bin', args: ['--acp', '--experimental-skills'] },
    auth: OWN,
    envKeys: ['DASHSCOPE_API_KEY'],
  },
  { id: 'kiro', name: 'Kiro', homepage: 'https://kiro.dev/docs/cli/acp/', source: reg('kiro'), detect: ['kiro-cli'], launch: { kind: 'bin', args: ['acp', '--agent-engine=v3'] }, auth: OWN },
  { id: 'junie', name: 'Junie', vendor: 'JetBrains', homepage: 'https://junie.jetbrains.com', source: reg('junie'), detect: ['junie'], launch: { kind: 'bin', args: ['--acp=true'] }, auth: OWN },
  { id: 'auggie', name: 'Auggie', homepage: 'https://www.augmentcode.com/', source: reg('auggie'), detect: ['auggie'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN, envKeys: ['AUGMENT_SESSION_AUTH'] },
  {
    id: 'amp',
    name: 'Amp',
    homepage: 'https://github.com/tao12345666333/amp-acp',
    // The registry's Amp entry is a community adapter binary, `amp-acp`, run with no arguments.
    source: reg('amp-acp'),
    detect: ['amp-acp'],
    launch: { kind: 'bin', args: [] },
    auth: 'Your Amp login, through the `amp-acp` adapter.',
  },
  { id: 'mistral-vibe', name: 'Mistral Vibe', vendor: 'Mistral', homepage: 'https://mistral.ai/products/vibe', source: reg('mistral-vibe'), detect: ['vibe-acp'], launch: { kind: 'bin', args: [] }, auth: OWN, envKeys: ['MISTRAL_API_KEY'] },
  { id: 'cline', name: 'Cline', homepage: 'https://cline.bot/cli', source: reg('cline'), detect: ['cline'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  { id: 'qoder', name: 'Qoder', homepage: 'https://qoder.com', source: reg('qoder'), detect: ['qodercli'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  /*
   * Kimi Code and the older Kimi CLI both start as `kimi acp`, so they are one
   * entry. Installed by us when it isn't here: it is how a Kimi plan logs in
   * (planPrograms.ts KimiProgram).
   */
  {
    id: 'kimi',
    name: 'Kimi Code',
    vendor: 'Moonshot AI',
    homepage: 'https://moonshotai.github.io/kimi-code/',
    source: reg('kimi-code'),
    detect: ['kimi'],
    launch: { kind: 'bin', args: ['acp'] },
    auth: OWN,
    envKeys: ['MOONSHOT_API_KEY', 'KIMI_CODE_HOME', 'KIMI_SHELL_PATH'],
    popular: true,
    pinned: 'kimi',
    askingModes: ['default'],
    gitBash: 'KIMI_SHELL_PATH',
  },
  { id: 'devin', name: 'Devin', homepage: 'https://docs.devin.ai/cli', source: reg('devin'), detect: ['devin'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'codebuddy-code', name: 'CodeBuddy Code', homepage: 'https://www.codebuddy.cn/cli/', source: reg('codebuddy-code'), detect: ['codebuddy'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  { id: 'autohand', name: 'Autohand Code', homepage: 'https://github.com/autohandai/code-cli/blob/main/docs/guides/ACP.md', source: reg('autohand'), detect: ['autohand'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  { id: 'stakpak', name: 'Stakpak', homepage: 'https://stakpak.dev', source: reg('stakpak'), detect: ['stakpak'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'crow-cli', name: 'crow-cli', homepage: 'https://crow-ai.dev', source: reg('crow-cli'), detect: ['crow-cli'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'harn', name: 'Harn', homepage: 'https://harnlang.com', source: reg('harn'), detect: ['harn'], launch: { kind: 'bin', args: ['serve', 'acp'] }, auth: OWN },
  { id: 'kimchi', name: 'Kimchi', homepage: 'https://kimchi.dev', source: reg('kimchi'), detect: ['kimchi'], launch: { kind: 'bin', args: ['--mode', 'acp'] }, auth: OWN },
  { id: 'corust-agent', name: 'Corust Agent', homepage: 'https://corust.ai/', source: reg('corust-agent'), detect: ['corust-agent-acp'], launch: { kind: 'bin', args: [] }, auth: OWN },
  { id: 'dimcode', name: 'DimCode', homepage: 'https://dimagent.cn/', source: reg('dimcode'), detect: ['dimcode'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'glm-agent', name: 'GLM Agent', homepage: 'https://github.com/stefandevo/glm-acp-agent', source: reg('glm-acp-agent'), detect: ['glm-acp-agent'], launch: { kind: 'bin', args: [] }, auth: OWN },
  { id: 'pi', name: 'pi', homepage: 'https://github.com/svkozak/pi-acp', source: reg('pi-acp'), detect: ['pi-acp'], launch: { kind: 'bin', args: [] }, auth: OWN },
  { id: 'sigit', name: 'siGit Code', homepage: 'https://github.com/getsigit/sigit', source: reg('sigit'), detect: ['sigit'], launch: { kind: 'bin', args: [] }, auth: OWN },
];

/**
 * Registry agents left out because their program's name is common enough to
 * be something else on a person's computer. Kept here so the list says why.
 */
export const LEFT_OUT_AMBIGUOUS: readonly string[] = ['goose', 'droid (Factory)', 'cortex (Cortex Code)', 'bob (IBM Bob)', 'nova', 'muse (Muse Code)', 'code-acp (MiniMax Code)', 'dirac', 'kilo'];

/* ------------------------------------------------------------------ */
/* Finding programs                                                    */
/* ------------------------------------------------------------------ */

/** The path module for `platform`, so the Windows rules can be tested on any computer. */
function pathFor(platform: NodeJS.Platform): typeof win32 {
  return platform === 'win32' ? win32 : posix;
}

/** The PATH in `env`, whatever its spelling (Windows keeps it as `Path`). */
export function pathValue(env: NodeJS.ProcessEnv): string {
  if (env.PATH !== undefined) return env.PATH;
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
  return key ? (env[key] ?? '') : '';
}

/**
 * `env` with PATH set to `value` under one key only. A copy of the Windows
 * environment spells it `Path`; adding a `PATH` beside it leaves two, and
 * which one a child sees depends on the order Node sorts them in.
 */
export function withPath(env: NodeJS.ProcessEnv, value: string): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (k.toUpperCase() !== 'PATH') out[k] = v;
  out.PATH = value;
  return out;
}

/**
 * Where agent programs install themselves, for a daemon whose PATH doesn't
 * have them (root cause of "Not installed" for a program that is installed).
 *
 * The app is started from the desktop, not from a terminal, so its PATH is
 * the one the desktop had when it started: on Windows a winget, npm, scoop or
 * native install afterwards adds its folder to the registry and the running
 * app never sees it (the same thing Git did, server git.ts); on a Mac an app
 * gets only /usr/bin:/bin:/usr/sbin:/sbin, without Homebrew or npm's folder at
 * all. These are each installer's own folders. Only folders, never a program
 * is run to find them.
 */
export function knownBinDirs(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string[] {
  const out: string[] = [];
  const add = (...parts: (string | undefined)[]): void => {
    if (parts.every((p) => typeof p === 'string' && p !== '')) out.push(pathFor(platform).join(...(parts as string[])));
  };
  if (platform === 'win32') {
    const home = env.USERPROFILE;
    // npm's global folder (Gemini, Codex, OpenCode, Qwen, Copilot from npm), and a custom prefix.
    add(env.APPDATA, 'npm');
    if (env.npm_config_prefix) add(env.npm_config_prefix);
    // winget's links (GitHub Copilot, OpenCode, ...).
    add(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links');
    // Claude Code's native installer, Hermes (uv/pipx), and other `~/.local/bin` installers.
    add(home, '.local', 'bin');
    // Cursor's installer.
    add(env.LOCALAPPDATA, 'cursor-agent');
    // Hermes Agent's native Windows installer (scripts/install.ps1: `hermes`, `hermes-acp` under %LOCALAPPDATA%\hermes\bin).
    add(env.HERMES_HOME, 'bin');
    add(env.LOCALAPPDATA, 'hermes', 'bin');
    // scoop, bun, cargo, OpenCode's own installer.
    add(env.SCOOP);
    add(env.SCOOP, 'shims');
    add(home, 'scoop', 'shims');
    add(home, '.bun', 'bin');
    add(home, '.cargo', 'bin');
    add(home, '.opencode', 'bin');
    // pnpm's global folder.
    add(env.PNPM_HOME);
    add(env.LOCALAPPDATA, 'pnpm');
  } else {
    const home = env.HOME;
    if (platform === 'darwin') {
      add('/opt/homebrew/bin');
    }
    add('/usr/local/bin');
    add(home, '.local', 'bin');
    add(home, '.npm-global', 'bin');
    if (env.npm_config_prefix) add(env.npm_config_prefix, 'bin');
    add(home, '.bun', 'bin');
    add(home, '.cargo', 'bin');
    add(home, '.opencode', 'bin');
    add(env.PNPM_HOME);
    add(home, '.volta', 'bin');
  }
  return [...new Set(out)];
}

/**
 * The PATH outside agents are found on and started with: the one given, then
 * each installer's own folder that isn't on it already (`knownBinDirs`). The
 * folders a person put first stay first.
 */
export function agentSearchPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const sep = platform === 'win32' ? ';' : ':';
  const have = pathValue(env).split(sep).filter(Boolean);
  const norm = (d: string): string => {
    // Trailing separators dropped with a loop, not a `+$` regex, which backtracks on long runs of slashes.
    let end = d.length;
    while (end > 0 && (d[end - 1] === '/' || (platform === 'win32' && d[end - 1] === '\\'))) end--;
    const trimmed = d.slice(0, end);
    return platform === 'win32' ? trimmed.toLowerCase() : trimmed;
  };
  const seen = new Set(have.map(norm));
  const extra = knownBinDirs(env, platform).filter((d) => !seen.has(norm(d)));
  return withPath(env, [...have, ...extra].join(sep));
}

export interface FindDeps {
  /** Resolves when `path` is a file that can be run (on Windows: that exists). */
  isProgram?: (path: string, platform: NodeJS.Platform) => Promise<boolean>;
}

async function isProgramOnDisk(full: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    await fsp.access(full, platform === 'win32' ? constants.F_OK : constants.X_OK);
    return (await fsp.stat(full)).isFile();
  } catch {
    return false;
  }
}

/** The full path of `bin` on PATH, or null. No process is started. */
export async function findOnPath(
  bin: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  deps: FindDeps = {},
): Promise<string | null> {
  const p = pathFor(platform);
  const isProgram = deps.isProgram ?? isProgramOnDisk;
  const sep = platform === 'win32' ? ';' : ':';
  /*
   * Windows runs a name with one of PATHEXT's endings. `.ps1` is never in it:
   * npm puts a `.cmd` beside every `.ps1` it writes, and a `.ps1` can't be
   * started without PowerShell. Scripts Windows would hand to another program
   * (`.js`, `.vbs`, ...) aren't agents either.
   */
  const pathext = (env.PATHEXT ?? env.Pathext ?? '.COM;.EXE;.BAT;.CMD')
    .split(';')
    .map((e) => e.trim())
    .filter((e) => /^\.(com|exe|bat|cmd)$/i.test(e));
  const exts = platform === 'win32' ? (pathext.length ? pathext : ['.EXE', '.CMD']) : [''];
  for (const raw of pathValue(env).split(sep)) {
    // A PATH entry may be quoted on Windows ("C:\Program Files\x").
    const dir = platform === 'win32' ? raw.trim().replace(/^"(.*)"$/, '$1') : raw;
    if (!dir) continue;
    for (const ext of exts) {
      const full = p.join(dir, platform === 'win32' && p.extname(bin) ? bin : `${bin}${ext}`);
      if (await isProgram(full, platform)) return full;
    }
  }
  return null;
}

/**
 * Git for Windows' bash.exe, in the folders its installer uses, or null. For
 * Claude Code, which runs every command in Git Bash on Windows.
 */
export function windowsGitBash(env: NodeJS.ProcessEnv, exists: (p: string) => boolean = existsSync): string | null {
  const roots = [env.ProgramFiles ?? env.PROGRAMFILES ?? 'C:\\Program Files', env.ProgramW6432, env['ProgramFiles(x86)'], env.LOCALAPPDATA && win32.join(env.LOCALAPPDATA, 'Programs')];
  for (const root of roots) {
    if (!root) continue;
    const bash = win32.join(root, 'Git', 'bin', 'bash.exe');
    if (exists(bash)) return bash;
  }
  // Beside a git.exe on PATH (Git\cmd\git.exe -> Git\bin\bash.exe), for an install somewhere else.
  for (const raw of pathValue(env).split(';')) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1');
    if (!dir || !exists(win32.join(dir, 'git.exe'))) continue;
    const bash = win32.join(dir, '..', 'bin', 'bash.exe');
    if (exists(bash)) return win32.normalize(bash);
  }
  return null;
}

/** What an agent's own environment gets from us, on this platform: Git Bash for one that needs it. */
export function launchEnvFor(entry: OutsideAgentEntry, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform, exists?: (p: string) => boolean): Record<string, string> | undefined {
  if (!entry.gitBash || platform !== 'win32' || env[entry.gitBash]) return undefined;
  const bash = windowsGitBash(env, exists);
  return bash ? { [entry.gitBash]: bash } : undefined;
}

/** One argument on a Windows command line, quoted the way cmd.exe and the C runtime read it back. */
export function quoteWindowsArg(a: string): string {
  if (a !== '' && !/[\s"&|<>^()%!,;=]/.test(a)) return a;
  // Backslashes before a quote are doubled, the quote escaped, and cmd's own specials stay inside quotes.
  return `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/**
 * A program as a command a child process can be started with. On Windows a
 * `.cmd` or `.bat` (what npm installs) has to go through cmd.exe, and the
 * line is built here and passed verbatim -- `/s /c` takes one quoted line,
 * so a program under `C:\Program Files` and its arguments survive intact.
 */
export function commandFor(
  path: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): { command: string; args: string[]; windowsVerbatimArguments?: boolean } {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(path)) {
    const line = [path, ...args].map(quoteWindowsArg).join(' ');
    return { command: env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true };
  }
  return { command: path, args: [...args] };
}

/**
 * How to run npm: as `node npm-cli.js` when its script can be found (beside a
 * `npm.cmd`, or behind a POSIX `npm` link), so nothing goes through cmd.exe
 * at all; otherwise as `commandFor` builds it.
 */
export function npmInvocation(
  npmPath: string,
  node: string = process.execPath,
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = existsSync,
  real: (p: string) => string = (p) => realpathSync(p),
): { command: string; args: string[]; windowsVerbatimArguments?: boolean } {
  const candidates: string[] = [];
  if (platform === 'win32') {
    candidates.push(win32.join(win32.dirname(npmPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  } else {
    try {
      const r = real(npmPath);
      if (/npm-cli\.js$/.test(r)) candidates.push(r);
    } catch {
      /* not a link */
    }
    candidates.push(join(dirname(npmPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  }
  const cli = candidates.find((c) => exists(c));
  return cli ? { command: node, args: [cli] } : commandFor(npmPath, [], platform);
}

/* ------------------------------------------------------------------ */
/* What is installed here                                              */
/* ------------------------------------------------------------------ */

export interface DetectedAgent {
  entry: OutsideAgentEntry;
  /** The program found on PATH. */
  bin: string;
  path: string;
}

export interface CatalogOptions {
  entries?: readonly OutsideAgentEntry[];
  /** The environment agents are found in and started with. */
  env?: NodeJS.ProcessEnv;
  /** The npm adapters are installed with; found on PATH when not given. Null: no adapters. */
  npm?: string | null;
  /** Where adapters are installed. Absent: adapter agents are not offered. */
  adapterDir?: string;
  /** The Node an adapter runs with. Default: this process's own. */
  node?: string;
  /** How long a detection is trusted. Default: a minute. */
  ttlMs?: number;
  now?: () => number;
}

/** Run a program's documented check once; null when it succeeded, else why not. Never throws. */
function runCheck(path: string, args: readonly string[], env: NodeJS.ProcessEnv, identity: RegExp): Promise<string | null> {
  const cmd = commandFor(path, args);
  const start = inRoom(cmd.command, cmd.args);
  return new Promise((resolve) => {
    execFile(
      start.file,
      start.args,
      { env, timeout: 5_000, windowsHide: true, ...(cmd.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) },
      (err, stdout, stderr) => {
        const said = `${String(stdout)}\n${String(stderr)}`;
        const ok = !err && identity.test(said);
        resolve(ok ? null : `${path} did not answer \`${[path, ...args].join(' ')}\` the way the agent it is named for does, so it was not started.`);
      },
    );
  });
}

/** What a version check's output must at least contain: a version number. */
const VERSION_NUMBER = /\d+\.\d+/;

/**
 * Which outside agents can run here, cached and cheap: a PATH scan with no
 * process started, redone at most once a `ttlMs`.
 */
export class OutsideAgentCatalog {
  private cache: { at: number; list: Promise<DetectedAgent[]> } | null = null;
  /** The documented check's verdict per program, once it has been run. */
  private readonly checked = new Map<string, Promise<string | null>>();
  /** The person's Python that Hermes can be installed with, looked for once per refresh. */
  private python: Promise<{ command: string; args: string[] } | null> | null = null;

  /** Our own installs looked over since Lobstack started (`adapterBehind`). */
  private readonly caughtUp = new Set<string>();

  constructor(private readonly opts: CatalogOptions = {}) {}

  private get env(): NodeJS.ProcessEnv {
    return this.opts.env ?? process.env;
  }

  /** The detected agents, each with the program found. */
  detected(): Promise<DetectedAgent[]> {
    const now = (this.opts.now ?? Date.now)();
    const ttl = this.opts.ttlMs ?? 60_000;
    if (this.cache && now - this.cache.at < ttl) return this.cache.list;
    const list = this.scan();
    this.cache = { at: now, list };
    return list;
  }

  /** As `AcpAgentLaunch`es, for the ACP engine: what the model picker lists and what can start. */
  async launches(): Promise<AcpAgentLaunch[]> {
    const found = await this.detected();
    const byId = new Map(found.map((d) => [d.entry.id, d]));
    const npmPath = this.opts.npm === undefined ? await findOnPath('npm', this.env) : this.opts.npm;
    const dir = this.opts.adapterDir;
    const node = this.opts.node ?? process.execPath;
    const env = this.env;
    const out: AcpAgentLaunch[] = [];

    /** One of our pinned installs: run with our Node from our folder, installed on first use after a card. */
    const pinned = (entry: OutsideAgentEntry, adapter: PinnedAdapter, args: readonly string[]): AcpAgentLaunch | null => {
      if (!dir || !npmPath) return null;
      const npm = npmInvocation(npmPath, node);
      const entryFile = adapterPaths(adapter, dir).entry;
      const own = launchEnvFor(entry, env);
      /* Once for each start of Lobstack, quietly: the program here works, and goes on working if this can't be done now. */
      if (!this.caughtUp.has(adapter.id) && adapterBehind(adapter, dir)) void ensureAdapter(adapter, dir, npm, env).catch(() => undefined);
      this.caughtUp.add(adapter.id);
      return {
        id: entry.id,
        name: `${entry.name} (your login)`,
        ...(entry.vendor ? { vendor: entry.vendor } : {}),
        command: node,
        args: [entryFile, ...args],
        programArgs: [entryFile],
        installed: adapterInstalled(adapter, dir),
        install: { sizeMb: adapter.sizeMb, what: `${adapter.package}@${adapter.version}`, run: () => ensureAdapter(adapter, dir, npm, env), share: () => adapterShare(adapter, dir) },
        ...(own ? { env: own } : {}),
        ...(entry.envKeys ? { envKeys: entry.envKeys } : {}),
        ...(entry.terminalSignIn ? { terminalSignIn: entry.terminalSignIn } : {}),
        ...askingOf(entry),
      };
    };

    for (const entry of this.opts.entries ?? OUTSIDE_AGENTS) {
      const l = entry.launch;
      const d = byId.get(entry.id);
      // An official adapter carries the agent itself: offered whether or not the agent's own CLI is here.
      if (l.kind === 'adapter') {
        const p = pinned(entry, ADAPTERS[l.adapter]!, l.args);
        if (p) out.push(p);
        else if (entry.popular) out.push(this.missing(entry));
        continue;
      }
      const mine = entry.ownCopy && entry.pinned ? pinned(entry, ADAPTERS[entry.pinned]!, l.args) : null;
      if (mine) {
        out.push(mine);
        continue;
      }
      if (d) {
        const variant = entry.variants?.[d.bin];
        const check = variant?.check ?? entry.check ?? ['--version'];
        const verify = (): Promise<string | null> => {
          let v = this.checked.get(d.path);
          if (!v) {
            v = runCheck(d.path, check, env, entry.identity ?? VERSION_NUMBER);
            this.checked.set(d.path, v);
          }
          return v;
        };
        out.push({
          id: entry.id,
          name: `${entry.name} (your login)`,
        ...(entry.vendor ? { vendor: entry.vendor } : {}),
          verify,
          ...(entry.envKeys ? { envKeys: entry.envKeys } : {}),
          ...commandFor(d.path, variant?.args ?? l.args),
          // What a terminal sign-in types: the program itself (a `.cmd`, not cmd.exe around it), with the catalogue's own sign-ins.
          program: d.path,
          // Its sign-in is one of its ACP mode's own options (Hermes: `hermes acp --setup`).
          ...(entry.terminalSignIn ? { terminalSignIn: entry.terminalSignIn, programArgs: [...(variant?.args ?? l.args)] } : {}),
          ...askingOf(entry),
        });
        continue;
      }
      // Hermes: Lobstack's own install of it, or one Lobstack can make with the person's Python (hermesInstall.ts).
      if (entry.python && dir) {
        out.push(await this.ownHermes(entry, dir));
        continue;
      }
      // Not here. A popular agent is still offered: installed by us when we can pin it, else one message saying where to get it.
      if (!entry.popular) continue;
      const p = entry.pinned ? pinned(entry, ADAPTERS[entry.pinned]!, l.args) : null;
      out.push(p ?? this.missing(entry));
    }
    return out;
  }

  /**
   * Hermes from Lobstack's own folder: installed there already (run from it,
   * after its documented check), installable there with the person's Python
   * (a card "Install Hermes (about N MB)" on first use, or Settings' Install),
   * or, with no Python it can use, where to get it.
   */
  private async ownHermes(entry: OutsideAgentEntry, dir: string): Promise<AcpAgentLaunch> {
    const env = this.env;
    const p = hermesPaths(dir);
    const args = ['acp'];
    const base: AcpAgentLaunch = {
      id: entry.id,
      name: `${entry.name} (your login)`,
      command: p.hermes,
      args,
      program: p.hermes,
      programArgs: args,
      ...(entry.envKeys ? { envKeys: entry.envKeys } : {}),
      ...(entry.terminalSignIn ? { terminalSignIn: entry.terminalSignIn } : {}),
      ...askingOf(entry),
    };
    if (hermesInstalled(dir)) {
      // An install from before the guard: given it now (hermesInstall.ts `ACP_STDIN_GUARD`).
      if (!existsSync(join(p.root, 'Lib', 'site-packages', 'lobstack_acp_stdin.pth')) && !hasGuardElsewhere(p.root)) writeAcpStdinGuard(p.root);
      const verify = (): Promise<string | null> => {
        let v = this.checked.get(p.hermes);
        if (!v) {
          v = runCheck(p.hermes, ['acp', '--version'], env, VERSION_NUMBER);
          this.checked.set(p.hermes, v);
        }
        return v;
      };
      return { ...base, verify, installed: true };
    }
    this.python ??= findPython(env);
    const python = await this.python;
    if (!python) return this.missing(entry);
    return {
      ...base,
      installed: false,
      install: { sizeMb: HERMES_PIN.sizeMb, what: `${HERMES_PIN.package}==${HERMES_PIN.version}`, run: () => installHermes(dir, python, env) },
    };
  }

  /** A popular agent that is not here and that Lobstack cannot install: it says where to get it on first use. */
  private missing(entry: OutsideAgentEntry): AcpAgentLaunch {
    return {
      id: entry.id,
      name: `${entry.name} (your login)`,
      ...(entry.vendor ? { vendor: entry.vendor } : {}),
      command: entry.detect[0] ?? entry.id,
      args: [...(entry.launch.args ?? [])],
      installed: false,
      installHelp: { url: entry.homepage },
    };
  }

  /** Forget what was found, so the next call looks again (after an install, say). */
  refresh(): void {
    this.cache = null;
    this.python = null;
  }

  private async scan(): Promise<DetectedAgent[]> {
    const entries = this.opts.entries ?? OUTSIDE_AGENTS;
    const found = await Promise.all(
      entries.map(async (entry) => {
        for (const bin of entry.detect) {
          const path = await findOnPath(bin, this.env);
          if (path) return { entry, bin, path };
        }
        return null;
      }),
    );
    return found.filter((d): d is DetectedAgent => d !== null);
  }
}

/** npm beside an npx (the app's bundled Node ships both), or null. */
export function npmBeside(npx: string): string {
  return join(dirname(npx), process.platform === 'win32' ? 'npm.cmd' : 'npm');
}
