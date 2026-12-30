/**
 * Changing and removing a routine: the one implementation the Routines screen
 * (`routine.update`, `routine.remove`) and a bot's `update_routine` and
 * `delete_routine` both call, so the two cannot disagree about what a change
 * does -- the trigger service's argument (triggers/service.ts), made again.
 */

import {
  cleanCatchUp,
  cleanSteps,
  ErrorCodes,
  ProtocolError,
  WorkflowStepError,
  type CatchUpPolicy,
  type Id,
  type Routine,
  type WorkflowStep,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { channelProblem } from './postTarget.js';
import { assertTimeZone, assertValidCron, daemonTimeZone, nextRunAt } from './routines.js';

export interface RoutineServiceDeps {
  store: Store;
  bus: Pick<EventBus, 'emit'>;
}

export type RoutinePatch = Partial<Omit<Routine, 'id'>>;

/**
 * A workflow's steps as they will be stored, or a refusal the window (or the
 * bot) can show as it is. The rules are core's `cleanSteps`; here is only
 * what "a bot that can run a step" means in this workspace.
 */
export function stepsOrRefuse(store: Store, raw: unknown): WorkflowStep[] | null {
  try {
    return cleanSteps(raw, {
      botUsable: (id) => {
        const bot = store.bots.get(id);
        return Boolean(bot && !bot.archived);
      },
    });
  } catch (err) {
    if (err instanceof WorkflowStepError) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
    throw err;
  }
}

export function catchUpOrRefuse(raw: unknown): CatchUpPolicy {
  try {
    return cleanCatchUp(raw);
  } catch (err) {
    if (err instanceof WorkflowStepError) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
    throw err;
  }
}

export function updateRoutine(deps: RoutineServiceDeps, routineId: Id, input: RoutinePatch): Routine {
  if (input.scheduleCron) assertValidCron(input.scheduleCron);
  const current = deps.store.routines.require(routineId);
  if (input.botId !== undefined) {
    const target = deps.store.bots.get(input.botId);
    if (!target || target.archived) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent does not exist.');
    }
  }
  const patch = { ...input };
  // Bookkeeping the scheduler owns. A client that sent them back would be
  // choosing when the routine next runs without going through the schedule.
  delete patch.lastRunAt;
  delete patch.nextRunAt;
  // Steps and the catch-up choice are held to the same rules however they arrive.
  if ('steps' in patch) patch.steps = stepsOrRefuse(deps.store, patch.steps);
  if ('catchUp' in patch) {
    if (patch.catchUp === undefined) delete patch.catchUp;
    else patch.catchUp = catchUpOrRefuse(patch.catchUp);
  }
  if ('timezone' in patch) patch.timezone = assertTimeZone(patch.timezone) ?? daemonTimeZone();
  if ('postChannelId' in patch || 'botId' in patch) {
    const issue = channelProblem(
      deps.store,
      patch.botId ?? current.botId,
      'postChannelId' in patch ? patch.postChannelId : current.postChannelId,
    );
    if (issue) throw new ProtocolError(ErrorCodes.BAD_REQUEST, issue);
  }
  /*
   * A routine that cannot run -- its bot was deleted -- stays off until it is
   * moved to a bot that exists. Turning it on otherwise would re-arm it only
   * for the scheduler to pause it again at the next due time.
   */
  if (patch.enabled === true) {
    const bot = deps.store.bots.get(patch.botId ?? current.botId);
    if (!bot || bot.archived) {
      throw new ProtocolError(
        ErrorCodes.CONFLICT,
        'The agent that ran this schedule was deleted. Choose another agent, then turn it on.',
      );
    }
  }
  // Re-arm whenever the schedule, the zone or the enabled flag moves, so a
  // routine never sits on a next-run time computed from an old expression --
  // or, switched back on after a week off, on last week's time, which the
  // next tick would take as due and run at once.
  if ('scheduleCron' in patch || 'enabled' in patch || 'timezone' in patch) {
    const cron = 'scheduleCron' in patch ? (patch.scheduleCron ?? null) : current.scheduleCron;
    const enabled = patch.enabled ?? current.enabled;
    const tz = 'timezone' in patch ? patch.timezone : current.timezone;
    patch.nextRunAt = enabled && cron ? nextRunAt(cron, new Date(), tz) : null;
  }
  const routine = deps.store.routines.update(routineId, patch);
  deps.bus.emit('routine.updated', { routine });
  return routine;
}

export function removeRoutine(deps: RoutineServiceDeps, routineId: Id): void {
  const hadMiss = deps.store.routineMisses.listOpen().some((m) => m.routineId === routineId);
  deps.store.routines.remove(routineId);
  // Said to every window, not only the one that pressed Delete.
  deps.bus.emit('routine.removed', { routineId });
  // Its open misses went with it (ON DELETE CASCADE); a banner offering to
  // catch up on a routine that no longer exists would be a dead button.
  if (hadMiss) deps.bus.emit('routine.missed', { misses: deps.store.routineMisses.listOpen() });
  /*
   * A channel's daily summary deleted here, on the Schedules page or by an
   * agent: the channel lets go of it, so its home's switch reads off instead
   * of on over a routine that is gone (channelDigest.ts).
   */
  for (const channel of deps.store.channels.list({ includeArchived: true })) {
    if (channel.digestRoutineId !== routineId) continue;
    deps.bus.emit('channel.updated', { channel: deps.store.channels.update(channel.id, { digestRoutineId: null }) });
  }
}
