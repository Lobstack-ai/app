import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Approval, Job, JobStatus } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { JobService } from './jobs.js';
import { Orchestrator } from './orchestrator.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { memoryVault } from './vault.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function setup(opts: { file?: string; dir?: string; boot?: boolean } = {}) {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), 'jobs-'));
  if (!opts.dir) dirs.push(dir);
  const store = openStore({ file: opts.file ?? ':memory:', workspaceName: 'Acme' });
  const bus = new EventBus();
  const events: Array<{ event: string; data: unknown }> = [];
  bus.onAny((event, data) => events.push({ event, data }));
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await runtime.start();
  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
  // The order the workspace manager boots in (workspaces/manager.ts).
  if (opts.boot) orchestrator.reconcileOnBoot();
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  const jobs = new JobService(store, bus, orchestrator);
  orchestrator.attachJobs(jobs);
  if (opts.boot) jobs.reconcileOnBoot();
  const ada = store.bots.list().find((b) => b.name === 'Ada') ?? store.bots.create({ name: 'Ada', role: 'research', systemPrompt: '', approvalPolicy: 'auto' });
  const ben = store.bots.list().find((b) => b.name === 'Ben') ?? store.bots.create({ name: 'Ben', role: 'ops', systemPrompt: '', approvalPolicy: 'auto' });
  const dm = store.channels.dmFor(ada.id, ada.name);
  const origin = store.threads.create({ channelId: dm.id, botId: ada.id, title: 'Where I am talking' });
  const deps = { store, bus, orchestrator, dispatcher, jobs, runtime } as unknown as RpcDeps;
  const call = <T,>(m: string, p: unknown = {}) => dispatch(m, p, deps) as Promise<T>;

  /** Wait for a job to reach a status, by its events. */
  const reach = (jobId: string, status: JobStatus, ms = 4000): Promise<Job> =>
    new Promise((resolve, reject) => {
      const now = store.jobs.get(jobId);
      if (now?.status === status) return resolve(now);
      const t = setTimeout(() => reject(new Error(`job never reached ${status}; it is ${store.jobs.get(jobId)?.status}`)), ms);
      const off = bus.onAny((event, data) => {
        const job = (data as { job?: Job }).job;
        if (event === 'job.updated' && job?.id === jobId && job.status === status) {
          clearTimeout(t);
          off();
          resolve(job);
        }
      });
    });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 50 && store.runs.active().length > 0; i += 1) await new Promise((r) => setTimeout(r, 20));
  };
  /** The approval waiting in a thread, once there is one. */
  const held = async (threadId: string): Promise<Approval> => {
    for (let i = 0; i < 300; i += 1) {
      const a = store.approvals.listPending().find((x) => x.threadId === threadId);
      if (a) return a;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('nothing asked for approval');
  };
  const openIds = async (): Promise<string[]> => (await call<Job[]>('job.list', { open: true })).map((j) => j.id);
  return { store, bus, events, runtime, orchestrator, jobs, ada, ben, dm, origin, call, reach, settle, held, openIds, close: async () => { jobs.stop(); await orchestrator.shutdown(); await runtime.stop(); } };
}

const PLAN = 'use:propose_plan {"summary":"Look first, then a table","steps":["Find three rivals","Read their pricing pages"],"estimate":"ten minutes"}';
const SUBMIT = 'use:submit_for_review {"summary":"The table is posted above."}';

describe('delegation: plan, approve, work, review', () => {
  it('plans first, runs the edited plan in the background while the person keeps talking, and comes back for review', async () => {
    const t = await setup();
    const job = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: `Compare our pricing to three rivals. ${PLAN} ${SUBMIT}` });
    expect(job.threadId).not.toBe(t.origin.id);

    // The card is in the conversation it came from.
    const card = t.store.messages.listByThread(t.origin.id).find((m) => m.jobId === job.id);
    expect(card?.bodyMd).toMatch(/^Delegated to Ada:/);

    const planned = await t.reach(job.id, 'awaiting_plan');
    expect(planned.plan?.steps.map((s) => s.text)).toEqual(['Find three rivals', 'Read their pricing pages']);
    expect(planned.plan?.estimate).toBe('ten minutes');
    // It planned and did nothing else: submit_for_review was not on its list.
    expect(t.store.steps.listByThread(job.threadId).some((s) => s.kind === 'plan')).toBe(true);
    await t.settle();

    // The person approves an EDITED plan, and that is what runs...
    await t.call('job.decidePlan', { jobId: job.id, action: 'approve', plan: { summary: 'Edited', steps: ['Find three rivals', 'Read their pricing pages', 'Write a one-page table'] } });
    // ...while they keep chatting where they were.
    const chat = await t.orchestrator.startRun({ threadId: t.origin.id, botId: t.ada.id, prompt: 'meanwhile, what is 2+2?' });
    const review = await t.reach(job.id, 'in_review');
    await t.orchestrator.waitFor(chat.runId);
    expect(t.store.runs.get(chat.runId)!.status).toBe('done');
    expect(review.resultSummary).toBe('The table is posted above.');
    expect(review.plan?.steps).toHaveLength(3);
    const workRun = t.store.runs.listByThread(job.threadId).at(-1)!;
    expect(workRun.prompt).toContain('3. Write a one-page table');

    const accepted = await t.call<Job>('job.review', { jobId: job.id, action: 'accept' });
    expect(accepted.status).toBe('done');
    await t.close();
  });

  it('re-plans with the note when changes are asked for, and refuses a move that skips a step', async () => {
    const t = await setup();
    const job = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: `Draft the launch email. ${PLAN} ${SUBMIT}` });
    await t.reach(job.id, 'awaiting_plan');
    await t.settle();
    await expect(t.call('job.review', { jobId: job.id, action: 'accept' })).rejects.toThrow(/cannot be done now/);
    await t.call('job.decidePlan', { jobId: job.id, action: 'approve' });
    await t.reach(job.id, 'in_review');
    await t.settle();
    await expect(t.call('job.review', { jobId: job.id, action: 'changes' })).rejects.toThrow(/Say what should change/);
    await t.call('job.review', { jobId: job.id, action: 'changes', note: 'Shorter, and no exclamation marks.' });
    /*
     * The mock's planning turn reads a file and runs a command (it reads
     * "read" and "approve" in the prompt). The session has read the file by
     * now, so the re-plan's command asks first (core taint.ts); a person says yes.
     */
    for (let i = 0; i < 200; i += 1) {
      const held = t.store.approvals.listPending().find((a) => a.threadId === job.threadId);
      if (held) {
        expect(JSON.parse(held.detailJson ?? '{}').cameAfter).toBe('This came after reading a file.');
        await t.call('approval.decide', { approvalId: held.id, decision: 'approve_once' });
        break;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    const again = await t.reach(job.id, 'awaiting_plan');
    expect(again.reviewNote).toBe('Shorter, and no exclamation marks.');
    const replanRun = t.store.runs.listByThread(job.threadId).at(-1)!;
    expect(replanRun.prompt).toContain('Shorter, and no exclamation marks.');
    await t.settle();
    const discarded = await t.call<Job>('job.cancel', { jobId: job.id });
    expect(discarded.status).toBe('cancelled');
    await t.close();
  });

  it('writes down every answer to a plan and a result, for Performance, and shows them on the agent', async () => {
    const t = await setup();
    const decisions = () =>
      t.store.metrics
        .input('2000-01-01T00:00:00.000Z', t.ada.id)
        .decisions.map((d) => `${d.stage}:${d.action}`)
        .sort();

    // An edited plan, then a discarded result.
    const one = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: `Draft it. ${PLAN} ${SUBMIT}` });
    const planned = await t.reach(one.id, 'awaiting_plan');
    await t.settle();
    await t.call('job.decidePlan', { jobId: one.id, action: 'approve', plan: { summary: 'Edited', steps: ['Only one step'] } });
    await t.reach(one.id, 'in_review');
    await t.settle();
    await t.call('job.review', { jobId: one.id, action: 'discard' });

    // The same plan sent back unchanged is an approval, not an edit; then accepted.
    const two = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: `Again. ${PLAN} ${SUBMIT}` });
    const p2 = await t.reach(two.id, 'awaiting_plan');
    await t.settle();
    await t.call('job.decidePlan', { jobId: two.id, action: 'approve', plan: { summary: p2.plan!.summary, steps: p2.plan!.steps.map((s) => s.text), estimate: p2.plan!.estimate } });
    await t.reach(two.id, 'in_review');
    await t.settle();
    await t.call('job.review', { jobId: two.id, action: 'accept' });

    // Cancelled while the plan waited: an answer to the plan.
    const three = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: `Third. ${PLAN}` });
    await t.reach(three.id, 'awaiting_plan');
    await t.settle();
    await t.call('job.cancel', { jobId: three.id });

    expect(planned.plan).not.toBeNull();
    expect(decisions()).toEqual(['plan:approve', 'plan:cancel', 'plan:edit', 'review:accept', 'review:discard']);

    const perf = await t.call<{ decisions: { plan: Record<string, number>; review: Record<string, number> }; cost: { done: number } }>('metrics.agent', { botId: t.ada.id });
    expect(perf.decisions.plan).toEqual({ approve: 1, edit: 1, cancel: 1 });
    expect(perf.decisions.review).toEqual({ accept: 1, changes: 0, discard: 1 });
    expect(perf.cost.done).toBeGreaterThan(0);
    const all = await t.call<{ agents: Array<{ botId: string }> }>('metrics.workspace', {});
    expect(all.agents.map((a) => a.botId)).toContain(t.ada.id);
    await expect(t.call('metrics.agent', { botId: 'bot_nope' })).rejects.toThrow(/not here/);
    await t.close();
  });

  it('gives the bot every tool again when the person talks in the thread after planning stopped', async () => {
    // Brandon, 2026-10-02: a job whose planning run failed left its narrow
    // planning session in the thread, and "add these to Leads" there got "I
    // don't have access to the add_rows tool in this session".
    const t = await setup();
    t.store.tables.create({ name: 'Leads', createdBy: 'person', columns: [{ name: 'Company', type: 'text' }] });
    const job = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: `Find leads. ${PLAN}` });
    await t.reach(job.id, 'awaiting_plan');
    await t.settle();
    await t.call('job.cancel', { jobId: job.id });

    const asked = await t.orchestrator.startRun({ threadId: job.threadId, botId: t.ada.id, prompt: 'Please use:list_tables {} and add them.' });
    await t.orchestrator.waitFor(asked.runId);
    const calls = t.store.toolCalls.listByRun(asked.runId);
    expect(calls.map((c) => c.tool)).toContain('list_tables');
    await t.close();
  });

  it('takes the reply as the plan, and as the result, when the bot forgets the tools', async () => {
    const t = await setup();
    const job = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: 'Tidy the README' });
    const planned = await t.reach(job.id, 'awaiting_plan');
    expect(planned.plan!.steps.length).toBeGreaterThan(0);
    await t.settle();
    await t.call('job.decidePlan', { jobId: job.id, action: 'approve' });
    const review = await t.reach(job.id, 'in_review');
    expect(review.resultSummary).toBeTruthy();
    await t.close();
  });
});

describe('results come back to the conversation they started in', () => {
  it('handoff_to_bot: a job with a review card in the origin thread', async () => {
    const t = await setup();
    const { runId } = await t.orchestrator.startRun({
      threadId: t.origin.id,
      botId: t.ada.id,
      prompt: 'Ben should check the logs. use:handoff_to_bot {"bot":"Ben","task":"Check last night\'s logs"}',
    });
    await t.orchestrator.waitFor(runId);
    const job = t.store.jobs.list({ originThreadId: t.origin.id })[0]!;
    expect(job).toMatchObject({ origin: 'bot', fromBotId: t.ada.id, ownerBotId: t.ben.id, autoApprovePlan: true });
    const review = await t.reach(job.id, 'in_review');
    expect(review.resultSummary).toBeTruthy();
    const card = t.store.messages.listByThread(t.origin.id).find((m) => m.jobId === job.id);
    expect(card).toMatchObject({ authorId: t.ben.id, handoffFromBotId: t.ada.id });
    await t.close();
  });

  it('ask_teammate: the answer arrives in the same thread', async () => {
    const t = await setup();
    const ch = t.store.channels.create({ kind: 'channel', name: 'eng', memberBotIds: [t.ada.id, t.ben.id] });
    const th = t.store.threads.create({ channelId: ch.id, botId: t.ada.id });
    const { runId } = await t.orchestrator.startRun({ threadId: th.id, botId: t.ada.id, prompt: 'use:ask_teammate {"bot":"Ben","message":"Are the logs clean?"}' });
    await t.orchestrator.waitFor(runId);
    await t.settle();
    const fromBen = t.store.messages.listByThread(th.id).filter((m) => m.authorKind === 'bot' && m.authorId === t.ben.id);
    expect(fromBen.length).toBeGreaterThan(0);
    await t.close();
  });
});

/*
 * Brandon, 2026-12-08: "Background tasks is glitchy, never completes or
 * finishes, reappears as need for approval in its tab." A job in planning or
 * working must always have a run behind it, and end one way or another.
 */
describe('a background task always ends', () => {
  const NEUTRAL = 'Tidy the meeting notes';
  const WRITE_PLAN = { summary: 'Do it', steps: ['Write the notes file', 'Check it'] };

  /** A job approved and working, its work run held on a write approval. */
  async function working(t: Awaited<ReturnType<typeof setup>>) {
    const job = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: `${NEUTRAL}. ${PLAN}` });
    await t.reach(job.id, 'awaiting_plan');
    await t.settle();
    t.store.bots.update(t.ada.id, { approvalPolicy: 'ask_on_write' });
    await t.call('job.decidePlan', { jobId: job.id, action: 'approve', plan: WRITE_PLAN });
    const ask = await t.held(job.threadId);
    expect(t.store.runs.get(ask.runId)!.status).toBe('awaiting_approval');
    expect(t.store.jobs.get(job.id)!.status).toBe('running');
    return { job, ask };
  }

  it('finishes: accepted, it shows done and leaves the open list', async () => {
    const t = await setup();
    const job = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: `${NEUTRAL}. ${PLAN} ${SUBMIT}` });
    await t.reach(job.id, 'awaiting_plan');
    expect(await t.openIds()).toContain(job.id);
    await t.settle();
    await t.call('job.decidePlan', { jobId: job.id, action: 'approve' });
    await t.reach(job.id, 'in_review');
    await t.settle();
    const done = await t.call<Job>('job.review', { jobId: job.id, action: 'accept' });
    expect(done.status).toBe('done');
    expect(done.finishedAt).toBeTruthy();
    expect(await t.openIds()).not.toContain(job.id);
    await t.close();
  });

  it('runs the work when the plan is approved while the planning turn is still finishing', async () => {
    const t = await setup();
    const job = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: `${NEUTRAL}. ${PLAN} ${SUBMIT}` });
    await t.reach(job.id, 'awaiting_plan');
    // The card asks the moment propose_plan is called; the turn that called it is still going.
    expect(t.orchestrator.isBusy(job.threadId, t.ada.id)).toBe(true);
    const running = await t.call<Job>('job.decidePlan', { jobId: job.id, action: 'approve' });
    expect(running.status).toBe('running');
    const review = await t.reach(job.id, 'in_review');
    expect(review.resultSummary).toBe('The table is posted above.');
    await t.settle();
    // One planning run, then exactly one work run.
    const runs = t.store.runs.listByThread(job.threadId);
    expect(runs).toHaveLength(2);
    expect(runs.map((r) => r.status)).toEqual(['done', 'done']);
    expect(runs[1]!.prompt).toContain('Your plan for this task was approved');
    await t.close();
  });

  it('re-plans when changes are asked for while the work turn is still finishing', async () => {
    const t = await setup();
    const job = await t.call<Job>('job.create', { threadId: t.origin.id, botId: t.ada.id, brief: `${NEUTRAL}. ${PLAN} ${SUBMIT}` });
    await t.reach(job.id, 'awaiting_plan');
    await t.settle();
    await t.call('job.decidePlan', { jobId: job.id, action: 'approve' });
    await t.reach(job.id, 'in_review');
    // submit_for_review was called; its turn has not ended yet.
    await t.call('job.review', { jobId: job.id, action: 'changes', note: 'Shorter.' });
    // The re-plan's command asks first, the session having read a file (see above); a person says yes.
    await t.call('approval.decide', { approvalId: (await t.held(job.threadId)).id, decision: 'approve_once' });
    const again = await t.reach(job.id, 'awaiting_plan');
    expect(again.reviewNote).toBe('Shorter.');
    expect(t.store.runs.listByThread(job.threadId).at(-1)!.prompt).toContain('Shorter.');
    await t.close();
  });

  it('an approval answered yes: the run goes back to running and the job comes back for review, then done', async () => {
    const t = await setup();
    const { job, ask } = await working(t);
    await t.call('approval.decide', { approvalId: ask.id, decision: 'approve_once' });
    const review = await t.reach(job.id, 'in_review');
    expect(review.status).toBe('in_review');
    const runEvents = t.events
      .filter((e) => e.event === 'run.updated' && (e.data as { run: { id: string } }).run.id === ask.runId)
      .map((e) => (e.data as { run: { status: string } }).run.status);
    expect(runEvents).toEqual(expect.arrayContaining(['awaiting_approval', 'running', 'done']));
    expect(runEvents.lastIndexOf('running')).toBeGreaterThan(runEvents.indexOf('awaiting_approval'));
    await t.settle();
    expect((await t.call<Job>('job.review', { jobId: job.id, action: 'accept' })).status).toBe('done');
    expect(t.store.approvals.listPending()).toHaveLength(0);
    await t.close();
  });

  it('an approval answered no: the work still ends and comes back, with nothing left waiting', async () => {
    const t = await setup();
    const { job, ask } = await working(t);
    await t.call('approval.decide', { approvalId: ask.id, decision: 'deny' });
    await t.reach(job.id, 'in_review');
    await t.settle();
    expect(t.store.approvals.listPending()).toHaveLength(0);
    expect(t.store.runs.active()).toHaveLength(0);
    await t.close();
  });

  it('Stop in the job\'s own thread stops the job, instead of "Working" with nothing running', async () => {
    const t = await setup();
    const { job, ask } = await working(t);
    await t.call('run.interrupt', { runId: ask.runId });
    const stopped = await t.reach(job.id, 'cancelled');
    expect(stopped.finishedAt).toBeTruthy();
    expect(t.store.approvals.get(ask.id)!.state).toBe('expired');
    expect(await t.openIds()).not.toContain(job.id);
    await t.close();
  });

  it('Stop on the card cancels the job and lets go of the approval it was waiting on', async () => {
    const t = await setup();
    const { job, ask } = await working(t);
    const cancelled = await t.call<Job>('job.cancel', { jobId: job.id });
    expect(cancelled.status).toBe('cancelled');
    expect(t.store.runs.get(ask.runId)!.status).toBe('cancelled');
    expect(t.store.approvals.get(ask.id)!.state).toBe('expired');
    expect(t.store.approvals.listPending()).toHaveLength(0);
    await t.close();
  });

  it('after a restart mid-task, a job that was working is failed and says why; ones waiting on the person are left alone', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jobs-restart-'));
    dirs.push(dir);
    const file = join(dir, 'ws.db');
    const before = await setup({ file, dir });
    const { job } = await working(before);
    before.store.bots.update(before.ada.id, { approvalPolicy: 'auto' });
    const waiting = await before.call<Job>('job.create', { threadId: before.origin.id, botId: before.ada.id, brief: `Second. ${PLAN}` });
    await before.reach(waiting.id, 'awaiting_plan');
    // The app quits: the workspace closes the way the manager closes it.
    await before.close();
    before.store.close();
    expect(openStore({ file }).jobs.get(job.id)!.status).toBe('running'); // the stranded state

    const after = await setup({ file, dir, boot: true });
    const failed = after.store.jobs.get(job.id)!;
    expect(failed.status).toBe('failed');
    expect(failed.resultSummary).toMatch(/app closed while this was in progress/);
    expect(after.store.jobs.get(waiting.id)!.status).toBe('awaiting_plan');
    expect(await after.openIds()).toEqual([waiting.id]);
    await after.close();
    after.store.close();
  });
});
