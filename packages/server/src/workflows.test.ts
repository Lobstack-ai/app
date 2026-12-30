import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Id, Routine, WorkflowRun, WorkflowStep } from '@harness/core';
import { makeKit, settle, type Kit } from './__fixtures__/triggerKit.js';
import { Scheduler } from './routines.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { loadConfig } from './config.js';
import { ConnectorManager } from './connectors/manager.js';
import { LOCAL_TOOL_SERVER, type StartRunInput } from './orchestrator.js';
import { SKIP_STEP_ALLOWLIST_NAME } from './workflows.js';

/**
 * Workflows (W1, W4): a routine with steps runs them in order in one thread,
 * each as its own run, each given what the ones before it produced. The mock
 * engine does what a step's instruction says: "fail" fails the step, "send"
 * asks for an approval and waits, `use:skip_step {...}` calls the tool.
 */

let kit: Kit;
let scheduler: Scheduler;
let starts: StartRunInput[];

afterEach(async () => {
  scheduler?.stop();
  await kit?.close();
});

async function setup(): Promise<void> {
  kit = await makeKit();
  scheduler = new Scheduler(kit.store, kit.orchestrator, kit.bus, { intervalMs: 3_600_000, catchUpSpacingMs: 0 });
  starts = [];
  const real = kit.orchestrator.startRun.bind(kit.orchestrator);
  vi.spyOn(kit.orchestrator, 'startRun').mockImplementation((input) => {
    starts.push(input);
    return real(input);
  });
}

function deps(): RpcDeps {
  return {
    store: kit.store,
    bus: kit.bus,
    orchestrator: kit.orchestrator,
    scheduler,
    vault: kit.vault,
    connectors: new ConnectorManager(kit.store, kit.vault),
    config: loadConfig([`--data-dir=${kit.dir}`, '--engine=mock']),
    daemonVersion: '0.0.0-test',
    repos: {} as unknown as RpcDeps['repos'],
    workspaceDir: kit.dir,
    runtime: {} as unknown as RpcDeps['runtime'],
    dispatcher: {} as unknown as RpcDeps['dispatcher'],
  } as RpcDeps;
}

const call = <T>(method: string, params: unknown): Promise<T> => dispatch(method as never, params as never, deps()) as Promise<T>;

const ops = () => kit.store.bots.findByName('Ops')!;
const another = () => kit.store.bots.list().find((b) => b.id !== ops().id)!;

function step(id: string, instructionMd: string, extra: Partial<WorkflowStep> = {}): WorkflowStep {
  return { id, title: id.toUpperCase(), instructionMd, botId: null, toolAllowlist: null, approval: null, onlyIf: null, forEach: null, ...extra };
}

function workflow(steps: WorkflowStep[], extra: Partial<Routine> = {}): Routine {
  const made = kit.store.routines.create({ botId: ops().id, name: 'Issue digest', instructionMd: 'A digest of new issues.', toolAllowlist: [], steps });
  return Object.keys(extra).length ? kit.store.routines.update(made.id, extra) : made;
}

async function runToEnd(routine: Routine, params: Record<string, unknown> = {}): Promise<{ runId: Id; wf: WorkflowRun }> {
  const out = await call<{ runId: Id; workflowRunId: Id | null }>('routine.run', { routineId: routine.id, ...params });
  expect(out.workflowRunId).toBeTruthy();
  const wf = (await scheduler.workflows.waitFor(out.workflowRunId!))!;
  return { runId: out.runId, wf };
}

async function until(check: () => boolean, ms = 2_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await settle(10);
  }
}

const updates = (): WorkflowRun[] =>
  kit.events.filter((e) => e.event === 'workflow.updated').map((e) => (e.data as { run: WorkflowRun }).run);

describe('a routine without steps', () => {
  it('runs exactly as before: one run, its instruction, no workflow', async () => {
    await setup();
    const plain = kit.store.routines.create({ botId: ops().id, name: 'Digest', instructionMd: 'Summarise overnight mail.', toolAllowlist: [] });
    const out = await call<{ runId: Id; workflowRunId: Id | null }>('routine.run', { routineId: plain.id });
    expect(out.workflowRunId).toBeNull();
    const run = await kit.orchestrator.waitFor(out.runId);
    expect(run).toMatchObject({ status: 'done', routineId: plain.id, workflowRunId: null });
    expect(starts).toHaveLength(1);
    expect(starts[0]!.promptForModel).toBe('Summarise overnight mail.');
    expect(kit.store.messages.listByThread(run.threadId)[0]!.bodyMd).toMatch(/^\*\*Schedule: Digest\*\*/);
    expect(kit.store.workflowRuns.listByRoutine(plain.id, 10)).toEqual([]);
    expect(updates()).toEqual([]);
  });
});

describe('running the steps', () => {
  it('in order, in one thread, each its own run on its own bot, each given what came before', async () => {
    await setup();
    const other = another();
    const r = workflow([step('collect', 'Collect the new issues.'), step('check', 'Check each one.', { botId: other.id }), step('report', 'Post the digest.')]);
    const { runId, wf } = await runToEnd(r);

    expect(wf.status).toBe('done');
    expect(wf.state.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    expect(wf.state[0]!.runId).toBe(runId);
    const runs = wf.state.map((s) => kit.store.runs.require(s.runId!));
    expect(new Set(runs.map((x) => x.threadId))).toEqual(new Set([wf.threadId]));
    expect(runs.map((x) => x.botId)).toEqual([ops().id, other.id, ops().id]);
    for (const x of runs) expect(x).toMatchObject({ routineId: r.id, workflowRunId: wf.id, status: 'done', initiator: 'person' });
    // In order: each started after the one before it ended.
    for (let i = 1; i < runs.length; i += 1) expect(runs[i]!.startedAt >= runs[i - 1]!.endedAt!).toBe(true);
    // Each step's summary is the first line of what it posted.
    expect(wf.state[0]!.summary).toMatch(/^Mock engine, turn/);

    // The third step is told what the first two produced.
    const third = starts[2]!.promptForModel!;
    expect(third.split('\n')[0]).toBe('Workflow "Issue digest", step 3 of 3: REPORT');
    for (const x of runs.slice(0, 2)) expect(third).toContain(kit.store.messages.get(x.messageId)!.bodyMd.trim());

    // One header, saying it is a workflow.
    expect(kit.store.messages.listByThread(wf.threadId)[0]!.bodyMd).toMatch(/^\*\*Workflow: Issue digest\*\*/);

    // Windows heard every move, ending with the finished run.
    const seen = updates().filter((u) => u.id === wf.id);
    expect(seen.length).toBeGreaterThanOrEqual(7);
    expect(seen.at(-1)).toEqual(wf);
    expect(await call<WorkflowRun>('workflow.get', { workflowRunId: wf.id })).toEqual(wf);
    expect((await call<WorkflowRun[]>('workflow.list', { routineId: r.id })).map((x) => x.id)).toEqual([wf.id]);
  });

  it('a failed step stops the workflow: the steps after it are cancelled and never run', async () => {
    await setup();
    const r = workflow([step('a', 'Collect the new issues.'), step('b', 'This step will fail.'), step('c', 'Post the digest.')]);
    const { wf } = await runToEnd(r);
    expect(wf.status).toBe('failed');
    expect(wf.state.map((s) => s.status)).toEqual(['done', 'failed', 'cancelled']);
    expect(wf.state[1]!.summary).toBeTruthy();
    expect(wf.state[2]).toMatchObject({ runId: null, startedAt: null });
    expect(starts).toHaveLength(2);
    expect(kit.store.runs.listByThread(wf.threadId)).toHaveLength(2);
    expect(wf.endedAt).not.toBeNull();
  });

  it('a step that cannot even start fails with the reason, and the rest are cancelled', async () => {
    await setup();
    const other = another();
    const r = workflow([step('a', 'Collect.'), step('b', 'Check.', { botId: other.id }), step('c', 'Post.')]);
    kit.store.bots.archive(other.id);
    const { wf } = await runToEnd(r);
    expect(wf.state.map((s) => s.status)).toEqual(['done', 'failed', 'cancelled']);
    expect(wf.state[1]!.summary).toMatch(/The agent for step 2, “B”, was deleted/);
  });

  it('a step stopped by a person cancels the workflow', async () => {
    await setup();
    const r = workflow([step('a', 'Please send the summary.'), step('b', 'Post.')]);
    const out = await call<{ runId: Id; workflowRunId: Id }>('routine.run', { routineId: r.id });
    await until(() => kit.store.runs.require(out.runId).status === 'awaiting_approval');
    await kit.orchestrator.interrupt(out.runId);
    const wf = (await scheduler.workflows.waitFor(out.workflowRunId))!;
    expect(wf.status).toBe('cancelled');
    expect(wf.state.map((s) => [s.status, s.summary])).toEqual([
      ['cancelled', 'Stopped by a person.'],
      ['cancelled', null],
    ]);
  });

  it('counts as running between its steps, so the schedule does not start a second copy', async () => {
    await setup();
    const r = workflow([step('a', 'Please send the summary.'), step('b', 'Post.')]);
    const out = await call<{ runId: Id; workflowRunId: Id }>('routine.run', { routineId: r.id });
    expect(scheduler.stillRunning(r.id)).toBe(true);
    await expect(call('routine.run', { routineId: r.id })).rejects.toThrow(/still running/);
    await call('workflow.cancel', { workflowRunId: out.workflowRunId });
    expect(scheduler.stillRunning(r.id)).toBe(false);
  });
});

describe('only if, for each, and a step’s own settings', () => {
  it('a step whose condition does not hold skips; the next one runs and is told so', async () => {
    await setup();
    const r = workflow([
      step('check', 'Look at the tracker. use:skip_step {"why":"No new issues today."}', { onlyIf: 'there are new issues' }),
      step('report', 'Post the digest.'),
    ]);
    const { wf } = await runToEnd(r);
    expect(wf.status).toBe('done');
    expect(wf.state.map((s) => [s.status, s.summary])).toEqual([
      ['skipped', 'No new issues today.'],
      ['done', expect.stringMatching(/^Mock engine/)],
    ]);
    expect(starts[0]!.promptForModel).toContain('Only if: there are new issues');
    expect(starts[1]!.promptForModel).toContain('(skipped: No new issues today.)');
  });

  it('a step with no condition cannot skip: it runs to the end, and the bot is told why', async () => {
    await setup();
    const r = workflow([step('a', 'Do it. use:skip_step {"why":"Not today."}')]);
    const { wf } = await runToEnd(r);
    expect(wf.state[0]!.status).toBe('done');
    const tool = kit.store.toolCalls.listByRun(wf.state[0]!.runId!).find((c) => c.tool === 'skip_step')!;
    expect(tool.resultJson).toContain('cannot be skipped');
  });

  it('skip_step is offered only in a workflow’s thread', async () => {
    await setup();
    const bot = ops();
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
    const run = await kit.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'Hello. use:skip_step {"why":"x"}' });
    await kit.orchestrator.waitFor(run.runId);
    expect(kit.store.toolCalls.listByRun(run.runId).map((c) => c.tool)).not.toContain('skip_step');
  });

  it('a step’s tools narrow its run, and keep skip_step when it has a condition', async () => {
    await setup();
    expect(SKIP_STEP_ALLOWLIST_NAME).toBe(`${LOCAL_TOOL_SERVER}/skip_step`);
    const r = workflow(
      [
        step('a', 'Collect.', { toolAllowlist: ['github/list_issues'], onlyIf: 'it is a weekday' }),
        step('b', 'Post.'),
        step('c', 'Post again.', { botId: null }),
      ],
      { toolAllowlist: ['harness/post_file'] },
    );
    await runToEnd(r);
    expect(starts.map((s) => s.toolAllowlist)).toEqual([
      ['github/list_issues', SKIP_STEP_ALLOWLIST_NAME],
      ['harness/post_file'],
      ['harness/post_file'],
    ]);
  });

  it('“for each” is told to the bot, to work through in its one run', async () => {
    await setup();
    const r = workflow([step('a', 'Label it.', { forEach: 'each new issue' })]);
    await runToEnd(r);
    expect(starts).toHaveLength(1);
    expect(starts[0]!.promptForModel).toContain('For each: each new issue');
  });

  it('a step’s approval setting holds for its run, and its waiting approvals are counted', async () => {
    await setup();
    // On "Never ask" this send would go ahead; the step says ask.
    kit.store.bots.update(ops().id, { approvalPolicy: 'auto' });
    const r = workflow([step('a', 'Please send the summary.', { approval: 'ask_on_write' }), step('b', 'Post.')]);
    const out = await call<{ runId: Id; workflowRunId: Id }>('routine.run', { routineId: r.id });
    await until(() => updates().some((u) => u.id === out.workflowRunId && u.state[0]!.pendingApprovals === 1));
    expect(starts[0]!.approvalPolicy).toBe('ask_on_write');
    const pending = kit.store.approvals.listByRun(out.runId).filter((a) => a.state === 'pending');
    expect(pending).toHaveLength(1);

    // Approved: the count goes back to nought and the workflow carries on.
    await kit.orchestrator.decideApproval(pending[0]!.id, 'approve_once');
    const wf = (await scheduler.workflows.waitFor(out.workflowRunId))!;
    expect(wf.status).toBe('done');
    expect(updates().filter((u) => u.id === wf.id).some((u) => u.state[0]!.status === 'running' && u.state[0]!.pendingApprovals === 0 && u.state[0]!.runId)).toBe(true);
    expect(wf.state[0]!.pendingApprovals).toBe(0);
  });

  it('the override is per run: the same bot’s next run is back on its own setting', async () => {
    await setup();
    // A file edit, not a send: a send always asks, whatever the setting (core hardAsks.ts).
    const bot = kit.store.bots.update(ops().id, { approvalPolicy: 'auto' });
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 't' });
    const asked = await kit.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'Please write it.', approvalPolicy: 'ask_on_write' });
    await until(() => kit.store.runs.require(asked.runId).status === 'awaiting_approval');
    await kit.orchestrator.interrupt(asked.runId);
    const free = await kit.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'Please write it.' });
    const done = await kit.orchestrator.waitFor(free.runId);
    expect(done.status).toBe('done');
    expect(kit.store.approvals.listByRun(free.runId).map((a) => [a.state, a.decidedBy])).toEqual([['granted', 'policy']]);
  });
});

describe('cancel and resume', () => {
  it('cancel stops the running step and cancels the rest; a finished run is returned as it is', async () => {
    await setup();
    const r = workflow([step('a', 'Collect.'), step('b', 'Please send the summary.'), step('c', 'Post.')]);
    const out = await call<{ runId: Id; workflowRunId: Id }>('routine.run', { routineId: r.id });
    await until(() => updates().some((u) => u.id === out.workflowRunId && u.state[1]!.pendingApprovals === 1));
    const wf = await call<WorkflowRun>('workflow.cancel', { workflowRunId: out.workflowRunId });
    expect(wf.status).toBe('cancelled');
    expect(wf.state.map((s) => s.status)).toEqual(['done', 'cancelled', 'cancelled']);
    expect(wf.state[1]!.summary).toBe('Stopped.');
    expect(kit.store.runs.require(wf.state[1]!.runId!).status).toBe('cancelled');
    expect(kit.store.approvals.listByRun(wf.state[1]!.runId!).every((a) => a.state !== 'pending')).toBe(true);
    expect(await call<WorkflowRun>('workflow.cancel', { workflowRunId: out.workflowRunId })).toEqual(wf);
  });

  it('resume re-runs from a step with the fix in place, keeping what the steps before it produced', async () => {
    await setup();
    const r = workflow([step('a', 'Collect.'), step('b', 'This step will fail.'), step('c', 'Post.')]);
    const { wf: failed } = await runToEnd(r);
    expect(failed.status).toBe('failed');

    // Nothing to keep from a step that did not finish.
    await expect(call('workflow.resume', { workflowRunId: failed.id, fromStepId: 'c' })).rejects.toThrow(/Step 2, “B”, did not finish/);
    await expect(call('workflow.resume', { workflowRunId: failed.id, fromStepId: 'zzz' })).rejects.toThrow(/no longer in this workflow/);

    // The person fixes step 2 and resumes from it.
    await call('routine.update', { routineId: r.id, patch: { steps: [step('a', 'Collect.'), step('b', 'Check each one.'), step('c', 'Post.')] } });
    starts.length = 0;
    const resumed = await call<WorkflowRun>('workflow.resume', { workflowRunId: failed.id, fromStepId: 'b' });
    expect(resumed.status).toBe('running');
    await expect(call('workflow.resume', { workflowRunId: failed.id, fromStepId: 'b' })).rejects.toThrow(/still running/);
    const wf = (await scheduler.workflows.waitFor(failed.id))!;
    expect(wf.status).toBe('done');
    expect(wf.state.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    expect(wf.state[0]).toEqual(failed.state[0]);
    expect(wf.steps[1]!.instructionMd).toBe('Check each one.');
    expect(starts).toHaveLength(2);
    expect(starts[0]!.promptForModel).toContain(kit.store.messages.get(kit.store.runs.require(failed.state[0]!.runId!).messageId)!.bodyMd.trim());
    expect(wf.endedAt).not.toBeNull();
  });

  it('a workflow left running by a restart is failed with a note, not run again', async () => {
    await setup();
    const r = workflow([step('a', 'Collect.'), step('b', 'Check.'), step('c', 'Post.')]);
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(ops().id, 'Ops').id, botId: ops().id, title: 'x' });
    const orphan = kit.store.workflowRuns.create({
      routineId: r.id,
      threadId: thread.id,
      dryRun: false,
      steps: r.steps!,
      state: [
        { stepId: 'a', status: 'done', runId: null, summary: 'ok', costUsd: 0, startedAt: null, endedAt: null, pendingApprovals: 0 },
        { stepId: 'b', status: 'running', runId: null, summary: null, costUsd: 0, startedAt: null, endedAt: null, pendingApprovals: 1 },
        { stepId: 'c', status: 'waiting', runId: null, summary: null, costUsd: 0, startedAt: null, endedAt: null, pendingApprovals: 0 },
      ],
    });
    const rebooted = new Scheduler(kit.store, kit.orchestrator, kit.bus, { intervalMs: 3_600_000 });
    rebooted.start();
    rebooted.stop();
    const wf = kit.store.workflowRuns.require(orphan.id);
    expect(wf.status).toBe('failed');
    expect(wf.state.map((s) => s.status)).toEqual(['done', 'failed', 'cancelled']);
    expect(wf.state[1]).toMatchObject({ summary: expect.stringMatching(/restarted while this step was running/), pendingApprovals: 0 });
    expect(starts).toHaveLength(0);
  });
});

describe('through the protocol', () => {
  it('routine.run with dryRun records it on the workflow run and passes it to every step', async () => {
    await setup();
    const r = workflow([step('a', 'Collect.'), step('b', 'Post.')]);
    const { wf } = await runToEnd(r, { dryRun: true });
    expect(wf.dryRun).toBe(true);
    expect(starts.map((s) => s.dryRun)).toEqual([true, true]);
    expect(kit.store.messages.listByThread(wf.threadId)[0]!.bodyMd).toContain('A dry run');
  });

  it('routine.create and routine.update hold steps and catch-up to the rules, in words', async () => {
    await setup();
    const made = await call<Routine>('routine.create', {
      botId: ops().id,
      name: 'W',
      instructionMd: '',
      catchUp: 'once',
      steps: [{ title: 'One', instructionMd: 'Do one.' }],
    });
    expect(made.catchUp).toBe('once');
    expect(made.steps![0]!.id).toMatch(/^st_/);
    await expect(call('routine.create', { botId: ops().id, name: 'W', instructionMd: '' })).rejects.toThrow(/needs an instruction/);
    await expect(call('routine.create', { botId: ops().id, name: 'W', instructionMd: 'x', catchUp: 'maybe' })).rejects.toThrow(/not a catch-up choice/);
    await expect(call('routine.update', { routineId: made.id, patch: { steps: [{ instructionMd: 'x', botId: 'bot_gone' }] } })).rejects.toThrow(/names an agent that does not exist/);
    const id = made.steps![0]!.id;
    const kept = await call<Routine>('routine.update', { routineId: made.id, patch: { steps: [{ ...made.steps![0], instructionMd: 'Do one, better.' }, { instructionMd: 'Then two.' }], catchUp: 'skip' } });
    expect(kept.steps!.map((s) => s.id)[0]).toBe(id);
    expect(kept.steps).toHaveLength(2);
    expect(kept.catchUp).toBe('skip');
    const plain = await call<Routine>('routine.update', { routineId: made.id, patch: { steps: [] } });
    expect(plain.steps).toBeNull();
  });

  it('routine.runs: newest first, one per step for a workflow; trigger.runs: runs and refusals', async () => {
    await setup();
    const r = workflow([step('a', 'Collect.'), step('b', 'Post.')]);
    const { wf } = await runToEnd(r);
    const history = await call<Array<{ runId: Id; workflowRunId: Id | null; status: string; summary: string | null }>>('routine.runs', { routineId: r.id });
    expect(history.map((h) => h.runId)).toEqual([wf.state[1]!.runId, wf.state[0]!.runId]);
    expect(history.every((h) => h.workflowRunId === wf.id && h.status === 'done' && /^Mock engine/.test(h.summary ?? ''))).toBe(true);
    expect(await call<unknown[]>('routine.runs', { routineId: r.id, limit: 1 })).toHaveLength(1);
    await expect(call('routine.runs', { routineId: 'rtn_gone' })).rejects.toThrow(/no longer exists/);

    const trigger = kit.store.triggers.create({ botId: ops().id, name: 'Hook', kind: 'custom', instructionMd: 'x', secretRef: 'trigger:x' });
    kit.store.triggers.recordEvent({ triggerId: trigger.id, deliveryId: 'd1', eventName: 'push', outcome: 'daily', test: true });
    const events = await call<Array<{ outcome: string; summary: string; test: boolean; runId: Id | null }>>('trigger.runs', { triggerId: trigger.id });
    expect(events).toEqual([expect.objectContaining({ outcome: 'daily', summary: 'Over the daily limit', test: true, runId: null })]);
    await expect(call('trigger.runs', { triggerId: 'trg_gone' })).rejects.toThrow(/no longer exists/);
  });

  it('workflow.fromJob keeps a job’s plan as a workflow: one step each, off, no schedule', async () => {
    await setup();
    const bot = ops();
    const thread = kit.store.threads.create({ channelId: kit.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: 'job' });
    const job = kit.store.jobs.create({ title: 'Leads', brief: 'Find five agencies in Chicago and draft an intro to each.', ownerBotId: bot.id, threadId: thread.id, originThreadId: null, origin: 'person', autoApprovePlan: false });
    await expect(call('workflow.fromJob', { jobId: job.id, name: 'Lead run' })).rejects.toThrow(/no plan yet/);
    kit.store.jobs.setPlan(job.id, { summary: 's', steps: [{ text: 'Search for agencies in Chicago' }, { text: 'Draft an intro to each one' }] });
    await expect(call('workflow.fromJob', { jobId: job.id, name: '  ' })).rejects.toThrow(/needs a name/);

    const r = await call<Routine>('workflow.fromJob', { jobId: job.id, name: 'Lead run' });
    expect(r).toMatchObject({ name: 'Lead run', botId: bot.id, enabled: false, scheduleCron: null, nextRunAt: null, instructionMd: job.brief, toolAllowlist: [] });
    expect(r.steps!.map((s) => s.title)).toEqual(['Search for agencies in Chicago', 'Draft an intro to each one']);
    expect(r.steps![0]!.instructionMd).toContain(job.brief);
    expect(r.steps![1]!.instructionMd).toBe('Draft an intro to each one');
    expect(kit.events.some((e) => e.event === 'routine.updated' && (e.data as { routine: Routine }).routine.id === r.id)).toBe(true);
  });
});
