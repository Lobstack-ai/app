/**
 * A finished run with a receipt (the approved approvals and receipts design,
 * 2026-12-15): Ledger made a monthly budget, checked it, and asked before
 * posting it to the team, which the person approved. Three steps, one
 * approval, two cents through Lobstack, fourteen seconds.
 *
 * The thread is two days old, so Ledger still opens on its board pack (the
 * preview pass and the /download captures rely on that).
 */
import { checkoutDetailText } from '@harness/core';
import type { Into } from './departments.js';

const DAY = 24 * 60 * 60_000;

export const RECEIPT_THREAD = 'th_receipt_budget';
export const RECEIPT_RUN = 'run_receipt_budget';
export const PAID_RUN = 'run_receipt_aws';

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

/**
 * A run that paid (the approved spend-limit design, 2026-12-15): Ledger paid
 * the AWS invoice, $412.00 with the card ending 4242, and the person said
 * yes. Its receipt shows "Paid" apart from "Agent cost".
 */
export function seedPaidReceipt(into: Into): void {
  const { iso } = into;
  const botId = 'bot_ledger';
  const channelId = into.channels.find((c) => c.kind === 'dm' && c.memberBotIds.includes(botId))?.id;
  if (!channelId) return;
  const threadId = 'th_receipt_aws';
  const asked = 90_000;
  const end = asked - 40_000;
  into.threads.push({ id: threadId, channelId, title: 'Pay the AWS invoice', runtimeSessionId: 'sess_receipt_aws', botId, status: 'open', createdAt: iso(asked), lastActiveAt: iso(end), skillHintDismissedAt: null });
  const base = { threadId, handoffFromBotId: null, askedBotId: null, refusal: null, parentId: null, triggerDepth: 0 };
  into.messages.push(
    { ...base, id: 'msg_aws_1', authorKind: 'human', authorId: 'user', bodyMd: 'Pay this month’s AWS invoice from the company card.', createdAt: iso(asked) },
    { ...base, id: 'msg_aws_2', authorKind: 'bot', authorId: botId, bodyMd: 'Paid: $412.00 to AWS with the card ending 4242. The invoice is attached to the receipt.', createdAt: iso(end) },
  );
  const template = into.runs.find((r) => r.status === 'done') ?? into.runs[0]!;
  into.runs.push({
    ...template,
    id: PAID_RUN,
    messageId: 'msg_aws_2',
    threadId,
    botId,
    status: 'done',
    prompt: 'Pay this month’s AWS invoice from the company card.',
    error: null,
    tokensIn: 5_100,
    tokensOut: 300,
    tokensCached: 12_000,
    costUsd: 0.0187,
    startedAt: iso(asked - 1_000),
    endedAt: iso(end),
    routineId: null,
    initiator: 'person',
    client: null,
    route: null,
  });
  const blank = { runId: PAID_RUN, model: null, tokensIn: 0, tokensOut: 0, tokensCached: 0, costUsd: 0, costBasis: null, savingsUsd: null, baselineModel: null, baselineReason: null, baselineCostUsd: null, reasoning: null };
  into.steps.push({ ...blank, id: 'stp_aws_0', ordinal: 0, kind: 'think', summary: 'Thinking', model: 'auto', tokensIn: 5_100, tokensOut: 300, tokensCached: 12_000, costUsd: 0.0187, costBasis: 'metered', latencyMs: 1_900, createdAt: iso(asked - 3_000) });
  const calls = [
    { id: 1, server: 'browser', tool: 'browser_read', readOnly: true, at: 6_000 },
    { id: 2, server: 'lobstack', tool: 'fill_card', readOnly: false, at: 12_000 },
  ];
  for (const c of calls) {
    const stepId = `stp_aws_${c.id}`;
    into.steps.push({ ...blank, id: stepId, ordinal: c.id, kind: 'tool', summary: `${c.server}/${c.tool}`, latencyMs: 800, createdAt: iso(asked - c.at) });
    into.toolCalls.push({ id: `tc_aws_${c.id}`, stepId, runId: PAID_RUN, server: c.server, tool: c.tool, argsJson: '{}', resultJson: '{"ok":true}', isReadOnly: c.readOnly, ok: true, injection: null, createdAt: iso(asked - c.at) });
  }
  into.approvals.push({
    id: 'apr_receipt_aws',
    runId: PAID_RUN,
    threadId,
    botId,
    requestId: 'rq_receipt_aws',
    kind: 'payment',
    intention: 'Pay the AWS invoice: $412.00 from the company card',
    target: 'checkout:card:crd_fx_work',
    detail: checkoutDetailText({ merchant: 'console.aws.amazon.com', page: 'https://console.aws.amazon.com/billing/home#/paymentpreferences', platform: null, statedAmount: '$412.00', pageAmount: '$412.00', method: 'Visa ending 4242', needsCvc: false }),
    detailJson: JSON.stringify({ kind: 'payment', server: null, readOnly: false, canRememberForSession: false, movesMoney: true }),
    state: 'granted',
    initiator: 'person',
    decidedBy: 'person',
    decidedByName: null,
    rememberRule: null,
    decidedAt: iso(asked - 12_000 - 2_000),
    createdAt: iso(asked - 12_000 - 100),
  });
}
