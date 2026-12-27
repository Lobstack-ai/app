import {
  CATCH_UP_ALL_CAP,
  MISSED_COUNT_CAP,
  ProtocolError,
  ErrorCodes,
  isNothingReply,
  isWorkflow,
  type CatchUpPolicy,
  type Id,
  type Routine,
  type RoutineMiss,
} from '@harness/core';
import type { Store } from '@harness/store';
import { CronExpressionParser } from 'cron-parser';
import { log } from './logger.js';
import type { EventBus } from './bus.js';
import type { Orchestrator } from './orchestrator.js';
import { describeGrantedWork, grantedToolNames } from './threadWork.js';
import { channelFor } from './postTarget.js';
import { WorkflowRunner } from './workflows.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
  timezone?: string | null,
): Routine {
  const thread = store.threads.require(threadId);
  const runs = store.runs.listByThread(threadId).filter((r) => r.status === 'done');

  if (runs.length === 0) {
    throw new ProtocolError(
      ErrorCodes.CONFLICT,
      'Nothing in this thread finished successfully, so there is no schedule to save yet.',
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
    timezone: timezone ?? personTimeZone(),
  });
}

export function assertValidCron(expression: string): void {
  // Five fields, exactly. cron-parser also reads a six-field form with seconds,
  // which the one-minute scheduler cannot honour and the window cannot show.
  if (expression.trim().split(/\s+/).length !== 5) {
    throw new ProtocolError(
      ErrorCodes.BAD_REQUEST,
      `"${expression}" is not a valid schedule. Use 5 fields, e.g. "0 8 * * 1-5" for weekdays at 8am.`,
    );
  }
  try {
    CronExpressionParser.parse(expression);
  } catch {
    throw new ProtocolError(
      ErrorCodes.BAD_REQUEST,
      `"${expression}" is not a valid schedule. Use 5 fields, e.g. "0 8 * * 1-5" for weekdays at 8am.`,
    );
  }
}

/** The zone this daemon's own clock is in: what a routine with no zone of its own means. */
export function daemonTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/*
 * The person's zone (#82).
 *
 * A routine a bot makes in conversation used to take the daemon's clock. On
 * one computer that is the person's zone; on a shared workspace, or a daemon
 * someone reaches from elsewhere, it is not -- "every weekday at 9" ran at the
 * daemon's 9 until the person re-saved it. The window reports its own zone
 * when it connects (`system.bootstrap`), it is kept beside the data so a
 * restart remembers it, and a bot-made routine uses it. The daemon's own zone
 * is only the answer when no person has ever connected.
 */
let personZone: string | null = null;
let personZoneFile: string | null = null;

export function usePersonZoneFile(dataDir: string): void {
  personZoneFile = join(dataDir, 'person-zone');
  try {
    personZone = cleanTimeZone(readFileSync(personZoneFile, 'utf8')) ?? personZone;
  } catch {
    /* none yet */
  }
}

/** Called with the zone a person's window reports. Unknown zones are ignored. */
export function rememberPersonZone(raw: unknown): void {
  const zone = cleanTimeZone(raw);
  if (!zone || zone === personZone) return;
  personZone = zone;
  if (personZoneFile) {
    try {
      writeFileSync(personZoneFile, zone);
    } catch {
      /* kept in memory for this run */
    }
  }
}

/** The zone a routine means when a bot makes it: the person's, else this computer's. */
export function personTimeZone(): string {
  return personZone ?? daemonTimeZone();
}

/** A zone name this runtime knows, or null. "America/Chicago", "UTC", "Europe/London". */
export function cleanTimeZone(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const zone = raw.trim();
  if (zone.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

export function assertTimeZone(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const zone = cleanTimeZone(raw);
  if (!zone) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, `"${String(raw)}" is not a time zone this app knows.`);
  }
  return zone;
}

/** Options for cron-parser: the routine's zone when it has one. */
function cronOpts(tz: string | null | undefined): { tz?: string } {
  const zone = cleanTimeZone(tz);
  return zone ? { tz: zone } : {};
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
  tz?: string | null,
): { count: number; first: string; last: string } | null {
  const from = new Date(fromIso);
  if (Number.isNaN(from.getTime()) || from > now) return null;
  try {
    const it = CronExpressionParser.parse(expression, {
      currentDate: new Date(from.getTime() - 1),
      endDate: now,
      ...cronOpts(tz),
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

/**
 * The next scheduled time strictly after `from`, read in `tz`.
 *
 * In the routine's own zone, so "0 9 * * *" is 9am on both sides of a clock
 * change -- 15:00Z in Chicago winter, 14:00Z in summer -- and on a daemon whose
 * system clock is set to UTC (a server, a container) rather than the person's.
 * A time that does not exist on the spring-forward day runs once, an hour
 * later; a time that happens twice in the autumn runs once.
 */
export function nextRunAt(expression: string, from = new Date(), tz?: string | null): string | null {
  try {
    return CronExpressionParser.parse(expression, { currentDate: from, ...cronOpts(tz) }).next().toISOString();
  } catch {
    return null;
  }
}

/**
 * How late a tick may find a routine and still run it.
 *
 * A timer that wakes a few seconds or a couple of minutes late -- a busy
 * machine, a laptop lid opened just after 9 -- is the app running and the
 * person having left it to. A routine found an hour late is not that: the
 * computer was asleep through it, and "Morning digest" arriving at 3pm with
 * nobody asking is the burst `detectMissed` exists to prevent. Past this, the
 * time is recorded as missed and the person decides, exactly as when the app
 * was closed.
 */
export const LATE_GRACE_MS = 10 * 60_000;

/**
 * The scheduler.
 *
 * One timer, woken at the top of every minute rather than every sixty seconds
 * from whenever it started: a laptop sleeps, a clock jumps, a routine gets
 * edited, and an interval drifts. Recomputing "is it due" from the stored
 * `nextRunAt` on every tick, and aiming each tick at the next minute boundary
 * from the clock as it is NOW, survives all four.
 *
 * Note the honest limitation: this only fires while the app is running. Missed
 * times are recorded and offered back (`routine_miss`), and run on their own
 * only when the routine's catch-up setting says so (`detectMissed`).
 */
/**
 * The conversation depth a routine's own run writes at.
 *
 * One, not zero: see the note at the `startDepth` argument below for why a tick
 * is treated as a bot's turn rather than as a person's message.
 */
const ROUTINE_START_DEPTH = 1;

export interface SchedulerOptions {
  /**
   * A fixed interval instead of minute-aligned ticks. Tests use a long one so
   * the timer never fires on its own and they drive `tick(now)` themselves.
   */
  intervalMs?: number;
  /** The clock. Everything the scheduler decides is decided against this. */
  now?: () => Date;
  /** See `LATE_GRACE_MS`. */
  lateGraceMs?: number;
  /** See `CATCH_UP_SPACING_MS`. Tests use 0. */
  catchUpSpacingMs?: number;
  /** Every agent paused by the person (pause.ts): nothing fires. What passes meanwhile is late or missed, as if the app were closed. */
  paused?: () => boolean;
}

/**
 * The pause between one missed time's run and the next under catch-up 'all',
 * counted from when the previous one FINISHED. Runs never overlap, and a
 * minute between them keeps five catch-ups from arriving as one burst of
 * messages, approvals and model calls the moment a laptop opens.
 */
export const CATCH_UP_SPACING_MS = 60_000;

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private readonly now: () => Date;
  private readonly lateGraceMs: number;
  private readonly catchUpSpacingMs: number;
  /** Catch-ups started on waking, still working through their runs. See `idle`. */
  private readonly catchingUp = new Set<Promise<void>>();
  /** Scheduled runs being watched for a `NOTHING` answer. See `quietIfNothing`. */
  private readonly watching = new Set<Promise<void>>();
  /** Set by `stop`: a catch-up in progress starts nothing more. */
  private stopped = false;
  /** Routines with steps run here. See workflows.ts. */
  readonly workflows: WorkflowRunner;

  constructor(
    private store: Store,
    private orchestrator: Orchestrator,
    private bus: EventBus,
    private opts: SchedulerOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.lateGraceMs = opts.lateGraceMs ?? LATE_GRACE_MS;
    this.catchUpSpacingMs = opts.catchUpSpacingMs ?? CATCH_UP_SPACING_MS;
    this.workflows = new WorkflowRunner(store, orchestrator, bus);
    // `skip_step` is offered in a workflow's thread; the orchestrator asks the runner which those are.
    orchestrator.attachWorkflows(this.workflows);
  }

  start(now = this.now()): void {
    if (this.timer) return;
    this.stopped = false;
    // Before anything can start a new one: a workflow the last daemon left
    // running has nothing driving it now. See workflows.ts.
    this.workflows.reconcileOnBoot();
    this.detectMissed(now);
    // Arm every routine that lost its next-run time (first boot, or an edit).
    for (const routine of this.store.routines.scheduled()) {
      if (!routine.nextRunAt && routine.scheduleCron) {
        this.arm(routine.id, routine.scheduleCron, now, routine.timezone);
      }
    }
    this.store.routineMisses.markChecked(now.toISOString());
    if (this.opts.intervalMs !== undefined) {
      this.timer = setInterval(() => void this.tick(), this.opts.intervalMs);
      this.timer.unref?.();
    } else {
      this.scheduleNext();
    }
  }

  /**
   * Aim the next tick just past the next minute boundary, from the clock as it
   * is now -- not sixty seconds after the last one. After a sleep the timer
   * fires once, late, and this puts the following one back on the minute.
   */
  private scheduleNext(): void {
    const now = Date.now();
    const wait = 60_000 - (now % 60_000) + 250;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => {
        if (this.timer) this.scheduleNext();
      });
    }, wait);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      clearInterval(this.timer);
    }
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
   * At start, every overdue time counts: the app was closed. On a tick (see
   * `tick`), only times later than `LATE_GRACE_MS` do -- the computer slept.
   * Either way a burst of unattended runs is what the approval model exists to
   * prevent and a silently dropped schedule is what a person needs to know
   * about, so they are written down (`routine_miss`) and catching up is a
   * person's decision, run through the attended path (`catchUp`).
   *
   * UNLESS THE PERSON DECIDED IN ADVANCE (A4). A routine's `catchUp` says
   * what to do instead of asking:
   *  - 'ask'  (the default, and every routine before it existed): the above.
   *  - 'skip': the miss is recorded and closed as dismissed. Nothing runs.
   *  - 'once': one run now, unattended, however many were missed.
   *  - 'all':  one run per missed time, up to CATCH_UP_ALL_CAP, one after
   *            another with CATCH_UP_SPACING_MS between them, unattended.
   * Either way the miss is closed in the same transaction that records it, so
   * it is never offered as a banner or a notification for a decision the
   * person has already made. A catch-up that then cannot start says so in a
   * notice, like a scheduled run that cannot.
   */
  detectMissed(now = this.now(), only?: ReadonlySet<Id>): RoutineMiss[] {
    let found = false;
    const toCatchUp: Array<{ routineId: Id; policy: 'once' | 'all'; occurrences: number }> = [];
    for (const routine of this.store.routines.scheduled()) {
      if (only && !only.has(routine.id)) continue;
      if (!routine.nextRunAt || !routine.scheduleCron) continue;
      if (new Date(routine.nextRunAt) > now) continue;
      const cron = routine.scheduleCron;
      const tz = routine.timezone;
      const missed = missedTimes(cron, routine.nextRunAt, now, tz);
      if (!missed) continue;
      // One transaction: recorded and re-armed together, or neither. A crash
      // between the two would otherwise either lose the record or, on the next
      // boot, count the same absence again.
      const policy: CatchUpPolicy = routine.catchUp ?? 'ask';
      const { updated, miss } = this.store.tx(() => {
        const recorded = this.store.routineMisses.record({
          routineId: routine.id,
          occurrences: missed.count,
          firstAt: missed.first,
          lastAt: missed.last,
          detectedAt: now.toISOString(),
          occurrencesAfter: (after) => {
            const more = missedTimes(cron, new Date(new Date(after).getTime() + 1).toISOString(), now, tz);
            return more?.count ?? 0;
          },
        });
        const settled =
          policy === 'ask'
            ? recorded
            : (this.store.routineMisses.resolve(recorded.id, policy === 'skip' ? 'dismissed' : 'caught_up') ?? recorded);
        return { updated: this.store.routines.update(routine.id, { nextRunAt: nextRunAt(cron, now, tz) }), miss: settled };
      });
      this.bus.emit('routine.updated', { routine: updated });
      found = true;
      if (policy === 'once' || policy === 'all') {
        toCatchUp.push({ routineId: routine.id, policy, occurrences: miss.occurrences });
      }
    }
    if (found) this.bus.emit('routine.missed', { misses: this.store.routineMisses.listOpen() });
    for (const c of toCatchUp) {
      const chain = this.catchUpUnattended(c.routineId, c.policy, c.occurrences);
      this.catchingUp.add(chain);
      void chain.finally(() => this.catchingUp.delete(chain));
    }
    return this.store.routineMisses.listOpen();
  }

  /** Settles when every catch-up started on waking has finished. For tests, and for a clean stop. */
  async idle(): Promise<void> {
    while (this.catchingUp.size > 0 || this.watching.size > 0) {
      await Promise.all([...this.catchingUp, ...this.watching]);
    }
  }

  /**
   * Catch-up 'once' or 'all', nobody watching. Each run waits for the one
   * before it to finish -- its workflow too, for a routine with steps -- and
   * then for the spacing, so they never overlap.
   */
  private async catchUpUnattended(routineId: Id, policy: 'once' | 'all', occurrences: number): Promise<void> {
    const count = policy === 'once' ? 1 : Math.max(1, Math.min(occurrences, CATCH_UP_ALL_CAP));
    const missed = occurrences === 1 ? 'once' : `${occurrences} times`;
    for (let i = 0; i < count; i += 1) {
      if (i > 0 && this.catchUpSpacingMs > 0) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, this.catchUpSpacingMs);
          t.unref?.();
        });
      }
      if (this.stopped) return;
      const routine = this.store.routines.get(routineId);
      // Switched off or deleted part-way: the person changed their mind.
      if (!routine || !routine.enabled) return;
      if (this.stillRunning(routineId)) {
        this.bus.emit('notice', {
          level: 'warn',
          message: `“${routine.name}” was still running, so it did not catch up on the times it missed.`,
        });
        return;
      }
      const note =
        policy === 'once'
          ? `_Started on its own to catch up: missed ${missed} while the app was closed or the computer was asleep._`
          : `_Catching up, ${i + 1} of ${count}: missed ${missed} while the app was closed or the computer was asleep._`;
      try {
        const started = await this.run(routineId, { unattended: true, note });
        if (started.workflowRunId) await this.workflows.waitFor(started.workflowRunId);
        else await this.orchestrator.waitFor(started.runId);
      } catch (err) {
        this.bus.emit('notice', {
          level: 'error',
          message: `“${routine.name}” could not catch up: ${err instanceof Error ? err.message : 'unknown error'}`,
        });
        return;
      }
    }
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
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That missed schedule has already been dealt with.');
    }
    const started = await this.run(miss.routineId, {
      unattended: false,
      startedBy,
      note: `_Started by hand to catch up: missed ${miss.occurrences === 1 ? 'once' : `${miss.occurrences} times`} while the app was closed or the computer was asleep._`,
    });
    this.store.routineMisses.resolve(missId, 'caught_up');
    this.bus.emit('routine.missed', { misses: this.store.routineMisses.listOpen() });
    return started;
  }

  dismissMissed(missId: Id): void {
    this.store.routineMisses.resolve(missId, 'dismissed');
    this.bus.emit('routine.missed', { misses: this.store.routineMisses.listOpen() });
  }

  /**
   * One pass. Exposed so tests can drive time rather than wait for it.
   *
   * Never runs twice at once: a pass that is still starting runs when the next
   * timer fires would otherwise read the same `nextRunAt` and fire it again.
   */
  async tick(now = this.now()): Promise<Id[]> {
    if (this.ticking || this.stopped || this.opts.paused?.()) return [];
    this.ticking = true;
    const ticking = this.tickNow(now);
    this.current = ticking;
    try {
      return await ticking;
    } finally {
      this.ticking = false;
      this.current = null;
    }
  }

  /** The tick in progress, if any. */
  private current: Promise<unknown> | null = null;

  /**
   * Resolves once no tick is running. Called after `stop()` when the
   * workspace closes: a tick already under way finishes its writes before
   * the database goes, and `stopped` keeps another from starting.
   */
  async settled(): Promise<void> {
    await this.current?.catch(() => undefined);
  }

  /** When the history setting last cleared old conversations. See `sweepHistory`. */
  private lastHistorySweep = 0;

  /**
   * Clear the words of conversations older than the workspace's history
   * setting, at most once an hour. Here because the scheduler is the one thing
   * that already wakes up on its own in every open workspace.
   */
  sweepHistory(now: Date): void {
    if (now.getTime() - this.lastHistorySweep < 3_600_000) return;
    this.lastHistorySweep = now.getTime();
    const days = this.store.workspace.get().historyRetentionDays;
    if (!days) return;
    const cleared = this.store.history.clearOlderThan(days, now);
    for (const id of cleared) {
      const thread = this.store.threads.get(id);
      if (thread) this.bus.emit('thread.updated', { thread });
    }
  }

  private async tickNow(now: Date): Promise<Id[]> {
    // The heartbeat "detect missed" measures from. Written every tick so a
    // crash, not only a clean quit, leaves an accurate "last alive".
    this.store.routineMisses.markChecked(now.toISOString());
    try {
      this.sweepHistory(now);
      this.orchestrator.sweepPastRuns(now);
    } catch (err) {
      log().warn('scheduler', 'history sweep failed; will try again', { err });
    }

    /* Found far too late: the computer slept through it. Recorded; run only if its catch-up setting says to. */
    const late = new Set(
      this.store.routines
        .scheduled()
        .filter((r) => r.nextRunAt && now.getTime() - new Date(r.nextRunAt).getTime() > this.lateGraceMs)
        .map((r) => r.id),
    );
    if (late.size > 0) this.detectMissed(now, late);

    const fired: Id[] = [];
    for (const routine of this.store.routines.scheduled()) {
      if (!routine.nextRunAt || !routine.scheduleCron) continue;
      if (new Date(routine.nextRunAt) > now) continue;

      /* Its bot was deleted: pause it and say so once, rather than failing every time it is due. */
      const bot = this.store.bots.get(routine.botId);
      if (!bot || bot.archived) {
        this.pauseForMissingBot(routine.id);
        continue;
      }

      /*
       * Still running from last time. A second copy would work the same inbox
       * or write the same report in parallel; skip this time and say so.
       */
      if (this.stillRunning(routine.id)) {
        this.arm(routine.id, routine.scheduleCron, now, routine.timezone);
        this.bus.emit('notice', {
          level: 'warn',
          message: `“${routine.name}” was due again but its last run is still going, so this time was skipped.`,
        });
        continue;
      }

      try {
        const { runId } = await this.run(routine.id, { unattended: true, now });
        fired.push(runId);
      } catch (err) {
        this.bus.emit('notice', {
          level: 'error',
          message: `Schedule "${routine.name}" could not start: ${
            err instanceof Error ? err.message : 'unknown error'
          }`,
        });
        // Still re-arm, or a single failure silently retires the routine.
        this.arm(routine.id, routine.scheduleCron, now, routine.timezone);
      }
    }
    return fired;
  }

  /** Is a run this routine started still going? A workflow between two steps counts. */
  stillRunning(routineId: Id): boolean {
    return this.workflows.isRunning(routineId) || this.store.runs.active().some((r) => r.routineId === routineId);
  }

  /** Stop a routine whose bot is gone, and tell the person how to bring it back. */
  pauseForMissingBot(routineId: Id): void {
    const routine = this.store.routines.get(routineId);
    if (!routine || !routine.enabled) return;
    const updated = this.store.routines.update(routineId, { enabled: false, nextRunAt: null });
    this.bus.emit('routine.updated', { routine: updated });
    this.bus.emit('notice', {
      level: 'warn',
      message: `Paused “${routine.name}”: the agent that ran it was deleted. Move it to another agent to turn it back on.`,
    });
  }

  /**
   * Run a routine now. Used by the scheduler, catching up, and the "Run now"
   * button. A routine with steps starts a workflow in the same thread a plain
   * one would use; `runId` is then its first step's run.
   */
  async run(
    routineId: Id,
    /* `dryRun`: reads real, changes only described (dryRun.ts); it does not count as the routine's last run. */
    opts: { unattended?: boolean; note?: string; startedBy?: string | null; now?: Date; dryRun?: boolean } = {},
  ): Promise<{ runId: Id; workflowRunId: Id | null }> {
    const routine = this.store.routines.require(routineId);
    const bot = this.store.bots.get(routine.botId);
    if (!bot || bot.archived) {
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        `The agent that ran “${routine.name}” was deleted. Choose another agent for it first.`,
      );
    }
    if (!opts.unattended && this.stillRunning(routine.id)) {
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        `“${routine.name}” is still running. Wait for it to finish, or stop it, before starting it again.`,
      );
    }
    const channel = channelFor(this.store, bot, routine.postChannelId);

    const thread = this.store.threads.create({
      channelId: channel.id,
      botId: bot.id,
      title: routine.name,
    });
    this.bus.emit('thread.updated', { thread });

    const workflow = isWorkflow(routine);
    const what = workflow ? `Workflow: ${routine.name}` : `Schedule: ${routine.name}`;
    const lines = [opts.note ?? (opts.unattended ? '_Started on schedule._' : '_Started manually._')];
    if (workflow) lines.push(`${routine.steps!.length} steps, one after another.`);
    if (opts.dryRun) lines.push('_A dry run: it looks things up for real and only describes what it would change._');
    const message = this.store.messages.create({
      threadId: thread.id,
      authorKind: 'system',
      authorId: 'system',
      bodyMd: `**${what}**\n\n${lines.join('\n\n')}`,
      // Depth 1, the same as the run it starts -- see `startDepth` below.
      triggerDepth: ROUTINE_START_DEPTH,
    });
    this.bus.emit('message.created', { message });

    const unattended = opts.unattended ?? false;
    const started: { runId: Id; workflowRunId?: Id } = workflow
      ? await this.workflows.start(routine, thread, {
          unattended,
          startedBy: unattended ? null : (opts.startedBy ?? null),
          dryRun: opts.dryRun ?? false,
        })
      : await this.startPlain(routine, thread.id, bot.id, opts);
    if (!workflow && opts.unattended && !opts.dryRun && this.isDigest(routine.id)) {
      const watch = this.quietIfNothing(started.runId, thread.id);
      this.watching.add(watch);
      void watch.finally(() => this.watching.delete(watch));
    }

    /*
     * Re-read: the routine may have been edited or switched off while the run
     * was starting. Re-armed from the clock as it is now, in the routine's own
     * zone, and only while it is on.
     */
    const now = opts.now ?? this.now();
    const current = opts.dryRun ? undefined : this.store.routines.get(routine.id);
    if (current) {
      const updated = this.store.routines.update(routine.id, {
        lastRunAt: now.toISOString(),
        nextRunAt:
          current.enabled && current.scheduleCron ? nextRunAt(current.scheduleCron, now, current.timezone) : null,
      });
      this.bus.emit('routine.updated', { routine: updated });
    }

    return { runId: started.runId, workflowRunId: started.workflowRunId ?? null };
  }

  /**
   * A channel's daily summary that answered exactly `NOTHING` had nothing to
   * post (core channelDigest.ts): a quiet day. Its conversation --
   * the "Schedule:" notice, the one-word reply -- is taken out of sight
   * instead of left as noise in the channel and the rail.
   *
   * Archived, not deleted. The run row hangs off its message and thread
   * (ON DELETE CASCADE), and the run is what Spend, Performance and the run
   * ledger count: a quiet day still cost a model call, and a deleted thread
   * would take that cost off the books. An archived thread is left out of
   * every list a person sees (the conversation list, the channel home) and
   * takes no more turns, which is what "nothing was posted" has to mean.
   *
   * Only on schedule (or a catch-up, also unattended). Run by hand, the
   * person opened the conversation to watch it; hiding it under them would
   * read as a crash. Not for a workflow: a last step saying NOTHING does not
   * mean the steps before it did nothing.
   *
   * Only for a routine that is some channel's `digestRoutineId` (review fix):
   * any other routine's instruction is the person's, and a one-word reply to
   * it is an answer to keep, not a signal to hide the thread. And not when
   * the conversation is more than the notice and the reply -- a person wrote
   * in it -- or the run did something beyond looking (a call that is not
   * read-only): hiding the thread would hide that.
   */
  private isDigest(routineId: Id): boolean {
    return this.store.channels.list().some((c) => c.digestRoutineId === routineId);
  }

  private async quietIfNothing(runId: Id, threadId: Id): Promise<void> {
    try {
      const run = await this.orchestrator.waitFor(runId);
      if (run.status !== 'done' || !isNothingReply(this.store.messages.get(run.messageId)?.bodyMd)) return;
      if (this.store.messages.listByThread(threadId).some((m) => m.authorKind === 'human')) return;
      if (this.store.toolCalls.listByRun(runId).some((c) => !c.isReadOnly)) return;
      await this.orchestrator.closeSession(threadId);
      this.store.threads.archive(threadId);
      const thread = this.store.threads.get(threadId);
      if (thread) this.bus.emit('thread.updated', { thread });
    } catch (err) {
      log().warn('scheduler', 'could not tidy away a run that had nothing to post', { err, runId });
    }
  }

  /** A routine without steps: one run, its instruction the whole of it, as always. */
  private async startPlain(
    routine: Routine,
    threadId: Id,
    botId: Id,
    opts: { unattended?: boolean; startedBy?: string | null; dryRun?: boolean },
  ): Promise<{ runId: Id }> {
    return this.orchestrator.startRun({
      threadId,
      botId,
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
      dryRun: opts.dryRun ?? false,
    });
  }

  private arm(routineId: Id, cron: string, from = this.now(), tz?: string | null): void {
    const next = nextRunAt(cron, from, tz);
    const updated = this.store.routines.update(routineId, { nextRunAt: next });
    this.bus.emit('routine.updated', { routine: updated });
  }
}
