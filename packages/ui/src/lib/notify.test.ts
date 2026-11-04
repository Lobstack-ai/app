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
  needsYouEvent,
  readPrefs,
  resetPrefs,
  runEvent,
  setAgentNotify,
  shellPlatform,
  shouldNotify,
  writePrefs,
  type NotifyPlatform,
} from './notify.js';
import { focusMainWindow } from './platform.js';

/** The plugin, mocked: what was asked, shown and badged. */
function fakePlatform(over: Partial<NotifyPlatform> & { grant?: boolean; answer?: boolean; focus?: boolean } = {}) {
  let granted = over.grant ?? true;
  let tap: ((id: number) => void) | null = null;
  const log = { requests: 0, shown: [] as { id: number; title: string; body: string }[], badges: [] as number[], chimes: 0 };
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
  return { p, log, tap: (id: number) => tap?.(id) };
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
