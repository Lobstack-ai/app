import { useEffect, useMemo, useRef, useState } from 'react';
import type { Id } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { activityLabel, channelActivity, orbForActivity } from '../lib/liveRuns.js';
import { LiveOrbMark, useSettling } from './LiveOrb.js';
import './channelActivity.css';

/**
 * The channel header's live count: an orb and "2 agents working".
 *
 * In the top bar beside the breadcrumb, on a channel's home, and only while
 * something in that channel is going. An agent
 * stopped on your yes turns the orb to waiting and says so ("1 agent waiting
 * on you"). When the last run ends the orb calms and the chip fades. DMs have
 * no count: there is one agent, and its orb is beside its name in the sidebar.
 */
export function ChannelActivity(): JSX.Element | null {
  const state = useAppState();
  /*
   * On the channel's home only. In a channel conversation the team strip
   * (ChannelTeam.tsx, agent channels step 7) says the same per member --
   * who is working, who needs you -- and the count beside it was the same
   * news twice, in a bar that has no room to spare.
   */
  const channelId: Id | null = state.view.kind === 'channel' ? state.view.channelId : null;
  const channel = channelId ? state.channels.find((c) => c.id === channelId) : undefined;
  if (!channelId || channel?.kind !== 'channel') return null;
  // Keyed, so moving to another channel starts clean rather than settling the last one's count.
  return <Count key={channelId} channelId={channelId} />;
}

/**
 * Runs carry a thread, not a channel, so this reads which threads are the
 * channel's (`thread.list`) and counts the live runs in them. A live run in a
 * thread it has not placed -- one started a moment ago -- reads the list
 * again, once per unknown thread, so a new thread is counted without a poll.
 */
function Count({ channelId }: { channelId: Id }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const [threadIds, setThreadIds] = useState<ReadonlySet<Id>>(() => new Set());
  const asked = useRef(new Set<Id>());
  const loaded = useRef(false);

  const unknownKey = Object.values(state.liveRuns)
    .map((r) => r.threadId)
    .filter((id) => !threadIds.has(id) && !asked.current.has(id))
    .sort()
    .join(',');

  // Unmount only: a re-read must not cancel the one before it, which may be
  // the read that places the thread a run just started in.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    // Read once on open, then only when there is a thread to place.
    if (loaded.current && !unknownKey) return;
    loaded.current = true;
    for (const id of unknownKey ? unknownKey.split(',') : []) asked.current.add(id);
    void actions.threadIdsIn(channelId).then((ids) => {
      if (mounted.current && ids) setThreadIds(new Set(ids));
    });
  }, [actions, channelId, unknownKey]);

  const openThread = state.view.kind === 'thread' ? state.thread?.id : undefined;
  const ids = useMemo(() => {
    // The open thread is in this channel by definition, list or no list.
    if (!openThread || threadIds.has(openThread)) return threadIds;
    return new Set([...threadIds, openThread]);
  }, [threadIds, openThread]);

  const activity = channelActivity(state.liveRuns, ids);
  const label = activityLabel(activity);
  const orb = orbForActivity(activity);
  const settling = useSettling(orb);
  // The last words stay while the orb settles, so the chip fades rather than blanks.
  const lastLabel = useRef<string | null>(null);
  if (label) lastLabel.current = label;
  const words = label ?? lastLabel.current;

  if ((!orb && !settling) || !words) return null;
  return (
    <span className={`chact${orb ? '' : ' is-settling'}`} role="status">
      <LiveOrbMark state={orb} size={16} seedId={channelId} className="chact__orb" />
      <span className="chact__text">{words}</span>
    </span>
  );
}
