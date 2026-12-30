import { describe, expect, it } from 'vitest';
import type { Approval, Run, Step, ToolCall } from './domain.js';
import { buildRunTimeline, costLabelOf } from './timeline.js';

const T0 = Date.parse('2026-09-30T10:00:00.000Z');
const at = (ms: number): string => new Date(T0 + ms).toISOString();

const RUN: Run = {
  id: 'run_1',
  messageId: 'msg_1',
  threadId: 'th_1',
  botId: 'bot_1',
  status: 'failed',
  prompt: 'Chase the overdue invoices',
  error: 'stripe: 401 restricted key',
  tokensIn: 3000,
  tokensOut: 400,
  tokensCached: 1000,
  costUsd: 0.0231,
  startedAt: at(0),
  endedAt: at(20_000),
  routineId: null,
  initiator: 'person',
  client: 'Acme',
};

function step(p: Partial<Step> & Pick<Step, 'id' | 'ordinal' | 'kind' | 'createdAt'>): Step {
  return {
    runId: RUN.id,
    summary: '',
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
    latencyMs: 0,
    ...p,
  };
}

// A model call (metered), a read that ran, a model call (estimated), a write
// that asked and was approved by Dan after 6s, a handoff, and a tool that failed.
const STEPS: Step[] = [
  step({ id: 's1', ordinal: 0, kind: 'think', model: 'claude-sonnet-5', tokensIn: 1000, tokensOut: 100, costUsd: 0.0121, costBasis: 'metered', latencyMs: 2000, createdAt: at(2000) }),
  step({ id: 's2', ordinal: 1, kind: 'tool', summary: 'stripe/list_invoices', latencyMs: 800, createdAt: at(2100) }),
  step({ id: 's3', ordinal: 2, kind: 'think', model: 'gpt-5.6-luna', tokensIn: 2000, tokensOut: 300, tokensCached: 1000, costUsd: 0.011, costBasis: 'estimated', latencyMs: 1500, createdAt: at(4500) }),
  step({ id: 's4', ordinal: 3, kind: 'tool', summary: 'harness/add_rows', latencyMs: 7000, createdAt: at(4600) }),
  step({ id: 's5', ordinal: 4, kind: 'tool', summary: 'harness/handoff_to_bot', latencyMs: 50, createdAt: at(12_000) }),
  step({ id: 's6', ordinal: 5, kind: 'tool', summary: 'stripe/send_reminder — failed', latencyMs: 300, createdAt: at(13_000) }),
];

const tc = (id: string, stepId: string, server: string, tool: string, ok: boolean | null, args: unknown, result: unknown): ToolCall => ({
  id,
  stepId,
  runId: RUN.id,
  server,
  tool,
  argsJson: JSON.stringify(args),
  resultJson: result === null ? null : JSON.stringify(result),
  isReadOnly: false,
  ok,
  injection: null,
  createdAt: at(0),
});

const CALLS: ToolCall[] = [
  tc('c2', 's2', 'stripe', 'list_invoices', true, {}, { invoices: [] }),
  tc('c4', 's4', 'harness', 'add_rows', true, { table: 'Leads' }, { ok: true }),
  tc('c5', 's5', 'harness', 'handoff_to_bot', true, { bot: 'Ledger', task: 'reconcile' }, { ok: true }),
  tc('c6', 's6', 'stripe', 'send_reminder', false, {}, { error: 'stripe: 401 restricted key' }),
];

const APPROVAL: Approval = {
  id: 'apr_1',
  runId: RUN.id,
  threadId: 'th_1',
  botId: 'bot_1',
  requestId: 'rq',
  kind: 'custom_tool',
  intention: 'Add 2 rows to Leads',
  target: 'Leads',
  detail: '',
  detailJson: null,
  state: 'granted',
  initiator: 'person',
  decidedBy: 'person',
  decidedByName: 'Dan',
  rememberRule: null,
  decidedAt: at(10_700),
  createdAt: at(4700),
};

const build = (over: Partial<Parameters<typeof buildRunTimeline>[0]> = {}) =>
  buildRunTimeline({
    run: RUN,
    steps: STEPS,
    toolCalls: CALLS,
    approvals: [APPROVAL],
    botName: (id) => (id === 'bot_1' ? 'Collections' : id),
    now: T0 + 60_000,
    ...over,
  });

describe('the run timeline', () => {
  it('puts every step in the order it happened, approvals inside the call they gate', () => {
    const t = build();
    // The last entry is the run's own failure: no step recorded it, so the
    // timeline does, at the moment the run ended.
    expect(t.entries.map((e) => e.kind)).toEqual(['model', 'tool', 'model', 'tool', 'approval', 'handoff', 'tool', 'error']);
    expect(t.entries[7]).toMatchObject({ startMs: 20_000, error: RUN.error });
    // A model call is written when it ends; it began latencyMs earlier.
    expect(t.entries[0]).toMatchObject({ startMs: 0, durationMs: 2000 });
    expect(t.entries[2]).toMatchObject({ startMs: 3000, durationMs: 1500 });
  });

  it('labels each cost by how it is known', () => {
    const t = build();
    const models = t.entries.filter((e) => e.kind === 'model');
    expect(models.map((e) => e.costLabel)).toEqual(['metered', 'estimated']);
    expect(models[1]).toMatchObject({ model: 'gpt-5.6-luna', tokensIn: 2000, tokensOut: 300, tokensCached: 1000 });
    // Anything not metered makes the run estimated.
    expect(t.costLabel).toBe('estimated');
    expect(build({ steps: STEPS.map((s) => (s.model ? { ...s, costBasis: 'metered' } : s)) }).costLabel).toBe('metered');
    // A step from before the basis was recorded is never called metered.
    expect(build({ steps: STEPS.map((s) => ({ ...s, costBasis: null })) }).costLabel).toBe('estimated');
  });

  it('a run on a model on this computer is labelled local, and one local call among priced ones is not', () => {
    const local = build({ steps: STEPS.map((s) => (s.model ? { ...s, costBasis: 'local', costUsd: 0 } : s)) });
    expect(local.entries.filter((e) => e.kind === 'model').map((e) => e.costLabel)).toEqual(['local', 'local']);
    expect(local.costLabel).toBe('local');
    expect(costLabelOf('local')).toBe('local');
    let first = true;
    const mixed = build({ steps: STEPS.map((s) => (s.model && first ? ((first = false), { ...s, costBasis: 'local' as const }) : s)) });
    expect(mixed.costLabel).toBe('estimated');
  });

  it('keeps a running total that ends at the run total Spend adds up', () => {
    const t = build();
    expect(t.entries.map((e) => Number(e.runningUsd.toFixed(4)))).toEqual([
      0.0121, 0.0121, 0.0231, 0.0231, 0.0231, 0.0231, 0.0231, 0.0231,
    ]);
    expect(t.totalUsd).toBe(RUN.costUsd);
    expect(t.entries.at(-1)!.runningUsd).toBeCloseTo(t.totalUsd, 10);
  });

  it('says who approved and how long the run waited', () => {
    const a = build().entries.find((e) => e.kind === 'approval')!;
    expect(a).toMatchObject({ decision: 'granted', decidedBy: 'Dan', durationMs: 6000, title: 'Approved: Add 2 rows to Leads' });
    const byPhone = build({
      approvals: [{ ...APPROVAL, decidedVia: 'phone', decidedViaLabel: 'iPhone · Safari' }],
    }).entries.find((e) => e.kind === 'approval')!;
    expect(byPhone.decidedBy).toBe('Dan, from iPhone · Safari');
    const byTelegram = build({
      approvals: [{ ...APPROVAL, decidedVia: 'telegram', decidedViaLabel: 'Telegram' }],
    }).entries.find((e) => e.kind === 'approval')!;
    expect(byTelegram.decidedBy).toBe('Dan, from Telegram');
    const byPolicy = build({
      approvals: [{ ...APPROVAL, state: 'denied', decidedBy: 'policy', decidedByName: null }],
    }).entries.find((e) => e.kind === 'approval')!;
    // Denied is an answer, not a failure: the run carries on.
    expect(byPolicy).toMatchObject({ decision: 'denied', failed: false, decidedBy: "the agent's approval setting" });
  });

  it('counts a still-open approval as waiting until now', () => {
    const live = { ...RUN, status: 'awaiting_approval' as const, endedAt: null, error: null };
    const a = build({ run: live, approvals: [{ ...APPROVAL, state: 'pending', decidedAt: null, decidedBy: null }] })
      .entries.find((e) => e.kind === 'approval')!;
    expect(a).toMatchObject({ decision: 'pending', decidedBy: null, durationMs: 60_000 - 4700 });
  });

  it('names the bot a handoff went to', () => {
    const h = build().entries.find((e) => e.kind === 'handoff')!;
    expect(h).toMatchObject({ toBot: 'Ledger', title: 'Handed off to Ledger' });
  });

  it('marks where it failed, with the error', () => {
    const t = build();
    expect(t.failedAt).toBe(6);
    expect(t.entries[6]).toMatchObject({ failed: true, ok: false, error: 'stripe: 401 restricted key' });
    expect(t.client).toBe('Acme');
    expect(t.botName).toBe('Collections');
  });

  it('still says where a run failed when no step recorded it', () => {
    const t = build({ steps: STEPS.slice(0, 1), toolCalls: [], approvals: [] });
    expect(t.entries.at(-1)).toMatchObject({ kind: 'error', failed: true, error: RUN.error, startMs: 20_000 });
    expect(t.failedAt).toBe(1);
  });
});
