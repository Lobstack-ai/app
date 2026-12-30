import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OUTSIDE_APP_KEY_ENV, OUTSIDE_APP_PREFIX, type Id } from '@harness/core';
import { OutsideLinkHub, createMockRuntime, createOutsideAppRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';

vi.mock('node:crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:crypto')>();
  return { ...real, timingSafeEqual: vi.fn(real.timingSafeEqual) };
});
import * as crypto from 'node:crypto';

import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { KEY_REFUSED, OutsideDoor, agentKeyMatches, clientName, hashAgentKey, makeAgentKey } from './outsideMcp.js';
import { outsideAccessHandlers } from './rpcOutsideAccess.js';
import type { RpcDeps } from './rpc.js';
import { RuntimeHost } from './runtimeHost.js';
import { seedIfEmpty } from './seed.js';
import { memoryVault } from './vault.js';

let root: string;
let store: Store;
let bus: EventBus;
let orchestrator: Orchestrator;
let runtime: RuntimeHost;
let door: OutsideDoor;
let botId: Id;
const children: ChildProcessWithoutNullStreams[] = [];

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'outside-app-'));
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  bus = new EventBus();
  const hub = new OutsideLinkHub();
  runtime = new RuntimeHost(createMockRuntime({ speed: 0 }), [{ prefix: OUTSIDE_APP_PREFIX, runtime: createOutsideAppRuntime({ hub }) }]);
  await runtime.start();
  orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: root, attachmentDir: root });
  seedIfEmpty(store, bus);
  botId = store.bots.list()[0]!.id;
  door = await OutsideDoor.open({ dir: join(root, 'outside-apps'), hub, find: (id) => (store.bots.get(id) ? { store, orchestrator, bus } : null) });
});

afterEach(async () => {
  for (const c of children.splice(0)) c.kill();
  await door.close();
  await orchestrator.shutdown();
  await runtime.stop();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const deps = (): RpcDeps => ({ store, outsideDoor: door }) as unknown as RpcDeps;

/** A fake MCP client: the outside app, running the real bridge with the app's own Node. */
class FakeClient {
  private buf = '';
  private seq = 0;
  private readonly waiting = new Map<number, (m: Record<string, unknown>) => void>();
  readonly proc: ChildProcessWithoutNullStreams;
  stderr = '';
  exited: Promise<number | null>;
  constructor(env: Record<string, string>, args: string[] = ['--agent', botId]) {
    this.proc = spawn(door.node, [door.script, ...args], { env: { PATH: process.env.PATH ?? '', ...env } });
    children.push(this.proc);
    this.proc.stdout.setEncoding('utf8');
    this.proc.stderr.on('data', (d) => (this.stderr += String(d)));
    this.exited = new Promise((r) => this.proc.on('exit', (code) => r(code)));
    this.proc.stdout.on('data', (d: string) => {
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        const m = JSON.parse(line) as Record<string, unknown>;
        const w = this.waiting.get(m.id as number);
        if (w) {
          this.waiting.delete(m.id as number);
          w(m);
        }
      }
    });
  }
  request(method: string, params: unknown = {}): Promise<Record<string, unknown>> {
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }
  async start(name = 'claude-code'): Promise<Record<string, unknown>> {
    const init = await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '9.9.9' } });
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    return init;
  }
  async call(name: string, args: unknown): Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean }> {
    const r = await this.request('tools/call', { name, arguments: args });
    return r.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
  }
  close(): void {
    this.proc.stdin.end();
  }
}

/** The door's own line protocol, spoken directly: what is refused, and how. */
function hello(line: string): Promise<{ answer: Record<string, unknown> | null; closed: boolean }> {
  return new Promise((resolve) => {
    const s = connect(door.port, '127.0.0.1');
    let buf = '';
    s.setEncoding('utf8');
    s.on('connect', () => s.write(`${line}\n`));
    s.on('data', (d: string) => (buf += d));
    s.on('close', () => {
      const first = buf.split('\n')[0];
      resolve({ answer: first ? (JSON.parse(first) as Record<string, unknown>) : null, closed: true });
    });
  });
}

const until = async (ok: () => boolean, ms = 5_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
};

function makeKey(): string {
  return (outsideAccessHandlers['outsideAccess.create']({ botId }, deps()) as { key: string }).key;
}

describe('agent keys', () => {
  it('match only the key whose hash is stored, compared in constant time', () => {
    const { key, hash, hint } = makeAgentKey();
    expect(key).toMatch(/^lsa_[A-Za-z0-9_-]{43}$/);
    expect(hash).toBe(hashAgentKey(key));
    expect(hash).not.toContain(key);
    expect(hint).toBe(key.slice(-4));
    const spy = vi.mocked(crypto.timingSafeEqual);
    spy.mockClear();
    expect(agentKeyMatches(key, hash)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    // Same length, one character off.
    const wrong = `${key.slice(0, -1)}${key.endsWith('A') ? 'B' : 'A'}`;
    expect(agentKeyMatches(wrong, hash)).toBe(false);
    expect(agentKeyMatches('', hash)).toBe(false);
    expect(agentKeyMatches(undefined, hash)).toBe(false);
    expect(agentKeyMatches(key, null)).toBe(false);
    expect(agentKeyMatches(key, 'not-a-hash')).toBe(false);
    expect(agentKeyMatches(key.repeat(20), hash)).toBe(false);
  });

  it('are stored hashed, shown once, and turned off', () => {
    const made = outsideAccessHandlers['outsideAccess.create']({ botId }, deps()) as { key: string; on: boolean; hint: string };
    expect(made.on).toBe(true);
    const row = store.outsideAccess.get(botId)!;
    expect(row.keyHash).toBe(hashAgentKey(made.key));
    expect(JSON.stringify(row)).not.toContain(made.key);
    const view = outsideAccessHandlers['outsideAccess.get']({ botId }, deps()) as unknown as Record<string, unknown>;
    expect(view).not.toHaveProperty('key');
    expect(view).toEqual(expect.objectContaining({ on: true, hint: made.hint, available: true, command: door.node, script: door.script }));
    const off = outsideAccessHandlers['outsideAccess.revoke']({ botId }, deps()) as unknown as Record<string, unknown>;
    expect(off).toEqual(expect.objectContaining({ on: false, hint: null }));
    expect(store.outsideAccess.get(botId)!.keyHash).toBeNull();
  });

  it('only an admin makes or turns off one on a shared server', () => {
    const asMember = { ...deps(), caller: { name: 'Sam', role: 'member', kind: 'person' } } as unknown as RpcDeps;
    expect(() => outsideAccessHandlers['outsideAccess.create']({ botId }, asMember)).toThrow(/Only an admin/);
    expect(() => outsideAccessHandlers['outsideAccess.revoke']({ botId }, asMember)).toThrow(/Only an admin/);
  });

  it('name outside apps in words', () => {
    expect(clientName('claude-code')).toBe('Claude Code');
    expect(clientName('codex-mcp-client')).toBe('Codex');
    expect(clientName('')).toBe('An outside app');
    expect(clientName('evil\u0007\nname')).toBe('evil name');
    expect(clientName('x'.repeat(100))).toHaveLength(40);
  });
});

describe('the door', () => {
  it('refuses a missing, wrong or turned-off key, and an unknown agent, the same way', async () => {
    const key = makeKey();
    const refused = { answer: { ok: false, error: KEY_REFUSED }, closed: true };
    expect(await hello(JSON.stringify({ v: 1, agent: botId, client: { name: 'x' } }))).toEqual(refused);
    expect(await hello(JSON.stringify({ v: 1, agent: botId, key: `${key}x`, client: { name: 'x' } }))).toEqual(refused);
    expect(await hello(JSON.stringify({ v: 1, agent: 'bot_nobody', key, client: { name: 'x' } }))).toEqual(refused);
    outsideAccessHandlers['outsideAccess.revoke']({ botId }, deps());
    expect(await hello(JSON.stringify({ v: 1, agent: botId, key, client: { name: 'x' } }))).toEqual(refused);
    // Not JSON at all: closed with nothing said.
    expect(await hello('hello?')).toEqual({ answer: null, closed: true });
    expect(store.runs.listByThread).toBeDefined();
    expect(store.outsideAccess.get(botId)!.lastUsedAt).toBeNull();
  });

  it('the bridge says plainly what is missing, without the app or without a key', async () => {
    const noKey = new FakeClient({});
    await noKey.start();
    const r = await noKey.request('tools/list');
    expect((r.error as { message: string }).message).toMatch(/No key given/);
    expect(noKey.stderr).toContain(`${OUTSIDE_APP_KEY_ENV} is not set`);
    noKey.close();

    const key = makeKey();
    await door.close();
    const closed = new FakeClient({ [OUTSIDE_APP_KEY_ENV]: key, LOBSTACK_DOOR_FILE: join(root, 'nowhere.json') });
    await closed.start();
    const r2 = await closed.request('tools/list');
    expect((r2.error as { message: string }).message).toMatch(/Lobstack is not open/);
    closed.close();
    // Reopened for afterEach.
    door = await OutsideDoor.open({ dir: join(root, 'outside-apps'), hub: new OutsideLinkHub(), find: () => null });
  });
});

describe('an outside app using an agent, end to end', () => {
  const facts = (): string[] => store.memory.list({ includeForgotten: true }).map((m) => m.text);

  it('lists the agent’s tools over stdio MCP, asks on its cards, and records every call in a run of the agent', async () => {
    const key = makeKey();
    const client = new FakeClient({ [OUTSIDE_APP_KEY_ENV]: key });
    const init = await client.start();
    expect(init.result).toEqual(expect.objectContaining({ protocolVersion: '2025-06-18', serverInfo: { name: 'lobstack', version: '1' } }));
    const list = (await client.request('tools/list')).result as { tools: Array<{ name: string }> };
    expect(list.tools.map((t) => t.name)).toEqual(expect.arrayContaining(['remember', 'recall_memory', 'list_tables']));
    expect(store.outsideAccess.get(botId)!.lastClient).toBe('Claude Code');

    // A read runs at once, labelled as the app's own answer.
    const read = await client.call('list_tables', {});
    expect(read.isError).toBeUndefined();
    expect(read.content[0]!.text).toContain('source="harness/list_tables"');

    // A change is a card on the agent's Approvals, naming the outside app, and nothing happens without a yes.
    const pending = client.call('remember', { fact: 'Ship on Fridays.' });
    await until(() => store.approvals.listPending().length === 1);
    const card = store.approvals.listPending()[0]!;
    expect(card.intention).toMatch(/^Claude Code: /);
    await new Promise((r) => setTimeout(r, 100));
    expect(facts().join('\n')).not.toContain('Ship on Fridays.');
    await orchestrator.decideApproval(card.id, 'approve_once');
    const wrote = await pending;
    expect(wrote.isError).toBeUndefined();
    // Saved, and marked unverified: the run started from outside (core taint.ts).
    expect(facts()).toEqual(['- [unverified] Ship on Fridays.']);

    // A no never runs it.
    const refused = client.call('remember', { fact: 'Never ship.' });
    await until(() => store.approvals.listPending().length === 1);
    await orchestrator.decideApproval(store.approvals.listPending()[0]!.id, 'deny', 'not this one');
    expect(await refused).toEqual({ content: [{ type: 'text', text: 'Denied by the user, who said: not this one' }], isError: true });
    expect(facts().join('\n')).not.toContain('Never ship.');

    // Leaving ends the run; it reads like any run of the agent, labelled with the outside app.
    client.close();
    const thread = store.threads.listByChannel(store.channels.dmFor(botId, store.bots.require(botId).name).id).find((t) => t.title === 'From Claude Code')!;
    expect(thread).toBeDefined();
    let run = store.runs.listByThread(thread.id)[0]!;
    await until(() => store.runs.require(run.id).status === 'done');
    run = store.runs.require(run.id);
    expect(run.botId).toBe(botId);
    expect(run.prompt).toMatch(/^Claude Code is using .+ from outside Lobstack\.$/);
    expect(store.messages.get(run.messageId!)!.bodyMd).toBe('**Claude Code** worked here from outside Lobstack: 3 tool calls. Claude Code disconnected.');
    const calls = store.toolCalls.listByRun(run.id);
    expect(calls.map((c) => [c.tool, c.ok])).toEqual([
      ['list_tables', true],
      ['remember', true],
      ['remember', false],
    ]);
    expect(store.approvals.listByRun(run.id).map((a) => a.state)).toEqual(['granted', 'denied']);
  }, 30_000);

  it('a run started by an outside app counts as having read outside content, and its cards say so', async () => {
    store.bots.update(botId, { approvalPolicy: 'auto' });
    const table = store.tables.create({ name: 'Leads', createdBy: 'person' });
    store.tables.setAccess(table.id, botId, 'write');
    const client = new FakeClient({ [OUTSIDE_APP_KEY_ENV]: makeKey() });
    await client.start();
    const pending = client.call('delete_table', { table: 'Leads' });
    await until(() => store.approvals.listPending().length === 1);
    expect((JSON.parse(store.approvals.listPending()[0]!.detailJson ?? '{}') as { cameAfter?: string }).cameAfter).toBe('This came from an app outside Lobstack, which may have read anything first.');
    await orchestrator.decideApproval(store.approvals.listPending()[0]!.id, 'deny');
    expect((await pending).isError).toBe(true);
    expect(store.tables.get(table.id)).toBeDefined();
    client.close();
  }, 30_000);

  it('answers requests sent together, before the run has started', async () => {
    const client = new FakeClient({ [OUTSIDE_APP_KEY_ENV]: makeKey() });
    void client.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } });
    const [list, call] = await Promise.all([client.request('tools/list'), client.call('list_tables', {})]);
    expect((list.result as { tools: unknown[] }).tools.length).toBeGreaterThan(0);
    expect(call.isError).toBeUndefined();
    client.close();
  }, 30_000);

  it('turning the key off cuts a live connection at once', async () => {
    const client = new FakeClient({ [OUTSIDE_APP_KEY_ENV]: makeKey() });
    await client.start();
    expect((await client.call('list_tables', {})).isError).toBeUndefined();
    outsideAccessHandlers['outsideAccess.revoke']({ botId }, deps());
    const after = await client.call('list_tables', {});
    expect(after.isError).toBe(true);
    expect(after.content[0]!.text).toMatch(/turned off|refused this key/);
    // And it cannot come back in with the same key.
    const again = await client.call('list_tables', {});
    expect(again.content[0]!.text).toBe(KEY_REFUSED);
    client.close();
  }, 30_000);

  it('Stop in the app ends the run and refuses what is waiting; the next call starts a new run', async () => {
    const client = new FakeClient({ [OUTSIDE_APP_KEY_ENV]: makeKey() });
    await client.start();
    const pending = client.call('remember', { fact: 'Waiting fact.' });
    await until(() => store.approvals.listPending().length === 1);
    const first = store.approvals.listPending()[0]!.runId;
    await orchestrator.interrupt(first);
    const out = await pending;
    expect(out.isError).toBe(true);
    expect(facts().join('\n')).not.toContain('Waiting fact.');
    expect(store.runs.require(first).status).toBe('cancelled');
    const next = await client.call('list_tables', {});
    expect(next.isError).toBeUndefined();
    const runs = store.runs.listByThread(store.runs.require(first).threadId);
    expect(runs.length).toBe(2);
    client.close();
  }, 30_000);
});
