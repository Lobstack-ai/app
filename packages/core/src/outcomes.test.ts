import { describe, expect, it } from 'vitest';
import {
  ABANDON_AFTER_MS,
  addDays,
  buildScorecard,
  classifyOutcome,
  dayRange,
  isAskHuman,
  localDay,
  type BotScoreDay,
  type OutcomeRun,
} from './outcomes.js';

const ENDED = '2026-10-10T12:00:00.000Z';
const SOON = '2026-10-10T13:00:00.000Z';
const LATER = new Date(Date.parse(ENDED) + ABANDON_AFTER_MS).toISOString();

const done: OutcomeRun = { status: 'done', error: null, endedAt: ENDED };
const ctx = { repliedAt: null, now: SOON };

describe('classifyOutcome', () => {
  it('has no outcome while the run is going', () => {
    for (const status of ['queued', 'running', 'awaiting_approval'] as const) {
      expect(classifyOutcome({ status, error: null, endedAt: null }, [], [], [], ctx)).toBeNull();
    }
    expect(classifyOutcome({ ...done, endedAt: null }, [], [], [], ctx)).toBeNull();
  });

  it('finished: done with no denial and nothing changed', () => {
    expect(classifyOutcome(done, [{ tool: 'read_file', ok: true }], [{ state: 'granted' }], [{ kind: 'thumb_up' }], ctx)).toBe('finished');
  });

  it('finished_with_changes: an edit, a correction, or a job sent back', () => {
    for (const kind of ['edit', 'correction', 'reject'] as const) {
      expect(classifyOutcome(done, [], [], [{ kind }], ctx)).toBe('finished_with_changes');
    }
  });

  it('a thumbs down alone is not a change', () => {
    expect(classifyOutcome(done, [], [], [{ kind: 'thumb_down' }], ctx)).toBe('finished');
  });

  it('denied: any denied approval, even when the run finished', () => {
    expect(classifyOutcome(done, [{ tool: 'write_file', ok: false }], [{ state: 'granted' }, { state: 'denied' }], [], ctx)).toBe('denied');
  });

  it('an expired approval is not a denial', () => {
    expect(classifyOutcome(done, [], [{ state: 'expired' }], [], ctx)).toBe('finished');
  });

  it('failed: an error, or the last tool that returned failed', () => {
    expect(classifyOutcome({ status: 'failed', error: 'boom', endedAt: ENDED }, [], [], [], ctx)).toBe('failed');
    expect(classifyOutcome(done, [{ tool: 'a', ok: true }, { tool: 'b', ok: false }], [], [], ctx)).toBe('failed');
  });

  it('a tool that failed and was then got right is not a failure', () => {
    expect(classifyOutcome(done, [{ tool: 'a', ok: false }, { tool: 'a', ok: true }], [], [], ctx)).toBe('finished');
  });

  it('a call that never returned is not the last tool', () => {
    expect(classifyOutcome(done, [{ tool: 'a', ok: true }, { tool: 'b', ok: null }], [], [], ctx)).toBe('finished');
  });

  it('stopped: by the person, or by the round limit', () => {
    expect(classifyOutcome({ status: 'cancelled', error: null, endedAt: ENDED }, [], [], [], ctx)).toBe('stopped');
    expect(
      classifyOutcome({ status: 'failed', error: 'This turn has used all 25 of its tool rounds.', endedAt: ENDED }, [], [], [], ctx),
    ).toBe('stopped');
  });

  it('failure and stopping win over a denial', () => {
    expect(classifyOutcome({ status: 'cancelled', error: null, endedAt: ENDED }, [], [{ state: 'denied' }], [], ctx)).toBe('stopped');
    expect(classifyOutcome({ status: 'failed', error: 'x', endedAt: ENDED }, [], [{ state: 'denied' }], [], ctx)).toBe('failed');
  });

  describe('a run that asked the person something', () => {
    const asked = [{ tool: 'ask_human', ok: true }];

    it('waits, with no outcome, for a day', () => {
      expect(classifyOutcome(done, asked, [], [], ctx)).toBeNull();
      expect(classifyOutcome({ status: 'blocked', error: 'Waiting on you.', endedAt: ENDED }, [], [], [], ctx)).toBeNull();
    });

    it('is abandoned when nobody answered within a day', () => {
      expect(classifyOutcome(done, asked, [], [], { repliedAt: null, now: LATER })).toBe('abandoned');
      expect(classifyOutcome({ status: 'blocked', error: 'Waiting on you.', endedAt: ENDED }, [], [], [], { repliedAt: null, now: LATER })).toBe('abandoned');
    });

    it('is judged like any other run once answered, however late', () => {
      expect(classifyOutcome(done, asked, [], [], { repliedAt: SOON, now: LATER })).toBe('finished');
      expect(classifyOutcome(done, asked, [], [{ kind: 'correction' }], { repliedAt: SOON, now: SOON })).toBe('finished_with_changes');
    });
  });

  it('recognises ask_human however an engine names it', () => {
    expect(isAskHuman('ask_human')).toBe(true);
    expect(isAskHuman('harness__ask_human')).toBe(true);
    expect(isAskHuman('local/ask_human')).toBe(true);
    expect(isAskHuman('dont_ask_humans')).toBe(false);
    expect(isAskHuman('task_human')).toBe(false);
  });
});

describe('days', () => {
  it('adds days across a month and a DST change', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02');
    expect(addDays('2026-03-08', -1)).toBe('2026-03-07');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('a local day contains its own instants', () => {
    const now = new Date(2026, 9, 11, 23, 59);
    const day = localDay(now);
    expect(day).toBe('2026-10-11');
    const { from, to } = dayRange(day);
    expect(from <= now.toISOString() && now.toISOString() < to).toBe(true);
    expect(localDay(to)).toBe('2026-10-12');
  });
});

describe('buildScorecard', () => {
  const day = (d: string, p: Partial<BotScoreDay>): BotScoreDay => ({
    botId: 'bot_a',
    day: d,
    runs: 0,
    finished: 0,
    finishedWithChanges: 0,
    denied: 0,
    failed: 0,
    stopped: 0,
    abandoned: 0,
    approvals: 0,
    approvedUnedited: 0,
    corrections: 0,
    thumbsUp: 0,
    thumbsDown: 0,
    costUsd: 0,
    activeMinutes: 0,
    ...p,
  });
  const today = '2026-10-11';

  it('works the five numbers out over the last 30 days', () => {
    const rows = [
      day('2026-10-11', { runs: 4, finished: 2, finishedWithChanges: 1, failed: 1, corrections: 2, approvals: 2, approvedUnedited: 1, costUsd: 0.3 }),
      day('2026-09-12', { runs: 1, finished: 1, costUsd: 0.1 }), // day 30 of the window: in
      day('2026-09-11', { runs: 10, failed: 10, costUsd: 9 }), // day 31: out
      { ...day('2026-10-10', { runs: 5, failed: 5 }), botId: 'bot_b' }, // someone else's
    ];
    const card = buildScorecard('bot_a', rows, today);
    expect(card.from).toBe('2026-09-12');
    expect(card.runs).toBe(5);
    const by = Object.fromEntries(card.metrics.map((m) => [m.key, m]));
    expect(by['first_try']).toMatchObject({ value: 3 / 5, num: 3, den: 5, better: 'up' });
    expect(by['kept_unedited']).toMatchObject({ value: 0.5, num: 1, den: 2 });
    expect(by['corrections_per_run']).toMatchObject({ value: 2 / 5, better: 'down' });
    expect(by['failure_rate']).toMatchObject({ value: 1 / 5 });
    expect(by['cost_per_finished']!.value).toBeCloseTo(0.4 / 4);
  });

  it('says nothing rather than zero when there is nothing to divide by', () => {
    const card = buildScorecard('bot_a', [], today);
    expect(card.metrics.every((m) => m.value === null)).toBe(true);
  });

  it('gives one point a week, oldest first, ending today', () => {
    const rows = [day('2026-10-11', { runs: 2, finished: 2 }), day('2026-10-04', { runs: 2, finished: 1 }), day('2026-10-05', { runs: 1, finished: 0 })];
    const trend = buildScorecard('bot_a', rows, today).metrics.find((m) => m.key === 'first_try')!.trend;
    expect(trend).toHaveLength(6);
    expect(trend.at(-1)).toEqual({ from: '2026-10-05', value: 2 / 3 });
    expect(trend.at(-2)).toEqual({ from: '2026-09-28', value: 1 / 2 });
    expect(trend[0]!.value).toBeNull();
  });
});
