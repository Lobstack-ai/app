import { describe, expect, it } from 'vitest';
import { groupWorking, homeHeadline, homeNumbers } from './homeNumbers.js';

const run = (botId: string, status: 'running' | 'queued' | 'awaiting_approval' | 'blocked') => ({ botId, status });

describe('Home’s headline numbers (UX 12)', () => {
  it('counts agents and tasks apart: four agents on six tasks is not "six agents"', () => {
    const runs = [run('a', 'running'), run('a', 'running'), run('b', 'running'), run('c', 'queued'), run('d', 'running'), run('d', 'running')];
    expect(homeNumbers({ runs, waiting: 0, cantWork: 0, spendTodayUsd: 0 })).toMatchObject({ agents: 4, tasks: 6 });
    expect(homeHeadline({ runs, waiting: 20, cantWork: 0, spendTodayUsd: 1.84 })).toBe(
      '4 agents working on 6 tasks · 20 waiting on you · $1.84 spent today.',
    );
  });

  it('a task waiting on the person is not work in progress: it is in "waiting on you"', () => {
    const runs = [run('a', 'running'), run('b', 'awaiting_approval'), run('c', 'blocked')];
    expect(homeNumbers({ runs, waiting: 1, cantWork: 0, spendTodayUsd: null })).toMatchObject({ agents: 1, tasks: 1 });
  });

  it('one and none read as words', () => {
    expect(homeHeadline({ runs: [run('a', 'running')], waiting: 0, cantWork: 0, spendTodayUsd: null })).toBe(
      '1 agent working on 1 task.',
    );
    expect(homeHeadline({ runs: [run('a', 'awaiting_approval')], waiting: 1, cantWork: 0, spendTodayUsd: 0 })).toBe(
      'No agent is working · 1 waiting on you · $0.00 spent today.',
    );
  });

  it('an agent that can’t work is its own number, not folded into "waiting on you"', () => {
    expect(homeHeadline({ runs: [], waiting: 3, cantWork: 1, spendTodayUsd: null })).toBe(
      'No agent is working · 3 waiting on you · 1 agent can’t work.',
    );
  });
});

describe('Working now (UX 13)', () => {
  const at = (min: number) => new Date(Date.UTC(2026, 10, 4, 12, min)).toISOString();
  const s = (id: string, botId: string, status: 'running' | 'queued' | 'awaiting_approval' | 'blocked', min: number) => ({
    id,
    run: { botId, status, startedAt: at(min) },
  });

  it('lists only tasks in progress, never one waiting on the person', () => {
    const { groups, total } = groupWorking([s('1', 'a', 'running', 1), s('2', 'b', 'awaiting_approval', 2), s('3', 'c', 'blocked', 3)], 5);
    expect(total).toBe(1);
    expect(groups.map((g) => g.botId)).toEqual(['a']);
  });

  it('groups by agent, the agent with the newest task first, newest task first within', () => {
    const { groups } = groupWorking([s('1', 'a', 'running', 1), s('2', 'b', 'running', 5), s('3', 'a', 'queued', 9)], 5);
    expect(groups.map((g) => [g.botId, g.runs.map((r) => r.id)])).toEqual([
      ['a', ['3', '1']],
      ['b', ['2']],
    ]);
  });

  it('shows five tasks, and says how many more', () => {
    const list = Array.from({ length: 7 }, (_, i) => s(String(i), i < 4 ? 'a' : 'b', 'running', i));
    const { groups, total, hidden } = groupWorking(list, 5);
    expect(total).toBe(7);
    expect(hidden).toBe(2);
    expect(groups.reduce((n, g) => n + g.runs.length, 0)).toBe(5);
    // A cut group still knows its whole count.
    expect(groups.find((g) => g.botId === 'a')!.total).toBe(4);
  });
});
