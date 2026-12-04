import type { BotPresence, Id, Run, RunStatus } from '@harness/core';
import type { LobState } from '../components/avatars.js';

/**
 * Live activity: an agent's presence dot (Sigil.tsx) and Lob's own eyes
 * (avatars.tsx `LobMascot`). Until 2026-11-01, the orb.
 *
 * An agent doing something right now shows it in these places:
 *
 *   - its face on a reply it is still writing (MessageRow), and on its part
 *     of a team's answer or a relay step (TeamParts, RelayStrip);
 *   - its face in the sidebar while it works anywhere (Rail);
 *   - the app's own small Lob in a team's header, with how many agents are
 *     working in it (ChannelActivity).
 *
 * In all of them an agent stopped on a person's yes shows `waiting` instead:
 * it is not working, it is waiting for you, and the eyes should say which.
 *
 * Pure functions over the store, so the rules are tested once here rather
 * than in every component.
 */

/** Statuses a run can still change from. `blocked` has ended: it names who it waits on. */
const LIVE: ReadonlySet<RunStatus> = new Set<RunStatus>(['queued', 'running', 'awaiting_approval']);

export function isLive(status: RunStatus): boolean {
  return LIVE.has(status);
}

/** What live work looks like while it lasts: nothing once it has finished. */
export type LiveState = 'working' | 'waiting';

export function liveForRun(run: Pick<Run, 'status'> | undefined): LiveState | null {
  if (!run || !isLive(run.status)) return null;
  return run.status === 'awaiting_approval' ? 'waiting' : 'working';
}

/**
 * The author's face on one reply: live while the run is, and `stuck` -- flat
 * eyes -- for a reply that failed, which stays true of that reply afterwards.
 * Stopped, blocked and done are still.
 */
export function lobForRun(run: Pick<Run, 'status'> | undefined): LobState | null {
  if (run?.status === 'failed') return 'stuck';
  return liveForRun(run);
}

/**
 * An agent's face in the sidebar, from its presence.
 *
 * Something waiting on you wins over working, as the badge beside it does.
 * `stuck` is its own face (flat eyes): it will not move until someone looks.
 * Idle is no state -- the row's pip says idle already.
 */
export function lobForPresence(p: Pick<BotPresence, 'state' | 'pendingApprovals'> | undefined): LobState | null {
  if (!p) return null;
  if (p.state === 'needs_you' || p.pendingApprovals > 0) return 'waiting';
  if (p.state === 'stuck') return 'stuck';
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

/** The header's Lob: working while anything works, waiting when all that is left waits on you. */
export function liveForActivity(a: ChannelActivity): LiveState | null {
  if (a.working.length > 0) return 'working';
  if (a.waiting.length > 0) return 'waiting';
  return null;
}
