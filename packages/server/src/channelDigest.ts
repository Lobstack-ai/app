/**
 * A channel's daily summary, kept attached to its channel (agent channels,
 * step 10; the words and the schedule are core's channelDigest.ts).
 *
 * The summary is an ordinary routine -- it shows on the Schedules page, it can
 * be run by hand, edited, paused or deleted there -- whose id the channel
 * holds in `digestRoutineId`. What makes it the CHANNEL's is that it follows
 * the channel:
 *  - it runs on the lead (`leadOf`: the lead while it is an active member,
 *    else the first member), and moves when the lead does (`keepDigest`);
 *  - it posts in the channel;
 *  - it goes with the channel when the channel is deleted;
 *  - deleted on its own (Schedules, or an agent's delete_routine), the
 *    channel lets go of it: `removeRoutine` clears `digestRoutineId`, so the
 *    switch reads off rather than on over nothing.
 *
 * `keepDigest` is called after every write that can change who leads or
 * whether the channel exists (channel.update, channel.archive, bot.archive),
 * and also clears an id whose routine is gone some other way (a shared
 * workspace's sync, a pack uninstall) the next time the channel is touched.
 */

import {
  DIGEST_CRON,
  DIGEST_TOOLS,
  digestInstruction,
  digestName,
  ErrorCodes,
  ProtocolError,
  type Channel,
  type Id,
} from '@harness/core';
import { activeMembers, leadOf } from './channelPick.js';
import { removeRoutine, updateRoutine, type RoutineServiceDeps } from './routineService.js';
import { assertTimeZone, nextRunAt, personTimeZone } from './routines.js';

/**
 * The channel home's switch. On: a routine on the lead, weekdays 9:00 in the
 * person's zone (the window's, when it says; else the one it last reported),
 * posting in the channel, reading it and nothing else. Off: the routine is
 * deleted. Either way, asking twice changes nothing the second time.
 */
export function setDigest(deps: RoutineServiceDeps, channelId: Id, on: boolean, timezone?: unknown): Channel {
  const channel = deps.store.channels.require(channelId);
  if (channel.kind !== 'channel') {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Only a channel has a daily summary, not a direct message.');
  }
  const current = channel.digestRoutineId ? deps.store.routines.get(channel.digestRoutineId) : undefined;

  if (!on) {
    // removeRoutine lets go of the id and says so (routineService.ts).
    if (current) removeRoutine(deps, current.id);
    else if (channel.digestRoutineId) clearDigest(deps, channel.id);
    return deps.store.channels.require(channelId);
  }

  if (channel.archived) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That channel was deleted.');
  if (current) return keepDigest(deps, channelId);
  const lead = leadOf(channel, activeMembers(deps.store, channel));
  if (!lead) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Add an agent to this team first: the lead writes the summary.');
  }
  const zone = assertTimeZone(timezone) ?? personTimeZone();
  const created = deps.store.routines.create({
    botId: lead.id,
    name: digestName(channel),
    instructionMd: digestInstruction(channel),
    toolAllowlist: [...DIGEST_TOOLS],
    sourceThreadId: null,
    scheduleCron: DIGEST_CRON,
    timezone: zone,
    postChannelId: channel.id,
    /*
     * Missed while the computer slept: one summary when it wakes, unasked.
     * It reads "since the last summary", so one run covers every missed day,
     * and a banner asking about a summary would be a question about nothing.
     */
    catchUp: 'once',
  });
  // Armed here, as routine.create does: the store keeps no next-run time.
  const routine = deps.store.routines.update(created.id, { nextRunAt: nextRunAt(DIGEST_CRON, new Date(), zone) });
  deps.bus.emit('routine.updated', { routine });
  const updated = deps.store.channels.update(channel.id, { digestRoutineId: routine.id });
  deps.bus.emit('channel.updated', { channel: updated });
  return updated;
}

/**
 * Put the summary back where the channel says it belongs, after a change.
 *
 * `resume`: the routine was paused because its agent was deleted
 * (`bot.archive`), and is now moving to an agent that exists, so it can run
 * again. A summary the person paused themselves stays paused.
 */
export function keepDigest(deps: RoutineServiceDeps, channelId: Id, opts: { resume?: boolean } = {}): Channel {
  const channel = deps.store.channels.require(channelId);
  if (!channel.digestRoutineId) return channel;
  const routine = deps.store.routines.get(channel.digestRoutineId);
  if (!routine) return clearDigest(deps, channel.id);
  if (channel.archived) {
    removeRoutine(deps, routine.id);
    return deps.store.channels.require(channelId);
  }
  const lead = leadOf(channel, activeMembers(deps.store, channel));
  // Nobody left to write it: it stays where it is (paused if its agent went) until someone joins.
  if (!lead) return channel;
  if (routine.botId !== lead.id || routine.postChannelId !== channel.id || (opts.resume && !routine.enabled)) {
    updateRoutine(deps, routine.id, {
      botId: lead.id,
      postChannelId: channel.id,
      ...(opts.resume && !routine.enabled ? { enabled: true } : {}),
    });
  }
  return channel;
}

function clearDigest(deps: RoutineServiceDeps, channelId: Id): Channel {
  const channel = deps.store.channels.update(channelId, { digestRoutineId: null });
  deps.bus.emit('channel.updated', { channel });
  return channel;
}
