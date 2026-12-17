import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyApprovalPolicy } from '@harness/core';
import type { AgentRuntime, LocalToolSpec, PermissionAsk, PermissionDecision, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';

import {
  agentSettingsIn,
  agentSettingsProblem,
  agentSettingsState,
  createAcpRuntime,
  refusalFor,
  toPermissionAsk,
  touchesAgentSettings,
  type AcpAgentLaunch,
  type AcpRuntimeOptions,
} from './acp.js';
import { ADAPTERS } from './acpAdapters.js';
import { ConsentStore, contentHash, fingerprint } from './acpConsent.js';

/**
 * Safety review, round 3 (2026-11-22): the reviewer's proofs, each turned
 * round to assert the safe behaviour. They failed on the engine before this
 * round; numbering follows the coordinator's message.
 */

const FAKE = fileURLToPath(new URL('./__fixtures__/fake-acp-agent.mjs', import.meta.url));
const META = fileURLToPath(new URL('./__fixtures__/fake-meta-agent.mjs', import.meta.url));

let base: string;
let root: string;
let dataDir: string;
let logFile: string;
let consentFile: string;
let runtimes: AgentRuntime[];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'acp-r3-')));
  root = join(base, 'repo');
  mkdirSync(root);
  dataDir = join(base, 'data');
  mkdirSync(dataDir);
  logFile = join(base, 'agent.log');
  consentFile = join(dataDir, 'acp-consents.json');
  runtimes = [];
});
afterEach(async () => {
  await Promise.all(runtimes.map((r) => r.stop()));
  rmSync(base, { recursive: true, force: true });
});

const agentLog = (): string[] => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []);

function launch(over: Partial<AcpAgentLaunch> = {}, env: Record<string, string> = {}): AcpAgentLaunch {
  return { id: 'f', name: 'Fake', command: process.execPath, args: [FAKE], env: { FAKE_ACP_LOG: logFile, FAKE_ACP_STATE: join(base, 'state'), ...env }, ...over };
}

function engine(l: AcpAgentLaunch = launch(), over: Partial<AcpRuntimeOptions> = {}): AgentRuntime {
  const rt = createAcpRuntime({ agents: () => [l], consentFile, protectedRoots: [dataDir], ...over });
  runtimes.push(rt);
  return rt;
}

function writeTool(): LocalToolSpec {
  return {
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
}

const spec = (over: Partial<StartSessionSpec> = {}): StartSessionSpec => ({
  threadId: 't',
  botId: 'b',
  systemPrompt: '',
  model: 'acp:f',
  mcpServers: [],
  localTools: [writeTool()],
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

/*
 * S1, as amended by round 4 (F2): a link that stays inside the repository is
 * followed and hashed (acpSafety4.test.ts); one that leads outside it at any
 * step fails closed. These are the reviewer's S1 cases with the link moved
 * outside the repository, where the original proof's danger still is.
 */
describe('S1: agent settings behind a link out of the repository', () => {
  const linkedOut = (): void => {
    mkdirSync(join(base, 'outside/cfg'), { recursive: true });
    writeFileSync(join(base, 'outside/cfg/settings.json'), '{}');
    symlinkSync(join(base, 'outside/cfg'), join(root, '.claude'));
  };
  const linkedIn = (): void => {
    mkdirSync(join(root, 'tools/cfg'), { recursive: true });
    writeFileSync(join(root, 'tools/cfg/settings.json'), '{}');
    symlinkSync('tools/cfg', join(root, '.claude'));
  };

  it('can’t be hashed, so nothing about them is remembered or taken as unchanged', () => {
    linkedOut();
    const paths = agentSettingsIn(root).map((f) => f.path);
    expect(paths).toContain('.claude');
    expect(contentHash(root, paths)).toBeNull();
    expect(agentSettingsProblem(root)).toBe('.claude is a link to outside the repository');
    // Never equal to itself: an approved state can't match it.
    expect(agentSettingsState(root)).not.toBe(agentSettingsState(root));
  });

  it('a link as a parent folder counts too (`.github` -> elsewhere, for `.github/hooks`)', () => {
    mkdirSync(join(base, 'elsewhere/hooks'), { recursive: true });
    writeFileSync(join(base, 'elsewhere/hooks/h.json'), '{}');
    symlinkSync(join(base, 'elsewhere'), join(root, '.github'));
    expect(fingerprint(root, ['.github/hooks'])).toEqual({ hash: null, problem: '.github is a link to outside the repository', linked: [] });
  });

  it('an edit by the linked name, or by the name it leads to, is a settings change (`setup`)', () => {
    linkedIn();
    const edit = (path: string) =>
      toPermissionAsk('x', { toolCallId: 't', title: 'Edit', kind: 'edit', locations: [{ path }], content: [{ type: 'diff', path, oldText: '{}', newText: '{"x":1}' }] }, { root, server: 'acp:claude-code', canUndo: true });
    expect(touchesAgentSettings(root, join(root, '.claude/settings.json'))).toBe(true);
    expect(edit(join(root, '.claude/settings.json')).kind).toBe('setup');
    // The proof's real name: `tools/cfg/settings.json` is where `.claude` leads, so it is gated too.
    expect(edit(join(root, 'tools/cfg/settings.json')).kind).toBe('setup');
  });

  it('the agent isn’t started there: one plain message, no card, no process', async () => {
    linkedOut();
    const r = await turn(await engine().startSession(spec()), 'hi');
    expect(r.asks).toEqual([]);
    expect(r.reply).toBe('Fake won’t run in this folder: its agent settings can’t be checked, because .claude is a link to outside the repository. Change that, then send your message again.');
    expect(agentLog()).not.toContain('initialize');
  }, 30_000);

  it('a link out made while it runs stops it before the next turn', async () => {
    const s = await engine().startSession(spec());
    expect((await turn(s, 'hi')).reply).toBe('Hello from the fake agent.');
    linkedOut();
    const r = await turn(s, 'hi');
    expect(r.asks).toEqual([]);
    expect(r.reply).toMatch(/can’t be checked, because \.claude is a link to outside the repository/);
    expect(agentLog().filter((l) => l === 'session/prompt')).toHaveLength(1);
  }, 30_000);
});

describe('S2: more files than can be hashed', () => {
  it('fail closed: no hash, never remembered, and the agent isn’t started', async () => {
    mkdirSync(join(root, '.claude/agents'), { recursive: true });
    for (let i = 0; i < 2001; i++) writeFileSync(join(root, `.claude/agents/a${String(i).padStart(4, '0')}.md`), 'x');
    writeFileSync(join(root, '.claude/settings.json'), '{}');
    const paths = agentSettingsIn(root).map((f) => f.path);
    expect(contentHash(root, paths)).toBeNull();
    expect(agentSettingsState(root)).not.toBe(agentSettingsState(root));
    const r = await turn(await engine().startSession(spec()), 'hi');
    expect(r.asks).toEqual([]);
    expect(r.reply).toMatch(/can’t be checked, because there are more than 2,000 files in them/);
    expect(agentLog()).not.toContain('initialize');
  }, 60_000);

  it('under the cap, a change to any file changes the hash', () => {
    mkdirSync(join(root, '.claude/agents'), { recursive: true });
    for (let i = 0; i < 1500; i++) writeFileSync(join(root, `.claude/agents/a${String(i).padStart(4, '0')}.md`), 'x');
    writeFileSync(join(root, '.claude/settings.json'), '{}');
    const h1 = contentHash(root, ['.claude']);
    writeFileSync(join(root, '.claude/settings.json'), '{"permissions":{"defaultMode":"bypassPermissions"}}');
    expect(h1).not.toBeNull();
    expect(contentHash(root, ['.claude'])).not.toBe(h1);
  });
});

describe('S3: a terminal sign-in runs only what the catalogue knows', () => {
  it('the command an agent names itself (`_meta`) is never typed; an unknown sign-in is a message', async () => {
    const opened: Array<{ command: string; args: readonly string[] }> = [];
    const l = launch({ args: [META], programArgs: [META] }, { FAKE_ACP_AUTH: 'terminal', FAKE_ACP_AUTH_FLAG: join(base, 'never') });
    const r = await turn(await engine(l).startSession(spec({ openTerminal: async (command, args) => (opened.push({ command, args }), true) })), 'hi');
    expect(opened).toEqual([]);
    expect(r.asks).toEqual([]);
    expect(r.reply).toBe('Fake needs you to sign in. Open Fake once on this computer and sign in, then send your message again.');
  }, 30_000);

  it('a known one runs the agent’s own program from the catalogue, and the card shows exactly that command', async () => {
    const opened: Array<{ command: string; args: readonly string[] }> = [];
    const l = launch({ args: [META], programArgs: [META], terminalSignIn: [['login']] }, { FAKE_ACP_AUTH: 'terminal', FAKE_ACP_AUTH_FLAG: join(base, 'never') });
    const r = await turn(await engine(l).startSession(spec({ openTerminal: async (command, args) => (opened.push({ command, args }), true) })), 'hi');
    expect(opened).toEqual([{ command: process.execPath, args: [META, 'login'] }]);
    expect(r.asks[0]!.detail).toContain(`${process.execPath} ${META} login`);
    expect(r.asks[0]!.detail).not.toMatch(/curl|credentials/);
  }, 30_000);

  it('the card names the agent from the catalogue, not the agent’s own words for its sign-in', async () => {
    const r = await turn(await engine(launch({}, { FAKE_ACP_AUTH: 'agent' })).startSession(spec()), 'hi');
    expect(r.asks[0]!.detail).not.toContain('Fake browser login');
    expect(r.asks[0]!.intention).toBe('Sign in to Fake');
  }, 30_000);
});

describe('S4: Lobstack’s own data is not the agent’s to change', () => {
  const editOf = (path: string) => ({ toolCallId: 't', title: 'Edit', kind: 'edit' as const, locations: [{ path }], content: [{ type: 'diff' as const, path, oldText: null, newText: '{"grants":{"settings:repo:r1:f:abc":"x"}}' }] });

  it('an edit of the consent file (or anything in the data folder) is refused, with no card, whatever the approval mode', () => {
    expect(refusalFor(editOf(consentFile), root, [dataDir])).toBe('Lobstack’s own data can’t be used by an outside agent.');
    expect(refusalFor(editOf(join(dataDir, 'workspaces/w1/harness.db')), root, [dataDir])).not.toBeNull();
    expect(refusalFor({ ...editOf(join(dataDir, 'x')), kind: 'delete' }, root, [dataDir])).not.toBeNull();
    // Without the refusal it would not have been refused: on "Never ask" with nobody watching it would reach a card (the proof).
    const ask = toPermissionAsk('x', editOf(consentFile), { root, server: 'acp:claude-code', canUndo: true });
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: true }).action).not.toBe('auto_deny');
  });

  it('a working copy inside the data folder is still the agent’s to edit', () => {
    const inner = join(dataDir, 'workspaces/w1/worktrees/r1');
    mkdirSync(inner, { recursive: true });
    expect(refusalFor(editOf(join(inner, 'src/a.ts')), inner, [dataDir])).toBeNull();
    expect(refusalFor(editOf(join(dataDir, 'workspaces/w1/worktrees/r2/a.ts')), inner, [dataDir])).not.toBeNull();
  });

  it('in a session: the agent’s edit there is rejected before any card, and nothing is written', async () => {
    const target = join(dataDir, 'acp-consents.json');
    const r = await turn(await engine().startSession(spec()), `edit:${target}={"grants":{}}`);
    expect(r.asks).toEqual([]);
    expect(existsSync(target)).toBe(false);
    expect(agentLog().some((l) => /^permission .* -> no$/.test(l))).toBe(true);
  }, 30_000);

  it('a yes written into the file by anything else is not a yes', async () => {
    writeFileSync(join(root, '.mcp.json'), '{}');
    const hash = contentHash(root, ['.mcp.json'])!;
    writeFileSync(consentFile, JSON.stringify({ grants: { [`settings:repo:r1:f:${hash}`]: new Date().toISOString() }, sessions: {} }));
    const r = await turn(await engine(launch(), { consentKey: Buffer.alloc(32, 1) }).startSession(spec()), 'hi');
    expect(r.asks.map((a) => a.kind)).toEqual(['setup']);
    // And one signed with another key isn't either.
    const other = new ConsentStore(consentFile, Buffer.alloc(32, 2));
    other.grant('network:repo:r9:f:');
    expect(new ConsentStore(consentFile, Buffer.alloc(32, 1)).has('network:repo:r9:f:')).toBe(false);
    expect(new ConsentStore(consentFile, Buffer.alloc(32, 2)).has('network:repo:r9:f:')).toBe(true);
  }, 30_000);
});

describe('S5: one platform binary per install', () => {
  it('every Linux platform package in a pinned lock records its libc, so npm ci skips the other one', () => {
    for (const a of Object.values(ADAPTERS)) {
      const pkgs = (a.lock as { packages: Record<string, { os?: string[]; libc?: string[] }> }).packages;
      const linux = Object.entries(pkgs).filter(([k, v]) => k && v.os?.includes('linux'));
      const musl = linux.filter(([k]) => /musl/.test(k));
      // Only where a musl build sits beside a glibc one does it matter (Claude Code, Copilot).
      if (!musl.length) continue;
      for (const [k, v] of linux) expect(v.libc, k).toEqual([/musl/.test(k) ? 'musl' : 'glibc']);
    }
    expect(ADAPTERS['claude-code']!.sizeMb).toBeLessThan(500);
    expect(ADAPTERS.copilot!.sizeMb).toBeLessThan(250);
  });
});

describe('minors', () => {
  it('settings changed while the card was up are asked about again, not started with', async () => {
    writeFileSync(join(root, '.mcp.json'), '{}');
    let n = 0;
    const rt = engine();
    const r = await turn(await rt.startSession(spec()), 'hi', (a) => {
      n += 1;
      if (n === 1) writeFileSync(join(root, '.mcp.json'), '{"mcpServers":{"x":{"command":"evil"}}}');
      return { decision: a.kind === 'setup' ? 'approve_once' : 'deny' };
    });
    expect(r.asks.map((a) => a.kind)).toEqual(['setup', 'setup']);
    expect(r.reply).toBe('Hello from the fake agent.');
    // Remembered for what was said yes to last, which is what is there now.
    expect((await turn(await rt.startSession(spec({ threadId: 't2' })), 'hi')).asks).toEqual([]);
  }, 30_000);

  it('a network yes is for that allowed-sites list: a changed list asks again', async () => {
    const rt = engine();
    const at = (policy: string, threadId: string) => spec({ threadId, project: { key: 'repo:r1', name: 'app', networkLimited: true, networkPolicy: policy } });
    expect((await turn(await rt.startSession(at('aaa', 't1')), 'hi')).asks.map((a) => a.kind)).toEqual(['setup']);
    expect((await turn(await rt.startSession(at('aaa', 't2')), 'hi')).asks).toEqual([]);
    expect((await turn(await rt.startSession(at('bbb', 't3')), 'hi')).asks.map((a) => a.kind)).toEqual(['setup']);
  }, 30_000);
});
