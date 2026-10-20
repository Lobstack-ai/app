import type { BotPresence, Id, Run, RunStatus } from '@harness/core';

/**
 * Live activity, for the orb.
 *
 * The orb's `working` state used to mean only "the app is starting". It now
 * also means "an agent is doing something right now", in three places:
 *
 *   - beside an agent's name on a reply it is still writing (MessageRow);
 *   - beside each agent in the sidebar while it works anywhere (Rail);
 *   - in a channel's header, with how many agents are working in it.
 *
 * In all three, an agent stopped on a person's yes shows `waiting` instead:
 * it is not working, it is waiting for you, and the orb should say which.
 *
 * Pure functions over the store, so the rules are tested once here rather
 * than three times in three components.
 */

/** Statuses a run can still change from. `blocked` has ended: it names who it waits on. */
const LIVE: ReadonlySet<RunStatus> = new Set<RunStatus>(['queued', 'running', 'awaiting_approval']);

export function isLive(status: RunStatus): boolean {
  return LIVE.has(status);
}

/** What the orb shows for one run: nothing once it has finished. */
export type LiveOrb = 'working' | 'waiting';

export function orbForRun(run: Pick<Run, 'status'> | undefined): LiveOrb | null {
  if (!run || !isLive(run.status)) return null;
  return run.status === 'awaiting_approval' ? 'waiting' : 'working';
}

/**
 * The sidebar's orb for an agent, from its presence.
 *
 * `stuck` reads as waiting, as the avatar ring does (Sigil.tsx): it will not
 * move without you. Idle is no orb -- the row's pip says idle already, and an
 * orb on every row would mean nothing.
 */
export function orbForPresence(p: Pick<BotPresence, 'state' | 'pendingApprovals'> | undefined): LiveOrb | null {
  if (!p) return null;
  if (p.state === 'needs_you' || p.state === 'stuck' || p.pendingApprovals > 0) return 'waiting';
  if (p.state === 'working') return 'working';
  return null;
}

/**
 * Fold runs into the live map: add the ones still going, drop the ones that
 * ended. Hands back the same object when nothing changed, so a store `set`
 * can be skipped and nothing re-renders for a run nobody is showing.
 */
export function withRuns(live: Record<Id, Run>, runs: readonly Run[]): Record<Id, Run> {
  let next: Record<Id, Run> | null = null;
  for (const run of runs) {
    const had = live[run.id];
    if (isLive(run.status)) {
      if (had && had.status === run.status) continue;
      next ??= { ...live };
      next[run.id] = run;
    } else if (had) {
      next ??= { ...live };
      delete next[run.id];
    }
  }
  return next ?? live;
}

/** Replace the live map wholesale (boot, reconnect). Same object back when equal. */
export function seedRuns(live: Record<Id, Run>, runs: readonly Run[]): Record<Id, Run> {
  const next: Record<Id, Run> = {};
  for (const run of runs) if (isLive(run.status)) next[run.id] = run;
  const a = Object.keys(live);
  const b = Object.keys(next);
  if (a.length === b.length && b.every((id) => live[id]?.status === next[id]!.status)) return live;
  return next;
}

export interface ChannelActivity {
  /** Agents with a run going in this channel and none of them stopped on you. */
  working: Id[];
  /** Agents with a run in this channel stopped on a person's yes. */
  waiting: Id[];
}

/**
 * Who is busy in one channel.
 *
 * Counted by agent, not by run: two runs by one agent is one agent working.
 * An agent with one run working and another waiting on you counts as waiting,
 * because that is the one that needs a person.
 */
export function channelActivity(live: Record<Id, Run>, threadIds: ReadonlySet<Id>): ChannelActivity {
  const working = new Set<Id>();
  const waiting = new Set<Id>();
  for (const run of Object.values(live)) {
    if (!threadIds.has(run.threadId)) continue;
    if (run.status === 'awaiting_approval') waiting.add(run.botId);
    else working.add(run.botId);
  }
  for (const id of waiting) working.delete(id);
  return { working: [...working].sort(), waiting: [...waiting].sort() };
}

/** "2 agents working", "1 agent waiting on you", or both, for the header. */
export function activityLabel(a: ChannelActivity): string | null {
  const parts: string[] = [];
  const n = a.working.length;
  const w = a.waiting.length;
  if (n > 0) parts.push(`${n} agent${n === 1 ? '' : 's'} working`);
  if (w > 0) parts.push(`${w}${n > 0 ? '' : ` agent${w === 1 ? '' : 's'}`} waiting on you`);
  return parts.length ? parts.join(', ') : null;
}

/** The header orb: working while anything works, waiting when all that is left waits on you. */
export function orbForActivity(a: ChannelActivity): LiveOrb | null {
  if (a.working.length > 0) return 'working';
  if (a.waiting.length > 0) return 'waiting';
  return null;
}
