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

export function fixtureAgentPerformance(
  rows: Parameters<typeof input>[0],
  botId: string,
  now: number,
): AgentPerformance {
  return buildPerformance(input(rows), botId, localDay(new Date(now)));
}

export function fixtureWorkspacePerformance(
  rows: Parameters<typeof input>[0],
  botIds: readonly string[],
  now: number,
): WorkspacePerformance {
  return buildWorkspacePerformance(input(rows), botIds, localDay(new Date(now)));
}
