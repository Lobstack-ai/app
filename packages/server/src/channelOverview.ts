/**
 * `channel.overview`: the daemon's half of core/src/channelHome.ts
 * (tasks/2026-10-29-agent-channels.md, steps 6-8).
 *
 * Loads the rows and hands them to core, which decides what counts as
 * waiting and who is busy -- the fixture transport does the same with its
 * own rows, so the demo and the daemon say the same thing. Read only.
 *
 * Cheap enough to re-read on every event a window cares about: the recent
 * conversations' last few messages (not their whole history), the pending
 * approvals, the live runs and the latest step of each live run here.
 */

import {
  channelOverview as buildOverview,
  ErrorCodes,
  latestToolStep,
  OVERVIEW_THREADS,
  ProtocolError,
  type ChannelOverview,
  type Id,
  type Message,
} from '@harness/core';
import type { Store } from '@harness/store';
import { activeMembers } from './channelPick.js';

/**
 * How many of a conversation's last messages are read. Enough to see past a
 * team run's parts (at most three) and a system notice or two to the answer
 * people see; a question further back than that has been talked past.
 */
const TAIL = 12;

export function channelOverview(store: Store, channelId: Id): ChannelOverview {
  const channel = store.channels.require(channelId);
  if (channel.kind !== 'channel') {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Only a channel has a home, not a direct message.');
  }
  const threads = store.threads.listByChannel(channel.id);
  const inChannel = new Set(threads.map((t) => t.id));
  const recent = threads
    .filter((t) => t.status !== 'archived')
    .sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt))
    .slice(0, OVERVIEW_THREADS);
  const histories = new Map<Id, Message[]>();
  for (const t of recent) histories.set(t.id, store.messages.tailByThread(t.id, TAIL));
  return buildOverview({
    channel,
    memberIds: activeMembers(store, channel).map((b) => b.id),
    threads,
    histories,
    approvals: store.approvals.listPending().filter((a) => inChannel.has(a.threadId)),
    liveRuns: store.runs.active().filter((r) => inChannel.has(r.threadId)),
    latestStep: (runId) => latestToolStep(store.steps.listByRun(runId), store.toolCalls.listByRun(runId)),
  });
}
