/**
 * `?pay=flyio`: a clean payment waiting on a yes, for the phone's Approval
 * screenshot (the website's "Coming to iPhone" pictures) -- the updated phone
 * design's own example (2026-12-15).
 *
 * Ledger wants to pay this month's Fly.io hosting invoice, $240.00 from the
 * company card ending 4021. The page shows the same total, so there is no
 * amber warning, and Ledger's month is otherwise empty against a $500 limit,
 * so the card's limit row reads "$240 of $500 after this" (fixtures.ts sets
 * the budget and the month under the same flag).
 *
 * Behind a flag so every other fixture, test and screenshot stays as it was.
 */
import { checkoutDetailText } from '@harness/core';
import type { Into } from './departments.js';

export const FLY_APPROVAL = 'apr_fly_invoice';
export const FLY_THREAD = 'th_fly_invoice';
const FLY_RUN = 'run_fly_invoice';
const MIN = 60_000;

/** True when the URL asks for the Fly.io invoice. */
export function flyInvoiceRequested(search = globalThis.location?.search ?? ''): boolean {
  return new URLSearchParams(search).get('pay') === 'flyio';
}

export function seedFlyInvoice(into: Into): void {
  const { iso } = into;
  const botId = 'bot_ledger';
  const channelId = into.channels.find((c) => c.kind === 'dm' && c.memberBotIds.includes(botId))?.id;
  if (!channelId) return;
  const asked = 3 * MIN;
  const prompt = 'Pay the October hosting invoice to Fly.io from the company card.';
  into.threads.push({ id: FLY_THREAD, channelId, title: 'Fly.io hosting invoice', runtimeSessionId: 'sess_fly_invoice', botId, status: 'open', createdAt: iso(asked), lastActiveAt: iso(2 * MIN), skillHintDismissedAt: null });
  const base = { threadId: FLY_THREAD, handoffFromBotId: null, askedBotId: null, refusal: null, parentId: null, triggerDepth: 0 };
  into.messages.push(
    { ...base, id: 'msg_fly_1', authorKind: 'human', authorId: 'user', bodyMd: prompt, createdAt: iso(asked) },
    { ...base, id: 'msg_fly_2', authorKind: 'bot', authorId: botId, bodyMd: 'The October invoice is $240.00, due December 5, the same as last month. It’s ready to pay with the company card once you say yes.', createdAt: iso(2 * MIN + 10_000) },
  );
  const template = into.runs.find((r) => r.status === 'done') ?? into.runs[0]!;
  into.runs.push({
    ...template,
    id: FLY_RUN,
    messageId: 'msg_fly_2',
    threadId: FLY_THREAD,
    botId,
    status: 'awaiting_approval',
    prompt,
    error: null,
    tokensIn: 4_800,
    tokensOut: 260,
    tokensCached: 0,
    costUsd: 0.012,
    startedAt: iso(asked - 1_000),
    endedAt: null,
    routineId: null,
    initiator: 'person',
    client: null,
    route: null,
  });
  into.approvals.push({
    id: FLY_APPROVAL,
    runId: FLY_RUN,
    threadId: FLY_THREAD,
    botId,
    requestId: 'rq_fly_invoice',
    kind: 'payment',
    intention: 'Pay the October hosting invoice to Fly.io',
    target: 'checkout:card:crd_fx_company',
    detail: checkoutDetailText({ merchant: 'Fly.io, Inc.', page: 'https://fly.io/dashboard/northwind/billing', platform: null, statedAmount: '$240.00', pageAmount: '$240.00', method: 'Company card ending 4021', needsCvc: false }),
    detailJson: JSON.stringify({ kind: 'payment', server: null, readOnly: false, canRememberForSession: false, movesMoney: true }),
    state: 'pending',
    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: iso(2 * MIN),
  });
}
