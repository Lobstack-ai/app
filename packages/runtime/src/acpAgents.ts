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
import { delimiter, dirname, extname, join, win32 } from 'node:path';

import type { AcpAgentLaunch } from './acp.js';
import { ADAPTERS, adapterInstalled, adapterPaths, ensureAdapter, type PinnedAdapter } from './acpAdapters.js';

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
}

const OWN = 'Uses your own sign-in or API key, set up in the agent itself. Lobstack never sees it.';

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
    envKeys: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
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
    envKeys: ['OPENAI_API_KEY', 'CODEX_API_KEY'],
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
    mcp: true,
    popular: true,
  },
  { id: 'gemini', name: 'Gemini CLI', vendor: 'Google', homepage: 'https://geminicli.com', source: reg('gemini'), detect: ['gemini'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN, envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], popular: true, pinned: 'gemini' },
  {
    id: 'copilot',
    name: 'GitHub Copilot CLI',
    vendor: 'GitHub',
    homepage: 'https://github.com/features/copilot/cli/',
    source: reg('github-copilot-cli'),
    detect: ['copilot'],
    launch: { kind: 'bin', args: ['--acp'] },
    auth: OWN,
    envKeys: ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'],
    popular: true,
    pinned: 'copilot',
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
  { id: 'kiro', name: 'Kiro CLI', homepage: 'https://kiro.dev/docs/cli/acp/', source: reg('kiro'), detect: ['kiro-cli'], launch: { kind: 'bin', args: ['acp', '--agent-engine=v3'] }, auth: OWN },
  { id: 'junie', name: 'Junie', vendor: 'JetBrains', homepage: 'https://junie.jetbrains.com', source: reg('junie'), detect: ['junie'], launch: { kind: 'bin', args: ['--acp=true'] }, auth: OWN },
  { id: 'auggie', name: 'Auggie CLI', homepage: 'https://www.augmentcode.com/', source: reg('auggie'), detect: ['auggie'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN, envKeys: ['AUGMENT_SESSION_AUTH'] },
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
  { id: 'qoder', name: 'Qoder CLI', homepage: 'https://qoder.com', source: reg('qoder'), detect: ['qodercli'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  // Kimi Code and the older Kimi CLI both start as `kimi acp`, so they are one entry.
  { id: 'kimi', name: 'Kimi Code', homepage: 'https://moonshotai.github.io/kimi-code/', source: reg('kimi-code'), detect: ['kimi'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN, envKeys: ['MOONSHOT_API_KEY'] },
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
export const LEFT_OUT_AMBIGUOUS: readonly string[] = ['goose', 'droid (Factory)', 'grok (Grok Build)', 'cortex (Cortex Code)', 'bob (IBM Bob)', 'nova', 'muse (Muse Code)', 'code-acp (MiniMax Code)', 'dirac', 'kilo'];

/* ------------------------------------------------------------------ */
/* Finding programs                                                    */
/* ------------------------------------------------------------------ */

/** The full path of `bin` on PATH, or null. No process is started. */
export async function findOnPath(bin: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Promise<string | null> {
  const path = env.PATH ?? env.Path ?? '';
  const exts = platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean) : [''];
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const full = join(dir, platform === 'win32' && extname(bin) ? bin : `${bin}${ext}`);
      try {
        await fsp.access(full, platform === 'win32' ? constants.F_OK : constants.X_OK);
        const st = await fsp.stat(full);
        if (st.isFile()) return full;
      } catch {
        /* not here */
      }
    }
  }
  return null;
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
  return new Promise((resolve) => {
    execFile(
      cmd.command,
      cmd.args,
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
      return {
        id: entry.id,
        name: `${entry.name} (your login)`,
        ...(entry.vendor ? { vendor: entry.vendor } : {}),
        command: node,
        args: [entryFile, ...args],
        programArgs: [entryFile],
        installed: adapterInstalled(adapter, dir),
        install: { sizeMb: adapter.sizeMb, what: `${adapter.package}@${adapter.version}`, run: () => ensureAdapter(adapter, dir, npm, env) },
        ...(entry.envKeys ? { envKeys: entry.envKeys } : {}),
        ...(entry.terminalSignIn ? { terminalSignIn: entry.terminalSignIn } : {}),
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
          ...(entry.terminalSignIn ? { terminalSignIn: entry.terminalSignIn } : {}),
        });
        continue;
      }
      // Not here. A popular agent is still offered: installed by us when we can pin it, else one message saying where to get it.
      if (!entry.popular) continue;
      const p = entry.pinned ? pinned(entry, ADAPTERS[entry.pinned]!, l.args) : null;
      out.push(p ?? this.missing(entry));
    }
    return out;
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
