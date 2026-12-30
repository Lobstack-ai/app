import { describe, expect, it } from 'vitest';
import {
  approvalStats,
  bucketOf,
  buildPerformance,
  buildWorkspacePerformance,
  costStats,
  decisionStats,
  interruptionStats,
  median,
  notesFor,
  quantile,
  rate,
  weekBuckets,
  type JobDecision,
  type MetricApproval,
  type MetricRun,
  type MetricsInput,
} from './metrics.js';
import { dayRange } from './outcomes.js';

/** Noon, local, on a day: far from any week boundary's timezone edge. */
const at = (day: string, hour = 12): string => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, hour).toISOString();
};

let seq = 0;
const run = (p: Partial<MetricRun> & { day?: string }): MetricRun => {
  const ended = p.day ? at(p.day) : (p.endedAt ?? at('2026-10-21'));
  return {
    runId: p.runId ?? `run_${(seq += 1)}`,
    botId: p.botId ?? 'bot_a',
    status: p.status ?? 'done',
    startedAt: p.startedAt ?? new Date(Date.parse(ended) - 60_000).toISOString(),
    endedAt: p.endedAt === null ? null : ended,
    costUsd: p.costUsd ?? 0.01,
    tokensIn: p.tokensIn ?? 100,
    tokensOut: p.tokensOut ?? 20,
    steps: p.steps ?? 3,
    prompt: p.prompt ?? 'Do the thing',
    asks: p.asks ?? 0,
    questions: p.questions ?? 0,
    humanChecksSkipped: p.humanChecksSkipped ?? 0,
  };
};

const approval = (p: Partial<MetricApproval> & { day?: string }): MetricApproval => ({
  botId: p.botId ?? 'bot_a',
  state: p.state ?? 'granted',
  decidedBy: p.decidedBy ?? 'person',
  remembered: p.remembered ?? false,
  decidedAt: p.day ? at(p.day) : (p.decidedAt ?? at('2026-10-21')),
});

const EMPTY: MetricsInput = { runs: [], approvals: [], edits: [], decisions: [], budgetRefusals: [] };
const TODAY = '2026-10-21';

describe('median and p90', () => {
  it('interpolate between neighbours, the way a spreadsheet does', () => {
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    // p90 of 1..10: position 8.1 between 9 and 10.
    expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBeCloseTo(9.1, 10);
    // Two runs: p90 is most of the way to the dearer one, not the dearer one.
    expect(quantile([0.1, 0.2], 0.9)).toBeCloseTo(0.19, 10);
    expect(quantile([4, 4, 4], 0.9)).toBe(4);
    // Order does not matter, and non-numbers are not counted.
    expect(quantile([10, Number.NaN, 1, 5], 0.5)).toBe(5);
    expect(quantile([1, 2], 0)).toBe(1);
    expect(quantile([1, 2], 1)).toBe(2);
  });

  it('rates are null with nothing to divide by, never 0%', () => {
    expect(rate(0, 0)).toBeNull();
    expect(rate(1, 4)).toBe(0.25);
  });
});

describe('weekly buckets', () => {
  it('are seven local days each, oldest first, the last ending today', () => {
    const b = weekBuckets(TODAY, 3);
    expect(b).toEqual([
      { from: '2026-10-01', to: '2026-10-07' },
      { from: '2026-10-08', to: '2026-10-14' },
      { from: '2026-10-15', to: '2026-10-21' },
    ]);
  });

  it('put an instant in the week of its local day, and nothing outside them', () => {
    const b = weekBuckets(TODAY, 2);
    expect(bucketOf(at('2026-10-14'), b)).toBe(0);
    expect(bucketOf(at('2026-10-15'), b)).toBe(1);
    // The very first and last instants of the window.
    expect(bucketOf(dayRange('2026-10-08').from, b)).toBe(0);
    expect(bucketOf(new Date(Date.parse(dayRange('2026-10-21').to) - 1).toISOString(), b)).toBe(1);
    expect(bucketOf(at('2026-10-07'), b)).toBe(-1);
    expect(bucketOf(at('2026-10-22'), b)).toBe(-1);
  });
});

describe('cost per finished run', () => {
  it('counts only finished runs in the money and the time, and every ended run by how it ended', () => {
    const s = costStats([
      run({ costUsd: 0.1, steps: 2, tokensIn: 50, tokensOut: 50, startedAt: at(TODAY, 10), endedAt: at(TODAY, 11) }),
      run({ costUsd: 0.3, steps: 6, tokensIn: 250, tokensOut: 50 }),
      run({ status: 'failed', costUsd: 9 }),
      run({ status: 'cancelled', costUsd: 9 }),
      run({ status: 'blocked', costUsd: 9 }),
      run({ endedAt: null, costUsd: 9 }),
    ]);
    expect(s).toMatchObject({ done: 2, failed: 1, cancelled: 1, blocked: 1 });
    expect(s.medianUsd).toBeCloseTo(0.2, 10);
    expect(s.p90Usd).toBeCloseTo(0.28, 10);
    expect(s.medianSteps).toBe(4);
    expect(s.medianTokens).toBe(200);
    // One hour and one minute: the median is between.
    expect(s.medianMs).toBe((3_600_000 + 60_000) / 2);
    expect(s.totalUsd).toBeCloseTo(0.4, 10);
  });

  it('is null, not zero, with nothing finished', () => {
    const s = costStats([run({ status: 'failed' })]);
    expect(s.medianUsd).toBeNull();
    expect(s.p90Usd).toBeNull();
    expect(s.medianMs).toBeNull();
  });
});

describe('how asks were answered', () => {
  it('tells a yes, a standing rule, an edit and a no apart', () => {
    const s = approvalStats(
      [
        approval({}),
        approval({}),
        approval({ remembered: true }),
        approval({ decidedBy: 'policy' }),
        approval({ state: 'denied' }),
        approval({ state: 'denied', decidedBy: 'policy' }),
      ],
      [{ botId: 'bot_a', at: at(TODAY) }],
    );
    expect(s).toEqual({ approved: 2, alwaysAllowed: 2, edited: 1, denied: 1, autoDenied: 1, total: 6 });
  });

  it('counts plan and review outcomes by kind', () => {
    const d = (stage: JobDecision['stage'], action: JobDecision['action']): JobDecision => ({ id: 'x', jobId: 'j', botId: 'bot_a', stage, action, at: at(TODAY) });
    expect(
      decisionStats([d('plan', 'approve'), d('plan', 'approve'), d('plan', 'edit'), d('plan', 'cancel'), d('review', 'accept'), d('review', 'changes'), d('review', 'discard'), d('review', 'discard')]),
    ).toEqual({ plan: { approve: 2, edit: 1, cancel: 1 }, review: { accept: 1, changes: 1, discard: 2 } });
  });
});

describe('interruptions', () => {
  it('adds up asks, questions, waits and budget refusals per ended run', () => {
    const s = interruptionStats(
      [run({ asks: 2, questions: 1, humanChecksSkipped: 2 }), run({ asks: 1, status: 'blocked' }), run({ endedAt: null, asks: 5, humanChecksSkipped: 9 })],
      [{ botId: 'bot_a', at: at(TODAY) }],
    );
    expect(s).toEqual({ runs: 2, asks: 3, questions: 1, blocked: 1, budgetRefusals: 1, humanChecksSkipped: 2, asksPerRun: 1.5, questionsPerRun: 0.5 });
    expect(interruptionStats([], []).asksPerRun).toBeNull();
  });
});

describe('notes worth a look', () => {
  const base = { decisions: decisionStats([]), cost: costStats([]) };

  it('says a high share of denials this week in plain words', () => {
    const thisWeek = approvalStats([approval({}), approval({}), approval({}), approval({ state: 'denied' }), approval({ state: 'denied' })], []);
    expect(notesFor({ thisWeek, window: base })).toEqual([
      { kind: 'denied', text: 'Denied 40% of its changes this week — check its instructions.' },
    ]);
  });

  it('does not call one or two noes a pattern', () => {
    const thisWeek = approvalStats([approval({ state: 'denied' }), approval({})], []);
    expect(notesFor({ thisWeek, window: base })).toEqual([]);
    const low = approvalStats([...Array(9)].map(() => approval({})).concat([approval({ state: 'denied' })]), []);
    expect(notesFor({ thisWeek: low, window: base })).toEqual([]);
  });

  it('says a high share of discarded results', () => {
    const d = (action: JobDecision['action']): JobDecision => ({ id: 'x', jobId: 'j', botId: 'b', stage: 'review', action, at: at(TODAY) });
    const notes = notesFor({ thisWeek: approvalStats([], []), window: { ...base, decisions: decisionStats([d('discard'), d('accept'), d('discard')]) } });
    expect(notes).toEqual([{ kind: 'discarded', text: '2 of its last 3 results were discarded — check its instructions.' }]);
  });
});

describe('an agent’s performance', () => {
  it('counts only its own rows inside the window, week by week, with gaps for empty weeks', () => {
    const input: MetricsInput = {
      ...EMPTY,
      runs: [
        run({ day: '2026-10-20', costUsd: 0.5, prompt: 'Big one' }),
        run({ day: '2026-10-20', costUsd: 0.1 }),
        run({ day: '2026-10-06', costUsd: 0.2 }),
        run({ day: '2026-10-06', status: 'failed', costUsd: 0.05 }),
        run({ day: '2026-10-20', botId: 'bot_b', costUsd: 7 }),
        run({ day: '2026-08-01', costUsd: 99 }),
      ],
      approvals: [approval({ day: '2026-10-20' }), approval({ day: '2026-10-20', botId: 'bot_b', state: 'denied' })],
    };
    const p = buildPerformance(input, 'bot_a', TODAY, 3);
    expect(p.from).toBe('2026-10-01');
    expect(p.to).toBe(TODAY);
    expect(p.cost.done).toBe(3);
    expect(p.cost.failed).toBe(1);
    expect(p.weeks.map((w) => w.cost.done)).toEqual([1, 0, 2]);
    expect(p.weeks.map((w) => (w.cost.medianUsd === null ? null : Number(w.cost.medianUsd.toFixed(6))))).toEqual([0.2, null, 0.3]);
    expect(p.approvals.approved).toBe(1);
    expect(p.approvals.denied).toBe(0);
    // Dearest first, any outcome, nothing of another agent's or from before the window.
    expect(p.expensive.map((r) => r.costUsd)).toEqual([0.5, 0.2, 0.1, 0.05]);
    expect(p.expensive[0]!.prompt).toBe('Big one');
  });

  it('is all empty, with no invented zeros in the money, when nothing has happened', () => {
    const p = buildPerformance(EMPTY, 'bot_a', TODAY);
    expect(p.weeks).toHaveLength(8);
    expect(p.cost.medianUsd).toBeNull();
    expect(p.weeks.every((w) => w.cost.medianUsd === null)).toBe(true);
    expect(p.expensive).toEqual([]);
    expect(p.notes).toEqual([]);
  });

  it('reads this week’s denials for the note, not the whole window’s', () => {
    const old = [...Array(10)].map(() => approval({ day: '2026-10-01', state: 'denied' }));
    const now = [...Array(5)].map(() => approval({ day: '2026-10-20' }));
    const p = buildPerformance({ ...EMPTY, approvals: [...old, ...now] }, 'bot_a', TODAY);
    expect(p.notes.find((n) => n.kind === 'denied')).toBeUndefined();
  });
});

describe('the workspace’s performance', () => {
  it('adds every agent up, with a line for each that did anything, dearest first', () => {
    const input: MetricsInput = {
      ...EMPTY,
      runs: [run({ botId: 'bot_a', costUsd: 0.1 }), run({ botId: 'bot_b', costUsd: 0.4 }), run({ botId: 'bot_b', costUsd: 0.2 })],
      approvals: [approval({ botId: 'bot_b', state: 'denied' }), approval({ botId: 'bot_b' })],
    };
    const w = buildWorkspacePerformance(input, ['bot_a', 'bot_b', 'bot_idle'], TODAY);
    expect(w.botId).toBeNull();
    expect(w.cost.done).toBe(3);
    expect(w.agents.map((a) => a.botId)).toEqual(['bot_b', 'bot_a']);
    expect(w.agents[0]!.deniedRate).toBe(0.5);
    expect(w.agents[1]!.deniedRate).toBeNull();
  });
});
