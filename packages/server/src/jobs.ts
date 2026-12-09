/**
 * Delegation (E4): hand off a task, approve a plan, let it run in the
 * background, review the result. The rules are in core/src/jobs.ts and the
 * state in repos/jobs.ts; this is what moves a job along.
 *
 * WHERE THE WORK HAPPENS. Each job gets a thread of its own in the owner bot's
 * direct messages, so the person keeps talking where they were and the job's
 * runs, approvals and files are all in one place to open. The conversation it
 * came from gets one card (a message carrying the job id) that follows it.
 *
 * WHY A PLAN FIRST, AND HOW IT IS KEPT TO "LOOK, DON'T TOUCH". The planning
 * run's tools are narrowed to `propose_plan` and the read-only lookups. Tool
 * lists are fixed when an engine session opens, so the session is let go
 * between planning and doing; the next run resumes the same engine session
 * (history intact) with the full tool list.
 *
 * WHAT IF THE BOT FORGETS THE TOOLS. A planning run that ends without
 * `propose_plan` has its reply taken as the plan; a working run that ends
 * without `submit_for_review` goes to review with its reply as the summary.
 * Nothing waits forever on a model remembering a tool.
 *
 * NOTHING IS LEFT "WORKING" WITH NOTHING RUNNING. A job in `planning` or
 * `running` always has a run behind it, or one about to start:
 *
 *  - A job's next run waits for the thread to be free (`whenFree`). The run
 *    that called `propose_plan` or `submit_for_review` is still finishing its
 *    turn when the card asks the person; a quick Approve used to be refused
 *    ("still working on the previous message"), and the job failed with it.
 *  - A run stopped from anywhere but the card (Stop in the job's thread) stops
 *    the job with it.
 *  - On boot nothing is running, so a job that was planning or working when the
 *    app closed is failed and says why (`reconcileOnBoot`). Its run was failed
 *    without the job hearing: by the previous shutdown, or by the orchestrator's
 *    own boot reconcile before this service existed.
 */

import type { TasteService } from './taste.js';
import {
  canMoveJob,
  changesPrompt,
  cleanPlan,
  ErrorCodes,
  executionPrompt,
  jobIsFinal,
  MAX_WORKFLOW_STEPS,
  planningPrompt,
  ProtocolError,
  type Id,
  type Job,
  type JobDecisionAction,
  type JobPlan,
  type JobStatus,
  type Routine,
  type Run,
} from '@harness/core';
import { JobMoveError, type Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { isFromSync } from './bus.js';
import { LOCAL_TOOL_SERVER, type Orchestrator } from './orchestrator.js';
import { log } from './logger.js';
import { stepsOrRefuse } from './routineService.js';
import { personTimeZone } from './routines.js';

/** What a planning run may use: propose a plan, and look things up. Web reading is always allowed. */
export const PLANNING_TOOLS = ['propose_plan', 'recall_memory', 'search_history', 'describe_table', 'query_table'].map(
  (t) => `${LOCAL_TOOL_SERVER}/${t}`,
);

function truncate(s: string, n: number): string {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
}

export class JobService {
  private readonly off: () => void;
  /**
   * Runs that are planning, not doing. In memory: a planning run interrupted
   * by a restart is failed on boot like any other, and the job with it.
   */
  private readonly planningRuns = new Set<Id>();
  /**
   * The run a job is waiting to start until its thread is free, by job id. In
   * memory: after a restart the job is failed on boot instead.
   */
  private readonly next = new Map<Id, () => Promise<void>>();

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly orchestrator: Orchestrator,
  ) {
    this.off = bus.onAny((event, data) => {
      if (isFromSync(data)) return; // Work done on another computer (account sync): not this one's to act on.
      if (event === 'run.updated') this.onRun((data as { run: Run }).run);
    });
  }

  stop(): void {
    this.off();
  }

  private changed(job: Job): Job {
    this.bus.emit('job.updated', { job });
    return job;
  }

  /** Fail a job whose next run could not start, unless it is already over (cancelled meanwhile). */
  private failed(jobId: Id, err: unknown): void {
    const job = this.store.jobs.get(jobId);
    if (!job || jobIsFinal(job.status) || !canMoveJob(job.status, 'failed')) return;
    this.changed(this.store.jobs.move(job.id, 'failed', { resultSummary: err instanceof Error ? err.message : String(err) }));
  }

  /**
   * Start a job's next run now, or as soon as the run still going in its
   * thread ends (`onRun`). It starts only if the job is still `expect` then.
   */
  private async whenFree(job: Job, expect: JobStatus, start: () => Promise<void>): Promise<void> {
    const go = async (): Promise<void> => {
      if (this.store.jobs.get(job.id)?.status !== expect) return;
      await start();
    };
    if (this.orchestrator.isBusy(job.threadId, job.ownerBotId)) {
      this.next.set(job.id, go);
      return;
    }
    await go();
  }

  /**
   * Nothing runs when a workspace opens, so a job that was planning or working
   * when the app closed will never hear its run end. Fail it, saying why,
   * rather than show it "Working" for ever.
   */
  reconcileOnBoot(): Job[] {
    const stranded: Job[] = [];
    for (const job of this.store.jobs.list({ open: true, limit: 500 })) {
      if (job.status !== 'planning' && job.status !== 'running') continue;
      stranded.push(
        this.changed(
          this.store.jobs.move(job.id, 'failed', {
            resultSummary: 'The app closed while this was in progress, so it stopped. Hand it over again to start it afresh.',
          }),
        ),
      );
    }
    if (stranded.length > 0) log().info('jobs', 'failed jobs left in progress by the last run of the app', { count: stranded.length });
    return stranded;
  }

  /* ---------------- starting ---------------- */

  /**
   * A person delegates from a conversation: a card there, a thread for the
   * work, and a planning run in it.
   */
  async delegate(input: { originThreadId: Id | null; botId: Id; brief: string; startedBy?: string | null; autoApprovePlan?: boolean }): Promise<Job> {
    const bot = this.store.bots.require(input.botId);
    const brief = input.brief.trim();
    if (!brief) throw new JobMoveError('Say what you want done.');
    const channel = this.store.channels.dmFor(bot.id, bot.name);
    const title = truncate(brief, 70);
    const thread = this.store.threads.create({ channelId: channel.id, botId: bot.id, title });
    this.bus.emit('thread.updated', { thread });
    const job = this.store.jobs.create({
      title,
      brief,
      ownerBotId: bot.id,
      threadId: thread.id,
      originThreadId: input.originThreadId,
      origin: 'person',
      autoApprovePlan: Boolean(input.autoApprovePlan),
    });
    if (input.originThreadId) this.postCard(job, input.originThreadId);
    const asked = this.store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: brief, jobId: job.id });
    this.bus.emit('message.created', { message: asked });
    this.changed(job);
    await this.startPlanning(job, input.startedBy ?? null);
    return this.store.jobs.get(job.id)!;
  }

  /**
   * A bot hands work to another bot (`handoff_to_bot`): no plan to approve,
   * because there is no person in the loop to ask, but the result comes back
   * to the conversation it was handed over from, for review.
   */
  adoptHandoff(input: { threadId: Id; ownerBotId: Id; fromBotId: Id; brief: string; originThreadId: Id }): Job {
    const job = this.store.jobs.create({
      title: truncate(input.brief, 70),
      brief: input.brief,
      ownerBotId: input.ownerBotId,
      threadId: input.threadId,
      originThreadId: input.originThreadId,
      origin: 'bot',
      fromBotId: input.fromBotId,
      status: 'running',
      autoApprovePlan: true,
    });
    this.postCard(job, input.originThreadId);
    return this.changed(job);
  }

  private postCard(job: Job, threadId: Id): void {
    const bot = this.store.bots.get(job.ownerBotId);
    const card = this.store.messages.create({
      threadId,
      authorKind: 'bot',
      authorId: job.ownerBotId,
      bodyMd: `Delegated to ${bot?.name ?? 'an agent'}: ${job.title}`,
      jobId: job.id,
      handoffFromBotId: job.fromBotId,
    });
    this.store.jobs.setOriginMessage(job.id, card.id);
    this.bus.emit('message.created', { message: card });
  }

  private startPlanning(job: Job, startedBy: string | null, revise?: { note: string; previous: JobPlan | null }): Promise<void> {
    return this.whenFree(job, 'planning', async () => {
      await this.orchestrator.releaseSession(job.threadId, job.ownerBotId);
      try {
        const { runId } = await this.orchestrator.startRun({
          threadId: job.threadId,
          botId: job.ownerBotId,
          prompt: planningPrompt(job.brief, revise),
          initiator: job.origin === 'person' ? 'person' : 'handoff',
          toolAllowlist: PLANNING_TOOLS,
          startedBy,
        });
        this.planningRuns.add(runId);
      } catch (err) {
        this.failed(job.id, err);
        throw err;
      }
    });
  }

  private startWork(job: Job, prompt: string): Promise<void> {
    return this.whenFree(job, 'running', async () => {
      // The planning session had a narrow tool list; let it go so the next run
      // resumes the same engine session with every tool. Only once the thread
      // is free: releasing it under a run still going would cut that run off.
      await this.orchestrator.releaseSession(job.threadId, job.ownerBotId);
      try {
        await this.orchestrator.startRun({ threadId: job.threadId, botId: job.ownerBotId, prompt, initiator: job.origin === 'person' ? 'person' : 'handoff' });
      } catch (err) {
        this.failed(job.id, err);
        throw err;
      }
    });
  }

  /* ---------------- from the bot's tools ---------------- */

  /** `propose_plan`. Auto-approved jobs go straight to work. */
  async proposePlan(threadId: Id, runId: Id, raw: Parameters<typeof cleanPlan>[0]): Promise<{ job: Job; approvedAlready: boolean }> {
    const job = this.store.jobs.forThread(threadId);
    if (!job) throw new JobMoveError('This conversation is not a delegated job, so there is no plan to propose.');
    const plan = cleanPlan(raw);
    const step = this.store.steps.create({ runId, kind: 'plan', summary: plan.summary || `Plan: ${plan.steps.length} steps` });
    this.bus.emit('step.created', { step, toolCall: null });
    if (job.autoApprovePlan) {
      const running = this.changed(this.store.jobs.move(job.id, 'running', { plan }));
      // This planning run is still going (it called the tool), so the work starts once it ends.
      void this.startWork(running, executionPrompt(running.brief, plan)).catch(() => undefined);
      return { job: running, approvedAlready: true };
    }
    return { job: this.changed(this.store.jobs.move(job.id, 'awaiting_plan', { plan })), approvedAlready: false };
  }

  /** `plan_progress`: step `n` (1-based) is done. */
  progress(threadId: Id, n: number): Job {
    const job = this.store.jobs.forThread(threadId);
    if (!job?.plan) throw new JobMoveError('There is no plan to mark progress on.');
    const steps = job.plan.steps.map((s, i) => (i + 1 <= n ? { ...s, done: true } : s));
    return this.changed(this.store.jobs.setPlan(job.id, { ...job.plan, steps }));
  }

  /** `submit_for_review`. */
  submit(threadId: Id, summary: string): Job {
    const job = this.store.jobs.forThread(threadId);
    if (!job) throw new JobMoveError('This conversation is not a delegated job.');
    const steps = job.plan?.steps.map((s) => ({ ...s, done: true }));
    return this.changed(
      this.store.jobs.move(job.id, 'in_review', {
        resultSummary: summary.trim() || 'Finished.',
        ...(job.plan && steps ? { plan: { ...job.plan, steps } } : {}),
      }),
    );
  }

  /* ---------------- from the person ---------------- */

  async decidePlan(jobId: Id, action: 'approve' | 'cancel', edited?: Parameters<typeof cleanPlan>[0]): Promise<Job> {
    const job = this.store.jobs.get(jobId);
    if (!job) throw new JobMoveError('That job no longer exists.');
    if (action === 'cancel') return this.cancel(jobId);
    const plan = edited ? cleanPlan(edited) : job.plan;
    if (!plan) throw new JobMoveError('There is no plan to approve yet.');
    const running = this.changed(this.store.jobs.move(job.id, 'running', { plan }));
    /* Performance: an edit is a plan that came back different from the one proposed. */
    const changed = Boolean(edited) && JSON.stringify(plan) !== JSON.stringify(job.plan);
    this.decided(job, 'plan', changed ? 'edit' : 'approve');
    await this.startWork(running, executionPrompt(running.brief, plan));
    return running;
  }

  /** Taste (E7) hears every review: accepted, discarded, or sent back with a note. */
  attachTaste(taste: TasteService): void {
    this.taste = taste;
  }

  private taste: TasteService | null = null;

  /** A review is feedback; after one, taste looks for a pattern (spec E7). */
  private reviewed(job: Job, kind: 'accept' | 'reject' | 'correction', text: string): void {
    if (!this.taste) return;
    this.taste.record({ kind, botId: job.ownerBotId, jobId: job.id, text });
    void this.taste.learn(job.ownerBotId);
  }

  async review(jobId: Id, action: 'accept' | 'changes' | 'discard', note?: string): Promise<Job> {
    const job = this.store.jobs.get(jobId);
    if (!job) throw new JobMoveError('That job no longer exists.');
    if (action === 'accept') {
      const done = this.changed(this.store.jobs.move(job.id, 'done'));
      this.decided(job, 'review', 'accept');
      this.reviewed(done, 'accept', note?.trim() ?? '');
      return done;
    }
    // Files stay in Library either way; a discarded job's are marked as such there.
    if (action === 'discard') {
      const gone = this.changed(this.store.jobs.move(job.id, 'discarded'));
      this.decided(job, 'review', 'discard');
      this.reviewed(gone, 'reject', note?.trim() ?? '');
      return gone;
    }
    const text = (note ?? '').trim();
    if (!text) throw new JobMoveError('Say what should change.');
    this.changed(this.store.jobs.move(job.id, 'changes_requested', { reviewNote: text }));
    this.decided(job, 'review', 'changes');
    this.reviewed(job, 'correction', text);
    const asked = this.store.messages.create({ threadId: job.threadId, authorKind: 'human', authorId: 'user', bodyMd: text });
    this.bus.emit('message.created', { message: asked });
    // The job re-plans with the note (spec E4), unless no person approves its plans.
    if (job.autoApprovePlan) {
      const running = this.changed(this.store.jobs.move(job.id, 'running'));
      await this.startWork(running, changesPrompt(text));
      return running;
    }
    const planning = this.changed(this.store.jobs.move(job.id, 'planning'));
    await this.startPlanning(planning, null, { note: text, previous: job.plan });
    return planning;
  }

  async cancel(jobId: Id): Promise<Job> {
    const job = this.store.jobs.get(jobId);
    if (!job) throw new JobMoveError('That job no longer exists.');
    this.next.delete(job.id);
    for (const run of this.store.runs.listByThread(job.threadId)) {
      if (run.status === 'queued' || run.status === 'running' || run.status === 'awaiting_approval') {
        await this.orchestrator.interrupt(run.id).catch(() => undefined);
      }
    }
    const cancelled = this.changed(this.store.jobs.move(job.id, 'cancelled'));
    /* A cancel while the plan waits is an answer to the plan; later it is just a stop. */
    if (job.status === 'awaiting_plan') this.decided(job, 'plan', 'cancel');
    return cancelled;
  }

  /** Written down for Performance (core/src/metrics.ts). Never the reason a decision fails. */
  private decided(job: Job, stage: 'plan' | 'review', action: JobDecisionAction): void {
    try {
      this.store.metrics.recordJobDecision({ jobId: job.id, botId: job.ownerBotId, stage, action });
    } catch (err) {
      log().warn('jobs', 'could not record a decision on a job', { jobId: job.id, err });
    }
  }

  /* ---------------- when a run ends ---------------- */

  private onRun(run: Run): void {
    if (run.status !== 'done' && run.status !== 'failed' && run.status !== 'blocked' && run.status !== 'cancelled') return;
    const job = this.store.jobs.forThread(run.threadId);
    const planning = this.planningRuns.delete(run.id);
    if (!job) return;
    if (jobIsFinal(job.status)) {
      this.next.delete(job.id);
      return;
    }
    if (run.botId !== job.ownerBotId) return; // not the job's own agent: nothing of the job's ended
    /*
     * The job was waiting for this run to end before its next one: the tail of
     * the previous step (a planning turn finishing after propose_plan, a note
     * after submit_for_review). However it ended, the job goes on: its plan was
     * approved, or its review answered, already.
     */
    const waiting = this.next.get(job.id);
    if (waiting) {
      if (this.orchestrator.isBusy(job.threadId, job.ownerBotId)) return; // another run took the thread; wait for that one
      this.next.delete(job.id);
      void waiting().catch(() => undefined);
      return;
    }
    try {
      const reply = this.store.messages.get(run.messageId)?.bodyMd.trim() ?? '';
      if (run.status === 'cancelled') {
        // Stopped somewhere other than the card (Stop in the job's own thread):
        // the job stops with it, instead of "Working" with nothing running.
        if (job.status === 'planning' || job.status === 'running') this.changed(this.store.jobs.move(job.id, 'cancelled'));
        return;
      }
      if (run.status === 'failed') {
        if (job.status === 'planning' || job.status === 'running') {
          this.changed(this.store.jobs.move(job.id, 'failed', { resultSummary: run.error ?? 'The run failed.' }));
        }
        return;
      }
      if (run.status === 'blocked') return; // waiting on the person, in the job's own thread
      if (planning && (job.status === 'running' || job.status === 'awaiting_plan')) return;
      if (job.status === 'planning') {
        // Ended without propose_plan: its reply is the plan, one step per line it gave.
        const lines = reply.split('\n').map((l) => l.replace(/^\s*(?:\d+[.)]|[-*])\s+/, '').trim()).filter(Boolean);
        const plan = cleanPlan({ summary: lines[0] ?? '', steps: lines.length > 1 ? lines.slice(1) : [job.brief] });
        if (job.autoApprovePlan) {
          const running = this.changed(this.store.jobs.move(job.id, 'running', { plan }));
          void this.startWork(running, executionPrompt(running.brief, plan)).catch(() => undefined);
        } else {
          this.changed(this.store.jobs.move(job.id, 'awaiting_plan', { plan }));
        }
        return;
      }
      if (job.status === 'running' && !planning) {
        this.changed(this.store.jobs.move(job.id, 'in_review', { resultSummary: reply ? truncate(reply, 1200) : 'Finished.' }));
      }
    } catch (err) {
      log().warn('jobs', 'could not move a job after its run ended', { jobId: job.id, err });
    }
  }
}

/**
 * A delegated job's plan, kept as a workflow (W3, `workflow.fromJob`).
 *
 * One step per plan step, run by the job's bot. The brief is the workflow's
 * description, and step 1 is given it as context too: a plan step reads
 * "Draft the reply" and means nothing without the task it was a step of.
 * Later steps get what step 1 produced, which carries the context on.
 *
 * It is saved OFF and with no schedule. What it will do unattended is the
 * person's to decide, after they have read it -- not something that follows
 * from having approved a plan once, for one task, with them watching.
 *
 * No tool list: like a routine written by hand, it has the bot's own tools
 * and approval setting. The job thread is not evidence of what the work
 * needs -- a job saved straight after planning has only used the lookups.
 */
export function workflowFromJob(
  deps: { store: Store; bus: Pick<EventBus, 'emit'> },
  jobId: Id,
  rawName: string,
): Routine {
  const { store, bus } = deps;
  const job = store.jobs.get(jobId);
  if (!job) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That job no longer exists.');
  const name = String(rawName ?? '').trim();
  if (!name) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A workflow needs a name.');
  const plan = job.plan;
  if (!plan || plan.steps.length === 0) {
    throw new ProtocolError(ErrorCodes.CONFLICT, 'This job has no plan yet, so there are no steps to save.');
  }
  const bot = store.bots.get(job.ownerBotId);
  if (!bot || bot.archived) {
    throw new ProtocolError(ErrorCodes.CONFLICT, 'The agent that did this job was deleted, so there is nobody to run it.');
  }
  const steps = stepsOrRefuse(
    store,
    plan.steps.slice(0, MAX_WORKFLOW_STEPS).map((s, i) => ({
      title: truncate(s.text, 60),
      instructionMd: i === 0 ? `${s.text}\n\nThe task this workflow came from:\n\n${job.brief}` : s.text,
      botId: null,
      toolAllowlist: null,
      approval: null,
      onlyIf: null,
      forEach: null,
    })),
  );
  const created = store.routines.create({
    botId: bot.id,
    name,
    instructionMd: job.brief,
    toolAllowlist: [],
    sourceThreadId: store.threads.get(job.threadId) ? job.threadId : null,
    scheduleCron: null,
    timezone: personTimeZone(),
    steps,
  });
  const routine = store.routines.update(created.id, { enabled: false });
  bus.emit('routine.updated', { routine });
  return routine;
}
