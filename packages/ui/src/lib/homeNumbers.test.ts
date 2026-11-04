import { describe, expect, it } from 'vitest';
import { homeHeadline, homeNumbers } from './homeNumbers.js';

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
