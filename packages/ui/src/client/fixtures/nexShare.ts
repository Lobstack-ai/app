import { encodeNexRow, isoWeek, type NexJobType, type NexOutcome, type NexShareView, type NexSharedRow } from '@harness/core';

/*
 * Help make Lobstack cheaper (Settings › Memory), for the demo and the
 * screenshots. Off, as every install starts. `?nexShare=on` starts it on,
 * with two weeks of totals already shared and five runs counted this week.
 */

function row(i: number, weeksAgo: number, jobType: NexJobType, model: string, outcome: NexOutcome, runs: number, cost: [number, number], tokens: [number, number], secs: [number, number]): NexSharedRow {
  const at = Date.now() - weeksAgo * 7 * 86_400_000;
  return {
    row: encodeNexRow({
      v: 2,
      rowId: `${i.toString(16).padStart(2, '0')}a3f19c0d2e4b6a8c1d3e5f7a9b0c2d`,
      week: isoWeek(at),
      jobType,
      model,
      outcome,
      runs,
      costP50: cost[0],
      costP90: cost[1],
      tokensP50: tokens[0],
      tokensP90: tokens[1],
      secondsP50: secs[0],
      secondsP90: secs[1],
    }),
    sentAt: new Date(at + 6 * 86_400_000).toISOString(),
  };
}

const SHARED: NexSharedRow[] = [
  row(1, 2, 'spreadsheet', 'claude-sonnet-5', 'approved', 5, [50_000, 100_000], [5_000, 20_000], [50, 200]),
  row(2, 2, 'email_draft', 'gpt-5.1-mini', 'no_approval_needed', 10, [2_000, 5_000], [2_000, 5_000], [10, 20]),
  row(3, 2, 'research', 'other', 'no_approval_needed', 2, [20_000, 50_000], [10_000, 20_000], [100, 200]),
  row(4, 1, 'code_change', 'claude-sonnet-5', 'undone', 1, [50_000, 50_000], [5_000, 5_000], [200, 200]),
  row(5, 1, 'writing', 'claude-haiku-4-5', 'approved', 5, [5_000, 10_000], [5_000, 10_000], [20, 50]),
  row(6, 1, 'planning', 'gpt-5.1-mini', 'turned_down', 2, [5_000, 5_000], [5_000, 5_000], [20, 20]),
];

export interface NexShareFixture {
  on: boolean;
  waiting: number;
  shared: NexSharedRow[];
}

export function nexShareFixture(): NexShareFixture {
  const on = new URLSearchParams(globalThis.location?.search ?? '').get('nexShare') === 'on';
  return on ? { on: true, waiting: 5, shared: [...SHARED] } : { on: false, waiting: 0, shared: [] };
}

export function nexShareView(f: NexShareFixture, signedIn: boolean): NexShareView {
  const lastSentAt = f.shared.length ? f.shared[f.shared.length - 1]!.sentAt : null;
  return {
    on: f.on,
    signedIn,
    waiting: f.on ? f.waiting : 0,
    shared: [...f.shared].reverse(),
    lastSentAt,
    nextSendAt: f.on && f.waiting ? new Date(Date.now() + 4 * 86_400_000).toISOString() : null,
  };
}
