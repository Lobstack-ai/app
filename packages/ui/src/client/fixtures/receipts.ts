/**
 * A finished run with a receipt (the approved approvals and receipts design,
 * 2026-12-15): Ledger made a monthly budget, checked it, and asked before
 * posting it to the team, which the person approved. Three steps, one
 * approval, two cents through Lobstack, fourteen seconds.
 *
 * The thread is two days old, so Ledger still opens on its board pack (the
 * preview pass and the /download captures rely on that).
 */
import type { Into } from './departments.js';

const DAY = 24 * 60 * 60_000;

export const RECEIPT_THREAD = 'th_receipt_budget';
export const RECEIPT_RUN = 'run_receipt_budget';

export function seedReceipts(into: Into): void {
  const { iso } = into;
  const botId = 'bot_ledger';
  const channelId = into.channels.find((c) => c.kind === 'dm' && c.memberBotIds.includes(botId))?.id;
  if (!channelId) return;
  const asked = 2 * DAY;
  const start = asked - 1_000;
  const end = start - 14_000;
  into.threads.push({
    id: RECEIPT_THREAD,
    channelId,
    title: 'Monthly budget',
    runtimeSessionId: 'sess_receipt_budget',
    botId,
    status: 'open',
    createdAt: iso(asked),
    lastActiveAt: iso(end),
    skillHintDismissedAt: null,
  });
  const base = { threadId: RECEIPT_THREAD, handoffFromBotId: null, askedBotId: null, refusal: null, parentId: null, triggerDepth: 0 };
  into.messages.push(
    {
      ...base,
      id: 'msg_receipt_1',
      authorKind: 'human',
      authorId: 'user',
      bodyMd: 'Make me a simple monthly budget I can fill in. Rent, food, transport, savings — and a total at the bottom.',
      createdAt: iso(asked),
    },
    {
      ...base,
      id: 'msg_receipt_2',
      authorKind: 'bot',
      authorId: botId,
      bodyMd:
        'Here’s a budget you can fill in. Each month has its own column, and the totals update as you type.\n\nI left savings as a fixed line so it comes out first. Want me to add a column for what you actually spent?',
      createdAt: iso(end),
    },
  );
  const template = into.runs.find((r) => r.status === 'done') ?? into.runs[0]!;
  into.runs.push({
    ...template,
    id: RECEIPT_RUN,
    messageId: 'msg_receipt_2',
    threadId: RECEIPT_THREAD,
    botId,
    status: 'done',
    prompt: 'Make me a simple monthly budget I can fill in. Rent, food, transport, savings — and a total at the bottom.',
    error: null,
    tokensIn: 6_400,
    tokensOut: 480,
    tokensCached: 18_000,
    costUsd: 0.0213,
    startedAt: iso(start),
    endedAt: iso(end),
    routineId: null,
    initiator: 'person',
    client: null,
    route: null,
  });
  const blank = {
    runId: RECEIPT_RUN,
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    costBasis: null,
    savingsUsd: null,
    baselineModel: null,
    baselineReason: null,
    baselineCostUsd: null,
    reasoning: null,
  };
  into.steps.push({
    ...blank,
    id: 'stp_receipt_0',
    ordinal: 0,
    kind: 'think',
    summary: 'Thinking',
    model: 'auto',
    tokensIn: 6_400,
    tokensOut: 480,
    tokensCached: 18_000,
    costUsd: 0.0213,
    costBasis: 'metered',
    latencyMs: 2_100,
    createdAt: iso(start - 2_100),
  });
  const calls: Array<{ tool: string; args: unknown; result: unknown; readOnly: boolean; at: number; ms: number }> = [
    { tool: 'create_table', args: { name: 'Monthly budget', columns: ['Line', 'Jan', 'Feb', 'Mar'] }, result: { rows: 6 }, readOnly: false, at: 3_000, ms: 900 },
    { tool: 'query_table', args: { table: 'Monthly budget', check: 'totals' }, result: { ok: true }, readOnly: true, at: 6_000, ms: 400 },
    { tool: 'post_to_channel', args: { channel: 'Finance', document: 'Monthly budget' }, result: { posted: true }, readOnly: false, at: 9_000, ms: 600 },
  ];
  calls.forEach((c, i) => {
    const stepId = `stp_receipt_${i + 1}`;
    into.steps.push({ ...blank, id: stepId, ordinal: i + 1, kind: 'tool', summary: `lobstack/${c.tool}`, latencyMs: c.ms, createdAt: iso(start - c.at) });
    into.toolCalls.push({
      id: `tc_receipt_${i + 1}`,
      stepId,
      runId: RECEIPT_RUN,
      server: 'lobstack',
      tool: c.tool,
      argsJson: JSON.stringify(c.args),
      resultJson: JSON.stringify(c.result),
      isReadOnly: c.readOnly,
      ok: true,
      injection: null,
      createdAt: iso(start - c.at),
    });
  });
  into.approvals.push({
    id: 'apr_receipt_post',
    runId: RECEIPT_RUN,
    threadId: RECEIPT_THREAD,
    botId,
    requestId: 'rq_receipt_post',
    kind: 'mcp',
    intention: 'Post “Monthly budget” to the Finance team',
    target: 'lobstack/post_to_channel',
    detail: JSON.stringify({ channel: 'Finance', document: 'Monthly budget' }, null, 2),
    detailJson: JSON.stringify({ kind: 'mcp', server: 'lobstack', target: 'lobstack/post_to_channel', readOnly: false }),
    state: 'granted',
    initiator: 'person',
    decidedBy: 'person',
    decidedByName: null,
    rememberRule: null,
    decidedAt: iso(start - 9_000 - 2_000),
    createdAt: iso(start - 9_000 - 100),
  });
}
