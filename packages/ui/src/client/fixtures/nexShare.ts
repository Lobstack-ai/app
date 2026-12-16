import { encodeNexRow, type NexJobType, type NexOutcome, type NexShareView, type NexSharedRow } from '@harness/core';

/*
 * Help make Lobstack cheaper (Settings › Memory), for the demo and the
 * screenshots. Off, as every install starts. `?nexShare=on` starts it on,
 * with a week of rows already shared and two waiting.
 */

const INSTALL = '6f1d2c9a4b7e40a1b3c5d7e9f0a2b4c6';

function row(i: number, daysAgo: number, jobType: NexJobType, models: string[], outcome: NexOutcome, micro: number, ms: number, steps: number): NexSharedRow {
  const day = new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  return {
    row: encodeNexRow({
      v: 1,
      rowId: `${i.toString(16).padStart(2, '0')}${'a3f19c0d2e4b6a8c1d3e5f7a9b0c2d'}`,
      installId: INSTALL,
      day,
      jobType,
      models,
      tokensIn: 1800 + i * 731,
      tokensOut: 420 + i * 97,
      tokensCached: 900 + i * 211,
      costMicroUsd: micro,
      outcome,
      durationMs: ms,
      steps,
    }),
    sentAt: new Date(Date.now() - daysAgo * 86_400_000 + 3_600_000).toISOString(),
  };
}

const SHARED: NexSharedRow[] = [
  row(1, 6, 'spreadsheet', ['claude-sonnet-5'], 'approved', 41_800, 74_000, 9),
  row(2, 5, 'email_draft', ['gpt-5.1-mini'], 'no_approval_needed', 2_300, 12_000, 3),
  row(3, 4, 'research', ['gpt-5.1-mini', 'claude-sonnet-5'], 'no_approval_needed', 18_200, 96_000, 14),
  row(4, 3, 'code_change', ['claude-sonnet-5'], 'undone', 63_500, 182_000, 21),
  row(5, 2, 'writing', ['claude-haiku-4-5'], 'approved', 4_100, 21_000, 4),
  row(6, 1, 'planning', ['gpt-5.1-mini'], 'turned_down', 3_700, 18_000, 5),
];

export interface NexShareFixture {
  on: boolean;
  waiting: number;
  shared: NexSharedRow[];
}

export function nexShareFixture(): NexShareFixture {
  const on = new URLSearchParams(globalThis.location?.search ?? '').get('nexShare') === 'on';
  return on ? { on: true, waiting: 2, shared: [...SHARED] } : { on: false, waiting: 0, shared: [] };
}

export function nexShareView(f: NexShareFixture, signedIn: boolean): NexShareView {
  const lastSentAt = f.shared.length ? f.shared[f.shared.length - 1]!.sentAt : null;
  return {
    on: f.on,
    signedIn,
    waiting: f.on ? f.waiting : 0,
    shared: [...f.shared].reverse(),
    lastSentAt,
    nextSendAt: f.on && f.waiting ? new Date(Date.now() + 9 * 3_600_000).toISOString() : null,
  };
}
