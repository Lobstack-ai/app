/**
 * The workflow runner (W1, W4 in core/src/canvas.ts).
 *
 * A routine with steps is a workflow. Decisions taken (2026-10-02): the steps
 * are ordered, not a graph; the bot is the executor and approval is the
 * safety model. So a step is nothing more exotic than a run: its own bot (or
 * the routine's), its own tools and approval setting, a prompt that carries
 * what the steps before it produced -- and the runner's only job is to start
 * them one after another in one thread and write down what happened.
 *
 * WHAT STOPS A WORKFLOW
 *
 * A step that fails stops the workflow: it is `failed`, and every step after
 * it is `cancelled`, never attempted. A later step built on a missing result
 * is guesswork with nobody watching. `workflow.resume` re-runs from a step,
 * keeping what the steps before it produced, once the cause is fixed.
 *
 * A step stopped by a person (the Stop button on its run, or
 * `workflow.cancel`) cancels the rest. "Only if" that does not hold is a
 * skip, which is not a failure: the next step runs and is told it was skipped.
 *
 * AFTER A RESTART
 *
 * A workflow still `running` when the daemon starts is marked `failed`, with
 * the step that was running saying the app restarted. It is not resumed on its
 * own: that step's run was cut off part-way (the orchestrator fails orphaned
 * runs at boot), and running it again unasked could repeat whatever it had
 * already done. Resume is one click, from that step, with the earlier steps'
 * results kept.
 */

import {
  ErrorCodes,
  firstLineOf,
  isWorkflow,
  nowIso,
  ProtocolError,
  SKIP_STEP_TOOL,
  stepPrompt,
  type Approval,
  type EarlierStep,
  type EventName,
  type Id,
  type LocalToolSpec,
  type Routine,
  type Thread,
  type WorkflowRun,
  type WorkflowRunStatus,
  type WorkflowStepState,
  type WorkflowStepStatus,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { log } from './logger.js';
import type { Orchestrator } from './orchestrator.js';
import { redact } from './vault.js';

/**
 * `skip_step` as a routine allowlist spells it. `harness` is the orchestrator's
 * LOCAL_TOOL_SERVER, written out rather than imported because the orchestrator
 * imports this file; workflows.test.ts holds the two together.
 */
export const SKIP_STEP_ALLOWLIST_NAME = `harness/${SKIP_STEP_TOOL}`;

/** The depth a step's messages start at: a routine's, for the same reason (routines.ts). */
const STEP_START_DEPTH = 1;

/**
 * What the orchestrator needs from the runner, as an interface so neither
 * file depends on the other's class (the same arrangement as JobHooks).
 */
export interface WorkflowHooks {
  /** This thread belongs to a workflow run, so its sessions are offered `skip_step`. */
  isWorkflowThread(threadId: Id): boolean;
  /** A step's bot says its "only if" does not hold. A refusal in words when it cannot. */
  skip(runId: Id, why: string): { ok: true } | { ok: false; error: string };
}

/**
 * `skip_step`: offered only in a workflow's thread, and refused there unless
 * the run calling it is a step with an "only if". A step with no condition
 * cannot be skipped -- a bot that cannot do one says so and stops, which
 * fails the step, which is what a person needs to hear.
 */
export function buildSkipStepTool(hooks: WorkflowHooks, runId: () => Id): LocalToolSpec {
  return {
    name: SKIP_STEP_TOOL,
    description:
      'In a workflow step that has an "Only if" condition: say the condition does not hold, so this step is ' +
      'skipped and the workflow moves on to the next one. Give one line on why. Then end your turn without ' +
      'doing the step. Not for a step you cannot finish -- say what is in the way and stop instead.',
    // Changes nothing outside the workflow's own record, so it never waits
    // on a person; an unattended step has to be able to skip.
    readOnly: true,
    parameters: {
      type: 'object',
      properties: { why: { type: 'string', description: 'One line: why the condition does not hold.' } },
      required: ['why'],
    },
    handler: async (args) => {
      const why = typeof (args as { why?: unknown } | null)?.why === 'string' ? (args as { why: string }).why : '';
      const out = hooks.skip(runId(), why);
      return out.ok ? { ok: true, note: 'This step is skipped. End your turn now.' } : out;
    },
  };
}

export interface WorkflowStartOptions {
  /** Nobody watching: on schedule, or catching up on waking. */
  unattended: boolean;
  startedBy: string | null;
  dryRun: boolean;
}

interface LiveWorkflow {
  id: Id;
  routineId: Id;
  cancelled: boolean;
  /**
   * The step being started or run. Set BEFORE its run is started, because
   * the run can reach `skip_step` before `startRun` has returned its id.
   */
  stepIndex: number;
  currentRunId: Id | null;
  /** Settles when the runner has written the workflow's final state. */
  done: Promise<void>;
  opts: WorkflowStartOptions;
}

function waiting(stepId: string): WorkflowStepState {
  return { stepId, status: 'waiting', runId: null, summary: null, costUsd: 0, startedAt: null, endedAt: null, pendingApprovals: 0 };
}

const WORKFLOW_EVENTS: ReadonlySet<EventName> = new Set<EventName>(['approval.requested', 'approval.resolved']);

export class WorkflowRunner implements WorkflowHooks {
  private readonly live = new Map<Id, LiveWorkflow>();
  /** Step run -> its workflow run, while it runs. */
  private readonly stepRuns = new Map<Id, Id>();
  /** Step run -> why it skipped, from `skip_step`. */
  private readonly skips = new Map<Id, string>();

  constructor(
    private readonly store: Store,
    private readonly orchestrator: Orchestrator,
    private readonly bus: EventBus,
  ) {
    bus.onAny((event, data) => {
      if (!WORKFLOW_EVENTS.has(event)) return;
      const { approval } = data as { approval: Approval };
      const wfId = this.stepRuns.get(approval.runId);
      if (wfId) this.refreshApprovals(wfId, approval.runId);
    });
  }

  /* ---------------------------------------------------------------- */
  /* Reading                                                           */
  /* ---------------------------------------------------------------- */

  get(id: Id): WorkflowRun {
    const run = this.store.workflowRuns.get(id);
    if (!run) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That workflow run no longer exists.');
    return run;
  }

  list(routineId: Id, limit: number): WorkflowRun[] {
    return this.store.workflowRuns.listByRoutine(routineId, limit);
  }

  /** A run of this routine's workflow is in progress here, between steps included. */
  isRunning(routineId: Id): boolean {
    for (const l of this.live.values()) if (l.routineId === routineId) return true;
    return false;
  }

  /** Settles when the runner has written this workflow's final state; at once if it is not running here. */
  async waitFor(workflowRunId: Id): Promise<WorkflowRun | undefined> {
    await this.live.get(workflowRunId)?.done;
    return this.store.workflowRuns.get(workflowRunId);
  }

  isWorkflowThread(threadId: Id): boolean {
    return this.store.workflowRuns.forThread(threadId) !== undefined;
  }

  /* ---------------------------------------------------------------- */
  /* Starting, resuming, cancelling                                    */
  /* ---------------------------------------------------------------- */

  /**
   * Start a workflow in a thread the caller made (Scheduler.run, so a
   * workflow posts exactly where the same routine without steps would).
   * Returns once the first step's run exists; the rest happens in the
   * background and reaches windows as `workflow.updated`.
   */
  async start(routine: Routine, thread: Thread, opts: WorkflowStartOptions): Promise<{ runId: Id; workflowRunId: Id }> {
    if (!isWorkflow(routine)) throw new ProtocolError(ErrorCodes.CONFLICT, `“${routine.name}” has no steps.`);
    const steps = routine.steps!;
    const wf = this.store.workflowRuns.create({
      routineId: routine.id,
      threadId: thread.id,
      dryRun: opts.dryRun,
      steps,
      state: steps.map((s) => waiting(s.id)),
    });
    this.emit(wf);
    return this.begin(wf.id, routine.id, 0, opts);
  }

  /**
   * Run again from a step, keeping what the steps before it produced.
   *
   * Uses the routine's steps as they are NOW, matched by id: the usual reason
   * to resume is that a step was fixed. A step before the resume point must
   * have finished in this run (done or skipped) -- one added since has no
   * result to carry over, and is refused in words rather than silently run
   * without its input.
   */
  async resume(workflowRunId: Id, fromStepId: string, startedBy: string | null): Promise<WorkflowRun> {
    const wf = this.get(workflowRunId);
    if (this.live.has(wf.id)) {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'This workflow is still running. Stop it first, or wait for it to finish.');
    }
    const routine = this.store.routines.get(wf.routineId);
    if (!routine || !isWorkflow(routine)) {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'This schedule has no steps any more, so there is nothing to resume.');
    }
    if (this.isRunning(routine.id) || this.store.runs.active().some((r) => r.routineId === routine.id)) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `“${routine.name}” is running right now. Wait for it to finish, or stop it, first.`);
    }
    const steps = routine.steps!;
    const from = steps.findIndex((s) => s.id === fromStepId);
    if (from < 0) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That step is no longer in this workflow.');

    const state = steps.map((s, i): WorkflowStepState => {
      if (i >= from) return waiting(s.id);
      const prior = wf.state.find((p) => p.stepId === s.id);
      if (!prior || (prior.status !== 'done' && prior.status !== 'skipped')) {
        throw new ProtocolError(
          ErrorCodes.CONFLICT,
          `Step ${i + 1}, “${s.title}”, did not finish in this run, so there is nothing of it to keep. Resume from that step instead.`,
        );
      }
      return prior;
    });
    const saved = this.store.workflowRuns.save({ id: wf.id, status: 'running', steps, state, endedAt: null });
    this.emit(saved);
    // A person pressed Resume: attended, and theirs.
    await this.begin(wf.id, routine.id, from, { unattended: false, startedBy, dryRun: wf.dryRun });
    return this.get(wf.id);
  }

  /** Stop the step that is running and cancel the rest. A finished workflow is returned as it is. */
  async cancel(workflowRunId: Id): Promise<WorkflowRun> {
    const wf = this.get(workflowRunId);
    const live = this.live.get(wf.id);
    if (live) {
      live.cancelled = true;
      if (live.currentRunId) await this.orchestrator.interrupt(live.currentRunId).catch(() => undefined);
      await live.done;
      return this.get(wf.id);
    }
    if (wf.status !== 'running') return wf;
    // Nothing is driving it (a restart before reconcile ran): close the record.
    return this.close(wf, 'cancelled', 'Stopped.');
  }

  /**
   * Workflows left `running` by a daemon that stopped: failed, with the step
   * that was running saying why. See "After a restart" at the top.
   */
  reconcileOnBoot(): WorkflowRun[] {
    const closed: WorkflowRun[] = [];
    for (const wf of this.store.workflowRuns.listByStatus('running')) {
      if (this.live.has(wf.id)) continue;
      closed.push(this.close(wf, 'failed', 'The app restarted while this step was running. Resume from this step to carry on.'));
    }
    if (closed.length > 0) log().info('workflows', 'closed workflows interrupted by a restart', { count: closed.length });
    return closed;
  }

  /* ---------------------------------------------------------------- */
  /* skip_step                                                         */
  /* ---------------------------------------------------------------- */

  skip(runId: Id, why: string): { ok: true } | { ok: false; error: string } {
    // Found through the run's own row, which `startRun` writes before the
    // run can call anything -- not through `stepRuns`, which is filled in
    // after `startRun` returns and could be a step behind a fast run.
    const workflowRunId = this.store.runs.get(runId)?.workflowRunId ?? null;
    const live = workflowRunId ? this.live.get(workflowRunId) : undefined;
    const wf = live ? this.store.workflowRuns.get(live.id) : undefined;
    if (!live || !wf) return { ok: false, error: 'This run is not a workflow step, so there is nothing to skip.' };
    if (!wf.steps[live.stepIndex]?.onlyIf) {
      return {
        ok: false,
        error: 'This step has no "only if", so it cannot be skipped. If it cannot be done, say what is in the way and stop.',
      };
    }
    this.skips.set(runId, firstLineOf(redact(why), 200) || 'Its condition did not hold.');
    return { ok: true };
  }

  /* ---------------------------------------------------------------- */
  /* The loop                                                          */
  /* ---------------------------------------------------------------- */

  /** Start step `from` and drive the rest in the background. */
  private async begin(wfId: Id, routineId: Id, from: number, opts: WorkflowStartOptions): Promise<{ runId: Id; workflowRunId: Id }> {
    const live: LiveWorkflow = { id: wfId, routineId, cancelled: false, stepIndex: from, currentRunId: null, done: Promise.resolve(), opts };
    this.live.set(wfId, live);
    let runId: Id;
    try {
      runId = await this.startStep(live, from);
    } catch (err) {
      // Could not even start (a budget, a deleted bot): said on the step, and
      // to the caller, as a routine that cannot start says it.
      this.failStep(live, from, err);
      throw err;
    }
    live.done = this.drive(live, from, runId).catch((err: unknown) => {
      log().error('workflows', 'workflow runner stopped unexpectedly', { err, workflowRunId: wfId });
      const wf = this.store.workflowRuns.get(wfId);
      if (wf && wf.status === 'running') this.close(wf, 'failed', 'The workflow stopped unexpectedly.');
      this.live.delete(wfId);
    });
    return { runId, workflowRunId: wfId };
  }

  private async drive(live: LiveWorkflow, from: number, firstRunId: Id): Promise<void> {
    let index = from;
    let runId = firstRunId;
    for (;;) {
      await this.orchestrator.waitFor(runId);
      const outcome = this.settleStep(live, index, runId);
      if (outcome === null) return; // its record was deleted with the routine
      if (outcome === 'failed') return this.finish(live, 'failed', index + 1);
      if (outcome === 'cancelled' || live.cancelled) return this.finish(live, 'cancelled', index + 1);

      index += 1;
      const wf = this.store.workflowRuns.get(live.id);
      if (!wf) return this.forget(live);
      if (index >= wf.steps.length) return this.finish(live, 'done', index);
      try {
        runId = await this.startStep(live, index);
      } catch (err) {
        this.failStep(live, index, err);
        return;
      }
      // Cancelled while the step was starting: it has a run now, so stop it.
      if (live.cancelled) await this.orchestrator.interrupt(runId).catch(() => undefined);
    }
  }

  private async startStep(live: LiveWorkflow, index: number): Promise<Id> {
    const wf = this.get(live.id);
    const step = wf.steps[index];
    if (!step) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That step is not in this workflow.');
    const routine = this.store.routines.get(wf.routineId);
    if (!routine) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'This schedule was deleted.');
    const botId = step.botId ?? routine.botId;
    const bot = this.store.bots.get(botId);
    if (!bot || bot.archived) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `The agent for step ${index + 1}, “${step.title}”, was deleted. Choose another agent for it.`);
    }

    /*
     * Tools: the step's own list; else, on the routine's bot, the routine's
     * list (what it was learned with); else -- another bot, no list -- that
     * bot's own tools. `skip_step` joins any list on a step with a
     * condition, or a list would quietly take away the way to honour it.
     */
    const base = step.toolAllowlist ?? (bot.id === routine.botId ? routine.toolAllowlist : []);
    const tools = base.length > 0 && step.onlyIf && !base.includes(SKIP_STEP_ALLOWLIST_NAME) ? [...base, SKIP_STEP_ALLOWLIST_NAME] : base;

    const earlier: EarlierStep[] = [];
    for (let i = 0; i < index; i += 1) {
      const s = wf.state[i];
      if (!s || (s.status !== 'done' && s.status !== 'skipped')) continue;
      const output =
        s.status === 'skipped'
          ? (s.summary ?? '')
          : (s.runId ? this.store.messages.get(this.store.runs.get(s.runId)?.messageId ?? '')?.bodyMd : null) ?? s.summary ?? '';
      earlier.push({ title: wf.steps[i]?.title ?? `Step ${i + 1}`, status: s.status, output });
    }

    const { unattended, startedBy } = live.opts;
    live.stepIndex = index;
    const started = await this.orchestrator.startRun({
      threadId: wf.threadId,
      botId: bot.id,
      prompt: `${routine.name}: ${step.title}`,
      promptForModel: stepPrompt({ workflowName: routine.name, index, total: wf.steps.length, step, earlier }),
      routineId: routine.id,
      workflowRunId: wf.id,
      unattended,
      initiator: unattended ? 'routine' : 'person',
      startedBy: unattended ? null : startedBy,
      toolAllowlist: tools,
      ...(step.approval ? { approvalPolicy: step.approval } : {}),
      ...(wf.dryRun ? { dryRun: true } : {}),
      startDepth: STEP_START_DEPTH,
    });

    live.currentRunId = started.runId;
    this.stepRuns.set(started.runId, wf.id);
    this.update(live.id, index, {
      status: 'running',
      runId: started.runId,
      summary: null,
      costUsd: 0,
      startedAt: nowIso(),
      endedAt: null,
      pendingApprovals: 0,
    });
    // An approval asked for before the row above existed would have been missed.
    this.refreshApprovals(wf.id, started.runId);
    return started.runId;
  }

  /** Write down how a step's run ended. Null when the workflow's record is gone. */
  private settleStep(live: LiveWorkflow, index: number, runId: Id): WorkflowStepStatus | null {
    this.stepRuns.delete(runId);
    const skipped = this.skips.get(runId);
    this.skips.delete(runId);
    live.currentRunId = null;
    if (!this.store.workflowRuns.get(live.id)) {
      this.forget(live);
      return null;
    }
    const run = this.store.runs.require(runId);
    const body = this.store.messages.get(run.messageId)?.bodyMd ?? '';
    let status: WorkflowStepStatus;
    let summary: string | null;
    if (run.status === 'done') {
      status = skipped !== undefined ? 'skipped' : 'done';
      summary = skipped ?? (firstLineOf(body) || null);
    } else if (run.status === 'cancelled') {
      status = 'cancelled';
      summary = live.cancelled ? 'Stopped.' : 'Stopped by a person.';
    } else {
      status = 'failed';
      summary = firstLineOf(run.error) || firstLineOf(body) || 'The step did not finish.';
    }
    this.update(live.id, index, {
      status,
      summary,
      costUsd: run.costUsd,
      endedAt: run.endedAt ?? nowIso(),
      pendingApprovals: 0,
    });
    return status;
  }

  /** A step that could not start: failed with the reason, the rest cancelled. */
  private failStep(live: LiveWorkflow, index: number, err: unknown): void {
    if (!this.store.workflowRuns.get(live.id)) return this.forget(live);
    const reason = err instanceof Error ? err.message : String(err);
    this.update(live.id, index, { status: 'failed', summary: firstLineOf(redact(reason)) || 'The step could not start.', endedAt: nowIso() });
    this.finish(live, 'failed', index + 1);
  }

  /** The workflow's end: steps from `from` that never ran are cancelled unless it finished. */
  private finish(live: LiveWorkflow, status: WorkflowRunStatus, from: number): void {
    const wf = this.store.workflowRuns.get(live.id);
    if (wf) {
      const state = wf.state.map((s, i) => (i >= from && s.status === 'waiting' ? { ...s, status: 'cancelled' as const } : s));
      this.emit(this.store.workflowRuns.save({ id: wf.id, status, state, endedAt: nowIso() }));
    }
    this.forget(live);
  }

  /** Close a workflow nothing is driving: the running step gets `note`, the rest are cancelled. */
  private close(wf: WorkflowRun, status: 'failed' | 'cancelled', note: string): WorkflowRun {
    const at = nowIso();
    const state = wf.state.map((s): WorkflowStepState => {
      if (s.status === 'running') return { ...s, status: status === 'failed' ? 'failed' : 'cancelled', summary: note, endedAt: at, pendingApprovals: 0 };
      if (s.status === 'waiting') return { ...s, status: 'cancelled' };
      return s;
    });
    const saved = this.store.workflowRuns.save({ id: wf.id, status, state, endedAt: at });
    this.emit(saved);
    return saved;
  }

  private forget(live: LiveWorkflow): void {
    if (live.currentRunId) this.stepRuns.delete(live.currentRunId);
    this.live.delete(live.id);
  }

  private refreshApprovals(wfId: Id, runId: Id): void {
    const wf = this.store.workflowRuns.get(wfId);
    const index = wf ? wf.state.findIndex((s) => s.runId === runId) : -1;
    if (!wf || index < 0 || wf.state[index]!.status !== 'running') return;
    const pending = this.store.approvals.listByRun(runId).filter((a) => a.state === 'pending').length;
    if (pending !== wf.state[index]!.pendingApprovals) this.update(wfId, index, { pendingApprovals: pending });
  }

  private update(wfId: Id, index: number, patch: Partial<WorkflowStepState>): void {
    const wf = this.store.workflowRuns.get(wfId);
    if (!wf || !wf.state[index]) return;
    const state = wf.state.map((s, i) => (i === index ? { ...s, ...patch } : s));
    this.emit(this.store.workflowRuns.save({ id: wf.id, status: wf.status, state, endedAt: wf.endedAt }));
  }

  private emit(run: WorkflowRun): void {
    this.bus.emit('workflow.updated', { run });
  }
}
