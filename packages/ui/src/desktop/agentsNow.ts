import { useEffect, useState } from 'react';
import type { RunSummary } from '@harness/core';
import { useActions, useAppState, type Actions } from '../state/app.js';
import type { Bot, HomeOverview } from '@harness/core';
import { presenceFor, type AppState } from '../state/store.js';
import type { SigilProps } from '../components/Sigil.js';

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

/** What an agent is doing, in the design's few words, and the dot that goes with it. */
export function doing(state: AppState, bot: Bot, job?: string | undefined): { words: string; dot: NonNullable<SigilProps['state']> } {
  const now = presenceFor(state, bot.id);
  if (bot.paused || state.agentsPaused) return { words: 'Paused', dot: 'idle' };
  if (now.budgetPaused) return { words: 'Paused, over its budget', dot: 'waiting' };
  if (now.pendingApprovals > 0) return { words: 'Needs your approval', dot: 'waiting' };
  if (now.state === 'needs_you') return { words: 'Waiting for you', dot: 'waiting' };
  if (now.state === 'stuck') return { words: 'Stopped by a problem', dot: 'stuck' };
  if (now.state === 'working') return { words: job ?? 'Working', dot: 'working' };
  return { words: 'Ready', dot: 'idle' };
}

/** Stop every job that is running. Each one keeps what it did so far. */
export async function stopEveryone(actions: Actions): Promise<void> {
  const now = await actions.homeOverview();
  const running = now?.working ?? [];
  await Promise.all(running.map((r) => actions.interrupt(r.run.id)));
  actions.store.toast('info', running.length === 0 ? 'No agent is working right now' : running.length === 1 ? 'Stopped 1 job' : `Stopped ${running.length} jobs`);
}
