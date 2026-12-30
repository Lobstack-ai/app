import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  applyApprovalPolicy,
  hardAskOf,
  ledgerCsv,
  parseCsv,
  toMicros,
  type AgentRuntime,
  type Bot,
  type Id,
  type LedgerSummary,
  type LocalToolSpec,
  type PermissionAsk,
  type RunTimeline,
  type SpendSummary,
} from '@harness/core';
import { createLobstackRuntime, createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';

import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { buildTableTools, TABLE_READ_TOOLS, TABLE_SETUP_TOOLS, TABLE_WRITE_TOOLS } from './tableTools.js';
import { memoryVault } from './vault.js';

/**
 * Clients, run timelines, the ledger and tables, end to end.
 *
 * The Gateway is a fake `fetch` that records every request and answers from a
 * script, so the client tag is checked on the request the Gateway would
 * actually receive, and a timeline is built from rows a real run wrote.
 */

/* ------------------------------------------------------------------ */
/* A scripted Gateway                                                   */
/* ------------------------------------------------------------------ */

type Turn = { text: string } | { tool: string; args: unknown };

function sse(frames: unknown[]): Response {
  const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(new TextEncoder().encode(text), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

/** The Gateway's own receipt: the cost is METERED. */
const usage = (cost: number) => ({
  choices: [],
  usage: { prompt_tokens: 1000, completion_tokens: 100 },
  model: 'claude-sonnet-5',
  x_lobstack: { request_id: 'req', served_model: 'claude-sonnet-5', requested_model: 'claude-sonnet-5', routed: false, cost_usd: cost, savings_usd: null, priced: true },
});

class FakeGateway {
  requests: Array<{ tag: string | undefined; runId?: string; body: Record<string, unknown> }> = [];
  /** Finish calls (runtime/src/runFinish.ts): the url and the body. */
  finishes: Array<{ url: string; body: unknown }> = [];
  script: Turn[] = [];
  cost = 0.0125;

  fetch: typeof fetch = async (url, init) => {
    if (String(url).includes('/models')) {
      return new Response(JSON.stringify({ object: 'list', data: [] }), { status: 200 });
    }
    if (/\/runs\/[^/]+\/finish$/.test(String(url))) {
      this.finishes.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) });
      return new Response(null, { status: 204 });
    }
    const headers = (init?.headers ?? {}) as Record<string, string>;
    this.requests.push({ tag: headers['x-lobstack-client-tag'], runId: headers['x-lobstack-run-id'], body: JSON.parse(String(init?.body ?? '{}')) });
    const turn = this.script.shift() ?? { text: 'Done.' };
    if ('text' in turn) return sse([{ choices: [{ delta: { content: turn.text } }] }, usage(this.cost)]);
    return sse([
      { choices: [{ delta: { tool_calls: [{ index: 0, id: `call_${this.requests.length}`, function: { name: turn.tool, arguments: JSON.stringify(turn.args) } }] } }] },
      usage(this.cost),
    ]);
  };
}

/**
 * The real Gateway engine, minus the built-in browser: every bot is handed one
 * as an MCP server, and spawning it has nothing to do with what is under test.
 */
function gatewayEngine(gw: FakeGateway, dir: string): AgentRuntime {
  const rt = createLobstackRuntime({ apiKey: 'lsk_live_test', fetchImpl: gw.fetch, persistDir: join(dir, 'sessions') });
  return {
    ...rt,
    engine: rt.engine,
    capabilities: rt.capabilities,
    start: () => rt.start(),
    stop: () => rt.stop(),
    auth: () => rt.auth(),
    models: () => rt.models(),
    startSession: (spec) => rt.startSession({ ...spec, mcpServers: [] }),
    resumeSession: (id, spec) => rt.resumeSession(id, { ...spec, mcpServers: [] }),
    finishRun: (id, status) => rt.finishRun?.(id, status),
  };
}

/* ------------------------------------------------------------------ */

interface World {
  store: Store;
  bus: EventBus;
  orchestrator: Orchestrator;
  gw: FakeGateway;
  dir: string;
  call: <T>(method: string, params?: unknown) => Promise<T>;
  events: Array<{ event: string; data: unknown }>;
}

let w: World;

beforeEach(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tables-traces-'));
  const store = openStore({ file: ':memory:', workspaceName: 'Agency' });
  const bus = new EventBus();
  const vault = memoryVault();
  const connectors = new ConnectorManager(store, vault);
  const gw = new FakeGateway();
  const runtime = gatewayEngine(gw, dir);
  await runtime.start();
  const orchestrator = new Orchestrator(store, runtime, bus, connectors, { workDir: dir, attachmentDir: dir });
  const deps = { store, bus, orchestrator, runtime, connectors, vault, workspaceDir: dir } as unknown as RpcDeps;
  const events: World['events'] = [];
  bus.onAny((event, data) => events.push({ event, data }));
  w = { store, bus, orchestrator, gw, dir, events, call: (m, p = {}) => dispatch(m, p, deps) as never };
});

afterEach(async () => {
  await w.orchestrator.shutdown();
  w.store.close();
  rmSync(w.dir, { recursive: true, force: true });
});

function makeBot(name: string, over: Partial<Bot> = {}): Bot {
  const bot = w.store.bots.create({ name, role: '', systemPrompt: '' });
  return Object.keys(over).length ? w.store.bots.update(bot.id, over) : bot;
}

async function runOnce(bot: Bot, prompt = 'go', threadId?: Id): Promise<{ runId: Id; threadId: Id }> {
  const thread = threadId ?? w.store.threads.create({ channelId: w.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id }).id;
  const { runId } = await w.orchestrator.startRun({ threadId: thread, botId: bot.id, prompt });
  await w.orchestrator.waitFor(runId);
  return { runId, threadId: thread };
}

async function untilApproval(): Promise<Id> {
  for (let i = 0; i < 200; i += 1) {
    const pending = w.store.approvals.listPending();
    if (pending.length > 0) return pending[0]!.id;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('no approval was asked for');
}

/* ------------------------------------------------------------------ */
/* Clients                                                              */
/* ------------------------------------------------------------------ */

describe('run identity on the Gateway', () => {
  it('sends each run its own id, and tells the Gateway once when each run ends', async () => {
    const bot = makeBot('Ada');
    const first = await runOnce(bot, 'one');
    const second = await runOnce(bot, 'two', first.threadId);
    await new Promise((r) => setTimeout(r, 10));
    expect(w.gw.requests.map((r) => r.runId)).toEqual([first.runId, second.runId]);
    expect(w.gw.finishes).toEqual([
      { url: `https://lobstack.ai/api/gateway/v1/runs/${first.runId}/finish`, body: { status: 'done' } },
      { url: `https://lobstack.ai/api/gateway/v1/runs/${second.runId}/finish`, body: { status: 'done' } },
    ]);
  });
});

describe('who a run is billed to', () => {
  it('sends the workspace client to the Gateway as its client tag, and records it on the run', async () => {
    await w.call('workspace.update', { patch: { billTo: '  Acme   Corp ' } });
    const bot = makeBot('Scout');
    const { runId } = await runOnce(bot);

    expect(w.gw.requests.map((r) => r.tag)).toEqual(['acme-corp']);
    const run = w.store.runs.require(runId);
    expect(run.client).toBe('Acme Corp');
    // The Gateway's own figure, labelled as such.
    const model = w.store.steps.listByRun(runId).find((s) => s.model)!;
    expect(model.costBasis).toBe('metered');
  });

  it("uses a bot's own client over the workspace's, and sends no tag when there is none", async () => {
    await w.call('workspace.update', { patch: { billTo: 'Acme' } });
    const own = makeBot('Scout');
    await w.call('bot.update', { botId: own.id, patch: { billTo: 'Globex' } });
    await runOnce(w.store.bots.require(own.id));
    await w.call('workspace.update', { patch: { billTo: null } });
    const plain = makeBot('Plain');
    const { runId } = await runOnce(plain);
    expect(w.gw.requests.map((r) => r.tag)).toEqual(['globex', undefined]);
    expect(w.store.runs.require(runId).client).toBeNull();
  });

  it('reads the client per run, not per session: the next message in a thread is billed to the new client', async () => {
    const bot = makeBot('Scout');
    await w.call('workspace.update', { patch: { billTo: 'Acme' } });
    const first = await runOnce(bot);
    await w.call('workspace.update', { patch: { billTo: 'Initech' } });
    const second = await runOnce(bot, 'again', first.threadId);
    expect(w.gw.requests.map((r) => r.tag)).toEqual(['acme', 'initech']);
    expect(w.store.runs.require(second.runId).client).toBe('Initech');
  });

  it('keeps work billed to the same client when it is handed to another bot', async () => {
    const lead = makeBot('Lead', { approvalPolicy: 'auto' });
    await w.call('bot.update', { botId: lead.id, patch: { billTo: 'Acme' } });
    const helper = makeBot('Helper');
    w.gw.script = [{ tool: 'handoff_to_bot', args: { bot: 'Helper', task: 'Draft the summary' } }, { text: 'Handed over.' }];
    await runOnce(w.store.bots.require(lead.id));
    for (let i = 0; i < 100 && w.store.runs.ledger({ botId: helper.id }).length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    const [handed] = w.store.runs.ledger({ botId: helper.id });
    await w.orchestrator.waitFor(handed!.runId);
    expect(handed!.client).toBe('Acme');
    expect(w.gw.requests.map((r) => r.tag)).toEqual(['acme', 'acme', 'acme']);
  });

  it('refuses a client name the Gateway could not take, where it is typed', async () => {
    await expect(w.call('workspace.update', { patch: { billTo: '!!!' } })).rejects.toThrow(/letter or number/);
    const bot = makeBot('Scout');
    await expect(w.call('bot.update', { botId: bot.id, patch: { billTo: 'x'.repeat(61) } })).rejects.toThrow(/under 60/);
  });
});

/* ------------------------------------------------------------------ */
/* The timeline                                                         */
/* ------------------------------------------------------------------ */

describe('the run timeline, from a real run', () => {
  it('shows a write that waited for approval, who approved it, and the running cost', async () => {
    await w.call('workspace.update', { patch: { billTo: 'Acme' } });
    const bot = makeBot('Scout');
    const t = await w.call<{ id: Id }>('table.create', { name: 'Leads', columns: [{ name: 'Company', type: 'text' }] });
    await w.call('table.setAccess', { tableId: t.id, botId: bot.id, mode: 'write' });

    w.gw.script = [{ tool: 'add_rows', args: { table: 'Leads', rows: [{ Company: 'Hooli' }] } }, { text: 'Added.' }];
    const thread = w.store.threads.create({ channelId: w.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id }).id;
    const { runId } = await w.orchestrator.startRun({ threadId: thread, botId: bot.id, prompt: 'add Hooli' });
    const approvalId = await untilApproval();
    await new Promise((r) => setTimeout(r, 30));
    await w.orchestrator.decideApproval(approvalId, 'approve_once', undefined, { name: 'Dan', role: 'admin' } as never);
    await w.orchestrator.waitFor(runId);

    const tl = await w.call<RunTimeline>('run.timeline', { runId });
    expect(tl.entries.map((e) => e.kind)).toEqual(['model', 'tool', 'approval', 'model', 'reply']);
    expect(tl.entries[4]!.title).toBe('Replied · 1 word');
    expect(tl.client).toBe('Acme');
    expect(tl.costLabel).toBe('metered');
    const approval = tl.entries[2]!;
    expect(approval.decision).toBe('granted');
    expect(approval.decidedBy).toBe('Dan');
    expect(approval.title).toBe('Approved: Add 1 row to Leads');
    expect(approval.durationMs).toBeGreaterThanOrEqual(25);
    expect(tl.entries[1]).toMatchObject({ tool: 'add_rows', ok: true, failed: false });
    expect(tl.entries.map((e) => e.runningUsd)).toEqual([0.0125, 0.0125, 0.0125, 0.025, 0.025]);
    expect(tl.totalUsd).toBeCloseTo(0.025, 10);
    expect(tl.failedAt).toBeNull();
    expect(w.store.tables.rows(t.id)).toHaveLength(1);
    // The receipt page names the run by its conversation and says who said yes to what.
    expect(tl.threadTitle).toBe(w.store.threads.require(thread).title);
    expect(tl.approvals?.map((a) => [a.id, a.state, a.decidedByName])).toEqual([[approvalId, 'granted', 'Dan']]);
    // And the Approvals page's receipts list carries the same title, and the way to the conversation.
    const ledger = await w.call<LedgerSummary>('runs.ledger', { botId: bot.id });
    expect(ledger.runs[0]).toMatchObject({ runId, threadId: thread, threadTitle: w.store.threads.require(thread).title });
  });

  it('marks where a run failed: a write that could not be applied is refused without asking anyone', async () => {
    const bot = makeBot('Scout');
    const t = await w.call<{ id: Id }>('table.create', { name: 'Leads', columns: [{ name: 'Value', type: 'number' }] });
    await w.call('table.setAccess', { tableId: t.id, botId: bot.id, mode: 'write' });
    w.gw.script = [{ tool: 'add_rows', args: { table: 'Leads', rows: [{ Value: 'lots' }] } }, { text: 'Could not.' }];
    const { runId } = await runOnce(bot);

    expect(w.store.approvals.listByRun(runId)).toEqual([]);
    const tl = await w.call<RunTimeline>('run.timeline', { runId });
    expect(tl.entries.map((e) => e.kind)).toEqual(['model', 'tool', 'model', 'reply']);
    expect(tl.failedAt).toBe(1);
    expect(tl.entries[1]).toMatchObject({ failed: true, ok: false });
    expect(tl.entries[1]!.error).toMatch(/"Value" takes a number/);
    expect(w.store.tables.rows(t.id)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* The ledger                                                           */
/* ------------------------------------------------------------------ */

describe('the run ledger', () => {
  it('counts every request the Gateway answered, in the request ledger, as metered', async () => {
    const a = makeBot('Scout');
    w.gw.cost = 0.1;
    await runOnce(a);
    await runOnce(a);
    const spend = await w.call<SpendSummary>('spend.summary');
    expect(spend.requests).toBeGreaterThan(0);
    expect(spend.requests).toBe(w.gw.requests.length);
    expect(spend.basis).toEqual({ metered: spend.requests, estimated: 0, unpriced: 0, local: 0 });
    expect(spend.byBot.find((r) => r.botId === a.id)?.requests).toBe(spend.requests);
    expect(spend.byModel[0]).toMatchObject({ model: 'claude-sonnet-5', requests: spend.requests, tokensIn: 1000 * spend.requests });
  });

  /* #84: the export stopped at 2,000 runs. It pages now; the pages cover every run, once, in order. */
  it('pages past its limit, and the pages add up to the whole list', async () => {
    const a = makeBot('Pager');
    w.gw.cost = 0.01;
    for (let i = 0; i < 5; i++) await runOnce(a);
    const whole = await w.call<LedgerSummary>('runs.ledger', { botId: a.id });
    expect(whole.runs).toHaveLength(5);

    const pages: LedgerSummary[] = [];
    for (let offset = 0; ; offset += 2) {
      const page = await w.call<LedgerSummary>('runs.ledger', { botId: a.id, limit: 2, offset });
      pages.push(page);
      if (!page.truncated) break;
    }
    expect(pages.map((p) => p.runs.length)).toEqual([2, 2, 1]);
    expect(pages.map((p) => p.truncated)).toEqual([true, true, false]);
    expect(pages.flatMap((p) => p.runs.map((r) => r.runId))).toEqual(whole.runs.map((r) => r.runId));
    // Every page still carries the totals for all five.
    expect(pages.every((p) => p.totalRuns === 5)).toBe(true);
  });

  it('reconciles with Spend exactly, and its CSV adds up to the same total', async () => {
    const a = makeBot('Scout');
    const b = makeBot('Ledger');
    await w.call('bot.update', { botId: b.id, patch: { billTo: 'Globex' } });
    await w.call('workspace.update', { patch: { billTo: 'Acme' } });
    w.gw.cost = 0.1;
    await runOnce(a);
    w.gw.cost = 0.2;
    await runOnce(a);
    w.gw.cost = 0.0333333;
    await runOnce(w.store.bots.require(b.id));
    await w.call('workspace.update', { patch: { billTo: null } });
    w.gw.cost = 0.0000007;
    await runOnce(a);

    const spend = await w.call<SpendSummary>('spend.summary');
    const ledger = await w.call<LedgerSummary>('runs.ledger', {});
    expect(toMicros(ledger.totalUsd)).toBe(toMicros(spend.totalUsd));
    expect(ledger.byClient.map((c) => [c.client, c.runs, c.costUsd])).toEqual([
      ['Acme', 2, 0.3],
      ['Globex', 1, 0.033333],
      [null, 1, 0.000001],
    ]);
    expect(ledger.clients).toEqual(['Acme', 'Globex']);

    const rows = parseCsv(ledgerCsv(ledger.runs));
    const cost = rows[0]!.indexOf('cost_usd');
    const total = rows.find((r) => r[0] === 'total')!;
    expect(Math.round(Number(total[cost]) * 1e6)).toBe(toMicros(spend.totalUsd));

    const acme = await w.call<LedgerSummary>('runs.ledger', { client: 'acme' });
    expect(acme.totalRuns).toBe(2);
    const none = await w.call<LedgerSummary>('runs.ledger', { client: null, botId: a.id });
    expect(none.totalRuns).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Bot tools                                                            */
/* ------------------------------------------------------------------ */

function toolsFor(bot: Bot): Map<string, LocalToolSpec> {
  return new Map(buildTableTools({ store: w.store, bus: w.bus, bot }).map((t) => [t.name, t] as const));
}

/**
 * The kind every engine gives a local tool's ask: `kindFor` in runtime/wire.ts,
 * which the package does not export. engineAsks.test.ts holds the engines to
 * it; this holds the table tools to the declarations it reads.
 */
const kindForLocal = (t: LocalToolSpec) => t.kind ?? (t.readOnly ? 'read' : 'custom_tool');

/** The ask an engine builds from a local tool's own declaration (wire.ts). */
function askFor(tool: LocalToolSpec, args: unknown): PermissionAsk {
  return {
    requestId: 'rq',
    kind: kindForLocal(tool),
    intention: tool.intentionFor?.(args) ?? `Run ${tool.name}`,
    target: tool.targetFor?.(args) ?? tool.name,
    detail: '',
    readOnly: tool.readOnly,
    canRememberForSession: true,
    server: null,
    args,
  };
}

describe('table tools and their approvals', () => {
  it('reads never ask; every write goes through the bot’s approval setting', () => {
    const tools = toolsFor(makeBot('Scout'));
    expect([...tools.keys()].sort()).toEqual([...TABLE_READ_TOOLS, ...TABLE_WRITE_TOOLS, ...TABLE_SETUP_TOOLS].sort());
    for (const name of TABLE_READ_TOOLS) {
      const tool = tools.get(name)!;
      expect(tool.readOnly, name).toBe(true);
      expect(kindForLocal(tool)).toBe('read');
      expect(applyApprovalPolicy('ask_on_write', askFor(tool, {}), new Set(), { unattended: true }).action).toBe('auto_approve');
    }
    for (const name of TABLE_WRITE_TOOLS) {
      const tool = tools.get(name)!;
      expect(tool.readOnly, name).toBe(false);
      expect(kindForLocal(tool)).toBe('custom_tool');
      const ask = askFor(tool, { table: 'Leads', name: 'Leads', rows: [{}], ids: ['row_1'] });
      // Attended: a person is asked. Scheduled, nobody watching: refused --
      // unless the bot was set to run without approvals. The existing rules.
      expect(applyApprovalPolicy('ask_on_write', ask, new Set(), { unattended: false }).action).toBe('ask');
      expect(applyApprovalPolicy('ask_on_write', ask, new Set(), { unattended: true }).action).toBe('auto_deny');
      // Deleting rows always asks, "Never ask" or not, and is held for a person with nobody watching (core hardAsks.ts).
      expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: true }).action).toBe(hardAskOf(ask) ? 'ask' : 'auto_approve');
    }
    // Changing what a table IS asks every time: on "Never ask", past an
    // earlier "always allow", and never with nobody watching.
    for (const name of TABLE_SETUP_TOOLS) {
      const tool = tools.get(name)!;
      expect(tool.readOnly, name).toBe(false);
      expect(kindForLocal(tool), name).toBe('setup');
      const ask = askFor(tool, { table: 'Leads', column: 'Status' });
      expect(applyApprovalPolicy('auto', ask, new Set([ask.target]), { unattended: false }).action).toBe('ask');
      expect(applyApprovalPolicy('auto', ask, new Set(), { unattended: true }).action).toBe('auto_deny');
    }
  });

  it('keys "allow for this session" on the act and the table, and on the rows for a delete', () => {
    const tools = toolsFor(makeBot('Scout'));
    const add = tools.get('add_rows')!;
    expect(add.targetFor!({ table: 'Leads' })).toBe('add_rows:leads');
    expect(add.targetFor!({ table: 'Tickets' })).not.toBe(add.targetFor!({ table: 'Leads' }));
    const del = tools.get('delete_rows')!;
    expect(del.targetFor!({ table: 'Leads', ids: ['b', 'a'] })).toBe('delete_rows:leads:a,b');
    expect(del.targetFor!({ table: 'Leads', ids: ['c'] })).not.toBe(del.targetFor!({ table: 'Leads', ids: ['a', 'b'] }));
    expect(add.intentionFor!({ table: 'Leads', rows: [{}, {}] })).toBe('Add 2 rows to Leads');
  });
});

describe('per-bot table access', () => {
  it('shows a bot only what is shared with it, read or read-and-change, checked at every call', async () => {
    const bot = makeBot('Scout');
    const leads = w.store.tables.create({ name: 'Leads', createdBy: 'person', columns: [{ name: 'Company', type: 'text' }] });
    w.store.tables.create({ name: 'Payroll', createdBy: 'person', columns: [{ name: 'Salary', type: 'number' }] });
    w.store.tables.addRows(leads.id, [{ Company: 'Acme' }]);
    const tools = toolsFor(bot);
    const run = (name: string, args: unknown) => tools.get(name)!.handler(args);

    // Nothing shared: nothing listed, and a table it cannot use reads as absent.
    expect(await run('list_tables', {})).toMatchObject({ tables: [] });
    await expect(run('query_table', { table: 'Payroll' })).rejects.toThrow(/No table called "Payroll" is shared with you/);
    await expect(run('query_table', { table: 'Nope' })).rejects.toThrow(/No table called "Nope" is shared with you/);

    // Read: it can look, not change -- and a write is refused before anyone is asked.
    w.store.tables.setAccess(leads.id, bot.id, 'read');
    expect(await run('list_tables', {})).toMatchObject({ tables: [{ name: 'Leads', rows: 1, youCan: 'read' }] });
    const q = (await run('query_table', { table: 'leads', filters: [{ column: 'Company', op: 'is', value: 'acme' }] })) as { rows: Array<Record<string, unknown>> };
    expect(q.rows).toEqual([{ _id: expect.any(String), Company: 'Acme' }]);
    expect(() => tools.get('add_rows')!.detailFor!({ table: 'Leads', rows: [{ Company: 'Hooli' }] })).toThrow(/can read "Leads" but not change it/);
    await expect(run('add_rows', { table: 'Leads', rows: [{ Company: 'Hooli' }] })).rejects.toThrow(/not change it/);

    // Write: it can change it, and says exactly what it will do on the card.
    w.store.tables.setAccess(leads.id, bot.id, 'write');
    const detail = await tools.get('update_rows')!.detailFor!({ table: 'Leads', updates: [{ _id: q.rows[0]!._id, set: { Company: 'Acme Ltd' } }] });
    expect(detail).toContain('Company: Acme → Acme Ltd');
    expect(await run('add_rows', { table: 'Leads', rows: [{ Company: 'Hooli' }] })).toMatchObject({ ok: true, added: 1 });

    // Taken away mid-conversation: the same tools, refused on the next call.
    w.store.tables.setAccess(leads.id, bot.id, null);
    await expect(run('query_table', { table: 'Leads' })).rejects.toThrow(/shared with you/);
    expect(w.events.some((e) => e.event === 'table.changed')).toBe(true);
  });

  it('gives a bot that makes a table change access to it, and nobody else', async () => {
    const maker = makeBot('Scout');
    const other = makeBot('Other');
    const out = await toolsFor(maker).get('create_table')!.handler({
      name: 'Deliverables',
      description: 'For Acme',
      columns: [{ name: 'Item', type: 'text' }, { name: 'Status', type: 'select', options: ['Todo', 'Done'] }],
    });
    expect(out).toMatchObject({ ok: true, table: 'Deliverables' });
    const t = w.store.tables.find('Deliverables')!;
    expect(t.createdBy).toBe('Scout');
    expect(w.store.tables.accessFor(t.id)).toEqual([{ botId: maker.id, tableId: t.id, mode: 'write' }]);
    await expect(toolsFor(other).get('query_table')!.handler({ table: 'Deliverables' })).rejects.toThrow(/shared with you/);
    // A name already taken is refused before anyone is asked.
    expect(() => toolsFor(maker).get('create_table')!.detailFor!({ name: 'deliverables', columns: [] })).toThrow(/already a table/);
  });
});

describe('the mock engine still runs with table tools offered', () => {
  it('does not break a plain turn', async () => {
    const rt = createMockRuntime({ speed: 0 });
    const s = await rt.startSession({
      threadId: 't',
      botId: 'b',
      systemPrompt: '',
      model: 'm',
      mcpServers: [],
      localTools: buildTableTools({ store: w.store, bus: w.bus, bot: makeBot('Scout') }),
    });
    await s.send('hello');
    await s.close();
  });
});
