/**
 * Home's headline numbers (UX 12), worked out in one place so they are true.
 *
 * "25 agents are working" with ten agents was counting tasks. Agents and
 * tasks are counted apart: the agents are the distinct ones with a task in
 * progress, the tasks are the runs in progress. A task waiting on the person
 * is not "working" -- it is in "waiting on you", which is exactly what
 * Approvals lists, so the two never disagree. An agent that cannot work (a
 * sign-in refused, no AI account) is its own number, never folded into
 * "waiting on you".
 */
import { formatUsd, type RunStatus } from '@harness/core';

/** A run counts as work in progress while it is queued or running. */
export function inProgress(status: RunStatus): boolean {
  return status === 'running' || status === 'queued';
}

export interface HomeNumbersInput {
  /** The live runs the overview returned (any active status). */
  runs: readonly { botId: string; status: RunStatus }[];
  /** What Approvals lists. */
  waiting: number;
  /** Agents that cannot work until something is fixed. */
  cantWork: number;
  /** Null until the overview has answered. */
  spendTodayUsd: number | null;
}

export interface HomeNumbers {
  agents: number;
  tasks: number;
  waiting: number;
  cantWork: number;
}

export function homeNumbers(i: HomeNumbersInput): HomeNumbers {
  const live = i.runs.filter((r) => inProgress(r.status));
  return { agents: new Set(live.map((r) => r.botId)).size, tasks: live.length, waiting: i.waiting, cantWork: i.cantWork };
}

const n = (k: number, one: string, many: string): string => `${k} ${k === 1 ? one : many}`;

/** "4 agents working on 25 tasks · 20 waiting on you · 1 agent can’t work · $1.84 spent today." */
export function homeHeadline(i: HomeNumbersInput): string {
  const { agents, tasks, waiting, cantWork } = homeNumbers(i);
  const parts: string[] = [];
  parts.push(agents === 0 ? 'No agent is working' : `${n(agents, 'agent', 'agents')} working on ${n(tasks, 'task', 'tasks')}`);
  if (waiting > 0) parts.push(`${waiting} waiting on you`);
  if (cantWork > 0) parts.push(`${n(cantWork, 'agent', 'agents')} can’t work`);
  if (i.spendTodayUsd !== null) parts.push(`${formatUsd(i.spendTodayUsd)} spent today`);
  return `${parts.join(' · ')}.`;
}

/**
 * "Working now" (UX 13): the tasks in progress only -- one waiting on the
 * person is already listed under Needs you -- grouped by agent, the agent
 * with the newest task first, and at most `limit` tasks until "Show all".
 */
export interface WorkingGroup<R> {
  botId: string;
  runs: R[];
  /** The agent's tasks in progress, shown or not. */
  total: number;
}

export function groupWorking<R extends { run: { botId: string; status: RunStatus; startedAt: string } }>(
  summaries: readonly R[],
  limit: number,
): { groups: WorkingGroup<R>[]; total: number; hidden: number } {
  const live = summaries
    .filter((s) => inProgress(s.run.status))
    .sort((a, b) => Date.parse(b.run.startedAt) - Date.parse(a.run.startedAt));
  const byBot = new Map<string, R[]>();
  for (const s of live) {
    const list = byBot.get(s.run.botId);
    if (list) list.push(s);
    else byBot.set(s.run.botId, [s]);
  }
  const groups: WorkingGroup<R>[] = [];
  let left = limit;
  for (const [botId, runs] of byBot) {
    if (left <= 0) break;
    groups.push({ botId, runs: runs.slice(0, left), total: runs.length });
    left -= runs.length;
  }
  return { groups, total: live.length, hidden: Math.max(0, live.length - limit) };
}
