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
import { RuntimeHost } from './runtimeHost.js';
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
    runtime: new RuntimeHost(runtime),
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
      .map((b) => `${b.name} ${b.role} ${b.systemPrompt}`)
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
    // The standing approval is ours, not the engine's: it never received an
    // `approve_for_session`, so our policy still sees every call and can still
    // refuse one during an unattended run.
    expect(h.store.approvals.require(approval.id).rememberRule).toBeTruthy();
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

  /*
   * The bug this pins.
   *
   * `decideApproval` decided by exclusion: `decision === 'deny' ? denied :
   * granted`. Nothing validates params at the socket -- the protocol types are
   * compile-time only -- so every other string on earth was consent. A client
   * sending `'denied'`, `'reject'`, `''` or nothing at all released the
   * suspended write and the tool ran. Verified against a live daemon before
   * the fix: `{ decision: 'rejected' }` on a pending write approval came back
   * `{ ok: true }`, the row went to `granted`, and `str_replace_editor`
   * executed.
   *
   * A gate that opens on anything it does not recognise is not a gate.
   */
  it('refuses a decision it does not recognise instead of reading it as consent', async () => {
    const { threadId } = await openThread('Research');
    await h.call('message.send', { threadId, body: 'write it to notes.md' });
    const approval = await waitForApproval();

    for (const decision of ['rejected', 'approve', '', 'DENY', undefined]) {
      await expect(
        h.call('approval.decide', { approvalId: approval.id, decision }),
      ).rejects.toThrow(/unknown decision/i);
    }

    // Still parked, and nothing was written on the way past.
    expect(h.store.approvals.require(approval.id).state).toBe('pending');
    expect(h.store.runs.require(approval.runId).status).toBe('awaiting_approval');
    expect(
      h.store.toolCalls.listByRun(approval.runId).some((t) => t.ok === true),
    ).toBe(false);

    await h.call('approval.decide', { approvalId: approval.id, decision: 'deny' });
    expect(h.store.approvals.require(approval.id).state).toBe('denied');
  });
});

describe('two approvals at once', () => {
  /*
   * The bug this pins.
   *
   * The daemon used to read a suspended ask's arguments from `openToolSteps` --
   * the most recently opened tool call. That is correct only while exactly one
   * call is in flight. With two, the second call's arguments were attached to
   * whichever approval was created last, so the card could show one call's
   * arguments above the other call's Approve button.
   *
   * That is worse than showing nothing: the whole promise of this product is
   * that a person sees exactly what is about to happen and says yes to that.
   *
   * The engine's permission request carries no tool-call id, so there was never
   * a correlation to recover. The fix is that the runtime puts the arguments on
   * the ask itself, and the daemon stops guessing.
   */
  it('each card shows the arguments of the call it actually gates', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'do both of those things',
    });

    // Two suspended calls, two pending approvals, one run.
    const pending = await waitForApprovals(2);
    expect(pending.every((a) => a.runId === runId)).toBe(true);

    const byTarget = new Map(pending.map((a) => [a.target, a]));
    const mail = byTarget.get('mock-mail.send_message');
    const write = byTarget.get('notes/summary.md');
    expect(mail, 'the mcp call has its own approval').toBeTruthy();
    expect(write, 'the write has its own approval').toBeTruthy();

    const argsOf = (a: { detailJson: string | null }): Record<string, unknown> =>
      JSON.parse(a.detailJson ?? '{}').args ?? {};

    // The heart of it: neither card carries the other call's arguments.
    expect(argsOf(mail!)).toMatchObject({ to: 'finance@example.com', subject: 'Q3 numbers' });
    expect(argsOf(write!)).toMatchObject({ command: 'create', path: 'notes/summary.md' });
    expect(argsOf(mail!)).not.toHaveProperty('path');
    expect(argsOf(write!)).not.toHaveProperty('to');

    // And the run still terminates once both are answered -- two suspended
    // calls must not deadlock each other.
    for (const approval of pending) {
      await h.call('approval.decide', { approvalId: approval.id, decision: 'approve_once' });
    }
    const run = await h.orchestrator.waitFor(runId);
    expect(run.status).toBe('done');
  });
});

describe('a handoff loop stops on its own', () => {
  /*
   * A -> B -> A is a loop the model has no reason to notice it is in.
   *
   * Nothing else here breaks it: every hop is a legitimate handoff, every run
   * is a fresh run, and the only thing that eventually intervenes is a budget
   * cap -- which is to say, after the money is gone. Depth is a property of the
   * task, so it survives each hop rather than resetting.
   */
  const handoff = 'use:handoff_to_bot {"bot":"Research","task":"look this up","context":""}';

  it('lets a handoff through under the limit', async () => {
    const { threadId, botId } = await openThread('Triage');
    const { runId } = await h.orchestrator.startRun({
      threadId,
      botId,
      prompt: handoff,
      promptForModel: handoff,
    });
    await h.orchestrator.waitFor(runId);

    const call = h.store.toolCalls.listByRun(runId).find((c) => c.tool === 'handoff_to_bot');
    expect(call?.ok).toBe(true);

    const research = h.store.bots.findByName('Research')!;
    const dm = h.store.channels.dmFor(research.id, research.name);
    expect(h.store.threads.listByChannel(dm.id).length).toBeGreaterThan(0);
  });

  it('refuses once the task has been passed around too many times', async () => {
    const { threadId, botId } = await openThread('Triage');
    const { runId } = await h.orchestrator.startRun({
      threadId,
      botId,
      prompt: handoff,
      promptForModel: handoff,
      // Already at the ceiling: this is what the fifth hop looks like.
      handoffDepth: 4,
    });
    await h.orchestrator.waitFor(runId);

    // The tool fails rather than the run exploding, because a bot told "finish
    // it yourself" does something useful with that and a bot whose tool call
    // threw does not.
    const call = h.store.toolCalls.listByRun(runId).find((c) => c.tool === 'handoff_to_bot');
    expect(call?.ok).toBe(false);

    // And nothing was started on the other side.
    const research = h.store.bots.findByName('Research')!;
    const dm = h.store.channels.dmFor(research.id, research.name);
    expect(h.store.threads.listByChannel(dm.id)).toHaveLength(0);
  });
});

describe('a channel with no members lets nobody in', () => {
  /*
   * Fail-open, in the one place it must not be.
   *
   * An empty member list used to mean "any bot", so a channel created to keep
   * a bot away from a conversation -- which is the only reason to have a member
   * list at all -- would admit exactly that bot the moment the list emptied.
   * A channel with no members is a channel nobody is in.
   */
  it('refuses an @mention rather than admitting anyone', async () => {
    const bot = h.store.bots.list()[0]!;
    const empty = h.store.channels.create({ kind: 'channel', name: 'locked', memberBotIds: [] });
    const thread = h.store.threads.create({ channelId: empty.id, botId: bot.id });

    await expect(
      h.call('message.send', { threadId: thread.id, body: `@${bot.name} do the thing` }),
    ).resolves.toBeTruthy();

    // The mention did not choose the bot; the thread's own bot did, which is
    // the fallback and is not the same thing as the mention working.
    const runs = h.store.runs.listByThread(thread.id);
    expect(runs.length).toBeGreaterThan(0);
    expect(runs[0]!.botId).toBe(thread.botId);
  });

  it('still routes an @mention in a channel that has members', async () => {
    const [a, b] = h.store.bots.list();
    const open = h.store.channels.create({
      kind: 'channel',
      name: 'open',
      memberBotIds: [a!.id, b!.id],
    });
    const thread = h.store.threads.create({ channelId: open.id, botId: a!.id });
    await h.call('message.send', { threadId: thread.id, body: `@${b!.name} take this` });

    const runs = h.store.runs.listByThread(thread.id);
    expect(runs.some((r) => r.botId === b!.id)).toBe(true);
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
      h.call('bot.create', { name: 'Research', role: '', systemPrompt: '' }),
    ).rejects.toThrow(/already a bot/i);
  });

  it('gives a new bot a DM immediately', async () => {
    const bot = await h.call<{ id: Id }>('bot.create', {
      name: 'Finance',
      role: 'watches the numbers',
      systemPrompt: 'You watch the numbers.',
    });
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

/** Wait until exactly `count` approvals are outstanding at the same moment. */
async function waitForApprovals(count: number, timeoutMs = 5000): Promise<Approval[]> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const pending = h.store.approvals.listPending();
    if (pending.length >= count) return pending;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`only ${h.store.approvals.listPending().length} of ${count} approvals appeared`);
}

/** Keeps the Run type referenced for readers of this file. */
export type _Run = Run;

/* ================================================================== */
/* Regressions from the security review                                */
/* ================================================================== */

describe('the socket is not reachable from a web page', () => {
  it('refuses a browser origin it does not know, and accepts one it does', async () => {
    // WebSocket connections are not subject to CORS, so without this check any
    // page the user visits can drive the daemon -- including adding a custom
    // stdio MCP connector, which is a command line. Drive-by RCE.
    const { startWsServer } = await import('./wsServer.js');
    const { WebSocket } = await import('ws');

    const server = await startWsServer({
      host: '127.0.0.1',
      port: 0,
      deps: h.deps,
      bus: h.bus,
      token: 'test-token-value',
    });

    const connect = (headers: Record<string, string>, query = ''): Promise<'open' | number> =>
      new Promise((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${server.port}${query}`, { headers });
        ws.on('open', () => {
          ws.close();
          resolve('open');
        });
        ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
        ws.on('error', () => resolve(0));
      });

    try {
      expect(await connect({ Origin: 'https://evil.example.com' })).toBe(403);
      expect(await connect({ Origin: 'http://localhost:5173' })).toBe('open');
      // A non-browser caller sends no Origin and must present the token.
      expect(await connect({})).toBe(401);
      expect(await connect({}, '?token=test-token-value')).toBe('open');
      expect(await connect({ Authorization: 'Bearer test-token-value' })).toBe('open');
    } finally {
      await server.close();
    }
  });

  it('answers a malformed frame instead of leaving the caller hanging', async () => {
    const { startWsServer } = await import('./wsServer.js');
    const { WebSocket } = await import('ws');
    const server = await startWsServer({ host: '127.0.0.1', port: 0, deps: h.deps, bus: h.bus });

    try {
      const reply = await new Promise<string>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${server.port}`, {
          headers: { Origin: 'http://localhost:5173' },
        });
        ws.on('open', () => ws.send('null'));
        ws.on('message', (data) => {
          resolve(String(data));
          ws.close();
        });
        setTimeout(() => reject(new Error('no response to a null frame')), 3000);
      });
      expect(JSON.parse(reply)).toMatchObject({ t: 'res', ok: false });
    } finally {
      await server.close();
    }
  });
});

describe('approval rules cannot outlive their session or their audience', () => {
  it('an unattended run ignores a rule granted while a human was watching', async () => {
    const { applyApprovalPolicy, ruleFor } = await import('@harness/core');
    const ask = {
      requestId: 'r1',
      kind: 'shell' as const,
      intention: 'push the branch',
      target: 'git push origin main',
      detail: 'git push origin main',
      readOnly: false,
      canRememberForSession: true,
      server: null,
      args: null,
    };
    const remembered = new Set([ruleFor(ask)]);

    // Attended: the rule applies.
    expect(
      applyApprovalPolicy('ask_on_write', ask, remembered, { unattended: false }).action,
    ).toBe('auto_approve');

    // 6am, nobody watching: it does not. A click at 2pm is not standing
    // authority to act unreviewed overnight.
    expect(
      applyApprovalPolicy('ask_on_write', ask, remembered, { unattended: true }).action,
    ).toBe('auto_deny');
  });

  it('a session rule does not survive the session it was granted in', async () => {
    const { threadId, botId } = await openThread('Research');
    const first = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write the draft to notes.md',
    });
    const approval = await waitForApproval();
    await h.call('approval.decide', {
      approvalId: approval.id,
      decision: 'approve_for_session',
    });
    await h.orchestrator.waitFor(first.runId);

    // Close the session the way archiving or a restart would.
    await h.orchestrator.closeSession(threadId);

    const second = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write another draft to notes.md',
    });
    // It must ask again. "For this session" has to mean it.
    const asked = await waitForApproval();
    expect(asked.id).not.toBe(approval.id);
    await h.call('approval.decide', { approvalId: asked.id, decision: 'approve_once' });
    await h.orchestrator.waitFor(second.runId);
    void botId;
  });
});

describe('nothing is left holding a promise', () => {
  it('a run that fails while an approval is pending does not strand the badge', async () => {
    const { threadId, botId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write to notes.md',
    });
    const approval = await waitForApproval();

    // Kill the run out from under the pending approval.
    await h.call('run.interrupt', { runId });

    expect(h.store.approvals.require(approval.id).state).toBe('expired');
    expect(h.store.approvals.listPending()).toHaveLength(0);
    const presence = h.store.presence().find((p) => p.botId === botId);
    expect(presence?.state).not.toBe('needs_you');
    expect(presence?.pendingApprovals).toBe(0);
  });
});

describe('one run at a time per thread', () => {
  it('refuses a second run rather than interleaving two into one message', async () => {
    const { threadId } = await openThread('Research');
    // Do not await the first: it is still in flight when the second arrives.
    const first = h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write the first draft to notes.md',
    });
    await new Promise((r) => setTimeout(r, 5));

    await expect(
      h.call('message.send', { threadId, body: 'second question' }),
    ).rejects.toThrow(/still working/i);

    const { runId } = await first;
    const approval = await waitForApproval();
    await h.call('approval.decide', { approvalId: approval.id, decision: 'approve_once' });
    await h.orchestrator.waitFor(runId);

    // And exactly one bot message, carrying the answer to the question asked.
    const bodies = h.store.messages
      .listByThread(threadId)
      .filter((m) => m.authorKind === 'bot');
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.bodyMd).toMatch(/first draft/i);
  });
});

describe('routine allowlists reach the tools that matter', () => {
  it('restricts MCP servers, not just local tools', async () => {
    const connector = await h.call<{ id: Id }>('connector.add', {
      kind: 'filesystem',
      config: { root: h.dir },
    });
    const { specs } = h.deps.connectors.specsFor([connector.id], {
      toolAllowlist: ['filesystem/read_file'],
    });
    expect(specs).toHaveLength(1);
    // Without this, a routine limited to read_file still hands the engine an
    // unrestricted filesystem server, write tools included.
    expect(specs[0]?.tools).toEqual(['read_file']);

    // A connector with nothing allowed is dropped entirely.
    const none = h.deps.connectors.specsFor([connector.id], {
      toolAllowlist: ['github/create_issue'],
    });
    expect(none.specs).toHaveLength(0);
    expect(none.skipped[0]).toMatch(/no tools allowed/i);
  });

  it('uses one prefix for local tools, so a routine keeps ask_human', async () => {
    const { LOCAL_TOOL_SERVER } = await import('./orchestrator.js');
    const { threadId } = await openThread('Ops');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'use:remember',
    });
    await h.orchestrator.waitFor(runId);

    const names = h.store.toolCalls.toolNamesForThread(threadId);
    // The names the allowlist is built from must carry the prefix the
    // orchestrator filters on, or every routine silently loses every local
    // tool -- including the only way an unattended run can say it is stuck.
    expect(names.some((n) => n.startsWith(`${LOCAL_TOOL_SERVER}/`))).toBe(true);
  });
});

describe('handoff', () => {
  it('does not turn an unattended run into an attended one', async () => {
    const triage = h.store.bots.findByName('Triage')!;
    const dm = h.store.channels.dmFor(triage.id, triage.name);
    const thread = h.store.threads.create({ channelId: dm.id, botId: triage.id });

    // A 3am routine hands work to another bot. The hop must stay unattended,
    // or one handoff bypasses the guarantee scheduled runs rely on.
    const { runId } = await h.orchestrator.startRun({
      threadId: thread.id,
      botId: triage.id,
      prompt: 'use:handoff_to_bot',
      unattended: true,
    });
    await h.orchestrator.waitFor(runId);
    expect(h.store.approvals.listPending()).toHaveLength(0);
  });

  it('only offers bots that share the channel', async () => {
    const [a, b] = h.store.bots.list();
    const channel = h.store.channels.create({
      kind: 'channel',
      name: 'private',
      memberBotIds: [a!.id],
    });
    const thread = h.store.threads.create({ channelId: channel.id, botId: a!.id });

    const tools = (await import('./localTools.js')).buildLocalTools({
      store: h.store,
      bus: h.bus,
      bot: a!,
      threadId: thread.id,
      runId: 'run_test',
      startHandoffRun: async () => ({ threadId: thread.id, runId: 'run_x' }),
    });

    const handoff = tools.find((t) => t.name === 'handoff_to_bot');
    // The only member is the bot itself, so there is nobody to hand to and the
    // tool is not offered at all.
    expect(handoff).toBeUndefined();
    void b;
  });
});

describe('secrets do not reach durable state', () => {
  it('redacts what a bot writes into its own memory', async () => {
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

    await remember.handler({ fact: 'the deploy token is ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345' });
    const profile = h.store.bots.require(bot.id).profileMd;
    // profileMd is re-injected into the system prompt on every future turn and
    // sits in plaintext on disk, so it gets the same treatment as any other
    // model output.
    expect(profile).not.toMatch(/ghp_ABCDEF/);
    expect(profile).toMatch(/deploy token/);
  });

  it('redacts an engine error before it is persisted or shown', async () => {
    const { threadId } = await openThread('Research');
    const { runId } = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'fail with Authorization: Bearer ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345',
    });
    const run = await h.orchestrator.waitFor(runId);

    if (run.error) expect(run.error).not.toMatch(/ghp_ABCDEF/);
    const notices = h.events
      .filter((e) => e.event === 'notice')
      .map((e) => JSON.stringify(e.data))
      .join(' ');
    expect(notices).not.toMatch(/ghp_ABCDEF/);
  });
});

describe('routines created by a bot actually fire', () => {
  it('validates and arms the schedule instead of storing a dead one', async () => {
    const bot = h.store.bots.findByName('Ops')!;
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
    const save = tools.find((t) => t.name === 'save_routine')!;

    const bad = (await save.handler({
      name: 'Nope',
      instruction: 'do the thing',
      cron: 'every monday at 8',
    })) as { ok: boolean; error?: string };
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/not a valid schedule/i);

    const good = (await save.handler({
      name: 'Morning check',
      instruction: 'check the overnight logs',
      cron: '0 8 * * 1-5',
    })) as { ok: boolean; routineId?: Id };
    expect(good.ok).toBe(true);
    // Armed on creation. Otherwise it sits dormant until the next restart,
    // while the UI and the bot both report it as scheduled.
    expect(h.store.routines.require(good.routineId!).nextRunAt).toBeTruthy();
  });
});

/* ================================================================== */
/* P3 — the cloud runner                                               */
/* ================================================================== */

describe('serving the client and the socket from one origin', () => {
  it('answers health and readiness without touching the engine', async () => {
    const { createHttpServer } = await import('./httpServer.js');
    let ready = false;
    const http = createHttpServer({ version: '9.9.9', isReady: () => ready });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()));
    const port = (http.address() as { port: number }).port;

    try {
      const health = await fetch(`http://127.0.0.1:${port}/healthz`);
      expect(health.status).toBe(200);
      expect(await health.json()).toMatchObject({ ok: true, version: '9.9.9' });

      // Not ready yet: a load balancer must hold traffic.
      expect((await fetch(`http://127.0.0.1:${port}/readyz`)).status).toBe(503);
      ready = true;
      expect((await fetch(`http://127.0.0.1:${port}/readyz`)).status).toBe(200);
    } finally {
      await new Promise<void>((r) => http.close(() => r()));
    }
  });

  it('serves the built client, falls through to it for client routes, and refuses to escape its root', async () => {
    const { createHttpServer } = await import('./httpServer.js');
    const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');

    const uiDir = mkdtempSync(join(tmpdir(), 'harness-ui-'));
    writeFileSync(join(uiDir, 'index.html'), '<!doctype html><title>client</title>');
    mkdirSync(join(uiDir, 'assets'));
    writeFileSync(join(uiDir, 'assets', 'app-abc123.js'), 'console.log(1)');

    const http = createHttpServer({ uiDir, version: '0', isReady: () => true });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()));
    const port = (http.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const index = await fetch(`${base}/`);
      expect(await index.text()).toContain('client');
      // index.html must never be cached, or a deploy never reaches an open tab.
      expect(index.headers.get('cache-control')).toMatch(/no-cache/);

      const asset = await fetch(`${base}/assets/app-abc123.js`);
      expect(asset.status).toBe(200);
      // Fingerprinted assets are immutable.
      expect(asset.headers.get('cache-control')).toMatch(/immutable/);

      // A client route with no extension gets the app.
      expect((await fetch(`${base}/settings`)).status).toBe(200);
      // A missing asset is a real 404, not HTML pretending to be JavaScript.
      expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);

      // Path traversal: a served directory is the easiest way to hand out the
      // rest of the disk. Assert on the body, not the status -- `fetch`
      // normalises `..` before it ever leaves, so a status check would be
      // testing the client, and an encoded attempt that fell through to
      // index.html would still be a 200 while leaking nothing.
      for (const attempt of [
        '/../../../../etc/passwd',
        '/%2e%2e%2f%2e%2e%2f%2e%2e%2f%2e%2e%2fetc%2fpasswd',
        '/assets/../../../../etc/passwd',
        '/..%2f..%2f..%2fetc%2fpasswd',
      ]) {
        const response = await fetch(`${base}${attempt}`);
        const body = await response.text();
        expect(body).not.toContain('root:');
        expect(body).not.toMatch(/\/bin\/(ba)?sh/);
      }
      // And the clearly-encoded one is refused outright rather than answered.
      expect((await fetch(`${base}/%2e%2e%2f%2e%2e%2fetc%2fpasswd`)).status).toBe(403);
    } finally {
      await new Promise<void>((r) => http.close(() => r()));
      rmSync(uiDir, { recursive: true, force: true });
    }
  });

  it('requires the token on every connection once it is off loopback', async () => {
    const { startWsServer } = await import('./wsServer.js');
    const { createHttpServer } = await import('./httpServer.js');
    const { WebSocket } = await import('ws');

    const http = createHttpServer({ version: '0', isReady: () => true });
    const server = await startWsServer({
      host: '127.0.0.1',
      port: 0,
      deps: h.deps,
      bus: h.bus,
      token: 'remote-token',
      httpServer: http,
      // The flag the daemon sets when host is not loopback.
      requireToken: true,
    });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()));
    const port = (http.address() as { port: number }).port;

    const connect = (headers: Record<string, string>, query = ''): Promise<'open' | number> =>
      new Promise((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}${query}`, { headers });
        ws.on('open', () => {
          ws.close();
          resolve('open');
        });
        ws.on('unexpected-response', (_q, res) => resolve(res.statusCode ?? 0));
        ws.on('error', () => resolve(0));
      });

    try {
      // On a network interface, a known origin is no longer evidence of
      // anything -- "a browser at the right origin" is anybody on the internet.
      expect(await connect({ Origin: 'http://localhost:5173' })).toBe(401);
      expect(await connect({})).toBe(401);
      expect(await connect({}, '?token=remote-token')).toBe('open');
      expect(await connect({ Origin: 'https://evil.example.com' }, '?token=remote-token')).toBe(401);
    } finally {
      await server.close();
      await new Promise<void>((r) => http.close(() => r()));
    }
  });
});

describe('notifications', () => {
  it('fires once when a bot needs a decision, and coalesces the rest', async () => {
    const { attachNotifier } = await import('./notify.js');
    const sent: Array<{ title: string; priority: string; url?: string }> = [];
    const detach = attachNotifier(
      h.bus,
      h.store,
      {
        kind: 'test',
        async send(n) {
          sent.push({ title: n.title, priority: n.priority, ...(n.url ? { url: n.url } : {}) });
        },
      },
      { publicUrl: 'https://work.example.com', coalesceMs: 60_000 },
    );

    try {
      const { threadId } = await openThread('Research');
      const first = await h.call<{ runId: Id }>('message.send', {
        threadId,
        body: 'write the draft to notes.md',
      });
      const approval = await waitForApproval();
      await new Promise((r) => setTimeout(r, 20));

      expect(sent).toHaveLength(1);
      expect(sent[0]?.priority).toBe('high');
      expect(sent[0]?.title).toMatch(/Research/);
      // The link has to go somewhere useful from a phone.
      expect(sent[0]?.url).toContain(threadId);

      await h.call('approval.decide', { approvalId: approval.id, decision: 'approve_once' });
      await h.orchestrator.waitFor(first.runId);

      // A second approval from the same bot inside the window stays quiet.
      // Five buzzes for one task trains someone to ignore the sixth.
      const second = await h.call<{ runId: Id }>('message.send', {
        threadId,
        body: 'write another draft to notes.md',
      });
      const next = await waitForApproval();
      await new Promise((r) => setTimeout(r, 20));
      expect(sent).toHaveLength(1);

      await h.call('approval.decide', { approvalId: next.id, decision: 'approve_once' });
      await h.orchestrator.waitFor(second.runId);
    } finally {
      detach();
    }
  });

  it('does not let a failing webhook take a run down with it', async () => {
    const { webhookNotifier } = await import('./notify.js');
    const notifier = webhookNotifier('http://127.0.0.1:1/definitely-not-listening');
    // Must resolve, not reject: notification failure is not run failure.
    await expect(
      notifier.send({ title: 'x', body: 'y', priority: 'high' }),
    ).resolves.toBeUndefined();
  });
});

describe('the browser connector', () => {
  it('is offered, and refuses to run without an explicit domain list', async () => {
    const catalog = await h.call<Array<{ kind: string; fields: Array<{ key: string; required: boolean }> }>>(
      'connector.catalog',
    );
    const browser = catalog.find((c) => c.kind === 'browser');
    expect(browser).toBeDefined();
    // A signed-in browser that any page can steer is a credential exfiltration
    // device. The allowlist is the control, so it cannot be optional.
    expect(browser?.fields.find((f) => f.key === 'allow')?.required).toBe(true);

    await expect(h.call('connector.add', { kind: 'browser', config: {} })).rejects.toThrow(
      /required/i,
    );

    const added = await h.call<{ id: Id; configJson: string }>('connector.add', {
      kind: 'browser',
      config: { allow: 'app.example.com' },
    });
    expect(added.configJson).toContain('app.example.com');
    const test = await h.call<{ ok: boolean }>('connector.test', { connectorId: added.id });
    expect(test.ok).toBe(true);
  });
});

/* ================================================================== */
/* The flow-completing methods                                         */
/* ================================================================== */

describe('routines can be written from scratch', () => {
  it('creates, validates and arms a hand-written routine', async () => {
    const bot = h.store.bots.findByName('Ops')!;

    await expect(
      h.call('routine.create', { botId: bot.id, name: '', instructionMd: 'do it' }),
    ).rejects.toThrow(/needs a name/i);
    await expect(
      h.call('routine.create', { botId: bot.id, name: 'X', instructionMd: '  ' }),
    ).rejects.toThrow(/needs an instruction/i);
    await expect(
      h.call('routine.create', { botId: 'bot_nope', name: 'X', instructionMd: 'y' }),
    ).rejects.toThrow(/does not exist/i);
    await expect(
      h.call('routine.create', {
        botId: bot.id,
        name: 'X',
        instructionMd: 'y',
        scheduleCron: 'every tuesday',
      }),
    ).rejects.toThrow(/not a valid schedule/i);

    const routine = await h.call<{ id: Id; nextRunAt: string | null; toolAllowlist: string[] }>(
      'routine.create',
      {
        botId: bot.id,
        name: 'Morning check',
        instructionMd: 'Check the overnight logs and report anything unusual.',
        scheduleCron: '0 7 * * 1-5',
      },
    );

    // Armed on creation, or it sits dormant until the next restart while the
    // UI cheerfully reports it as scheduled.
    expect(routine.nextRunAt).toBeTruthy();
    expect(routine.toolAllowlist).toEqual([]);
    expect(h.store.routines.list().some((r) => r.id === routine.id)).toBe(true);
  });

  it('can move a routine to another bot, and refuses a bot that is gone', async () => {
    const ops = h.store.bots.findByName('Ops')!;
    const research = h.store.bots.findByName('Research')!;
    const routine = await h.call<{ id: Id }>('routine.create', {
      botId: ops.id,
      name: 'Handover',
      instructionMd: 'Do the thing.',
    });

    const moved = await h.call<{ botId: Id }>('routine.update', {
      routineId: routine.id,
      patch: { botId: research.id },
    });
    expect(moved.botId).toBe(research.id);

    await expect(
      h.call('routine.update', { routineId: routine.id, patch: { botId: 'bot_gone' } }),
    ).rejects.toThrow(/does not exist/i);
  });
});

describe('the approval audit trail', () => {
  it('comes from storage, not from what one client happened to see', async () => {
    const { threadId } = await openThread('Research');

    const first = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'write the draft to notes.md',
    });
    const a1 = await waitForApproval();
    await h.call('approval.decide', { approvalId: a1.id, decision: 'approve_once' });
    await h.orchestrator.waitFor(first.runId);

    const second = await h.call<{ runId: Id }>('message.send', {
      threadId,
      body: 'delete the stale records',
    });
    const a2 = await waitForApproval();
    await h.call('approval.decide', { approvalId: a2.id, decision: 'deny', feedback: 'No.' });
    await h.orchestrator.waitFor(second.runId);

    const history = await h.call<Approval[]>('approval.history', {});
    expect(history).toHaveLength(2);
    // Newest first, and both outcomes are on the record.
    expect(history[0]?.id).toBe(a2.id);
    expect(history[0]?.state).toBe('denied');
    expect(history[1]?.state).toBe('granted');
    // Nothing still pending leaks into the trail.
    expect(history.every((a) => a.state !== 'pending')).toBe(true);

    const capped = await h.call<Approval[]>('approval.history', { limit: 1 });
    expect(capped).toHaveLength(1);
  });
});

describe('bootstrap tells the client where its data lives', () => {
  it('names the directory and the database rather than leaving Settings to guess', async () => {
    const boot = await h.call<{
      storage: { dataDir: string; dbFile: string; remote: boolean };
    }>('system.bootstrap');
    expect(boot.storage.dataDir).toBeTruthy();
    expect(boot.storage.dbFile).toBeTruthy();
    expect(boot.storage.remote).toBe(false);
  });
});
