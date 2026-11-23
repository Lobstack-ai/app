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
 * an official source is left out, not guessed at.
 *
 * WHAT "INSTALLED" MEANS
 *
 * We never install an agent and never ask for or store anybody's credentials
 * for one. An agent appears in the model picker only when its own program is
 * on this computer's PATH -- which is also the best sign the person has signed
 * in to it -- so the picker is never full of agents nobody can run. For the
 * two that run through a small official adapter (Claude Code, Codex), the
 * program looked for is the agent's own CLI and the adapter, pinned, is run
 * with the person's `npx`.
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
import { constants, promises as fsp } from 'node:fs';
import { delimiter, extname, join } from 'node:path';

import type { AcpAgentLaunch } from './acp.js';

const REGISTRY = 'https://github.com/agentclientprotocol/registry/blob/761c5a48b9862f6ff7e537a28154818c78033a36';
const reg = (id: string): string => `${REGISTRY}/${id}/agent.json`;

export interface OutsideAgentEntry {
  /** Our id: the model id is `acp:<id>`. */
  id: string;
  /** The agent's name; the picker adds "(your login)". */
  name: string;
  homepage: string;
  /** Where the launch command below was confirmed. */
  source: string;
  /** Any one of these on PATH means it is installed; the first found is the one run. */
  detect: readonly string[];
  /**
   * How it starts in ACP mode. `bin`: the program found by `detect`, with these
   * arguments. `npx`: an official adapter package, pinned, run with npx.
   */
  launch: { kind: 'bin'; args: readonly string[] } | { kind: 'npx'; package: string; args: readonly string[] };
  /** How it signs in. Always the person's own account or key, set up in the agent itself. */
  auth: string;
  /** Its own documentation says it takes the client's MCP servers (see the header). */
  mcp?: boolean;
}

const OWN = 'Uses your own sign-in or API key, set up in the agent itself. Lobstack never sees it.';

/** Every outside agent, in the order the picker lists the installed ones. */
export const OUTSIDE_AGENTS: readonly OutsideAgentEntry[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    homepage: 'https://github.com/agentclientprotocol/claude-agent-acp',
    source: reg('claude-acp'),
    detect: ['claude'],
    launch: { kind: 'npx', package: '@agentclientprotocol/claude-agent-acp@0.109.1', args: [] },
    auth: 'Your Claude login (run `claude` once and sign in), or ANTHROPIC_API_KEY in your environment.',
  },
  {
    id: 'codex',
    name: 'Codex',
    homepage: 'https://github.com/agentclientprotocol/codex-acp',
    source: reg('codex-acp'),
    detect: ['codex'],
    launch: { kind: 'npx', package: '@agentclientprotocol/codex-acp@2.9.0', args: [] },
    auth: 'Your ChatGPT login (run `codex` once and sign in), or OPENAI_API_KEY in your environment.',
  },
  {
    id: 'hermes',
    name: 'Hermes Agent',
    homepage: 'https://hermes-agent.nousresearch.com',
    // Not in the registry; its own docs give `hermes acp` and say client MCP servers are always added.
    source: 'https://hermes-agent.nousresearch.com/docs/user-guide/features/acp',
    detect: ['hermes'],
    launch: { kind: 'bin', args: ['acp'] },
    auth: 'The provider you set up with `hermes model`. Needs the ACP extra installed (see its docs).',
    mcp: true,
  },
  { id: 'gemini', name: 'Gemini CLI', homepage: 'https://geminicli.com', source: reg('gemini'), detect: ['gemini'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  {
    id: 'copilot',
    name: 'GitHub Copilot CLI',
    homepage: 'https://github.com/features/copilot/cli/',
    source: reg('github-copilot-cli'),
    detect: ['copilot'],
    launch: { kind: 'bin', args: ['--acp'] },
    auth: OWN,
  },
  { id: 'opencode', name: 'OpenCode', homepage: 'https://opencode.ai', source: reg('opencode'), detect: ['opencode'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'cursor', name: 'Cursor', homepage: 'https://cursor.com/docs/cli/acp', source: reg('cursor'), detect: ['cursor-agent'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'goose', name: 'goose', homepage: 'https://block.github.io/goose/', source: reg('goose'), detect: ['goose'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  {
    id: 'qwen-code',
    name: 'Qwen Code',
    homepage: 'https://qwenlm.github.io/qwen-code-docs/en/users/overview',
    source: reg('qwen-code'),
    detect: ['qwen'],
    launch: { kind: 'bin', args: ['--acp', '--experimental-skills'] },
    auth: OWN,
  },
  { id: 'kiro', name: 'Kiro CLI', homepage: 'https://kiro.dev/docs/cli/acp/', source: reg('kiro'), detect: ['kiro-cli'], launch: { kind: 'bin', args: ['acp', '--agent-engine=v3'] }, auth: OWN },
  { id: 'junie', name: 'Junie', homepage: 'https://junie.jetbrains.com', source: reg('junie'), detect: ['junie'], launch: { kind: 'bin', args: ['--acp=true'] }, auth: OWN },
  { id: 'auggie', name: 'Auggie CLI', homepage: 'https://www.augmentcode.com/', source: reg('auggie'), detect: ['auggie'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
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
  { id: 'mistral-vibe', name: 'Mistral Vibe', homepage: 'https://mistral.ai/products/vibe', source: reg('mistral-vibe'), detect: ['vibe-acp'], launch: { kind: 'bin', args: [] }, auth: OWN },
  { id: 'cline', name: 'Cline', homepage: 'https://cline.bot/cli', source: reg('cline'), detect: ['cline'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  { id: 'qoder', name: 'Qoder CLI', homepage: 'https://qoder.com', source: reg('qoder'), detect: ['qodercli'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  { id: 'kilo', name: 'Kilo', homepage: 'https://kilo.ai/', source: reg('kilo'), detect: ['kilo'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  // Kimi Code and the older Kimi CLI both start as `kimi acp`, so they are one entry.
  { id: 'kimi', name: 'Kimi Code', homepage: 'https://moonshotai.github.io/kimi-code/', source: reg('kimi-code'), detect: ['kimi'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  {
    id: 'factory-droid',
    name: 'Factory Droid',
    homepage: 'https://factory.ai/product/cli',
    source: reg('factory-droid'),
    detect: ['droid'],
    launch: { kind: 'bin', args: ['exec', '--output-format', 'acp-daemon'] },
    auth: OWN,
  },
  { id: 'grok-build', name: 'Grok Build', homepage: 'https://x.ai/cli', source: reg('grok-build'), detect: ['grok'], launch: { kind: 'bin', args: ['agent', 'stdio'] }, auth: OWN },
  { id: 'devin', name: 'Devin', homepage: 'https://docs.devin.ai/cli', source: reg('devin'), detect: ['devin'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'cortex-code', name: 'Cortex Code', homepage: 'https://docs.snowflake.com/en/user-guide/cortex-code/cortex-code', source: reg('cortex-code'), detect: ['cortex'], launch: { kind: 'bin', args: ['acp', 'serve'] }, auth: OWN },
  { id: 'bob', name: 'Bob', homepage: 'https://bob.ibm.com', source: reg('bob'), detect: ['bob'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'codebuddy-code', name: 'CodeBuddy Code', homepage: 'https://www.codebuddy.cn/cli/', source: reg('codebuddy-code'), detect: ['codebuddy'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  { id: 'autohand', name: 'Autohand Code', homepage: 'https://github.com/autohandai/code-cli/blob/main/docs/guides/ACP.md', source: reg('autohand'), detect: ['autohand'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  { id: 'stakpak', name: 'Stakpak', homepage: 'https://stakpak.dev', source: reg('stakpak'), detect: ['stakpak'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'crow-cli', name: 'crow-cli', homepage: 'https://crow-ai.dev', source: reg('crow-cli'), detect: ['crow-cli'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'muse-code', name: 'Muse Code', homepage: 'https://dev.meta.ai/docs/muse-code', source: reg('muse-code'), detect: ['muse'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'harn', name: 'Harn', homepage: 'https://harnlang.com', source: reg('harn'), detect: ['harn'], launch: { kind: 'bin', args: ['serve', 'acp'] }, auth: OWN },
  { id: 'kimchi', name: 'Kimchi', homepage: 'https://kimchi.dev', source: reg('kimchi'), detect: ['kimchi'], launch: { kind: 'bin', args: ['--mode', 'acp'] }, auth: OWN },
  { id: 'corust-agent', name: 'Corust Agent', homepage: 'https://corust.ai/', source: reg('corust-agent'), detect: ['corust-agent-acp'], launch: { kind: 'bin', args: [] }, auth: OWN },
  { id: 'dirac', name: 'Dirac', homepage: 'https://dirac.run', source: reg('dirac'), detect: ['dirac'], launch: { kind: 'bin', args: ['--acp'] }, auth: OWN },
  { id: 'dimcode', name: 'DimCode', homepage: 'https://dimagent.cn/', source: reg('dimcode'), detect: ['dimcode'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'nova', name: 'Nova', homepage: 'https://www.compassap.ai/portfolio/nova.html', source: reg('nova'), detect: ['nova'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'minimax-code', name: 'MiniMax Code', homepage: 'https://agent.minimax.io', source: reg('minimax-code'), detect: ['code-acp'], launch: { kind: 'bin', args: ['acp'] }, auth: OWN },
  { id: 'glm-agent', name: 'GLM Agent', homepage: 'https://github.com/stefandevo/glm-acp-agent', source: reg('glm-acp-agent'), detect: ['glm-acp-agent'], launch: { kind: 'bin', args: [] }, auth: OWN },
  { id: 'pi', name: 'pi', homepage: 'https://github.com/svkozak/pi-acp', source: reg('pi-acp'), detect: ['pi-acp'], launch: { kind: 'bin', args: [] }, auth: OWN },
  { id: 'sigit', name: 'siGit Code', homepage: 'https://github.com/getsigit/sigit', source: reg('sigit'), detect: ['sigit'], launch: { kind: 'bin', args: [] }, auth: OWN },
];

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

/**
 * A program as a command a child process can be started with. On Windows a
 * `.cmd` or `.bat` (what npm installs) has to go through cmd.exe.
 */
export function commandFor(path: string, args: readonly string[], platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): { command: string; args: string[] } {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(path)) {
    return { command: env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${path}"`, ...args] };
  }
  return { command: path, args: [...args] };
}

/* ------------------------------------------------------------------ */
/* What is installed here                                              */
/* ------------------------------------------------------------------ */

export interface DetectedAgent {
  entry: OutsideAgentEntry;
  /** The program found on PATH. */
  path: string;
  /** What `--version` said, once asked; null until then, or when it said nothing. */
  version: string | null;
}

export interface CatalogOptions {
  entries?: readonly OutsideAgentEntry[];
  /** The environment agents are found in and started with. */
  env?: NodeJS.ProcessEnv;
  /** The npx an adapter runs with; found on PATH when not given. */
  npx?: string | null;
  /** How long a detection is trusted. Default: a minute. */
  ttlMs?: number;
  /** Ask each detected agent for its version, in the background. Default: true. */
  probeVersions?: boolean;
  now?: () => number;
}

/**
 * Which outside agents can run here, cached and cheap: a PATH scan with no
 * process started, redone at most once a `ttlMs`. Never blocks a caller on
 * anything slower; a version probe runs in the background and only adds a
 * detail for the log.
 */
export class OutsideAgentCatalog {
  private cache: { at: number; list: Promise<DetectedAgent[]> } | null = null;
  private readonly versions = new Map<string, string | null>();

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
    const npx = this.opts.npx === undefined ? await findOnPath('npx', this.env) : this.opts.npx;
    const out: AcpAgentLaunch[] = [];
    for (const d of found) {
      const l = d.entry.launch;
      let cmd: { command: string; args: string[] };
      if (l.kind === 'bin') cmd = commandFor(d.path, l.args);
      else if (npx) cmd = commandFor(npx, ['-y', l.package, ...l.args]);
      else continue; // an adapter with no npx to run it cannot start, so it is not offered
      out.push({ id: d.entry.id, name: `${d.entry.name} (your login)`, command: cmd.command, args: cmd.args });
    }
    return out;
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
          if (path) return { entry, path, version: this.versions.get(entry.id) ?? null };
        }
        return null;
      }),
    );
    const list = found.filter((d): d is DetectedAgent => d !== null);
    if (this.opts.probeVersions !== false) for (const d of list) this.probe(d);
    return list;
  }

  /** `--version`, in the background, at most once per agent; a hang is killed after five seconds. */
  private probe(d: DetectedAgent): void {
    if (this.versions.has(d.entry.id)) return;
    this.versions.set(d.entry.id, null);
    const cmd = commandFor(d.path, ['--version']);
    execFile(cmd.command, cmd.args, { env: this.env, timeout: 5_000, windowsHide: true }, (err, stdout) => {
      const v = err ? null : String(stdout).trim().split('\n')[0]?.slice(0, 80) || null;
      this.versions.set(d.entry.id, v);
      d.version = v;
    });
  }
}
