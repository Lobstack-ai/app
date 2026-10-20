import { describe, expect, it } from 'vitest';
import type { Run, RunStatus } from '@harness/core';
import {
  activityLabel,
  channelActivity,
  orbForActivity,
  orbForPresence,
  orbForRun,
  seedRuns,
  withRuns,
} from './liveRuns.js';

const run = (id: string, status: RunStatus, threadId = 'th_a', botId = 'bot_a'): Run =>
  ({ id, status, threadId, botId, messageId: `m_${id}` }) as Run;

describe('orbForRun', () => {
  it('works while queued or running, waits on a yes, and is gone once ended', () => {
    expect(orbForRun(run('r', 'queued'))).toBe('working');
    expect(orbForRun(run('r', 'running'))).toBe('working');
    expect(orbForRun(run('r', 'awaiting_approval'))).toBe('waiting');
    for (const s of ['done', 'failed', 'cancelled', 'blocked'] as RunStatus[]) expect(orbForRun(run('r', s))).toBeNull();
    expect(orbForRun(undefined)).toBeNull();
  });
});

describe('orbForPresence', () => {
  it('reads stuck and pending approvals as waiting, idle as no orb', () => {
    expect(orbForPresence({ state: 'working', pendingApprovals: 0 })).toBe('working');
    expect(orbForPresence({ state: 'working', pendingApprovals: 1 })).toBe('waiting');
    expect(orbForPresence({ state: 'needs_you', pendingApprovals: 0 })).toBe('waiting');
    expect(orbForPresence({ state: 'stuck', pendingApprovals: 0 })).toBe('waiting');
    expect(orbForPresence({ state: 'idle', pendingApprovals: 0 })).toBeNull();
    expect(orbForPresence(undefined)).toBeNull();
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
    expect(orbForActivity(a)).toBe('working');
  });

  it('an agent working in one thread and waiting in another counts as waiting', () => {
    const l = seedRuns({}, [run('x', 'running', 'th_a', 'bot_a'), run('y', 'awaiting_approval', 'th_b', 'bot_a')]);
    const a = channelActivity(l, new Set(['th_a', 'th_b']));
    expect(a).toEqual({ working: [], waiting: ['bot_a'] });
    expect(activityLabel(a)).toBe('1 agent waiting on you');
    expect(orbForActivity(a)).toBe('waiting');
  });

  it('says nothing when nothing is going', () => {
    const a = channelActivity(live, new Set(['th_quiet']));
    expect(activityLabel(a)).toBeNull();
    expect(orbForActivity(a)).toBeNull();
    expect(activityLabel({ working: ['b'], waiting: [] })).toBe('1 agent working');
  });
});
