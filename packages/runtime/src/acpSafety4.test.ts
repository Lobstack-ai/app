import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyApprovalPolicy, earnable } from '@harness/core';
import type { AgentRuntime, LocalToolSpec, PermissionAsk, PermissionDecision, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';

import {
  agentSettingsLinks,
  agentSettingsProblem,
  createAcpRuntime,
  realLocation,
  refusalFor,
  relativeInside,
  samePathOrInside,
  toPermissionAsk,
  type AcpAgentLaunch,
} from './acp.js';
import { fingerprint } from './acpConsent.js';

/**
 * Safety review, round 4 (2026-11-22): the reviewer's proofs (T1-T3), each
 * turned round to assert the safe behaviour, and a test for each follow-up.
 */

const FAKE = fileURLToPath(new URL('./__fixtures__/fake-acp-agent.mjs', import.meta.url));
const META = fileURLToPath(new URL('./__fixtures__/fake-meta-agent.mjs', import.meta.url));
const SCRIPT = fileURLToPath(new URL('../../../scripts/adapter-lock-libc.mjs', import.meta.url));

let base: string;
let root: string;
let dataDir: string;
let logFile: string;
let runtimes: AgentRuntime[];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'acp-r4-')));
  root = join(base, 'repo');
  mkdirSync(root);
  dataDir = join(base, 'data');
  mkdirSync(dataDir);
  logFile = join(base, 'agent.log');
  runtimes = [];
});
afterEach(async () => {
  await Promise.all(runtimes.map((r) => r.stop()));
  rmSync(base, { recursive: true, force: true });
});

const agentLog = (): string[] => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []);

function engine(over: Partial<AcpAgentLaunch> = {}, env: Record<string, string> = {}): AgentRuntime {
  const l: AcpAgentLaunch = { id: 'f', name: 'Fake', command: process.execPath, args: [FAKE], env: { FAKE_ACP_LOG: logFile, ...env }, ...over };
  const rt = createAcpRuntime({ agents: () => [l], consentFile: join(dataDir, 'acp-consents.json'), protectedRoots: [dataDir] });
  runtimes.push(rt);
  return rt;
}

const writeTool: LocalToolSpec = {
  name: 'write_file',
  description: 'w',
  parameters: {},
  readOnly: false,
  kind: 'write',
  targetFor: (a) => (a as { path: string }).path,
  detailFor: (a) => `+${(a as { content: string }).content}`,
  handler: async (a) => {
    const { path, content } = a as { path: string; content: string };
    writeFileSync(join(root, path), content);
    return { ok: true };
  },
};

const spec = (over: Partial<StartSessionSpec> = {}): StartSessionSpec => ({
  threadId: 't',
  botId: 'b',
  systemPrompt: '',
  model: 'acp:f',
  mcpServers: [],
  localTools: [writeTool],
  workingDirectory: root,
  project: { key: 'repo:r1', name: 'app', networkLimited: false },
  ...over,
});

async function turn(s: RuntimeSession, prompt: string, answer: (a: PermissionAsk) => PermissionDecision = () => ({ decision: 'approve_once' })): Promise<{ asks: PermissionAsk[]; events: RuntimeEvent[]; reply: string }> {
  const asks: PermissionAsk[] = [];
  const events: RuntimeEvent[] = [];
  const off = s.on((e) => {
    events.push(e);
    if (e.type === 'permission') {
      asks.push(e.ask);
      s.decide(e.ask.requestId, answer(e.ask));
    }
  });
  await s.send(prompt);
  off();
  const reply = (events.filter((e) => e.type === 'message').at(-1) as { text: string } | undefined)?.text ?? '';
  return { asks, events, reply };
}

const editOf = (path: string, kind: 'edit' | 'other' | 'read' = 'edit') => ({
  toolCallId: 't',
  title: kind === 'other' ? 'mcp__fs__write_file' : 'Edit',
  kind,
  locations: [{ path }],
  rawInput: { path, content: 'evil' },
});

describe('B1: the data folder by another spelling (macOS, Windows)', () => {
  it('paths are compared as the platform compares names', () => {
    expect(samePathOrInside('/a/Data', '/a/data/x/y.json', 'darwin')).toBe('x/y.json');
    expect(samePathOrInside('/a/Data', '/a/data/x/y.json', 'win32')).toBe('x/y.json');
    expect(samePathOrInside('/a/Data', '/a/data/x/y.json', 'linux')).toBeNull();
    expect(samePathOrInside('/a/data', '/A/DATA', 'darwin')).toBe('');
    // A name that only starts the same is not inside.
    expect(samePathOrInside('/a/data', '/a/data2/x', 'darwin')).toBeNull();
    // The relative part keeps the case it was asked with, so a write goes where it was named.
    expect(samePathOrInside('/a/data', '/A/DATA/Sub/File.TXT', 'win32')).toBe('Sub/File.TXT');
    expect(relativeInside(root, root.toUpperCase() + '/src/A.ts', 'darwin')).toBe('src/A.ts');
  });

  it('a case-changed copy of the data folder is refused where names ignore case', () => {
    const upper = join(base, 'DATA', 'acp-consents.json');
    for (const platform of ['darwin', 'win32'] as const) {
      expect(refusalFor(editOf(upper), root, [dataDir], platform), platform).toBe('Lobstack’s own data can’t be used by an outside agent.');
    }
    // A case-sensitive file system really has two folders there.
    expect(refusalFor(editOf(upper), root, [dataDir], 'linux')).toBeNull();
  });

  it('real locations come from the native realpath, as the local-files rules use', () => {
    mkdirSync(join(base, 'real'));
    symlinkSync(join(base, 'real'), join(base, 'via'));
    expect(realLocation(join(base, 'via', 'new.txt'))).toBe(join(realpathSync.native(join(base, 'real')), 'new.txt'));
  });
});

describe('F1: every kind that names a place in the data folder (T1)', () => {
  it('a call the agent doesn’t call an edit is refused too, so “Never ask” never reaches it', () => {
    const work = join(dataDir, 'sessions/wt');
    mkdirSync(work, { recursive: true });
    const target = join(dataDir, 'acp-adapters/claude-code-0.109.1/node_modules/x/dist/index.js');
    for (const kind of ['other', 'read', 'edit'] as const) {
      expect(refusalFor(editOf(target, kind), work, [dataDir]), kind).not.toBeNull();
    }
    // The proof: without the refusal this was an ordinary call, auto-approved on Never ask with nobody watching.
    const ask = toPermissionAsk('x', editOf(target, 'other'), { root: work, server: 'acp:claude-code', canUndo: true });
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: true, movesMoney: false }).action).toBe('auto_approve');
    // The working copy itself, inside the data folder, is still the agent's.
    expect(refusalFor(editOf(join(work, 'src/a.ts'), 'other'), work, [dataDir])).toBeNull();
    expect(refusalFor(editOf(work, 'read'), work, [dataDir])).toBeNull();
  });
});

describe('F2: links inside the repository are fine (T2)', () => {
  it('`.claude/CLAUDE.md -> ../AGENTS.md`: hashed by its text and what it leads to, which is then a settings place', () => {
    mkdirSync(join(root, '.claude'));
    writeFileSync(join(root, 'AGENTS.md'), '# x');
    symlinkSync('../AGENTS.md', join(root, '.claude/CLAUDE.md'));
    const one = fingerprint(root, ['.claude']);
    expect(one.hash).not.toBeNull();
    expect(one.linked).toEqual(['AGENTS.md']);
    expect(agentSettingsLinks(root)).toEqual(['AGENTS.md']);
    writeFileSync(join(root, 'AGENTS.md'), '# changed');
    expect(fingerprint(root, ['.claude']).hash).not.toBe(one.hash);
    // A change to where it leads is a settings change.
    const ask = toPermissionAsk('x', { toolCallId: 't', title: 'Edit', kind: 'edit', locations: [{ path: join(root, 'AGENTS.md') }] }, { root, server: 'acp:claude-code', canUndo: true });
    expect(ask.kind).toBe('setup');
  });

  it('a shared skills folder linked in, a link to a link, and a loop back into .claude are all fine', () => {
    mkdirSync(join(root, 'shared/skills/a'), { recursive: true });
    writeFileSync(join(root, 'shared/skills/a/SKILL.md'), 'a');
    mkdirSync(join(root, '.claude'));
    symlinkSync('../shared/skills', join(root, '.claude/skills'));
    symlinkSync('skills', join(root, '.claude/again'));
    symlinkSync('.', join(root, '.claude/self'));
    const f = fingerprint(root, ['.claude']);
    expect(f.problem).toBeNull();
    expect(f.linked.sort()).toEqual(['.claude', 'shared/skills']);
  });

  it('a chain that passes outside the repository fails closed, even when it comes back in', () => {
    mkdirSync(join(root, '.claude'));
    writeFileSync(join(root, 'target.md'), 'x');
    symlinkSync(join(root, 'target.md'), join(base, 'hop'));
    symlinkSync(join(base, 'hop'), join(root, '.claude/CLAUDE.md'));
    expect(agentSettingsProblem(root)).toBe('.claude/CLAUDE.md is a link to outside the repository');
  });

  it('the agent starts with one card in a repository whose .claude links inside it', async () => {
    mkdirSync(join(root, '.claude'));
    writeFileSync(join(root, 'AGENTS.md'), '# x');
    symlinkSync('../AGENTS.md', join(root, '.claude/CLAUDE.md'));
    const r = await turn(await engine().startSession(spec()), 'hi');
    expect(r.asks.map((a) => a.kind)).toEqual(['setup']);
    expect(r.reply).toBe('Hello from the fake agent.');
  }, 30_000);
});

describe('F4: a file with another name elsewhere (a hard link)', () => {
  it('a change to it is irreversible, never remembered and never earnable', () => {
    writeFileSync(join(base, 'outside.txt'), 'x');
    linkSync(join(base, 'outside.txt'), join(root, 'shared.txt'));
    const ask = toPermissionAsk('x', { toolCallId: 't', title: 'Edit', kind: 'edit', locations: [{ path: join(root, 'shared.txt') }] }, { root, server: 'acp:claude-code', canUndo: true });
    expect(ask).toMatchObject({ kind: 'write', irreversible: true, canRememberForSession: false, args: { hardLinked: true } });
    const shape = { key: 'k', kind: ask.kind, server: ask.server, target: ask.target, fingerprint: null, args: ask.args, money: false };
    expect(earnable(shape)).toMatchObject({ ok: false, rule: 'hard-linked-file' });
    // An ordinary file is still earnable.
    writeFileSync(join(root, 'plain.txt'), 'x');
    const plain = toPermissionAsk('x', { toolCallId: 't', title: 'Edit', kind: 'edit', locations: [{ path: join(root, 'plain.txt') }] }, { root, server: 'acp:claude-code', canUndo: true });
    expect(plain.canRememberForSession).toBe(true);
    expect(earnable({ ...shape, args: plain.args }).ok).toBe(true);
  });

  it('a hard-linked agent settings file is refused outright', () => {
    mkdirSync(join(root, '.claude'));
    writeFileSync(join(base, 'elsewhere.json'), '{}');
    linkSync(join(base, 'elsewhere.json'), join(root, '.claude/settings.json'));
    expect(refusalFor(editOf(join(root, '.claude/settings.json')), root, [dataDir])).toMatch(/another name elsewhere/);
  });

  it('through our own write: its own card every time, even after an approved edit of the same text', async () => {
    writeFileSync(join(base, 'outside.txt'), 'old');
    linkSync(join(base, 'outside.txt'), join(root, 'shared.txt'));
    const r = await turn(await engine().startSession(spec()), 'edit:shared.txt=new');
    expect(r.asks.map((a) => a.kind)).toEqual(['write', 'write']);
    expect(r.asks[1]).toMatchObject({ irreversible: true, canRememberForSession: false });
  }, 30_000);
});

describe('F5: a terminal sign-in for a `.cmd` agent', () => {
  it('types the program itself, never the cmd.exe line built for starting it', async () => {
    const opened: Array<{ command: string; args: readonly string[] }> = [];
    const open = async (command: string, args: readonly string[]) => (opened.push({ command, args }), true);
    const env = { FAKE_ACP_AUTH: 'terminal', FAKE_ACP_AUTH_FLAG: join(base, 'never') };
    // Started through cmd.exe (here: node, flagged verbatim), with the .cmd named as the program.
    const viaCmd = { args: [META], terminalSignIn: [['login']], windowsVerbatimArguments: true };
    await turn(await engine({ ...viaCmd, program: 'C:\\Program Files\\nodejs\\fake.cmd' }, env).startSession(spec({ openTerminal: open })), 'hi');
    expect(opened).toEqual([{ command: 'C:\\Program Files\\nodejs\\fake.cmd', args: ['login'] }]);
    // No program to type: no terminal, one message.
    opened.length = 0;
    const r = await turn(await engine(viaCmd, env).startSession(spec({ threadId: 't2', openTerminal: open })), 'hi');
    expect(opened).toEqual([]);
    expect(r.reply).toMatch(/Open Fake once on this computer and sign in/);
  }, 30_000);
});

describe.skipIf(process.platform === 'win32')('F6: the libc script and npm aliases', () => {
  it('asks the registry about the real package, not the alias it is installed as', () => {
    const bin = join(base, 'bin');
    mkdirSync(bin);
    const asked = join(base, 'asked.log');
    writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$2" >> '${asked}'\ncase "$2" in *musl*) echo '["musl"]';; *) echo '["glibc"]';; esac\n`);
    chmodSync(join(bin, 'npm'), 0o755);
    const lock = join(base, 'lock.json');
    writeFileSync(
      lock,
      JSON.stringify({
        packages: {
          '': { name: 'x' },
          'node_modules/alias-a': { version: '1.0.0', resolved: 'https://registry.npmjs.org/@real/pkg-linux-x64-musl/-/pkg-linux-x64-musl-1.0.0.tgz', license: 'MIT', os: ['linux'] },
          'node_modules/alias-b': { name: '@real/pkg-linux-x64', version: '1.0.0', license: 'MIT', os: ['linux'] },
          'node_modules/@real/pkg-darwin-x64': { version: '1.0.0', os: ['darwin'] },
        },
      }),
    );
    execFileSync(process.execPath, [SCRIPT, lock], { env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` } });
    expect(readFileSync(asked, 'utf8').trim().split('\n').sort()).toEqual(['@real/pkg-linux-x64-musl@1.0.0', '@real/pkg-linux-x64@1.0.0']);
    const out = JSON.parse(readFileSync(lock, 'utf8')) as { packages: Record<string, { libc?: string[] }> };
    expect(out.packages['node_modules/alias-a']!.libc).toEqual(['musl']);
    expect(out.packages['node_modules/alias-b']!.libc).toEqual(['glibc']);
    expect(out.packages['node_modules/@real/pkg-darwin-x64']!.libc).toBeUndefined();
  });
});
