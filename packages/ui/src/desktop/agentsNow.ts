import { useEffect, useState } from 'react';
import type { RunSummary } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import type { HomeOverview } from '@harness/core';

/** What is running and what just finished, read again a moment after anything moves. */
export function useOverview(): HomeOverview | null {
  const state = useAppState();
  const actions = useActions();
  const [data, setData] = useState<HomeOverview | null>(null);
  const first = data === null;
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => void actions.homeOverview().then((d) => live && d && setData(d)), first ? 0 : 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // `first` only skips the wait the first time.
  }, [actions, state.presence, state.pendingApprovals, state.activeWorkspaceId]);
  return data;
}

/** Each working agent's newest job, by its conversation's title. */
export function jobsNow(working: readonly RunSummary[]): Map<string, string> {
  const jobs = new Map<string, string>();
  for (const r of working) {
    const title = r.threadTitle.trim() || r.run.prompt.trim();
    if (title && !jobs.has(r.run.botId)) jobs.set(r.run.botId, title);
  }
  return jobs;
}
