/**
 * The whole daemon, on the gateway engine, against a real HTTP server.
 *
 * The adapter's own tests prove it reads the wire correctly. This proves the rest
 * of the product is actually wired to what it reads: that a receipt reaches the
 * database as a receipt rather than as an estimate, that an unpriced call stays
 * unpriced all the way to the spend summary, that a `tool_calls` frame arrives at
 * the same approval row the Copilot engine produces -- and that the local router
 * is finally consulted, which it was not before.
 *
 * Driven through the protocol, like the rest of `harness.test.ts`: if a test can
 * do it, so can the client.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createGatewayRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import type { AgentRuntime, Approval, EventName, Id, Run, SpendSummary, Step } from '@harness/core';

import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { Scheduler } from './routines.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { memoryVault } from './vault.js';
import { seedIfEmpty } from './seed.js';
import { loadConfig } from './config.js';

// @ts-expect-error -- a .mjs fixture, plain JS so it can also be run by hand
import { startFakeGateway } from '../../runtime/test/fake-gateway.mjs';

const KEY = 'lsk_test_' + 'a'.repeat(56);

interface Fake {
  baseUrl: string;
  requests: Array<{ body: Record<string, unknown>; client: string | null }>;
  close: () => Promise<void>;
}

interface Harness {
  store: Store;
  bus: EventBus;
  runtime: AgentRuntime;
  orchestrator: Orchestrator;
  scheduler: Scheduler;
  events: Array<{ event: EventName; data: unknown }>;
  call: <T = unknown>(method: string, params?: unknown) => Promise<T>;
  dir: string;
  fake: Fake;
}

async function makeHarness(gatewayOpts: Record<string, unknown> = {}): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'gw-harness-'));
  const fake = (await startFakeGateway(gatewayOpts)) as Fake;
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  const vault = memoryVault();
  const connectors = new ConnectorManager(store, vault);
  const runtime = createGatewayRuntime({
    gatewayBaseUrl: fake.baseUrl,
    apiKey: KEY,
    persistDir: join(dir, 'sessions'),
  });
  await runtime.start();

  const orchestrator = new Orchestrator(store, runtime, bus, connectors, { workDir: dir });
  const scheduler = new Scheduler(store, orchestrator, bus, { intervalMs: 10_000 });
  const events: Array<{ event: EventName; data: unknown }> = [];
  bus.onAny((event, data) => events.push({ event, data }));
  seedIfEmpty(store, bus);

  const deps: RpcDeps = {
    store,
    runtime,
    bus,
    orchestrator,
    connectors,
    scheduler,
    vault,
    config: loadConfig([`--data-dir=${dir}`, '--engine=gateway', `--gateway-base=${fake.baseUrl}`]),
  };

  return {
    store,
    bus,
    runtime,
    orchestrator,
    scheduler,
    events,
    dir,
    fake,
    call: <T>(method: string, params: unknown = {}) => dispatch(method, params, deps) as Promise<T>,
  };
}

let h: Harness;
let savedEnvKey: string | undefined;

beforeEach(() => {
  // A developer with a real key exported would otherwise flip
  // `gatewayKeySource` to "environment" and fail an assertion about the vault.
  // Nothing in these tests should reach a real gateway anyway.
  savedEnvKey = process.env['LOBSTACK_API_KEY'];
  delete process.env['LOBSTACK_API_KEY'];
});

afterEach(async () => {
  if (savedEnvKey === undefined) delete process.env['LOBSTACK_API_KEY'];
  else process.env['LOBSTACK_API_KEY'] = savedEnvKey;
  h.scheduler.stop();
  await h.orchestrator.shutdown();
  await h.runtime.stop();
  await h.fake.close();
  h.store.close();
  rmSync(h.dir, { recursive: true, force: true });
});

async function openThread(botName: string): Promise<{ botId: Id; threadId: Id }> {
  const bot = h.store.bots.findByName(botName);
  if (!bot) throw new Error(`no bot named ${botName}`);
  const channel = h.store.channels.dmFor(bot.id, bot.name);
  const thread = await h.call<{ id: Id }>('thread.create', { channelId: channel.id, botId: bot.id });
  return { botId: bot.id, threadId: thread.id };
}

async function send(threadId: Id, body: string): Promise<Run> {
  const { runId } = await h.call<{ runId: Id }>('message.send', { threadId, body });
  return h.orchestrator.waitFor(runId);
}

function modelSteps(runId: Id): Step[] {
  return h.store.steps.listByRun(runId).filter((s) => s.tokensIn > 0 || s.tokensOut > 0);
}

/* ================================================================== */

describe('a run on the gateway engine', () => {
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('writes the gateway’s receipt to the step, not an estimate of it', async () => {
    const { threadId } = await openThread('Research');
    const run = await send(threadId, 'have a look');

    expect(run.status).toBe('done');
    const [step] = modelSteps(run.id);
    expect(step).toBeTruthy();
    // The seller's own figure, to the cent it quoted.
    expect(step?.costUsd).toBeCloseTo(0.0011, 6);
    expect(step?.priced).toBe(true);
    expect(step?.requestId).toBe('req_test');
    // Where the money went, and what was asked for, kept separately -- one
    // chart cannot answer both questions.
    expect(step?.servedModel).toBe('claude-haiku-4-5');
    expect(step?.requestedModel).toBe('claude-opus-5');
    expect(step?.baselineReason).toBe('named');
    expect(step?.savingsUsd).toBeCloseTo(0.0044, 6);
    // And the trace says so without anyone expanding anything.
    expect(step?.summary).toContain('claude-haiku-4-5');
    expect(step?.summary).toContain('asked claude-opus-5');

    expect(run.costUsd).toBeCloseTo(0.0011, 6);
    expect(run.unpricedCalls).toBe(0);
    expect(run.savingsUsd).toBeCloseTo(0.0044, 6);
  });

  it('sends auto, because the gateway can route and this process cannot', async () => {
    const { threadId } = await openThread('Research');
    await send(threadId, 'have a look');
    // `resolveModel` with an engine that routes. Before this, every run sent
    // `modelPolicy.primary` and the light/heavy policy was never read.
    expect(h.fake.requests[0]?.body['model']).toBe('auto');
    expect(h.fake.requests[0]?.client).toBe('lob-bot');
  });

  it('rolls the receipt into the spend summary on both axes', async () => {
    const { threadId } = await openThread('Research');
    await send(threadId, 'have a look');

    const summary = await h.call<SpendSummary>('spend.summary');
    expect(summary.byModel.map((m) => m.model)).toContain('claude-haiku-4-5');
    // Requested is `auto`: the router was trusted, and the saving is therefore
    // not a like-for-like one unless the receipt says it is.
    expect(summary.byRequestedModel.map((m) => m.model)).toContain('claude-opus-5');
    expect(summary.meteredUsd).toBeCloseTo(0.0011, 6);
    expect(summary.unpricedCalls).toBe(0);
    expect(summary.hasCeilingBaseline).toBe(false);
  });

  it('tells the client what the engine settings are, and never the key', async () => {
    const settings = await h.call<{ gatewayKeySet: boolean; engine: string }>('engine.settings');
    expect(settings.engine).toBe('gateway');
    // The key came from the runtime's closure, not the vault, so this workspace
    // has none stored -- and there is no field here that could carry one anyway.
    expect(JSON.stringify(settings)).not.toContain('lsk_');
  });

  it('stores a key in the vault and reports only that it exists', async () => {
    const saved = await h.call<{ settings: { gatewayKeySet: boolean; gatewayKeySource: string } }>(
      'engine.configure',
      { gatewayApiKey: KEY },
    );
    expect(saved.settings.gatewayKeySet).toBe(true);
    expect(saved.settings.gatewayKeySource).toBe('vault');
    expect(JSON.stringify(saved)).not.toContain('lsk_');
    // Nothing about it went into the workspace database.
    expect(h.store.settings.get('engine')).toBeNull();

    const forgotten = await h.call<{ settings: { gatewayKeySet: boolean } }>('engine.configure', {
      gatewayApiKey: '',
    });
    expect(forgotten.settings.gatewayKeySet).toBe(false);
  });

  it('remembers a new engine and says a restart is needed rather than pretending', async () => {
    const result = await h.call<{ restartRequired: boolean; settings: { chosenEngine: string } }>(
      'engine.configure',
      { engine: 'mock' },
    );
    expect(result.restartRequired).toBe(true);
    expect(result.settings.chosenEngine).toBe('mock');
    expect(h.store.settings.get('engine')).toBe('mock');
  });

  it('corrects the apex base URL, out loud', async () => {
    const result = await h.call<{ settings: { gatewayBaseUrl: string } }>('engine.configure', {
      gatewayBaseUrl: 'https://lobstack.ai/api/gateway/v1',
    });
    expect(result.settings.gatewayBaseUrl).toBe('https://www.lobstack.ai/api/gateway/v1');
    const notices = h.events.filter((e) => e.event === 'notice').map((e) => JSON.stringify(e.data));
    expect(notices.some((n) => n.includes('redirect'))).toBe(true);
  });
});

describe('a call the gateway cannot price', () => {
  beforeEach(async () => {
    h = await makeHarness({ unpriced: true });
  });

  it('stays unpriced from the wire to the spend summary', async () => {
    const { threadId } = await openThread('Research');
    const run = await send(threadId, 'have a look');

    const [step] = modelSteps(run.id);
    // The null survived the adapter, the orchestrator, SQLite and the row
    // mapper. Every one of those used to turn it into a zero.
    expect(step?.costUsd).toBeNull();
    expect(step?.priced).toBe(false);
    // The run's total does not quietly absorb it as nothing.
    expect(run.unpricedCalls).toBe(1);

    const summary = await h.call<SpendSummary>('spend.summary');
    expect(summary.unpricedCalls).toBe(1);
    expect(summary.byModel.find((m) => m.model === 'claude-haiku-4-5')?.unpriced).toBe(1);
  });
});

describe('a saving measured against a plan ceiling', () => {
  beforeEach(async () => {
    h = await makeHarness({ ceilingBaseline: true });
  });

  it('is recorded as a ceiling comparison, so no screen can call it a saving', async () => {
    const { threadId } = await openThread('Research');
    const run = await send(threadId, 'have a look');

    const [step] = modelSteps(run.id);
    expect(step?.baselineReason).toBe('plan_ceiling');
    expect(step?.baselineModel).toBe('claude-fable-5-1');

    const summary = await h.call<SpendSummary>('spend.summary');
    expect(summary.hasCeilingBaseline).toBe(true);
    expect(summary.savingsUsd).toBeCloseTo(0.0044, 6);
  });
});

describe('a tool call over the gateway', () => {
  beforeEach(async () => {
    // `remember` is a local tool every bot has, and it is not read-only -- so it
    // is exactly what the approval gate exists for.
    h = await makeHarness({ toolName: 'remember', toolArgs: '{"fact":"ships on Fridays"}' });
  });

  it('reaches the same approval row the Copilot engine produces', async () => {
    const { threadId, botId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'remember that',
    });

    // The run parks rather than finishing, and an approval is waiting.
    const pending = await waitForApproval();
    expect(pending.botId).toBe(botId);
    expect(pending.kind).toBe('custom_tool');
    expect(pending.target).toBe('remember');
    // The arguments are on the row, structured, so the card renders a table
    // rather than re-parsing a string the adapter already stringified.
    expect(pending.detailJson).toContain('ships on Fridays');
    expect(h.store.runs.require(runId).status).toBe('awaiting_approval');

    await h.call('approval.decide', { approvalId: pending.id, decision: 'approve_once' });
    const run = await h.orchestrator.waitFor(runId);
    expect(run.status).toBe('done');

    // It ran: the bot's own memory is where `remember` writes.
    expect(h.store.bots.require(botId).profileMd).toContain('ships on Fridays');

    // And the trace holds the call, under the same server name Copilot reports.
    const call = h.store.toolCalls.listByRun(runId)[0];
    expect(call?.server).toBe('harness');
    expect(call?.tool).toBe('remember');
    expect(call?.ok).toBe(true);
  });
});

/** Wait for the one pending approval. Polled, because the run is mid-turn. */
async function waitForApproval(ms = 4000): Promise<Approval> {
  const deadline = Date.now() + ms;
  for (;;) {
    const pending = h.store.approvals.listPending();
    if (pending[0]) return pending[0];
    if (Date.now() > deadline) throw new Error('no approval was raised');
    await new Promise((r) => setTimeout(r, 5));
  }
}
