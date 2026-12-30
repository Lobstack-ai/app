import { describe, expect, it } from 'vitest';
import type { Run, RunStatus } from '@harness/core';
import {
  activityLabel,
  channelActivity,
  liveForActivity,
  lobForPresence,
  liveForRun,
  lobForRun,
  seedRuns,
  withRuns,
} from './liveRuns.js';

const run = (id: string, status: RunStatus, threadId = 'th_a', botId = 'bot_a'): Run =>
  ({ id, status, threadId, botId, messageId: `m_${id}` }) as Run;

describe('liveForRun', () => {
  it('works while queued or running, waits on a yes, and is gone once ended', () => {
    expect(liveForRun(run('r', 'queued'))).toBe('working');
    expect(liveForRun(run('r', 'running'))).toBe('working');
    expect(liveForRun(run('r', 'awaiting_approval'))).toBe('waiting');
    for (const s of ['done', 'failed', 'cancelled', 'blocked'] as RunStatus[]) expect(liveForRun(run('r', s))).toBeNull();
    expect(liveForRun(undefined)).toBeNull();
  });
});

describe('lobForRun', () => {
  it('is the live state while it lasts, flat eyes for a failure, still otherwise', () => {
    expect(lobForRun(run('r', 'running'))).toBe('working');
    expect(lobForRun(run('r', 'awaiting_approval'))).toBe('waiting');
    expect(lobForRun(run('r', 'failed'))).toBe('stuck');
    for (const s of ['done', 'cancelled', 'blocked'] as RunStatus[]) expect(lobForRun(run('r', s))).toBeNull();
    expect(lobForRun(undefined)).toBeNull();
  });
});

describe('lobForPresence', () => {
  it('reads pending approvals as waiting, stuck as stuck, idle as nothing', () => {
    expect(lobForPresence({ state: 'working', pendingApprovals: 0 })).toBe('working');
    expect(lobForPresence({ state: 'working', pendingApprovals: 1 })).toBe('waiting');
    expect(lobForPresence({ state: 'needs_you', pendingApprovals: 0 })).toBe('waiting');
    expect(lobForPresence({ state: 'stuck', pendingApprovals: 0 })).toBe('stuck');
    expect(lobForPresence({ state: 'stuck', pendingApprovals: 2 })).toBe('waiting');
    expect(lobForPresence({ state: 'idle', pendingApprovals: 0 })).toBeNull();
    expect(lobForPresence(undefined)).toBeNull();
  });
});

describe('withRuns', () => {
  it('adds live runs, drops ended ones, and hands back the same map when nothing changed', () => {
    const a = withRuns({}, [run('r1', 'running')]);
    expect(Object.keys(a)).toEqual(['r1']);
    expect(withRuns(a, [run('r1', 'running')])).toBe(a);
    expect(withRuns(a, [run('r2', 'done')])).toBe(a);
    const b = withRuns(a, [run('r1', 'awaiting_approval')]);
    expect(b.r1!.status).toBe('awaiting_approval');
    expect(withRuns(b, [run('r1', 'done')])).toEqual({});
  });
});

describe('seedRuns', () => {
  it('replaces the map, keeping identity when it is the same set', () => {
    const a = seedRuns({}, [run('r1', 'running'), run('r2', 'done')]);
    expect(Object.keys(a)).toEqual(['r1']);
    expect(seedRuns(a, [run('r1', 'running')])).toBe(a);
    expect(seedRuns(a, [])).toEqual({});
  });
});

describe('channelActivity', () => {
  const live = seedRuns({}, [
    run('r1', 'running', 'th_a', 'bot_a'),
    run('r2', 'running', 'th_b', 'bot_a'),
    run('r3', 'running', 'th_b', 'bot_b'),
    run('r4', 'awaiting_approval', 'th_a', 'bot_c'),
    run('r5', 'running', 'th_other', 'bot_d'),
  ]);

  it('counts agents, not runs, and only in the channel’s threads', () => {
    const a = channelActivity(live, new Set(['th_a', 'th_b']));
    expect(a).toEqual({ working: ['bot_a', 'bot_b'], waiting: ['bot_c'] });
    expect(activityLabel(a)).toBe('2 agents working, 1 waiting on you');
    expect(liveForActivity(a)).toBe('working');
  });

  it('an agent working in one thread and waiting in another counts as waiting', () => {
    const l = seedRuns({}, [run('x', 'running', 'th_a', 'bot_a'), run('y', 'awaiting_approval', 'th_b', 'bot_a')]);
    const a = channelActivity(l, new Set(['th_a', 'th_b']));
    expect(a).toEqual({ working: [], waiting: ['bot_a'] });
    expect(activityLabel(a)).toBe('1 agent waiting on you');
    expect(liveForActivity(a)).toBe('waiting');
  });

  it('says nothing when nothing is going', () => {
    const a = channelActivity(live, new Set(['th_quiet']));
    expect(activityLabel(a)).toBeNull();
    expect(liveForActivity(a)).toBeNull();
    expect(activityLabel({ working: ['b'], waiting: [] })).toBe('1 agent working');
  });
});
