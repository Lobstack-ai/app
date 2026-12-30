import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Approval, Run } from '@harness/core';

/* The shell's window focus is the only thing the module reaches outside itself for. */
vi.mock('./platform.js', () => ({
  isDesktopShell: () => false,
  focusMainWindow: vi.fn(async () => undefined),
  setDockBadge: vi.fn(async () => undefined),
}));

import {
  DEFAULT_PREFS,
  Notifier,
  idBase,
  needsYouEvent,
  notificationText,
  BODY_MAX,
  readPrefs,
  resetPrefs,
  runEvent,
  setAgentNotify,
  shellPlatform,
  shouldNotify,
  writePrefs,
  type NotifyPlatform,
  type NotifyTap,
} from './notify.js';
import { focusMainWindow } from './platform.js';

/** The plugin, mocked: what was asked, shown and badged. */
function fakePlatform(over: Partial<NotifyPlatform> & { grant?: boolean; answer?: boolean; focus?: boolean } = {}) {
  let granted = over.grant ?? true;
  let tap: ((t: NotifyTap) => void) | null = null;
  const log = { requests: 0, shown: [] as { id: number; title: string; body: string; threadId: string }[], badges: [] as number[], chimes: 0 };
  const p: NotifyPlatform = {
    supported: () => true,
    granted: async () => granted,
    request: async () => {
      log.requests += 1;
      granted = over.answer ?? true;
      return granted;
    },
    show: async (n) => void log.shown.push(n),
    onTap: async (cb) => void (tap = cb),
    badge: async (n) => void log.badges.push(n),
    focused: () => over.focus ?? false,
    chime: () => void (log.chimes += 1),
    ...over,
  };
  return { p, log, tap: (id: number) => tap?.({ id }), tapWith: (t: NotifyTap) => tap?.(t) };
}

const event = (botId = 'bot_ledger', key = 'apr:1') => ({ key, botId, threadId: `th_${botId}`, title: 'Ledger needs you', body: 'Send the payout summary' });

beforeEach(() => resetPrefs());
afterEach(() => resetPrefs());

describe('when to interrupt (UX 19)', () => {
  it('only while you are elsewhere: another app, or another conversation', () => {
    const prefs = { ...DEFAULT_PREFS };
    expect(shouldNotify(prefs, { botId: 'a' }, { focused: false, onScreenBotId: 'a' })).toBe(true);
    expect(shouldNotify(prefs, { botId: 'a' }, { focused: true, onScreenBotId: 'b' })).toBe(true);
    expect(shouldNotify(prefs, { botId: 'a' }, { focused: true, onScreenBotId: null })).toBe(true);
    expect(shouldNotify(prefs, { botId: 'a' }, { focused: true, onScreenBotId: 'a' })).toBe(false);
  });

  it('never when switched off, for everyone or for that agent', () => {
    const where = { focused: false, onScreenBotId: null };
    expect(shouldNotify({ ...DEFAULT_PREFS, on: false }, { botId: 'a' }, where)).toBe(false);
    expect(shouldNotify({ ...DEFAULT_PREFS, off: ['a'] }, { botId: 'a' }, where)).toBe(false);
    expect(shouldNotify({ ...DEFAULT_PREFS, off: ['a'] }, { botId: 'b' }, where)).toBe(true);
  });

  it('says who and what, in plain words', () => {
    const a = { id: 'apr_1', botId: 'bot_l', threadId: 'th_1', intention: 'Email the finance team\nwith the summary' } as Approval;
    expect(needsYouEvent(a, 'Ledger')).toMatchObject({ title: 'Ledger needs you', body: 'Email the finance team', threadId: 'th_1' });
    const run = { id: 'run_1', botId: 'bot_l', threadId: 'th_1', prompt: 'What did we spend on software?', status: 'done' } as Run;
    expect(runEvent(run, 'Ledger')).toMatchObject({ title: 'Ledger is done', body: '“What did we spend on software?”' });
    expect(runEvent({ ...run, status: 'blocked' }, 'Ledger')?.title).toBe('Ledger needs you');
    expect(runEvent({ ...run, status: 'running' }, 'Ledger')).toBeNull();
    expect(runEvent({ ...run, status: 'failed' }, 'Ledger')).toBeNull();
  });
});

describe('the notifier, with the plugin mocked', () => {
  it('shows one, once per event, and a click opens that conversation', async () => {
    const opened: string[] = [];
    const { p, log, tap } = fakePlatform();
    const n = new Notifier(p, (t) => opened.push(t));
    expect(await n.consider(event(), null)).toBe(true);
    expect(await n.consider(event(), null)).toBe(false);
    expect(log.shown).toHaveLength(1);
    tap(log.shown[0]!.id);
    expect(opened).toEqual(['th_bot_ledger']);
    expect(focusMainWindow).toHaveBeenCalled();
  });

  it('nothing while that agent is on screen in a focused window', async () => {
    const { p, log } = fakePlatform({ focus: true });
    const n = new Notifier(p, () => undefined);
    expect(await n.consider(event('bot_ledger'), 'bot_ledger')).toBe(false);
    expect(await n.consider(event('bot_ledger', 'apr:2'), 'bot_repo')).toBe(true);
    expect(log.shown).toHaveLength(1);
  });

  it('asks the OS the first time an agent would notify, and once only', async () => {
    const { p, log } = fakePlatform({ grant: false, answer: false });
    const n = new Notifier(p, () => undefined);
    expect(log.requests).toBe(0); // not at launch
    expect(await n.consider(event('a', 'k1'), null)).toBe(false);
    expect(log.requests).toBe(1);
    expect(await n.consider(event('a', 'k2'), null)).toBe(false);
    expect(log.requests).toBe(1); // a no is kept
    expect(readPrefs().asked).toBe(true);
  });

  it('turning it on in Settings is the other moment to ask', async () => {
    writePrefs({ on: false });
    const { p, log } = fakePlatform({ grant: false, answer: true });
    const n = new Notifier(p, () => undefined);
    expect(await n.enable()).toBe(true);
    expect(log.requests).toBe(1);
    expect(readPrefs().on).toBe(true);
  });

  it('the soft sound only when chosen; off by default', async () => {
    const { p, log } = fakePlatform();
    const n = new Notifier(p, () => undefined);
    await n.consider(event('a', 'k1'), null);
    expect(log.chimes).toBe(0);
    writePrefs({ sound: true });
    await n.consider(event('a', 'k2'), null);
    expect(log.chimes).toBe(1);
  });

  it('an agent switched off in its details stays quiet', async () => {
    setAgentNotify('a', false);
    const { p, log } = fakePlatform();
    const n = new Notifier(p, () => undefined);
    expect(await n.consider(event('a'), null)).toBe(false);
    setAgentNotify('a', true);
    expect(await n.consider(event('a', 'k9'), null)).toBe(true);
    expect(log.shown).toHaveLength(1);
  });

  it('the icon shows the waiting count, sent only when it changes, and cleared when switched off', async () => {
    const { p, log } = fakePlatform();
    const n = new Notifier(p, () => undefined);
    await n.badge(3);
    await n.badge(3);
    await n.badge(0);
    writePrefs({ badge: false });
    await n.badge(5);
    expect(log.badges).toEqual([3, 0]);
  });
});

describe('in a browser and in the fixtures', () => {
  it('is a no-op: nothing asked, shown or badged', async () => {
    const real = shellPlatform();
    expect(real.supported()).toBe(false);
    const { p, log } = fakePlatform({ supported: () => false });
    const n = new Notifier(p, () => undefined);
    expect(await n.consider(event(), null)).toBe(false);
    await n.badge(4);
    expect(await n.enable()).toBe(false);
    expect(log).toMatchObject({ requests: 0, shown: [], badges: [] });
  });

  it('defaults: on, quiet, a count on the icon, nobody asked yet', () => {
    expect(readPrefs()).toEqual({ on: true, sound: false, badge: true, off: [], asked: false });
  });
});

describe('review fixes (UX 19)', () => {
  const approval = { id: 'apr_7', runId: 'run_7', botId: 'bot_l', threadId: 'th_7', intention: 'Send the invoice', state: 'pending' } as Approval;
  const blocked = { id: 'run_7', botId: 'bot_l', threadId: 'th_7', prompt: 'Bill them', status: 'blocked' } as Run;

  it('a run stopped on a waiting approval shares that approval’s key, so one notification shows', async () => {
    expect(runEvent(blocked, 'Ledger', [approval])?.key).toBe(needsYouEvent(approval, 'Ledger').key);
    // Either order: approval first, or the run first.
    for (const order of [
      [needsYouEvent(approval, 'Ledger'), runEvent(blocked, 'Ledger', [approval])!],
      [runEvent(blocked, 'Ledger', [approval])!, needsYouEvent(approval, 'Ledger')],
    ]) {
      const { p, log } = fakePlatform();
      const n = new Notifier(p, () => undefined);
      for (const e of order) await n.consider(e, null);
      expect(log.shown).toHaveLength(1);
    }
    // Blocked on something else (a question): its own notification, as before.
    expect(runEvent(blocked, 'Ledger', [{ ...approval, runId: 'run_other' }])?.key).toBe('run:run_7:blocked');
  });

  it('strips markup, trims length, and escapes only where the body is read as markup', () => {
    const raw = { title: 'Ledger <b>needs</b> you', body: 'Pay <a href="http://x">R&D</a> 3 < 4' };
    expect(notificationText(raw)).toEqual({ title: 'Ledger needs you', body: 'Pay R&D 3 < 4' });
    expect(notificationText(raw, { markupBody: true })).toEqual({ title: 'Ledger needs you', body: 'Pay R&amp;D 3 &lt; 4' });
    const long = notificationText({ title: 't', body: 'word '.repeat(100) });
    expect(long.body.length).toBeLessThanOrEqual(BODY_MAX);
    expect(long.body.endsWith('…')).toBe(true);
  });

  it('the shown notification is the cleaned text, with its thread in the extra data', async () => {
    const { p, log } = fakePlatform({ markupBody: true });
    const n = new Notifier(p, () => undefined);
    await n.consider({ ...event(), body: '<i>A & B</i>' }, null);
    expect(log.shown[0]).toMatchObject({ body: 'A &amp; B', threadId: 'th_bot_ledger' });
  });

  it('ids start somewhere random inside the i32 range, so two loads do not reuse them', () => {
    expect(idBase(() => 0)).toBe(1);
    expect(idBase(() => 0.999999)).toBeLessThan(0x7fffffff);
    expect(idBase(() => 0.25)).not.toBe(idBase(() => 0.75));
  });

  it('a click on a notification this window did not show opens nothing', async () => {
    const opened: string[] = [];
    const { p, log, tap } = fakePlatform();
    const n = new Notifier(p, (t) => opened.push(t), 1000);
    await n.consider(event(), null);
    expect(log.shown[0]!.id).toBe(1000);
    tap(1); // an id from a previous load
    expect(opened).toEqual([]);
    tap(1000);
    expect(opened).toEqual(['th_bot_ledger']);
  });

  it('prefers the thread the notification carries over the id map', async () => {
    const opened: string[] = [];
    const { p, tapWith } = fakePlatform();
    const n = new Notifier(p, (t) => opened.push(t), 1000);
    await n.consider(event(), null);
    tapWith({ id: 1000, threadId: 'th_carried' });
    expect(opened).toEqual(['th_carried']);
  });

  it('asks the OS once when two agents notify at the same moment', async () => {
    let release: (v: boolean) => void = () => undefined;
    let granted = false;
    const { p, log } = fakePlatform({
      granted: async () => granted,
      request: () => {
        log.requests += 1;
        return new Promise<boolean>((r) => {
          release = (v) => {
            granted = v;
            r(v);
          };
        });
      },
    });
    const n = new Notifier(p, () => undefined);
    const both = Promise.all([n.consider(event('a', 'k1'), null), n.consider(event('b', 'k2'), null)]);
    await new Promise((r) => setTimeout(r, 0));
    release(true);
    expect(await both).toEqual([true, true]);
    expect(log.requests).toBe(1);
    expect(log.shown).toHaveLength(2);
  });
});
