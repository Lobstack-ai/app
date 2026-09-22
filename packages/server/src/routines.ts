import { ProtocolError, ErrorCodes, type Id, type Routine } from '@harness/core';
import type { Store } from '@harness/store';
import parser from 'cron-parser';
import type { EventBus } from './bus.js';
import type { Orchestrator } from './orchestrator.js';

/**
 * Routines.
 *
 * Grok Bot learns a routine by watching a screen. Without computer use, the
 * equivalent is cheaper and arguably better: distil it from a thread that
 * already worked. The thread carries the instruction, the tools that were
 * actually used, and the fact that a human accepted the result -- which is more
 * evidence than a demonstration provides.
 *
 * Distillation here is deliberately mechanical rather than a model call. It
 * runs on a thread the user is looking at, so they can read and edit the result
 * immediately, and it costs nothing. A model-written summary is a Phase 2.1
 * refinement, not a prerequisite.
 */

/**
 * The tools a thread is allowed to carry into a routine.
 *
 * Only calls that actually succeeded. A routine distilled from a thread where
 * the human *refused* a call must not hand that call back to a bot running
 * unattended at 6am -- which is exactly what an allowlist built from every
 * attempted tool would do.
 */
export function grantedToolNames(store: Store, threadId: Id): string[] {
  const names = store.toolCalls
    .listByThread(threadId)
    .filter((call) => call.ok === true)
    .map((call) => `${call.server}/${call.tool}`);
  return [...new Set(names)];
}

export function distilRoutine(
  store: Store,
  threadId: Id,
  name: string,
  scheduleCron?: string | null,
): Routine {
  const thread = store.threads.require(threadId);
  const runs = store.runs.listByThread(threadId).filter((r) => r.status === 'done');

  if (runs.length === 0) {
    throw new ProtocolError(
      ErrorCodes.CONFLICT,
      'Nothing in this thread finished successfully, so there is no routine to save yet.',
    );
  }

  if (scheduleCron) assertValidCron(scheduleCron);

  const humanTurns = store.messages
    .listByThread(threadId)
    .filter((m) => m.authorKind === 'human')
    .map((m) => m.bodyMd.trim())
    .filter(Boolean);

  const toolNames = grantedToolNames(store, threadId);

  const steps = runs
    .flatMap((r) => store.steps.listByRun(r.id))
    .filter((s) => s.kind === 'tool')
    .map((s) => s.summary);
  const uniqueSteps = [...new Set(steps)];

  const instruction = [
    humanTurns.length === 1
      ? humanTurns[0]
      : humanTurns.map((t, i) => `${i + 1}. ${t}`).join('\n'),
    '',
    uniqueSteps.length > 0
      ? `When this ran before, the work was: ${uniqueSteps.join(', ')}.`
      : '',
    '',
    'Run this again for the current day. The specific values above are from the',
    'previous run — look up what is true now rather than reusing them. If the',
    'situation has changed enough that the procedure no longer applies, say so',
    'and stop instead of improvising.',
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return store.routines.create({
    botId: thread.botId,
    name,
    instructionMd: instruction,
    toolAllowlist: toolNames,
    sourceThreadId: threadId,
    scheduleCron: scheduleCron ?? null,
  });
}

export function assertValidCron(expression: string): void {
  try {
    parser.parseExpression(expression);
  } catch {
    throw new ProtocolError(
      ErrorCodes.BAD_REQUEST,
      `"${expression}" is not a valid schedule. Use 5 fields, e.g. "0 8 * * 1-5" for weekdays at 8am.`,
    );
  }
}

export function nextRunAt(expression: string, from = new Date()): string | null {
  try {
    return parser.parseExpression(expression, { currentDate: from }).next().toISOString();
  } catch {
    return null;
  }
}

/**
 * The scheduler.
 *
 * A one-minute tick rather than a timer per routine: a laptop sleeps, a clock
 * jumps, a routine gets edited. Recomputing "is it due" from the stored
 * `nextRunAt` on every tick is boring and survives all three.
 *
 * Note the honest limitation of Phase 2: this only fires while the app is
 * running. That is precisely the gap Phase 3 closes by moving this same code
 * into a container.
 */
/**
 * The conversation depth a routine's own run writes at.
 *
 * One, not zero: see the note at the `startDepth` argument below for why a tick
 * is treated as a bot's turn rather than as a person's message.
 */
const ROUTINE_START_DEPTH = 1;

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private store: Store,
    private orchestrator: Orchestrator,
    private bus: EventBus,
    private opts: { intervalMs?: number } = {},
  ) {}

  start(): void {
    if (this.timer) return;
    // Arm every routine that lost its next-run time (first boot, or an edit).
    for (const routine of this.store.routines.scheduled()) {
      if (!routine.nextRunAt && routine.scheduleCron) {
        this.arm(routine.id, routine.scheduleCron);
      }
    }
    const interval = this.opts.intervalMs ?? 60_000;
    this.timer = setInterval(() => void this.tick(), interval);
    // Do not hold the process open on the scheduler alone.
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Whether this scheduler is ticking.
   *
   * Since workspaces there is one of these per workspace and they are all
   * meant to be running -- a routine that only fires while you are looking at
   * its workspace is not a routine -- so "is it actually started" became a
   * question worth being able to ask.
   */
  get running(): boolean {
    return this.timer !== null;
  }

  /** Exposed so tests can drive time rather than wait for it. */
  async tick(now = new Date()): Promise<Id[]> {
    const fired: Id[] = [];
    for (const routine of this.store.routines.scheduled()) {
      if (!routine.nextRunAt || !routine.scheduleCron) continue;
      if (new Date(routine.nextRunAt) > now) continue;
      try {
        const { runId } = await this.run(routine.id, { unattended: true });
        fired.push(runId);
      } catch (err) {
        this.bus.emit('notice', {
          level: 'error',
          message: `Routine "${routine.name}" could not start: ${
            err instanceof Error ? err.message : 'unknown error'
          }`,
        });
        // Still re-arm, or a single failure silently retires the routine.
        this.arm(routine.id, routine.scheduleCron, now);
      }
    }
    return fired;
  }

  /** Run a routine now. Used by the scheduler and by the "Run now" button. */
  async run(routineId: Id, opts: { unattended?: boolean } = {}): Promise<{ runId: Id }> {
    const routine = this.store.routines.require(routineId);
    const bot = this.store.bots.require(routine.botId);
    const channel = this.store.channels.dmFor(bot.id, bot.name);

    const thread = this.store.threads.create({
      channelId: channel.id,
      botId: bot.id,
      title: routine.name,
    });
    this.bus.emit('thread.updated', { thread });

    const message = this.store.messages.create({
      threadId: thread.id,
      authorKind: 'system',
      authorId: 'system',
      bodyMd: `**Routine: ${routine.name}**${
        opts.unattended ? '\n\n_Started on schedule._' : '\n\n_Started manually._'
      }`,
      // Depth 1, the same as the run it starts -- see `startDepth` below.
      triggerDepth: ROUTINE_START_DEPTH,
    });
    this.bus.emit('message.created', { message });

    const started = await this.orchestrator.startRun({
      threadId: thread.id,
      botId: bot.id,
      prompt: routine.name,
      promptForModel: routine.instructionMd,
      routineId: routine.id,
      unattended: opts.unattended ?? false,
      // A scheduled firing is the case this whole distinction exists for. Run
      // by hand from the Routines screen it is a person, watching, and should
      // not be filed under what happened unobserved.
      initiator: opts.unattended ? 'routine' : 'person',
      toolAllowlist: routine.toolAllowlist,
      /*
       * A routine firing is not a person speaking.
       *
       * It used to start at depth 0, which handed every tick the same allowance
       * a human message gets: four bot turns rather than three. And a routine
       * makes a NEW thread every tick, so the per-thread rate window arrives
       * empty each time and cannot claw that back -- with a `* * * * *` schedule
       * that is sixty fresh allowances an hour, forever, with nobody watching.
       *
       * So it begins where a bot's first reply begins. It still gets to hand work
       * on, which is what routines are for; it does not get the free hop that
       * exists because a person asked for something.
       */
      startDepth: ROUTINE_START_DEPTH,
    });

    const updated = this.store.routines.update(routine.id, {
      lastRunAt: new Date().toISOString(),
      nextRunAt: routine.scheduleCron ? nextRunAt(routine.scheduleCron) : null,
    });
    this.bus.emit('routine.updated', { routine: updated });

    return { runId: started.runId };
  }

  private arm(routineId: Id, cron: string, from = new Date()): void {
    const next = nextRunAt(cron, from);
    const updated = this.store.routines.update(routineId, { nextRunAt: next });
    this.bus.emit('routine.updated', { routine: updated });
  }
}
