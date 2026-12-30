import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openStore, type Store } from '@harness/store';
import type { Alarm, EventName, LocalToolSpec } from '@harness/core';
import { ALWAYS_TOOLS, allowedUnder } from '@harness/core';
import { Alarms, readTime, wallClock } from './alarms.js';
import { buildBasicTools, clockAt, nowLine, offsetOf, TELLS_PER_RUN, type BasicToolsContext } from './basicTools.js';
import { EventBus } from './bus.js';

const CHICAGO = 'America/Chicago';
/** Wednesday, December 30, 2026, 1:02 AM in Chicago. */
const NOW = new Date('2026-12-30T07:02:11.000Z');

let store: Store;
let bus: EventBus;
let at: Date;
let woke: Array<{ alarm: Alarm; late: boolean }>;
let heard: Array<{ event: EventName; data: unknown }>;
let alarms: Alarms;
beforeEach(() => {
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  bus = new EventBus();
  heard = [];
  bus.onAny((event, data) => heard.push({ event, data }));
  at = NOW;
  woke = [];
  alarms = new Alarms(store, bus, async (alarm, late) => void woke.push({ alarm, late }), () => at, () => CHICAGO);
});
afterEach(() => {
  alarms.stop();
  store.close();
  vi.useRealTimers();
});
const later = (ms: number): void => void (at = new Date(at.getTime() + ms));
const rang = (): Array<{ alarm: Alarm; late: boolean }> => heard.filter((h) => h.event === 'alarm.rang').map((h) => h.data as { alarm: Alarm; late: boolean });

describe('when somebody said', () => {
  const said = (s: string): string => readTime(s, CHICAGO, NOW).toISOString();
  it('a clock time is the next time the clock says so', () => {
    expect(said('7:30 am')).toBe('2026-12-30T13:30:00.000Z');
    expect(said('7:30')).toBe('2026-12-30T13:30:00.000Z');
    expect(said('7 pm')).toBe('2026-12-31T01:00:00.000Z');
    expect(said('00:30')).toBe('2026-12-31T06:30:00.000Z');
    expect(said('12:15 am')).toBe('2026-12-31T06:15:00.000Z');
    expect(said('12:15 pm')).toBe('2026-12-30T18:15:00.000Z');
  });
  it('a day and time is on their clock, and one with an offset is as it is', () => {
    expect(said('2027-01-04 09:00')).toBe('2027-01-04T15:00:00.000Z');
    expect(said('2027-07-04T09:00')).toBe('2027-07-04T14:00:00.000Z');
    expect(said('2027-01-04T09:00:00Z')).toBe('2027-01-04T09:00:00.000Z');
  });
  it('anything else is refused in words, never guessed', () => {
    for (const bad of ['', 'soon', '7', '25:00', '13:00 pm', '7:75', '2025-01-04 09:00', '2027-02-30 09:00']) expect(() => said(bad), bad).toThrow(/time|over|when/i);
  });
});

describe('an alarm', () => {
  it('rings once, at its time, and stays until it is seen', () => {
    const a = alarms.set({ label: 'Call the bank', at: new Date(at.getTime() + 60_000) });
    alarms.look();
    expect(rang()).toHaveLength(0);
    later(60_000);
    alarms.look();
    alarms.look();
    expect(rang()).toMatchObject([{ alarm: { id: a.id, label: 'Call the bank' }, late: false }]);
    expect(alarms.list()).toMatchObject([{ id: a.id, state: 'rang', seen: false }]);
    alarms.seen(a.id);
    expect(alarms.list()).toEqual([]);
    expect(woke).toEqual([]);
  });
  it('that should have rung while the computer was off rings when it is back, once, and says it is late', () => {
    alarms.set({ label: 'Pills', at: new Date(at.getTime() + 60_000), repeat: 'daily' });
    later(3 * 86_400_000);
    alarms.look();
    expect(rang()).toMatchObject([{ late: true }]);
    expect(Date.parse(alarms.list()[0]!.at)).toBeGreaterThan(at.getTime());
  });
  it('that repeats keeps its clock time across a clock change, and skips the weekend when asked', () => {
    at = new Date('2027-03-12T14:00:00.000Z'); // Friday, 8 AM, two days before the clocks go forward
    alarms.set({ label: 'Up', at: readTime('9:00', CHICAGO, at), repeat: 'weekdays' });
    later(3_600_000);
    alarms.look();
    const next = new Date(alarms.list()[0]!.at);
    expect(wallClock(next, CHICAGO)).toMatchObject({ weekday: 1, hour: 9, minute: 0 });
    expect(next.toISOString()).toBe('2027-03-15T14:00:00.000Z');
  });
  it('can be put off, turned off, and never set for the past or without end', () => {
    const a = alarms.set({ label: 'Tea', at: new Date(at.getTime() + 1000) });
    later(1000);
    alarms.look();
    const again = alarms.snooze(a.id, 5);
    expect(again).toMatchObject({ label: 'Tea', at: new Date(at.getTime() + 300_000).toISOString() });
    expect(alarms.list().map((x) => x.id)).toEqual([again.id]);
    expect(alarms.off(again.id)).toBe(true);
    expect(() => alarms.set({ label: 'x', at: new Date(at.getTime() - 1) })).toThrow(/already over/);
    expect(() => alarms.set({ label: 'x', at: new Date(at.getTime() + 400 * 86_400_000) })).toThrow(/a year/);
    for (let i = 0; i < 20; i += 1) alarms.set({ label: 'x', at: new Date(at.getTime() + 1000) });
    expect(() => alarms.set({ label: 'x', at: new Date(at.getTime() + 1000) })).toThrow(/waiting already/);
  });
  it('rings by itself when its time comes', async () => {
    vi.useFakeTimers({ now: NOW });
    const live = new Alarms(store, bus, async () => undefined, () => new Date(), () => CHICAGO);
    live.start();
    live.set({ label: 'Now', at: new Date(Date.now() + 95_000) });
    await vi.advanceTimersByTimeAsync(94_000);
    expect(rang()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(rang()).toMatchObject([{ late: false }]);
    live.stop();
  });
  it('with something to do starts its agent, and a snooze of it only rings', () => {
    const bot = store.bots.create({ name: 'Helper', role: '', systemPrompt: '' });
    const a = alarms.set({ label: 'Look again', at: new Date(at.getTime() + 1000), botId: bot.id, then: 'Check the build' });
    later(1000);
    alarms.look();
    expect(woke).toMatchObject([{ alarm: { then: 'Check the build' }, late: false }]);
    expect(alarms.snooze(a.id, 1).then).toBeNull();
  });
});

describe('the tools every agent has', () => {
  let told: string[];
  let dry: boolean;
  const make = (more: Partial<BasicToolsContext> = {}): Record<string, LocalToolSpec> =>
    Object.fromEntries(
      buildBasicTools({
        botName: 'Helper',
        botId: store.bots.create({ name: `H${Math.random()}`, role: '', systemPrompt: '' }).id,
        threadId: null as never,
        zone: () => CHICAGO,
        now: () => at,
        alarms,
        tell: (t) => void told.push(t),
        told: () => told.length,
        working: () => ({ agents: ['Helper'], waiting: 2 }),
        isDry: () => dry,
        ...more,
      }).map((t) => [t.name, t]),
    );
  beforeEach(() => {
    told = [];
    dry = false;
  });

  it('know the time, here and elsewhere', async () => {
    const t = make();
    expect(await t['clock']!.handler({})).toEqual({
      now: 'Wednesday, December 30, 2026 at 1:02 AM',
      iso: '2026-12-30T01:02:11-06:00',
      date: '2026-12-30',
      time: '01:02:11',
      weekday: 'Wednesday',
      timeZone: CHICAGO,
      utc: '2026-12-30T07:02:11.000Z',
      unix: 1798614131,
    });
    expect(await t['clock']!.handler({ time_zone: 'Asia/Kolkata' })).toMatchObject({ iso: '2026-12-30T12:32:11+05:30' });
    expect(await t['clock']!.handler({ time_zone: 'Moon' })).toMatchObject({ ok: false });
    expect(offsetOf(NOW, 'UTC')).toBe('+00:00');
    expect(nowLine(NOW, CHICAGO)).toContain('Wednesday, December 30, 2026 at 1:02 AM, America/Chicago');
    expect(clockAt(NOW, 'America/St_Johns').iso).toBe('2026-12-30T03:32:11-03:30');
  });

  it('know this computer, even when it only says what Node can, and never who or where', async () => {
    const bare = (await make()['this_computer']!.handler({})) as Record<string, unknown>;
    expect(bare).toMatchObject({ memoryGb: { total: expect.any(Number) as number }, agentsWorking: ['Helper'], waitingForAYes: 2 });
    const full = await make({
      computer: {
        about: async () => ({ name: 'Studio', os: 'Windows 11', cpu: { name: 'Ryzen', cores: 8, threads: 16, ghz: 4 }, memoryGb: 32, graphics: ['RTX'], serial: 'SECRET-1', disk: null }),
        load: async () => ({ cpu: { percent: 41.6, model: 'Ryzen', threads: 16, ghz: 4 }, memory: { used: 8 * 1024 ** 3, total: 32 * 1024 ** 3 }, gpu: null, disk: { read: 0, write: 0, free: 100 * 1024 ** 3, total: 500 * 1024 ** 3 }, net: { up: 0, down: 0, name: 'HomeWifi' }, upFor: 93_600, programs: [{ name: 'chrome', pids: [1], kind: 'app', cpu: 22.2, memory: 2 * 1024 ** 3, gpu: null, disk: null }] }),
        state: async () => ({ platform: 'win32', wifi: { on: true, ssid: 'HomeWifi' }, bluetooth: null, sound: { level: 40, muted: false }, brightness: { level: 70 } }),
        battery: async () => Promise.reject(new Error('no battery')),
      },
    })['this_computer']!.handler({});
    expect(full).toMatchObject({ name: 'Studio', processor: { name: 'Ryzen', threads: 16, busyPercent: 42 }, memoryGb: { total: 32, used: 8, free: 24 }, diskGb: { total: 500, free: 100 }, onFor: '1 day 2 hours', sound: { volume: 40 }, busiest: [{ name: 'chrome', processorPercent: 22, memoryGb: 2 }] });
    expect(JSON.stringify(full)).not.toMatch(/SECRET-1|HomeWifi/);
  });

  it('set an alarm the person asked for, see it, and turn off only their own', async () => {
    const t = make();
    const set = (await t['set_alarm']!.handler({ label: 'Stand up', in_minutes: 10 })) as { id: string };
    expect(set).toMatchObject({ ok: true, rings: 'Wednesday, December 30, 2026 at 1:12 AM' });
    const mine = alarms.set({ label: 'My own', at: new Date(at.getTime() + 5000) });
    expect(await t['list_alarms']!.handler({})).toMatchObject({ alarms: [{ label: 'My own', yours: false }, { label: 'Stand up', yours: true }] });
    expect(await t['cancel_alarm']!.handler({ id: mine.id })).toMatchObject({ ok: false });
    expect(await t['cancel_alarm']!.handler({ id: set.id })).toEqual({ ok: true, off: 'Stand up' });
    expect(await t['set_alarm']!.handler({ label: 'x', at: 'soonish' })).toMatchObject({ ok: false });
    dry = true;
    expect(await t['set_alarm']!.handler({ label: 'x', in_minutes: 1 })).toMatchObject({ wouldRing: expect.any(String) as string });
    expect(alarms.list()).toHaveLength(1);
  });

  it('come back later only with a yes, and may not fill the screen', async () => {
    const t = make();
    expect(t['follow_up']!.readOnly).toBe(false);
    expect(t['follow_up']!.intentionFor!({ in_minutes: 60, title: 'Look', do: 'x' })).toBe('Helper wants to come back to this Wednesday, December 30, 2026 at 2:02 AM');
    for (let i = 0; i < TELLS_PER_RUN; i += 1) expect(await t['notify_person']!.handler({ text: `Done ${i}` })).toMatchObject({ ok: true });
    expect(await t['notify_person']!.handler({ text: 'And again' })).toMatchObject({ ok: false });
    expect(told).toHaveLength(TELLS_PER_RUN);
  });

  it('are never taken away by an allowlist, and a planning run only looks', () => {
    for (const name of ALWAYS_TOOLS) expect(allowedUnder(['harness/web_search'], name), name).toBe(true);
    expect(allowedUnder(['harness/web_search'], 'follow_up')).toBe(false);
    expect(allowedUnder(['harness/propose_plan'], 'clock')).toBe(true);
    expect(allowedUnder(['harness/propose_plan'], 'save_local_file')).toBe(false);
    expect(allowedUnder(['harness/propose_plan'], 'set_alarm')).toBe(false);
  });
});
