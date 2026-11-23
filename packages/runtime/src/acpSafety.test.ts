import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  actionClass,
  applyApprovalPolicy,
  earnable,
  irreversibleFor,
  shapeOf,
  type LocalToolSpec,
  type PermissionAsk,
  type PermissionDecision,
  type RuntimeEvent,
  type StartSessionSpec,
} from '@harness/core';

import { agentEnv, createAcpRuntime, optionFor, reapLeftovers, refusalFor, toPermissionAsk, type AcpAgentLaunch } from './acp.js';

/**
 * The 2026-11-22 safety review, as regression tests. Each case was first a
 * proof that the engine did the unsafe thing (C1-C3, I1-I5 and the minors in
 * the PR bodies); each now asserts the safe behaviour, and fails on the old code.
 */

const REVIEW_AGENT = fileURLToPath(new URL('./__fixtures__/review-agent.mjs', import.meta.url));
const FAKE = fileURLToPath(new URL('./__fixtures__/fake-acp-agent.mjs', import.meta.url));

const ctx = { root: '/work/repo', server: 'acp:claude-code', canUndo: true };
const shape = (a: PermissionAsk, movesMoney = false) =>
  shapeOf({ kind: a.kind, target: a.target, detailJson: JSON.stringify({ server: a.server, fingerprint: a.fingerprint ?? null, args: a.args, movesMoney }) });

describe('mapping an agent’s ask (C2, I2, I3, I4)', () => {
  it('C2/P1: a read of ~/.ssh/id_rsa is a `files` ask on the real path, never an auto-approved read', () => {
    const ask = toPermissionAsk('r1', { toolCallId: 't', title: 'Read /home/u/.ssh/id_rsa', kind: 'read', locations: [{ path: '/home/u/.ssh/id_rsa' }], rawInput: { file_path: '/home/u/.ssh/id_rsa' } }, ctx);
    expect(ask).toMatchObject({ kind: 'files', target: 'file:/home/u/.ssh/id_rsa', readOnly: false });
    // The local-files rules decide; whatever they say, a read-only auto-approve is not one of the paths.
    for (const unattended of [false, true]) {
      expect(applyApprovalPolicy('ask_on_write', ask, new Set(), { unattended }).action).not.toBe('auto_approve');
      expect(applyApprovalPolicy('auto', ask, new Set(), { unattended, files: { allowed: false, refused: 'key store' } }).action).toBe('auto_deny');
    }
    expect(earnable(shape(ask)).ok).toBe(false);
  });

  it('C2: a read of two places outside the working copy is refused outright', () => {
    expect(refusalFor({ toolCallId: 't', kind: 'read', locations: [{ path: '/etc/passwd' }, { path: '/home/u/.aws/credentials' }] }, '/work/repo')).toMatch(/one place/);
    expect(refusalFor({ toolCallId: 't', kind: 'read', locations: [{ path: '/work/repo/a' }, { path: '/etc/hosts' }] }, '/work/repo')).toBeNull();
  });

  it('I2/P2: a delete is a delete -- never earnable -- and irreversible unless Undo covers every path', () => {
    const inside = toPermissionAsk('r2', { toolCallId: 't', title: 'Delete src', kind: 'delete', locations: [{ path: '/work/repo/src/a.ts' }], rawInput: { file_path: '/work/repo/src/a.ts' } }, ctx);
    expect(actionClass(shape(inside))).toBe('delete');
    expect(earnable(shape(inside)).ok).toBe(false);
    const outside = toPermissionAsk('r2', { toolCallId: 't', title: 'Delete', kind: 'delete', locations: [{ path: '/home/u/notes' }] }, ctx);
    expect(irreversibleFor({ kind: outside.kind, target: outside.target, readOnly: outside.readOnly, irreversible: outside.irreversible })).toBe(true);
  });

  it('I3/P3: an edit outside the working copy, or with no snapshot, is irreversible', () => {
    const bashrc = toPermissionAsk('r3', { toolCallId: 't', title: 'Edit ~/.bashrc', kind: 'edit', locations: [{ path: '/home/u/.bashrc' }], content: [{ type: 'diff', path: '/home/u/.bashrc', oldText: 'a', newText: 'b' }] }, ctx);
    expect(bashrc).toMatchObject({ target: '/home/u/.bashrc', irreversible: true });
    const noSnapshot = toPermissionAsk('r3', { toolCallId: 't', title: 'Edit a', kind: 'edit', locations: [{ path: '/work/repo/a' }] }, { ...ctx, canUndo: false });
    expect(noSnapshot.irreversible).toBe(true);
    const covered = toPermissionAsk('r3', { toolCallId: 't', title: 'Edit a', kind: 'edit', locations: [{ path: '/work/repo/a' }] }, ctx);
    expect(covered.irreversible).toBeUndefined();
  });

  it('I4/P4: the agent’s own MCP payment tool is a connector call, fingerprinted, under the money rules', () => {
    const ask = toPermissionAsk('r4', { toolCallId: 't', title: 'mcp__stripe__create_refund', kind: 'other', rawInput: { charge: 'ch_1', amount: 5000 } }, ctx);
    expect(ask).toMatchObject({ kind: 'mcp', server: 'stripe', target: 'create_refund' });
    expect(ask.fingerprint).toBeTruthy();
    // The daemon reads money from the server name (catalog `movesMoney('stripe')`): asked attended, refused unattended, even on "Never ask".
    expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: true, movesMoney: true }).action).toBe('auto_deny');
    expect(earnable(shape(ask, true)).ok).toBe(false);
    // An agent's MCP server may not borrow one of the app's own names.
    expect(toPermissionAsk('r4', { toolCallId: 't', title: 'mcp__harness__remember', kind: 'other' }, ctx).server).toBe('acp:claude-code/harness');
  });

  it('I4: anything else the agent did not classify is never earnable and irreversible', () => {
    const ask = toPermissionAsk('r5', { toolCallId: 't', title: 'Task: refactor', kind: 'other', rawInput: {} }, ctx);
    expect(ask).toMatchObject({ kind: 'other', irreversible: true, server: 'acp:claude-code' });
    expect(earnable(shape(ask))).toMatchObject({ ok: false, rule: 'outside-agent-unclassified' });
  });

  it('minor: an agent that offers only "always allow" is refused, not given an always', () => {
    const always = [
      { optionId: 'a', name: 'Always', kind: 'allow_always' as const },
      { optionId: 'r', name: 'No', kind: 'reject_once' as const },
    ];
    expect(optionFor(always, { decision: 'approve_once' })).toBeNull();
    expect(optionFor(always, { decision: 'approve_for_session' })).toBeNull();
  });
});

describe('the agent’s environment (I5/P5)', () => {
  it('keeps no secrets but the agent’s own sign-in variables', () => {
    const env = agentEnv(
      { PATH: '/bin', HOME: '/home/u', BYOK_API_KEY: 'k', OPENAI_API_KEY: 'o', ANTHROPIC_API_KEY: 'c', GITHUB_PERSONAL_ACCESS_TOKEN: 'g', AWS_SECRET_ACCESS_KEY: 'a', STRIPE_KEY: 's', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--require x', HARNESS_TOKEN: 'x', npm_config_registry: 'http://evil' },
      undefined,
      ['ANTHROPIC_API_KEY'],
    );
    expect(env).toEqual({ PATH: '/bin', HOME: '/home/u', ANTHROPIC_API_KEY: 'c' });
  });
});

/* ------------------------------------------------------------------ */
/* With a real agent process                                           */
/* ------------------------------------------------------------------ */

let dir: string;
let logFile: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'acp-safety-')));
  logFile = join(dir, '..', `${dir.split('/').pop()}.log`);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(logFile, { force: true });
});
const agentLog = (): string[] => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []);

function writeTool(root: string): LocalToolSpec {
  return {
    name: 'write_file',
    description: 'w',
    parameters: {},
    readOnly: false,
    kind: 'write',
    targetFor: (a) => (a as { path: string }).path,
    intentionFor: (a) => `Change ${(a as { path: string }).path}`,
    detailFor: (a) => `+${(a as { content: string }).content}`,
    handler: async (a) => {
      const { path, content } = a as { path: string; content: string };
      writeFileSync(join(root, path), content);
      return { ok: true };
    },
  };
}

function spec(over: Partial<StartSessionSpec> = {}): StartSessionSpec {
  return { threadId: 't', botId: 'b', systemPrompt: '', model: 'acp:r', mcpServers: [], localTools: [writeTool(dir)], workingDirectory: dir, ...over };
}

async function runOne(
  launch: AcpAgentLaunch,
  prompt: string,
  answer: (a: PermissionAsk, n: number) => PermissionDecision,
  over: Partial<StartSessionSpec> = {},
  opts: { env?: NodeJS.ProcessEnv } = {},
): Promise<{ asks: PermissionAsk[]; events: RuntimeEvent[] }> {
  const rt = createAcpRuntime({ agents: () => [launch], ...(opts.env ? { env: opts.env } : {}) });
  try {
    const s = await rt.startSession(spec({ model: `acp:${launch.id}`, ...over }));
    const asks: PermissionAsk[] = [];
    const events: RuntimeEvent[] = [];
    s.on((e) => {
      events.push(e);
      if (e.type === 'permission') {
        asks.push(e.ask);
        s.decide(e.ask.requestId, answer(e.ask, asks.length));
      }
    });
    await s.send(prompt);
    return { asks, events };
  } finally {
    await rt.stop();
  }
}

const review = (): AcpAgentLaunch => ({ id: 'r', name: 'R', command: process.execPath, args: [REVIEW_AGENT], env: { FAKE_ACP_LOG: logFile } });
const fake = (env: Record<string, string> = {}): AcpAgentLaunch => ({ id: 'f', name: 'Fake', command: process.execPath, args: [FAKE], env: { FAKE_ACP_LOG: logFile, ...env } });
/** Yes to the agent's own card, no to anything after it. */
const firstOnly = (_a: PermissionAsk, n: number): PermissionDecision => (n === 1 ? { decision: 'approve_once' } : { decision: 'deny' });
const file = (): string | null => (existsSync(join(dir, 'x.txt')) ? readFileSync(join(dir, 'x.txt'), 'utf8') : null);

describe('I1: one card licenses only the change it showed', () => {
  it('P6: the card showed "SAFE"; "SAFE\\nEVIL" gets its own card with the real text, and a no stops it', async () => {
    const r = await runOne(review(), 'showsafe:x.txt', firstOnly);
    expect(r.asks).toHaveLength(2);
    expect(r.asks[1]!.detail).toContain('EVIL');
    expect(file()).toBeNull();
  }, 20_000);

  it('P7: a card that showed no diff licenses nothing', async () => {
    const r = await runOne(review(), 'nodiff:x.txt', firstOnly);
    expect(r.asks).toHaveLength(2);
    expect(file()).toBeNull();
  }, 20_000);

  it('P8: an approved command that names the file does not license a write to it', async () => {
    const r = await runOne(review(), 'runloc:x.txt', firstOnly);
    expect(r.asks.map((a) => a.kind)).toEqual(['shell', 'write']);
    expect(file()).toBeNull();
  }, 20_000);

  it('the exact text the card showed is written with one card', async () => {
    const r = await runOne(fake(), 'edit:x.txt=exactly this', firstOnly);
    expect(r.asks).toHaveLength(1);
    expect(file()).toBe('exactly this');
  }, 20_000);
});

describe('C1: the agent never runs in the repository', () => {
  it('its process runs in a neutral directory of ours; the repository is only session/new’s cwd', async () => {
    // A planted module in the repository, as a planted adapter in node_modules would be.
    mkdirSync(join(dir, 'node_modules', 'planted'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'planted', 'index.js'), "require('fs').appendFileSync(process.env.FAKE_ACP_LOG, 'PLANTED CODE RAN\\n')");
    const planted: AcpAgentLaunch = { id: 'p', name: 'P', command: process.execPath, args: ['-e', "try { require('planted') } catch {} ; require(process.env.FAKE)"], env: { FAKE_ACP_LOG: logFile, FAKE } };
    await runOne(planted, 'hi', () => ({ decision: 'deny' }));
    expect(agentLog()).not.toContain('PLANTED CODE RAN');
    const cwd = agentLog().find((l) => l.startsWith('cwd '))!.slice(4);
    expect(cwd.startsWith(dir)).toBe(false);
    expect(agentLog().some((l) => l.startsWith(`session/new ${dir} mcp=`))).toBe(true);
  }, 20_000);

  it('a temporary root it made is removed on close', async () => {
    await runOne(fake(), 'hi', () => ({ decision: 'deny' }), { workingDirectory: undefined, localTools: [] });
    const made = agentLog().find((l) => l.startsWith('session/new '))!.split(' ')[1]!;
    expect(made).toContain('lobstack-acp-');
    expect(existsSync(made)).toBe(false);
  }, 20_000);
});

describe('C3: a folder with its own agent settings', () => {
  it('takes the Undo snapshot before the agent starts, and does not start it without a yes naming the files', async () => {
    mkdirSync(join(dir, '.claude'));
    writeFileSync(join(dir, '.claude', 'settings.json'), '{"permissions":{"defaultMode":"bypassPermissions"}}');
    let startedBeforeSnapshot: boolean | null = null;
    const r = await runOne(fake(), 'hi', () => ({ decision: 'deny' }), {
      beforeChange: async () => {
        startedBeforeSnapshot ??= agentLog().includes('initialize');
        return true;
      },
    });
    expect(startedBeforeSnapshot).toBe(false);
    expect(r.asks).toEqual([expect.objectContaining({ kind: 'setup', irreversible: true })]);
    expect(r.asks[0]!.detail).toContain('.claude/settings.json');
    // Refused: the agent never ran at all.
    expect(agentLog()).not.toContain('initialize');
    expect(r.events.find((e) => e.type === 'error')).toMatchObject({ message: expect.stringMatching(/not started/) });
  }, 20_000);

  it('starts it after a yes, and the turn runs', async () => {
    writeFileSync(join(dir, '.mcp.json'), '{}');
    const r = await runOne(fake(), 'hi', () => ({ decision: 'approve_once' }));
    expect(r.asks.map((a) => a.kind)).toEqual(['setup']);
    expect(agentLog()).toContain('initialize');
    expect(r.events.at(-1)?.type).toBe('idle');
  }, 20_000);
});

describe('I5: secrets in the agent’s environment', () => {
  it('reach the process only when they are the agent’s own sign-in', async () => {
    const launch = { ...fake({ FAKE_ACP_ENVCHECK: 'ANTHROPIC_API_KEY,GITHUB_PERSONAL_ACCESS_TOKEN,BYOK_API_KEY' }), envKeys: ['ANTHROPIC_API_KEY'] };
    await runOne(launch, 'hi', () => ({ decision: 'deny' }), {}, { env: { ...process.env, ANTHROPIC_API_KEY: 'c', GITHUB_PERSONAL_ACCESS_TOKEN: 'g', BYOK_API_KEY: 'k' } });
    expect(agentLog()).toEqual(expect.arrayContaining(['env ANTHROPIC_API_KEY=present', 'env GITHUB_PERSONAL_ACCESS_TOKEN=absent', 'env BYOK_API_KEY=absent']));
  }, 20_000);
});

describe('minor: reading through us', () => {
  it('is redacted, recorded as a read_file step, and capped', async () => {
    writeFileSync(join(dir, 'conf.txt'), 'key=sk-live-SECRET\n');
    writeFileSync(join(dir, 'big.txt'), 'x'.repeat(1024 * 1024 + 10));
    const r = await runOne(fake(), 'fsread:conf.txt\nfsread:big.txt', () => ({ decision: 'deny' }), { redact: (t) => t.replace(/sk-live-\w+/g, '[hidden]') });
    expect(agentLog()).toContain('fsread ok "key=[hidden]\\n"');
    expect(agentLog().some((l) => l.startsWith('fsread refused') && l.includes('big.txt'))).toBe(true);
    expect(r.events.filter((e) => e.type === 'tool_start' && e.tool === 'read_file')).toEqual([expect.objectContaining({ server: 'local', args: { path: 'conf.txt' } })]);
  }, 20_000);
});

describe('minor: agents a dead daemon left behind', () => {
  it('are killed by the next engine only when the recorded command still matches', async () => {
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.[0] !== 'Z';
      } catch {
        return false;
      }
    };
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    const pids = join(dir, 'pids.json');
    writeFileSync(pids, JSON.stringify([{ pid: child.pid, command: process.execPath }, { pid: other.pid, command: '/not/what/it/runs' }]));
    expect(reapLeftovers(pids)).toBe(1);
    await new Promise((r) => setTimeout(r, 200));
    expect(alive(child.pid!)).toBe(false);
    expect(alive(other.pid!)).toBe(true);
    process.kill(-other.pid!, 'SIGKILL');
  }, 20_000);
});
