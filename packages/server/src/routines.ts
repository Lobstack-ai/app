import { MISSED_COUNT_CAP, ProtocolError, ErrorCodes, type Id, type Routine, type RoutineMiss } from '@harness/core';
import type { Store } from '@harness/store';
import parser from 'cron-parser';
import type { EventBus } from './bus.js';
import type { Orchestrator } from './orchestrator.js';
import { describeGrantedWork, grantedToolNames } from './threadWork.js';

/* Re-exported because `localTools.ts` has always reached for it here, and the
   two functions belong together in threadWork.ts. */
export { grantedToolNames };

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

  /*
   * What the thread DID, with the nouns kept.
   *
   * This used to read `step.summary`, which is `${server}/${tool}` and nothing
   * more, so a routine recorded the verbs and lost every URL, path and command
   * -- all of which were sitting in `tool_call.args_json` the whole time. See
   * threadWork.ts for why this is prose rather than a replay script.
   */
  const work = describeGrantedWork(store, threadId);

  const instruction = [
    humanTurns.length === 1
      ? humanTurns[0]
      : humanTurns.map((t, i) => `${i + 1}. ${t}`).join('\n'),
    '',
    work.length > 0 ? 'When this ran before, the work was:' : '',
    work.length > 0 ? work.map((line) => `- ${line}`).join('\n') : '',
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

/**
 * Every scheduled time from `fromIso` (inclusive) to `now` (inclusive).
 *
 * `fromIso` is a routine's armed `nextRunAt` -- itself a scheduled time -- so
 * the count starts there. Stops at MISSED_COUNT_CAP rather than walking a
 * month of `* * * * *` one minute at a time.
 */
export function missedTimes(
  expression: string,
  fromIso: string,
  now: Date,
): { count: number; first: string; last: string } | null {
  const from = new Date(fromIso);
  if (Number.isNaN(from.getTime()) || from > now) return null;
  try {
    const it = parser.parseExpression(expression, {
      currentDate: new Date(from.getTime() - 1),
      endDate: now,
    });
    let count = 0;
    let first: string | null = null;
    let last: string | null = null;
    while (count < MISSED_COUNT_CAP && it.hasNext()) {
      const at = it.next().toISOString();
      first ??= at;
      last = at;
      count += 1;
    }
    return first && last ? { count, first, last } : null;
  } catch {
    return null;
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

  start(now = new Date()): void {
    if (this.timer) return;
    this.detectMissed(now);
    // Arm every routine that lost its next-run time (first boot, or an edit).
    for (const routine of this.store.routines.scheduled()) {
      if (!routine.nextRunAt && routine.scheduleCron) {
        this.arm(routine.id, routine.scheduleCron);
      }
    }
    this.store.routineMisses.markChecked(now.toISOString());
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

  /**
   * Record the scheduled times that passed while nothing was running, and
   * move each routine on to its next future time WITHOUT running it.
   *
   * This used to be implicit: `start` left a past `nextRunAt` alone and the
   * first tick fired it -- once, unattended, whether one run or a week of them
   * had been missed, and with nothing said. A burst of unattended runs on
   * launch is exactly what the approval model exists to prevent, and a
   * silently dropped schedule is exactly what a person needs to know about.
   * So they are written down (`routine_miss`) and surfaced, and catching up
   * is a person's decision, run through the attended path (`catchUp`).
   *
   * Only at start. A tick that finds a routine a few minutes overdue -- a
   * laptop that slept with the app open -- still runs it, as before: the app
   * was running and the person left it to.
   */
  detectMissed(now = new Date()): RoutineMiss[] {
    let found = false;
    for (const routine of this.store.routines.scheduled()) {
      if (!routine.nextRunAt || !routine.scheduleCron) continue;
      if (new Date(routine.nextRunAt) > now) continue;
      const cron = routine.scheduleCron;
      const missed = missedTimes(cron, routine.nextRunAt, now);
      if (!missed) continue;
      // One transaction: recorded and re-armed together, or neither. A crash
      // between the two would otherwise either lose the record or, on the next
      // boot, count the same absence again.
      const updated = this.store.tx(() => {
        this.store.routineMisses.record({
          routineId: routine.id,
          occurrences: missed.count,
          firstAt: missed.first,
          lastAt: missed.last,
          detectedAt: now.toISOString(),
          occurrencesAfter: (after) => {
            const more = missedTimes(cron, new Date(new Date(after).getTime() + 1).toISOString(), now);
            return more?.count ?? 0;
          },
        });
        return this.store.routines.update(routine.id, { nextRunAt: nextRunAt(cron, now) });
      });
      this.bus.emit('routine.updated', { routine: updated });
      found = true;
    }
    if (found) this.bus.emit('routine.missed', { misses: this.store.routineMisses.listOpen() });
    return this.store.routineMisses.listOpen();
  }

  /**
   * Catch up on a missed routine, because a person asked to.
   *
   * ONE run, attended: the person pressing the button is watching, so the run
   * asks for approval like any other they start. It is not a replay of every
   * missed time -- "you missed seven daily digests" wants one digest now, and
   * seven back to back would be the burst this whole path exists to avoid.
   */
  async catchUp(missId: Id, startedBy: string | null = null): Promise<{ runId: Id }> {
    const miss = this.store.routineMisses.get(missId);
    if (!miss || miss.resolvedAt) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That missed routine has already been dealt with.');
    }
    const started = await this.run(miss.routineId, {
      unattended: false,
      startedBy,
      note: `_Started by hand to catch up: missed ${miss.occurrences === 1 ? 'once' : `${miss.occurrences} times`} while the app was closed._`,
    });
    this.store.routineMisses.resolve(missId, 'caught_up');
    this.bus.emit('routine.missed', { misses: this.store.routineMisses.listOpen() });
    return started;
  }

  dismissMissed(missId: Id): void {
    this.store.routineMisses.resolve(missId, 'dismissed');
    this.bus.emit('routine.missed', { misses: this.store.routineMisses.listOpen() });
  }

  /** Exposed so tests can drive time rather than wait for it. */
  async tick(now = new Date()): Promise<Id[]> {
    // The heartbeat "detect missed" measures from. Written every tick so a
    // crash, not only a clean quit, leaves an accurate "last alive".
    this.store.routineMisses.markChecked(now.toISOString());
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
  async run(
    routineId: Id,
    opts: { unattended?: boolean; note?: string; startedBy?: string | null } = {},
  ): Promise<{ runId: Id }> {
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
      bodyMd: `**Routine: ${routine.name}**\n\n${
        opts.note ?? (opts.unattended ? '_Started on schedule._' : '_Started manually._')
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
      // Run by hand, it is the person's who pressed the button. On schedule, nobody's.
      startedBy: opts.unattended ? null : (opts.startedBy ?? null),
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
