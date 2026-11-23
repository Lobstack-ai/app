import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, LocalToolSpec, PermissionAsk, PermissionDecision, RuntimeEvent, RuntimeSession, StartSessionSpec } from '@harness/core';

import { createAcpRuntime, optionFor, toPermissionAsk, type AcpAgentLaunch } from './acp.js';

/**
 * The outside-agent engine against a real ACP agent process: the fake one in
 * __fixtures__, which does exactly what its prompt says. No real CLI is used.
 */

const FAKE = fileURLToPath(new URL('./__fixtures__/fake-acp-agent.mjs', import.meta.url));

let dir: string;
let logFile: string;
let runtimes: AgentRuntime[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'acp-test-'));
  logFile = join(dir, 'agent.log');
  runtimes = [];
});

afterEach(async () => {
  await Promise.all(runtimes.map((r) => r.stop()));
  rmSync(dir, { recursive: true, force: true });
});

function launch(env: Record<string, string> = {}): AcpAgentLaunch {
  return { id: 'fake', name: 'Fake agent', command: process.execPath, args: [FAKE], env: { FAKE_ACP_LOG: logFile, ...env } };
}

function runtime(opts: { env?: Record<string, string>; permissionTimeoutMs?: number } = {}): AgentRuntime {
  const r = createAcpRuntime({ agents: () => [launch(opts.env)], ...(opts.permissionTimeoutMs ? { permissionTimeoutMs: opts.permissionTimeoutMs } : {}) });
  runtimes.push(r);
  return r;
}

/** A stand-in for the daemon's guarded `write_file`: what it was asked to write is recorded. */
function writeFileTool(root: string, writes: string[]): LocalToolSpec {
  return {
    name: 'write_file',
    description: 'write',
    parameters: {},
    readOnly: false,
    kind: 'write',
    targetFor: (a) => (a as { path: string }).path,
    intentionFor: (a) => `Change ${(a as { path: string }).path}`,
    detailFor: (a) => `+${(a as { content: string }).content}`,
    handler: async (a) => {
      const { path, content } = a as { path: string; content: string };
      writes.push(path);
      writeFileSync(join(root, path), content);
      return { ok: true };
    },
  };
}

function spec(over: Partial<StartSessionSpec> = {}): StartSessionSpec {
  return { threadId: 't', botId: 'b', systemPrompt: 'You are Ops.', model: 'acp:fake', mcpServers: [], localTools: [], workingDirectory: dir, ...over };
}

/** Run one turn, answering each ask with `answer`; returns everything the session emitted. */
async function turn(
  session: RuntimeSession,
  prompt: string,
  answer: (ask: PermissionAsk) => PermissionDecision | null = () => ({ decision: 'approve_once' }),
): Promise<RuntimeEvent[]> {
  const events: RuntimeEvent[] = [];
  const off = session.on((e) => {
    events.push(e);
    if (e.type === 'permission') {
      const d = answer(e.ask);
      if (d) session.decide(e.ask.requestId, d);
    }
  });
  await session.send(prompt);
  off();
  return events;
}

const agentLog = (): string[] => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []);
const asks = (events: RuntimeEvent[]): PermissionAsk[] => events.flatMap((e) => (e.type === 'permission' ? [e.ask] : []));

describe('an outside agent over ACP', () => {
  it('streams its reply and thinking, ends the turn with usage, message and idle', async () => {
    const s = await runtime().startSession(spec());
    expect(s.sessionId).toMatch(/^fake:fake-\d+-1$/);
    const events = await turn(s, 'Say hello.');
    const types = events.map((e) => e.type);
    expect(types).toContain('thinking_delta');
    expect(events.filter((e) => e.type === 'text_delta').map((e) => (e as { text: string }).text).join('')).toBe('Hello from the fake agent.');
    expect(types.slice(-3)).toEqual(['usage', 'message', 'idle']);
    const usage = events.find((e) => e.type === 'usage') as Extract<RuntimeEvent, { type: 'usage' }>;
    // Spent on the person's own account, at a cost nobody told us: unknown, not free.
    expect(usage.usage).toMatchObject({ model: 'acp:fake', costUsd: 0, costBasis: 'unpriced', route: { engine: 'acp', model: 'acp:fake' } });
    expect(agentLog()).toContain(`session/new ${dir} mcp=`);
  }, 20_000);

  it('passes who the agent is in the first turn only, since ACP has no system prompt', async () => {
    const s = await runtime().startSession(spec());
    const first = await turn(s, 'hi');
    expect((first.find((e) => e.type === 'message') as { text: string }).text).toBe('Hello from the fake agent.');
    await turn(s, 'again');
    expect(agentLog().filter((l) => l === 'session/prompt')).toHaveLength(2);
  }, 20_000);

  it('reports a cost in dollars as the agent’s estimate', async () => {
    const s = await runtime().startSession(spec());
    const events = await turn(s, 'cost:0.042');
    const usage = events.find((e) => e.type === 'usage') as Extract<RuntimeEvent, { type: 'usage' }>;
    expect(usage.usage).toMatchObject({ costUsd: 0.042, costBasis: 'estimated' });
  }, 20_000);

  it('lists only the agents it was given, as outside agents', async () => {
    const models = await runtime().models();
    expect(models).toEqual([expect.objectContaining({ id: 'acp:fake', name: 'Fake agent', outsideAgent: true, inputUsdPerMTok: 0 })]);
  });

  it('refuses to start an agent it was not given', async () => {
    await expect(runtime().startSession(spec({ model: 'acp:nope' }))).rejects.toThrow(/not installed/);
  });
});

describe('asking first', () => {
  it('puts every change to the daemon as a well-formed ask, and a yes lets it happen', async () => {
    const writes: string[] = [];
    let snapshots = 0;
    const s = await runtime().startSession(spec({ localTools: [writeFileTool(dir, writes)], beforeChange: async () => void (snapshots += 1) }));
    const events = await turn(s, 'edit:notes.md=hello world\nrun:npm test');
    const [edit, run] = asks(events);
    expect(edit).toMatchObject({ kind: 'write', target: 'notes.md', readOnly: false, server: 'acp:fake', intention: 'Edit notes.md' });
    expect(edit!.detail).toContain('+hello world');
    expect(run).toMatchObject({ kind: 'shell', target: 'npm test', detail: 'npm test', readOnly: false });
    // The step exists before its card, so the card belongs to that call.
    const startIdx = events.findIndex((e) => e.type === 'tool_start' && e.toolCallId === edit!.toolCallId);
    expect(startIdx).toBeGreaterThanOrEqual(0);
    expect(startIdx).toBeLessThan(events.findIndex((e) => e.type === 'permission'));
    // Written through OUR guarded tool, once, with no second card for the same change.
    expect(writes).toEqual(['notes.md']);
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe('hello world');
    expect(asks(events)).toHaveLength(2);
    expect(agentLog()).toContain('ran npm test');
    // Undo's snapshot: once before the agent was started, once before the turn.
    expect(snapshots).toBe(2);
  }, 20_000);

  it('a no stops the action', async () => {
    const writes: string[] = [];
    const s = await runtime().startSession(spec({ localTools: [writeFileTool(dir, writes)] }));
    const events = await turn(s, 'edit:notes.md=nope\nrun:rm -rf /', () => ({ decision: 'deny' }));
    expect(asks(events)).toHaveLength(2);
    expect(writes).toEqual([]);
    expect(existsSync(join(dir, 'notes.md'))).toBe(false);
    expect(agentLog()).not.toContain('ran rm -rf /');
    expect(agentLog().filter((l) => l.startsWith('permission '))).toEqual([expect.stringMatching(/-> no$/), expect.stringMatching(/-> no$/)]);
    expect(events.filter((e) => e.type === 'tool_end').every((e) => !(e as { ok: boolean }).ok)).toBe(true);
  }, 20_000);

  it('makes 0 file changes through us without an ask: a write it did not ask about gets its own card', async () => {
    const writes: string[] = [];
    const s = await runtime().startSession(spec({ localTools: [writeFileTool(dir, writes)] }));
    const denied = await turn(s, 'fswrite:sneaky.txt=boo', () => ({ decision: 'deny' }));
    expect(asks(denied)).toEqual([expect.objectContaining({ kind: 'write', target: 'sneaky.txt', detail: '+boo' })]);
    expect(existsSync(join(dir, 'sneaky.txt'))).toBe(false);
    expect(agentLog().some((l) => /^fswrite refused sneaky\.txt: .*The change was not approved, so nothing was written\.$/.test(l))).toBe(true);

    const approved = await turn(s, 'fswrite:sneaky.txt=ok');
    expect(asks(approved)).toHaveLength(1);
    expect(readFileSync(join(dir, 'sneaky.txt'), 'utf8')).toBe('ok');
  }, 20_000);

  it('asks again when what it writes is not what its card showed', async () => {
    const writes: string[] = [];
    const s = await runtime().startSession(spec({ localTools: [writeFileTool(dir, writes)] }));
    // Approve the edit card for a.md, then a write to a.md with different text arrives.
    const events = await turn(s, 'edit:a.md=shown text\nfswrite:a.md=something else', (ask) =>
      ask.detail.includes('something else') ? { decision: 'deny' } : { decision: 'approve_once' },
    );
    expect(asks(events)).toHaveLength(2);
    expect(readFileSync(join(dir, 'a.md'), 'utf8')).toBe('shown text');
  }, 20_000);

  it('refuses a file outside the working copy without saying where it led', async () => {
    const s = await runtime().startSession(spec({ localTools: [writeFileTool(dir, [])] }));
    const events = await turn(s, 'fswrite:../escape.txt=x');
    expect(asks(events)).toEqual([]);
    expect(agentLog().some((l) => /^fswrite refused \.\.\/escape\.txt: .*Only files in the working copy can be changed\.$/.test(l))).toBe(true);
  }, 20_000);

  it('without our guarded file tools, does not offer the agent file access at all', async () => {
    const s = await runtime().startSession(spec());
    const events = await turn(s, 'fswrite:x.txt=1');
    expect(asks(events)).toEqual([]);
    expect(existsSync(join(dir, 'x.txt'))).toBe(false);
  }, 20_000);

  it('passes "for this session" on as allow-once: the daemon keeps the rule, the agent keeps asking', async () => {
    const s = await runtime().startSession(spec());
    await turn(s, 'run:ls', () => ({ decision: 'approve_for_session' }));
    expect(agentLog().some((l) => /^permission call_\d+ -> yes$/.test(l))).toBe(true);
    expect(agentLog().some((l) => l.endsWith('-> always'))).toBe(false);
  }, 20_000);

  it('a timeout denies, and ends the turn with the reason', async () => {
    const s = await runtime({ permissionTimeoutMs: 300 }).startSession(spec());
    const events = await turn(s, 'run:deploy', () => null);
    expect(agentLog()).not.toContain('ran deploy');
    expect(agentLog().some((l) => /^permission call_\d+ -> no$/.test(l))).toBe(true);
    const err = events.find((e) => e.type === 'error') as { message: string } | undefined;
    expect(err?.message).toMatch(/Nobody answered "Run deploy" within 1 seconds?, so it was refused/);
  }, 20_000);

  it('marks a change the agent made without asking, on the step', async () => {
    const s = await runtime().startSession(spec());
    const events = await turn(s, 'rogue:r.txt=x');
    const end = events.find((e) => e.type === 'tool_end') as { result: string };
    expect(end.result).toMatch(/Ran without asking first/);
  }, 20_000);
});

describe('stopping', () => {
  it('interrupt cancels the turn and releases what was waiting', async () => {
    const s = await runtime().startSession(spec());
    const events: RuntimeEvent[] = [];
    s.on((e) => events.push(e));
    const sent = s.send('hang');
    await new Promise((r) => setTimeout(r, 300));
    await s.interrupt();
    await sent;
    expect(events.at(-1)?.type).toBe('idle');
    expect(agentLog()).toContain('session/cancel');
  }, 20_000);

  it('kills the agent and what it started on close, and on stop: no orphans', async () => {
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
      } catch {
        return false;
      }
      // A dead process whose parent is gone waits as a zombie for PID 1 to reap it; some sandboxes never do.
      try {
        return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.[0] !== 'Z';
      } catch {
        return true;
      }
    };
    const pidA = join(dir, 'a.pid');
    const rt = runtime({ env: { FAKE_ACP_PIDFILE: pidA } });
    const a = await rt.startSession(spec());
    const [agentPid, childPid] = readFileSync(pidA, 'utf8').split(' ').map(Number) as [number, number];
    expect(alive(agentPid) && alive(childPid)).toBe(true);
    await a.close();
    expect(alive(agentPid)).toBe(false);
    await new Promise((r) => setTimeout(r, 100));
    expect(alive(childPid)).toBe(false);

    const pidB = join(dir, 'b.pid');
    const rt2 = runtime({ env: { FAKE_ACP_PIDFILE: pidB } });
    await rt2.startSession(spec());
    const [agentB, childB] = readFileSync(pidB, 'utf8').split(' ').map(Number) as [number, number];
    await rt2.stop();
    await new Promise((r) => setTimeout(r, 100));
    expect(alive(agentB) || alive(childB)).toBe(false);
  }, 20_000);
});

describe('picking a conversation back up', () => {
  it('resumes with a new agent process when the agent can, and refuses another agent’s id', async () => {
    const env = { FAKE_ACP_STATE: join(dir, 'state') };
    const rt = runtime({ env });
    const first = await rt.startSession(spec());
    const id = first.sessionId;
    await first.close();

    const again = await rt.resumeSession(id, spec());
    expect(again.sessionId).toBe(id);
    expect(agentLog()).toContain(`session/resume ${id.slice('fake:'.length)}`);
    await expect(rt.resumeSession(id, spec({ model: 'acp:other' }))).rejects.toThrow(/different outside agent/);
    await expect(rt.resumeSession('fake:missing', spec())).rejects.toThrow();
  }, 20_000);
});

describe('the mapping', () => {
  it('never sends allow_always for a yes when allow_once is offered, and rejects with reject_once', () => {
    const opts = [
      { optionId: 'a', name: 'Always', kind: 'allow_always' as const },
      { optionId: 'o', name: 'Once', kind: 'allow_once' as const },
      { optionId: 'r', name: 'No', kind: 'reject_once' as const },
    ];
    expect(optionFor(opts, { decision: 'approve_for_session' })).toBe('o');
    expect(optionFor(opts, { decision: 'approve_once' })).toBe('o');
    expect(optionFor(opts, { decision: 'deny' })).toBe('r');
    expect(optionFor(opts, { decision: 'no_user' })).toBe('r');
    expect(optionFor(opts, { decision: 'simulate', result: 'x' })).toBe('r');
    expect(optionFor([{ optionId: 'o', name: 'Once', kind: 'allow_once' }], { decision: 'deny' })).toBeNull();
  });

  it('never takes read-only from the agent’s label, and treats an unknown kind as a change', () => {
    const ctx = { root: '/w', server: 'acp:x', canUndo: true };
    // A read is a `files` ask on the real path, which the daemon's local-files rules decide.
    expect(toPermissionAsk('1', { toolCallId: 'c', kind: 'read', title: 'Read a', locations: [{ path: '/w/a' }] }, ctx)).toMatchObject({ kind: 'files', target: 'file:/w/a', readOnly: false });
    expect(toPermissionAsk('1', { toolCallId: 'c', kind: 'search', title: 'Find' }, ctx)).toMatchObject({ kind: 'other', readOnly: false });
    expect(toPermissionAsk('1', { toolCallId: 'c', kind: 'other', title: 'list_files' }, ctx)).toMatchObject({ kind: 'other', readOnly: false, irreversible: true });
    expect(toPermissionAsk('1', { toolCallId: 'c', title: 'mystery' }, ctx).readOnly).toBe(false);
    expect(toPermissionAsk('1', { toolCallId: 'c', kind: 'fetch', title: 'Fetch', rawInput: { url: 'https://x.test' } }, ctx)).toMatchObject({ kind: 'url', target: 'https://x.test' });
    // A delete with no Undo snapshot behind it cannot be taken back.
    expect(toPermissionAsk('1', { toolCallId: 'c', kind: 'delete', title: 'Delete', locations: [{ path: '/w/a' }] }, { ...ctx, canUndo: false }).irreversible).toBe(true);
    expect(toPermissionAsk('1', { toolCallId: 'c', kind: 'delete', title: 'Delete', locations: [{ path: '/w/a' }] }, ctx).irreversible).toBeUndefined();
  });

});
