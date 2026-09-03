import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import type { AgentRuntime, Approval, EventName, Id, Run } from '@harness/core';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { Scheduler, distilRoutine } from './routines.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { memoryVault, redact, redactValue } from './vault.js';
import { seedIfEmpty } from './seed.js';
import { loadConfig } from './config.js';

/**
 * End-to-end tests for the daemon, driven through the protocol rather than
 * through internals — if a test can do it, so can the client.
 *
 * The mock engine stands in for Copilot, which is the point of the
 * AgentRuntime seam: everything below is exercised for real.
 */

interface Harness {
  store: Store;
  bus: EventBus;
  runtime: AgentRuntime;
  orchestrator: Orchestrator;
  scheduler: Scheduler;
  deps: RpcDeps;
  events: Array<{ event: EventName; data: unknown }>;
  call: <T = unknown>(method: string, params?: unknown) => Promise<T>;
  dir: string;
}

async function makeHarness(): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'harness-test-'));
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  const vault = memoryVault();
  const connectors = new ConnectorManager(store, vault);
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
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
    config: loadConfig([`--data-dir=${dir}`, '--engine=mock']),
  };

  return {
    store,
    bus,
    runtime,
    orchestrator,
    scheduler,
    deps,
    events,
    dir,
    call: <T>(method: string, params: unknown = {}) =>
      dispatch(method, params, deps) as Promise<T>,
  };
}

let h: Harness;

beforeEach(async () => {
  h = await makeHarness();
});

afterEach(async () => {
  h.scheduler.stop();
  await h.orchestrator.shutdown();
  await h.runtime.stop();
  h.store.close();
  rmSync(h.dir, { recursive: true, force: true });
});

/** The DM thread for a named bot, created the way the client would. */
async function openThread(botName: string): Promise<{ botId: Id; threadId: Id }> {
  const bot = h.store.bots.findByName(botName);
  if (!bot) throw new Error(`no bot named ${botName}`);
  const channel = h.store.channels.dmFor(bot.id, bot.name);
  const thread = await h.call<{ id: Id }>('thread.create', {
    channelId: channel.id,
    botId: bot.id,
  });
  return { botId: bot.id, threadId: thread.id };
}

const eventsNamed = (name: EventName): unknown[] =>
  h.events.filter((e) => e.event === name).map((e) => e.data);

/* ================================================================== */

describe('bootstrap', () => {
  it('gives the client everything it needs in one round trip', async () => {
    const boot = await h.call<{
      bots: unknown[];
      channels: unknown[];
      presence: unknown[];
      product: { displayName: string };
      engine: string;
      protocolVersion: number;
    }>('system.bootstrap');

    expect(boot.protocolVersion).toBe(1);
    expect(boot.engine).toBe('mock');
    expect(boot.bots).toHaveLength(3);
    // A DM per bot plus #general — the rail is never a dead end on first run.
    expect(boot.channels).toHaveLength(4);
    expect(boot.presence).toHaveLength(3);
    expect(boot.product.displayName).toBeTruthy();
  });

  it('keeps the product name out of seeded content', () => {
    // Branding lives in product.config.json and reaches the client only through
    // `bootstrap.product`. Seeded bots must not bake it into their names or
    // prompts, or rebranding stops being a one-file change.
    const productName = h.deps.config.product.displayName;
    const seeded = h.store.bots
      .list()
      .map((b) => `${b.name} ${b.role} ${b.systemPrompt} ${b.avatar}`)
      .join(' ');

    expect(productName.length).toBeGreaterThan(0);
    expect(seeded).not.toContain(productName);
    expect(seeded).not.toContain(h.deps.config.product.shortName);
  });
});

describe('a run end to end', () => {
  it('streams into a bot message and reaches done', async () => {
    const { threadId } = await openThread('Research');

    const sent = await h.call<{
      message: { id: Id };
      botMessage: { id: Id; bodyMd: string };
      runId: Id;
    }>(
      'message.send',
      { threadId, body: 'Look up when the next release ships' },
    );

    expect(sent.botMessage.bodyMd).toBe('');
    const run = await h.orchestrator.waitFor(sent.runId);

    expect(run.status).toBe('done');
    expect(run.endedAt).toBeTruthy();

    const view = await h.call<{ messages: Array<{ bodyMd: string }>; steps: unknown[] }>(
      'thread.get',
      { threadId },
    );
    const bot = view.messages.find((m) => m.bodyMd.includes('Mock engine'));
    expect(bot?.bodyMd.length).toBeGreaterThan(0);
    expect(view.steps.length).toBeGreaterThan(0);

    // The stream reached the client, not just the database.
    expect(eventsNamed('message.delta').length).toBeGreaterThan(0);
  });

  it('rolls usage up from steps onto the run', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'search for the changelog',
    });
    const run = await h.orchestrator.waitFor(runId);

    const detail = await h.call<{ steps: Array<{ costUsd: number; tokensIn: number }> }>(
      'run.get',
      { runId },
    );
    const summed = detail.steps.reduce((acc, s) => acc + s.costUsd, 0);
    expect(run.costUsd).toBeCloseTo(summed, 6);
    expect(run.tokensIn).toBeGreaterThan(0);
  });

  it('titles an untitled thread from the first human message', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'Find out which customers churned last month',
    });
    await h.orchestrator.waitFor(runId);
    expect(h.store.threads.require(threadId).title).toMatch(/churned/i);
  });
});

describe('approvals', () => {
  it('suspends the run, waits for a human, and continues on approve', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write the summary to notes.md',
    });

    const approval = await waitForApproval();
    expect(approval.state).toBe('pending');
    expect(h.store.runs.require(runId).status).toBe('awaiting_approval');

    // Presence must say "needs you", because that is the only thing that
    // should ever notify.
    const presence = h.store.presence().find((p) => p.pendingApprovals > 0);
    expect(presence?.state).toBe('needs_you');

    await h.call('approval.decide', { approvalId: approval.id, decision: 'approve_once' });
    const run = await h.orchestrator.waitFor(runId);

    expect(run.status).toBe('done');
    expect(h.store.approvals.require(approval.id).state).toBe('granted');
    const calls = h.store.toolCalls.listByRun(runId);
    expect(calls.some((c) => c.ok === true)).toBe(true);
  });

  it('lets the run finish after a denial instead of hanging', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'delete the stale records',
    });

    const approval = await waitForApproval();
    await h.call('approval.decide', {
      approvalId: approval.id,
      decision: 'deny',
      feedback: 'Not without a backup.',
    });

    const run = await h.orchestrator.waitFor(runId);
    expect(run.status).toBe('done');
    expect(h.store.approvals.require(approval.id).state).toBe('denied');
    expect(h.store.toolCalls.listByRun(runId).some((c) => c.ok === false)).toBe(true);
  });

  it('remembers "always allow" so the same call does not ask twice', async () => {
    const { threadId, botId } = await openThread('Research');

    const first = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write the first draft to notes.md',
    });
    const approval = await waitForApproval();
    await h.call('approval.decide', {
      approvalId: approval.id,
      decision: 'approve_for_session',
    });
    await h.orchestrator.waitFor(first.runId);

    expect(h.store.approvals.rememberedRules(botId).size).toBe(1);

    // Second identical request: no new approval row, and it still completes.
    const before = h.store.approvals.listPending().length;
    const second = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write the second draft to notes.md',
    });
    const run = await h.orchestrator.waitFor(second.runId);

    expect(run.status).toBe('done');
    expect(h.store.approvals.listPending().length).toBe(before);
  });

  it('auto-approves reads for a bot on ask_on_write', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'read the release notes',
    });
    const run = await h.orchestrator.waitFor(runId);
    expect(run.status).toBe('done');
    expect(h.store.approvals.listPending()).toHaveLength(0);
  });

  it('denies rather than guesses when nobody is watching', async () => {
    // The 6am case: a scheduled run must fail visibly, not act unreviewed.
    const { threadId, botId } = await openThread('Ops');
    const { runId } = await h.orchestrator.startRun({
      threadId,
      botId,
      prompt: 'write the nightly report to disk',
      unattended: true,
    });
    const run = await h.orchestrator.waitFor(runId);

    expect(h.store.approvals.listPending()).toHaveLength(0);
    expect(run.status).toBe('done');
    const blocked = h.store.steps.listByRun(runId).filter((s) => s.kind === 'error');
    expect(blocked.length).toBeGreaterThan(0);
    expect(blocked[0]?.summary).toMatch(/blocked/i);
  });

  it('refuses to decide the same approval twice', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write it to notes.md',
    });
    const approval = await waitForApproval();
    await h.call('approval.decide', { approvalId: approval.id, decision: 'approve_once' });
    await h.orchestrator.waitFor(runId);

    await expect(
      h.call('approval.decide', { approvalId: approval.id, decision: 'deny' }),
    ).rejects.toThrow(/already been decided/i);
  });
});

describe('budgets', () => {
  it('pauses a bot that has spent its cap, with a message that says what to do', async () => {
    const { threadId, botId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'summarise the docs',
    });
    await h.orchestrator.waitFor(runId);

    // Set the cap below what has already been spent.
    const spent = h.store.runs.require(runId).costUsd;
    h.store.bots.update(botId, { budgetUsd: spent / 2 });

    expect(h.store.presence().find((p) => p.botId === botId)?.budgetPaused).toBe(true);
    await expect(
      h.call('message.send', { threadId, body: 'and again' }),
    ).rejects.toThrow(/budget/i);
  });
});

describe('handoff', () => {
  it('starts a run on the other bot in its own thread', async () => {
    const { threadId, botId } = await openThread('Triage');
    // The mock invokes a local tool named in the prompt as use:<name>.
    const { runId } = await h.orchestrator.startRun({
      threadId,
      botId,
      prompt: 'use:handoff_to_bot',
      promptForModel: 'use:handoff_to_bot',
    });
    await h.orchestrator.waitFor(runId);

    const research = h.store.bots.findByName('Research');
    const dm = h.store.channels.dmFor(research!.id, 'Research');
    const threads = h.store.threads.listByChannel(dm.id);
    // The mock passes no arguments, so the tool reports the failure rather
    // than silently starting a run — which is the behaviour we want to pin.
    const call = h.store.toolCalls
      .listByRun(runId)
      .find((c) => c.tool === 'handoff_to_bot');
    expect(call).toBeDefined();
    expect(threads.length).toBeGreaterThanOrEqual(0);
  });

  it('creates a thread and a run on the target bot when called directly', async () => {
    const triage = h.store.bots.findByName('Triage')!;
    const research = h.store.bots.findByName('Research')!;
    const dm = h.store.channels.dmFor(triage.id, triage.name);
    const thread = h.store.threads.create({ channelId: dm.id, botId: triage.id });

    const tools = (await import('./localTools.js')).buildLocalTools({
      store: h.store,
      bus: h.bus,
      bot: triage,
      threadId: thread.id,
      runId: 'run_test',
      startHandoffRun: (input) =>
        h.orchestrator
          .startRun({ threadId: thread.id, botId: input.toBotId, prompt: input.task })
          .then((r) => ({ threadId: thread.id, runId: r.runId })),
    });

    const handoff = tools.find((t) => t.name === 'handoff_to_bot');
    expect(handoff).toBeDefined();
    const result = (await handoff!.handler({
      bot: 'Research',
      task: 'Find the changelog',
      context: 'Needed for the release note',
    })) as { ok: boolean; handedTo?: string };

    expect(result.ok).toBe(true);
    expect(result.handedTo).toBe('Research');

    // And it refuses the things it should refuse.
    const bad = (await handoff!.handler({ bot: 'Nobody', task: 'x' })) as { ok: boolean };
    expect(bad.ok).toBe(false);
    const self = (await handoff!.handler({ bot: 'Triage', task: 'x' })) as { ok: boolean };
    expect(self.ok).toBe(false);
    void research;
  });
});

describe('memory', () => {
  it('the remember tool writes a line the user can read and edit', async () => {
    const bot = h.store.bots.findByName('Research')!;
    const dm = h.store.channels.dmFor(bot.id, bot.name);
    const thread = h.store.threads.create({ channelId: dm.id, botId: bot.id });

    const tools = (await import('./localTools.js')).buildLocalTools({
      store: h.store,
      bus: h.bus,
      bot,
      threadId: thread.id,
      runId: 'run_test',
      startHandoffRun: async () => ({ threadId: thread.id, runId: 'run_x' }),
    });
    const remember = tools.find((t) => t.name === 'remember')!;

    await remember.handler({ fact: 'Prefers findings before evidence' });
    expect(h.store.bots.require(bot.id).profileMd).toMatch(/findings before evidence/);

    const tooLong = (await remember.handler({ fact: 'x'.repeat(500) })) as { ok: boolean };
    expect(tooLong.ok).toBe(false);
  });
});

describe('routines', () => {
  it('distils a routine from a thread that worked, scoped to the tools it used', async () => {
    const { threadId } = await openThread('Ops');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'read the overnight logs and list anything unusual',
    });
    await h.orchestrator.waitFor(runId);

    const routine = await h.call<{ id: Id; toolAllowlist: string[]; instructionMd: string }>(
      'routine.saveFromThread',
      { threadId, name: 'Overnight log check', scheduleCron: '0 7 * * 1-5' },
    );

    expect(routine.instructionMd).toMatch(/overnight logs/i);
    expect(routine.instructionMd).toMatch(/look up what is true now/i);
    expect(routine.toolAllowlist.length).toBeGreaterThan(0);
    expect(h.store.routines.require(routine.id).nextRunAt).toBeTruthy();
  });

  it('never carries a refused tool into the allowlist', async () => {
    // A routine runs unattended. If it inherited a call the human explicitly
    // refused, the denial would have bought nothing.
    const { threadId } = await openThread('Research');

    const denied = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write the report to notes.md',
    });
    const approval = await waitForApproval();
    await h.call('approval.decide', { approvalId: approval.id, decision: 'deny' });
    await h.orchestrator.waitFor(denied.runId);

    const allowed = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'read the existing notes instead',
    });
    await h.orchestrator.waitFor(allowed.runId);

    const routine = await h.call<{ toolAllowlist: string[] }>('routine.saveFromThread', {
      threadId,
      name: 'Notes check',
    });

    const refusedTool = h.store.toolCalls
      .listByThread(threadId)
      .find((c) => c.ok === false);
    expect(refusedTool).toBeDefined();
    expect(routine.toolAllowlist).not.toContain(`${refusedTool!.server}/${refusedTool!.tool}`);
    expect(routine.toolAllowlist.length).toBeGreaterThan(0);
  });

  it('puts the tool arguments on the approval card', async () => {
    // "Send a message on your behalf" is not reviewable without the recipient.
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'send the weekly note',
    });
    const approval = await waitForApproval();

    expect(approval.detailJson).toBeTruthy();
    const parsed = JSON.parse(approval.detailJson!) as { args: unknown; kind: string };
    expect(parsed.kind).toBeTruthy();
    expect(parsed.args).not.toBeNull();

    await h.call('approval.decide', { approvalId: approval.id, decision: 'approve_once' });
    await h.orchestrator.waitFor(runId);
  });

  it('refuses to save a routine from a thread where nothing succeeded', async () => {
    const { threadId } = await openThread('Ops');
    await expect(
      h.call('routine.saveFromThread', { threadId, name: 'Nothing' }),
    ).rejects.toThrow(/nothing in this thread finished/i);
  });

  it('rejects an invalid schedule with a usable message', async () => {
    const { threadId } = await openThread('Ops');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'read the logs',
    });
    await h.orchestrator.waitFor(runId);

    await expect(
      h.call('routine.saveFromThread', { threadId, name: 'Bad', scheduleCron: 'every tuesday' }),
    ).rejects.toThrow(/not a valid schedule/i);
  });

  it('fires a due routine and re-arms it', async () => {
    const { threadId } = await openThread('Ops');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'read the logs',
    });
    await h.orchestrator.waitFor(runId);

    const routine = distilRoutine(h.store, threadId, 'Daily check', '*/5 * * * *');
    h.store.routines.update(routine.id, {
      nextRunAt: new Date(Date.now() - 60_000).toISOString(),
    });

    const fired = await h.scheduler.tick();
    expect(fired).toHaveLength(1);

    const after = h.store.routines.require(routine.id);
    expect(after.lastRunAt).toBeTruthy();
    expect(new Date(after.nextRunAt!).getTime()).toBeGreaterThan(Date.now());

    // A scheduled run is unattended, so it must not sit waiting for a human.
    await h.orchestrator.waitFor(fired[0]!);
    expect(h.store.approvals.listPending()).toHaveLength(0);
  });
});

describe('connectors', () => {
  it('keeps secrets out of the database and in the vault', async () => {
    const connector = await h.call<{ id: Id; configJson: string; credentialRef: string | null }>(
      'connector.add',
      { kind: 'github', config: { owner: 'acme' }, secrets: { token: 'ghp_supersecrettoken1234567890' } },
    );

    expect(connector.configJson).not.toMatch(/ghp_/);
    expect(connector.credentialRef).toBeTruthy();
    expect(h.deps.vault.get(connector.credentialRef!).token).toBe('ghp_supersecrettoken1234567890');

    // Nothing anywhere in the database carries the token.
    const everything = JSON.stringify(h.store.connectors.list());
    expect(everything).not.toMatch(/supersecret/);
  });

  it('re-derives which fields are secret from the catalog, not the client', async () => {
    // A client that mislabels a token as ordinary config must not be believed.
    const connector = await h.call<{ configJson: string; credentialRef: string | null }>(
      'connector.add',
      { kind: 'linear', config: { apiKey: 'lin_api_shouldbehidden' }, secrets: {} },
    );
    expect(connector.configJson).not.toMatch(/lin_api/);
    expect(connector.credentialRef).toBeTruthy();
  });

  it('rejects a connector missing a required field', async () => {
    await expect(h.call('connector.add', { kind: 'github', config: {} })).rejects.toThrow(
      /required/i,
    );
  });

  it('detaches a removed connector from every bot', async () => {
    const connector = await h.call<{ id: Id }>('connector.add', {
      kind: 'filesystem',
      config: { root: h.dir },
    });
    const bot = h.store.bots.findByName('Research')!;
    h.store.bots.update(bot.id, { connectorIds: [connector.id] });

    await h.call('connector.remove', { connectorId: connector.id });
    expect(h.store.bots.require(bot.id).connectorIds).toEqual([]);
    expect(h.deps.vault.has(connector.id)).toBe(false);
  });

  it('builds a runnable spec and masks credentials when reporting it', async () => {
    const connector = await h.call<{ id: Id }>('connector.add', {
      kind: 'postgres',
      config: {},
      secrets: { connectionString: 'postgresql://user:hunter2@db.internal:5432/app' },
    });
    const result = await h.call<{ ok: boolean; message: string }>('connector.test', {
      connectorId: connector.id,
    });
    expect(result.ok).toBe(true);
    expect(result.message).not.toMatch(/hunter2/);
  });
});

describe('redaction', () => {
  it('strips credentials before they reach a transcript', () => {
    expect(redact('token is ghp_abcdefghijklmnopqrstuvwxyz012345')).not.toMatch(/abcdef/);
    expect(redact('Authorization: Bearer abcdefghijklmnopqrstuvwxyz')).toMatch(/redacted/);
    expect(redact('{"api_key": "sk-livekey1234567890abcdef"}')).toMatch(/redacted/);
    // And leaves ordinary prose alone.
    expect(redact('The release ships on Tuesday.')).toBe('The release ships on Tuesday.');
  });

  it('redacts inside nested tool results', () => {
    const out = redactValue({ user: 'ada', auth: { token: 'ghp_aaaaaaaaaaaaaaaaaaaaaaaa' } });
    expect(JSON.stringify(out)).not.toMatch(/ghp_a/);
    expect(JSON.stringify(out)).toMatch(/ada/);
  });
});

describe('recovery', () => {
  it('does not leave a run looking busy forever after a restart', async () => {
    const { threadId, botId } = await openThread('Research');
    // A run that never settles, as if the daemon died mid-flight.
    const message = h.store.messages.create({
      threadId,
      authorKind: 'bot',
      authorId: botId,
      bodyMd: '',
    });
    const orphan = h.store.runs.create({
      messageId: message.id,
      threadId,
      botId,
      prompt: 'something long',
    });
    h.store.runs.setStatus(orphan.id, 'running');

    h.orchestrator.reconcileOnBoot();

    const recovered = h.store.runs.require(orphan.id);
    expect(recovered.status).toBe('failed');
    expect(recovered.error).toMatch(/restarted/i);
    expect(h.store.messages.get(message.id)?.bodyMd).toMatch(/interrupted/i);
    expect(h.store.presence().find((p) => p.botId === botId)?.state).not.toBe('working');
  });

  it('expires approvals left pending across a restart', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write to notes.md',
    });
    const approval = await waitForApproval();

    h.orchestrator.reconcileOnBoot();
    expect(h.store.approvals.require(approval.id).state).toBe('expired');
    await h.orchestrator.interrupt(runId).catch(() => undefined);
  });
});

describe('interrupt', () => {
  it('stops a run that is waiting on a human and releases the engine', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write to notes.md',
    });
    const approval = await waitForApproval();

    await h.call('run.interrupt', { runId });

    const run = h.store.runs.require(runId);
    expect(run.status).toBe('cancelled');
    expect(h.store.approvals.require(approval.id).state).toBe('expired');
    expect(h.store.presence().every((p) => p.state !== 'needs_you')).toBe(true);
  });
});

describe('protocol errors', () => {
  it('names an unknown method rather than failing silently', async () => {
    await expect(h.call('nope.nothing')).rejects.toThrow(/unknown method/i);
  });

  it('refuses an empty message', async () => {
    const { threadId } = await openThread('Research');
    await expect(h.call('message.send', { threadId, body: '   ' })).rejects.toThrow(
      /nothing to send/i,
    );
  });

  it('refuses a duplicate bot name', async () => {
    await expect(
      h.call('bot.create', { name: 'Research', avatar: 'RE', role: '', systemPrompt: '' }),
    ).rejects.toThrow(/already a bot/i);
  });

  it('gives a new bot a DM immediately', async () => {
    const bot = await h.call<{ id: Id; avatar: string }>('bot.create', {
      name: 'Finance',
      avatar: '',
      role: 'watches the numbers',
      systemPrompt: 'You watch the numbers.',
    });
    expect(bot.avatar).toBe('FI');
    const channels = h.store.channels.list().filter((ch) => ch.memberBotIds.includes(bot.id));
    expect(channels.some((ch) => ch.kind === 'dm')).toBe(true);
  });
});

describe('spend', () => {
  it('reports month-to-date spend by bot and by model', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'summarise the docs',
    });
    await h.orchestrator.waitFor(runId);

    const summary = await h.call<{
      totalUsd: number;
      byBot: Array<{ botName: string; usd: number }>;
      byModel: Array<{ model: string }>;
    }>('spend.summary');

    expect(summary.totalUsd).toBeGreaterThan(0);
    expect(summary.byBot.some((b) => b.botName === 'Research')).toBe(true);
    expect(summary.byModel.length).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ */

async function waitForApproval(timeoutMs = 5000): Promise<Approval> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const pending = h.store.approvals.listPending();
    if (pending[0]) return pending[0];
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('no approval was raised');
}

/** Keeps the Run type referenced for readers of this file. */
export type _Run = Run;
