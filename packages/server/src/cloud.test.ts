import { describe, expect, it, vi } from 'vitest';
import { CloudWake, GIVE_UP_MS, LEASE_MS, LOOK_MS, WATCH_EVERY_MS, cloudSettings, nextIn, tellAlarm, watchOffset, workingIn, inboxesIn, type Alarm, type CloudWorkspace } from './cloud.js';

const T0 = Date.parse('2027-01-04T15:00:00Z');

function computer(over: Partial<{ tell: (a: Alarm) => Promise<void>; hold: (ms: number) => Promise<void> }> = {}) {
  const s = { now: T0, working: 0, next: null as number | null, held: [] as number[], told: [] as Array<string | null>, inboxes: [] as string[], woke: 0 };
  const wake = new CloudWake({
    now: () => s.now,
    working: () => s.working,
    next: () => s.next,
    inboxes: () => [...s.inboxes],
    woke: () => void (s.woke += 1),
    hold: over.hold ?? (async (ms) => void s.held.push(s.now + ms)),
    tell: over.tell ?? (async (a) => void s.told.push(a.next)),
  });
  /** Time passes with the computer on. */
  const pass = async (ms: number): Promise<void> => {
    for (const end = s.now + ms; s.now < end; ) {
      s.now += LOOK_MS;
      await wake.look();
    }
  };
  return { s, wake, pass };
}
const awakeUntil = (held: number[]): number => Math.max(0, ...held);

describe('a cloud computer', () => {
  it('stays awake for the whole of a job, with nobody connected, and then lets go', async () => {
    const { s, wake, pass } = computer();
    await wake.look();
    s.working = 1;
    for (let i = 0; i < 120; i += 1) {
      await pass(LOOK_MS);
      expect(awakeUntil(s.held)).toBeGreaterThan(s.now + 30_000);
    }
    s.working = 0;
    const count = s.held.length;
    await pass(5 * 60_000);
    expect(s.held).toHaveLength(count);
    expect(awakeUntil(s.held)).toBeLessThanOrEqual(T0 + 10 * 60_000 + LOOK_MS + LEASE_MS);
  });

  it('does not ask for a lease at every look', async () => {
    const { s, pass } = computer();
    s.working = 1;
    await pass(10 * 60_000);
    expect(s.held.length).toBeLessThanOrEqual(21);
  });

  it('tells its next alarm once, again when it changes, and when there is none', async () => {
    const { s, wake, pass } = computer();
    s.next = T0 + 3_600_000;
    await wake.look();
    await pass(60_000);
    s.next = T0 + 1_800_000;
    await pass(60_000);
    s.next = null;
    await pass(60_000);
    expect(s.told).toEqual(['2027-01-04T16:00:00.000Z', '2027-01-04T15:30:00.000Z', null]);
  });

  it('tells of a webhook it has started listening to', async () => {
    const { s, wake, pass } = computer();
    await wake.look();
    s.inboxes = ['b', 'a'];
    await pass(30_000);
    s.inboxes = ['a', 'b'];
    await pass(30_000);
    expect(s.told).toHaveLength(2);
    expect(inboxesIn([workspace([], 0, [], [{ source: 'webhook', nextCheckAt: null, inboxId: 'x' }, { source: 'webhook', nextCheckAt: null, inboxId: 'y', enabled: false }])])).toEqual(['x']);
  });

  it('does not go to sleep until its alarm is set, but not for ever', async () => {
    let up = false;
    const told: Alarm[] = [];
    const { s, pass } = computer({ tell: async (n) => { if (!up) throw new Error('away'); told.push(n); } });
    s.next = T0 + 8 * 3_600_000;
    await pass(10 * 60_000);
    expect(awakeUntil(s.held)).toBeGreaterThan(s.now);
    await pass(GIVE_UP_MS);
    expect(awakeUntil(s.held)).toBeLessThan(s.now);
    up = true;
    await pass(6 * 60_000);
    expect(told).toHaveLength(1);
  });

  it('woken before the time, stays up for it', async () => {
    const { s, wake, pass } = computer();
    s.next = T0 + 3_600_000;
    await wake.look();
    s.held.length = 0;
    s.now = s.next - 30_000;
    await wake.look();
    expect(s.woke).toBe(1);
    await pass(25_000);
    expect(awakeUntil(s.held)).toBeGreaterThan(s.next);
  });

  it('knows it slept, and does not take a slow look for sleep', async () => {
    const { s, wake } = computer();
    await wake.look();
    s.now += 12_000;
    await wake.look();
    expect(s.woke).toBe(0);
    s.now += 62 * 60_000;
    s.working = 1;
    s.held.length = 0;
    await wake.look();
    expect(s.woke).toBe(1);
    expect(s.held).toHaveLength(1);
  });

  it('asks again at the next look when a lease is refused', async () => {
    const hold = vi.fn(async () => { throw new Error('no'); });
    const { s, pass } = computer({ hold });
    s.working = 1;
    await pass(15_000);
    expect(hold).toHaveBeenCalledTimes(3);
  });
});

const workspace = (runs: string[], inFlight: number, routines: string[] = [], triggers: Array<{ source: string; nextCheckAt: string | null; enabled?: boolean; inboxId?: string }> = []): CloudWorkspace => ({
  store: {
    runs: { active: () => runs.map((status) => ({ status })) },
    routines: { scheduled: () => routines.map((nextRunAt) => ({ nextRunAt, scheduleCron: '0 9 * * *' })) },
    triggers: { list: () => triggers.map((t) => ({ enabled: true, ...t })) },
  },
  orchestrator: { inFlight },
});

describe('what counts', () => {
  it('an agent waiting for a yes is not working', () => {
    expect(workingIn([workspace(['awaiting_approval'], 1)])).toBe(0);
    expect(workingIn([workspace(['awaiting_approval', 'running'], 2)])).toBe(1);
    expect(workingIn([workspace([], 1)])).toBe(1);
    expect(workingIn([workspace(['awaiting_approval'], 0), workspace(['running'], 1)])).toBe(1);
  });

  it('the soonest schedule in any workspace', () => {
    expect(nextIn([workspace([], 0, ['2027-01-04T18:00:00Z']), workspace([], 0, ['2027-01-04T17:00:00Z'])], T0)).toBe(Date.parse('2027-01-04T17:00:00Z'));
    expect(nextIn([workspace([], 0)], T0)).toBeNull();
  });

  it('something watched is looked at on the half hour, and the answer holds still between', () => {
    const w = [workspace([], 0, [], [{ source: 'web', nextCheckAt: '2027-01-04T15:01:00Z' }, { source: 'webhook', nextCheckAt: null }, { source: 'web', nextCheckAt: null, enabled: false }])];
    const offset = 7 * 60_000;
    const a = nextIn(w, T0 + 61_000, offset);
    expect(a).toBe(T0 + offset);
    expect(nextIn(w, T0 + 5 * 60_000, offset)).toBe(a);
    expect(nextIn(w, T0 + 8 * 60_000, offset)).toBe(T0 + offset + WATCH_EVERY_MS);
    expect(watchOffset('a')).not.toBe(watchOffset('b'));
  });
});

describe('settings and telling', () => {
  it('takes its key out of the environment, and needs both or neither', () => {
    const env: NodeJS.ProcessEnv = { LOBSTACK_CLOUD_ALARM_URL: 'https://www.lobstack.ai/api/cloud/alarm', LOBSTACK_CLOUD_ALARM_KEY: 'k'.repeat(43) };
    expect(cloudSettings(env)).toMatchObject({ alarmKey: 'k'.repeat(43) });
    expect(env).toEqual({});
    expect(cloudSettings({})).toBeNull();
    expect(() => cloudSettings({ LOBSTACK_CLOUD_ALARM_KEY: 'x' })).toThrow('go together');
    expect(() => cloudSettings({ LOBSTACK_CLOUD_ALARM_KEY: 'x', LOBSTACK_CLOUD_ALARM_URL: 'http://example.com' })).toThrow('https');
  });

  it('an answer that is not yes is a failure', async () => {
    const http = vi.fn(async () => new Response(null, { status: 503 }));
    const s = { alarmUrl: 'https://x.test/a', alarmKey: 'k' };
    await expect(tellAlarm(s, http)({ next: '2027-01-04T17:00:00.000Z', inboxes: [] })).rejects.toThrow('503');
    expect(http).toHaveBeenCalledWith(s.alarmUrl, expect.objectContaining({ body: '{"next":"2027-01-04T17:00:00.000Z","inboxes":[]}' }));
  });
});
