import {
  buildPerformance,
  buildWorkspacePerformance,
  isAskHuman,
  localDay,
  type AgentPerformance,
  type Approval,
  type MetricsInput,
  type Run,
  type Step,
  type ToolCall,
  type WorkspacePerformance,
} from '@harness/core';

/** browser/src/challenge.ts: what a skipped human check leaves in a tool result. */
const HUMAN_CHECK_SKIPPED = 'requires a human check; skipped';

/*
 * Performance for the fixture window, worked out from the fixture's own runs,
 * steps, tool calls and approvals with the same functions the daemon uses --
 * so a screenshot shows what those rows would really add up to, not numbers
 * made up for the picture.
 */
function input(rows: { runs: readonly Run[]; steps: readonly Step[]; toolCalls: readonly ToolCall[]; approvals: readonly Approval[] }): MetricsInput {
  return {
    runs: rows.runs
      .filter((r) => !r.dryRun)
      .map((r) => ({
        runId: r.id,
        botId: r.botId,
        status: r.status,
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        costUsd: r.costUsd,
        tokensIn: r.tokensIn,
        tokensOut: r.tokensOut,
        steps: rows.steps.filter((s) => s.runId === r.id).length,
        prompt: r.prompt.split('\n')[0] ?? '',
        asks: rows.approvals.filter((a) => a.runId === r.id && a.decidedBy === 'person' && (a.state === 'granted' || a.state === 'denied')).length,
        questions: rows.toolCalls.filter((c) => c.runId === r.id && isAskHuman(c.tool)).length,
        humanChecksSkipped: rows.toolCalls.filter((c) => c.runId === r.id && (c.resultJson ?? '').includes(HUMAN_CHECK_SKIPPED)).length,
      })),
    approvals: rows.approvals
      .filter((a) => (a.state === 'granted' || a.state === 'denied') && a.decidedAt)
      .map((a) => ({
        botId: a.botId,
        state: a.state as 'granted' | 'denied',
        decidedBy: a.decidedBy === 'person' ? 'person' : 'policy',
        remembered: Boolean(a.rememberRule),
        decidedAt: a.decidedAt!,
      })),
    edits: [],
    decisions: [],
    budgetRefusals: [],
  };
}

/**
 * `?history=weeks`: six more weeks of made-up, deterministic runs and answers
 * on top of the fixture's own, so the Performance charts have a shape to
 * draw (UI polish, 2026-12-08). Off by default: every other fixture view and
 * test sees only the real fixture rows.
 */
export function historyRequested(search = globalThis.location?.search ?? ''): boolean {
  return new URLSearchParams(search).get('history') === 'weeks';
}

const DAY = 86_400_000;
const PROMPTS = [
  'Draft the weekly investor update from the metrics sheet',
  'Reconcile last week’s Stripe payouts against the ledger',
  'Triage the support inbox and file anything that is a bug',
  'Summarise the open pull requests on api-gateway',
  'Write three short posts that say what we do',
  'Build the board deck from the Q3 numbers',
];

export function demoHistory(botIds: readonly string[], now: number): Pick<MetricsInput, 'runs' | 'approvals'> {
  const runs: MetricsInput['runs'][number][] = [];
  const approvals: MetricsInput['approvals'][number][] = [];
  if (botIds.length === 0) return { runs, approvals };
  for (let day = 1; day <= 44; day += 1) {
    const n = (day * 7) % 5; // 0..4 runs that day
    for (let k = 0; k < n; k += 1) {
      const seed = day * 31 + k * 17;
      const botId = botIds[seed % Math.min(4, botIds.length)]!;
      const ended = now - day * DAY + k * 3_600_000;
      const ms = 40_000 + (seed % 9) * 21_000;
      const status = seed % 11 === 0 ? 'failed' : seed % 17 === 0 ? 'cancelled' : 'done';
      const weekBias = 1 + (6 - Math.floor(day / 7)) * 0.08;
      runs.push({
        runId: `run_hist_${day}_${k}`,
        botId,
        status,
        startedAt: new Date(ended - ms).toISOString(),
        endedAt: new Date(ended).toISOString(),
        costUsd: Math.round((0.04 + ((seed * 13) % 40) / 100) * weekBias * 1000) / 1000,
        tokensIn: 20_000 + (seed % 7) * 9_000,
        tokensOut: 2_000 + (seed % 5) * 800,
        steps: 4 + (seed % 12),
        prompt: PROMPTS[seed % PROMPTS.length]!,
        asks: seed % 3,
        questions: 0,
        humanChecksSkipped: 0,
      });
      if (seed % 3 !== 0) {
        approvals.push({
          botId,
          state: seed % 7 === 0 ? 'denied' : 'granted',
          decidedBy: 'person',
          remembered: seed % 5 === 0,
          decidedAt: new Date(ended - ms / 2).toISOString(),
        });
      }
    }
  }
  return { runs, approvals };
}

export function fixtureAgentPerformance(
  rows: Parameters<typeof input>[0],
  botId: string,
  now: number,
): AgentPerformance {
  return buildPerformance(withHistory(input(rows), [botId], now), botId, localDay(new Date(now)));
}

export function fixtureWorkspacePerformance(
  rows: Parameters<typeof input>[0],
  botIds: readonly string[],
  now: number,
): WorkspacePerformance {
  return buildWorkspacePerformance(withHistory(input(rows), botIds, now), botIds, localDay(new Date(now)));
}

function withHistory(base: MetricsInput, botIds: readonly string[], now: number): MetricsInput {
  if (!historyRequested()) return base;
  const extra = demoHistory(botIds, now);
  return { ...base, runs: [...base.runs, ...extra.runs], approvals: [...base.approvals, ...extra.approvals] };
}
