import type { BrowserHelpRequest } from '@harness/core';
import { describe, expect, it } from 'vitest';
import { BrowserHelpDesk, UNATTENDED_HELP, buildRequestHelpTool, type HelpHost } from './browserHelp.js';
import { EventBus } from './bus.js';
import type { DriverState } from './liveBrowser.js';

/*
 * A bot asking the person to drive (B2): every way a request ends, and what
 * the bot is told for each. The live hub is stood in for by a host whose
 * driver changes on command; liveBrowser.test.ts runs the same thing through
 * the real hub and a real page.
 */

function fakeHost(): HelpHost & { set: (botId: string, s: DriverState) => void } {
  const states = new Map<string, DriverState>();
  const listeners = new Set<(botId: string, s: DriverState) => void>();
  return {
    driver: (botId) => states.get(botId) ?? null,
    onControl: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    set: (botId, s) => {
      states.set(botId, s);
      for (const l of listeners) l(botId, s);
    },
  };
}

function setup(opts: { ttlMs?: number; maxMs?: number; unattended?: boolean } = {}) {
  const bus = new EventBus();
  const events: Array<{ event: string; data: unknown }> = [];
  bus.onAny((event, data) => void events.push({ event, data }));
  const host = fakeHost();
  const desk = new BrowserHelpDesk(bus, host, opts);
  let runId = 'run_1';
  const tool = buildRequestHelpTool(desk, {
    bus,
    botId: 'bot_a',
    threadId: 'th_1',
    runId: () => runId,
    isUnattended: () => opts.unattended ?? false,
  });
  const call = (reason = 'Sign in to Acme so I can download the March invoices.') =>
    tool.handler({ reason }) as Promise<{ ok: boolean; outcome?: string; result?: string; error?: string }>;
  const named = (name: string) => events.filter((e) => e.event === name).map((e) => e.data);
  return { bus, desk, host, tool, call, named, setRun: (id: string) => (runId = id) };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('request_help', () => {
  it('waits until the person takes over and hands back, then says where the page is', async () => {
    const { desk, host, call, named } = setup();
    const answer = call();
    await tick();
    const [help] = named('browser.help') as Array<{ request: BrowserHelpRequest }>;
    expect(help!.request).toMatchObject({ botId: 'bot_a', runId: 'run_1', threadId: 'th_1', reason: 'Sign in to Acme so I can download the March invoices.' });
    expect(Date.parse(help!.request.expiresAt) - Date.parse(help!.request.at)).toBe(10 * 60_000);
    expect(desk.list()).toEqual([help!.request]);

    // The bot driving, as a watch first reports, is not a hand-back: nobody has taken over yet.
    host.set('bot_a', { control: 'bot', url: 'https://acme.test/login', title: 'Log in' });
    await tick(20);
    expect(desk.list()).toHaveLength(1);

    host.set('bot_a', { control: 'person', url: 'https://acme.test/login', title: 'Log in' });
    host.set('bot_a', { control: 'bot', url: 'https://acme.test/invoices', title: 'Invoices' });
    const result = await answer;
    expect(result.ok).toBe(true);
    expect(result.outcome).toBe('handed_back');
    expect(result.result).toMatch(/^The person handed the browser back\. The page is now Invoices at https:\/\/acme\.test\/invoices\./);
    expect(named('browser.helpEnded')).toEqual([{ botId: 'bot_a', runId: 'run_1', outcome: 'handed_back' }]);
    expect(desk.list()).toEqual([]);
  });

  it('counts a person already driving as taken over', async () => {
    const { host, call } = setup();
    host.set('bot_a', { control: 'person', url: 'https://x.test/', title: '' });
    const answer = call();
    await tick();
    host.set('bot_a', { control: 'bot', url: 'https://x.test/done', title: '' });
    expect((await answer).result).toMatch(/The page is now \(no title\) at https:\/\/x\.test\/done\./);
  });

  it('tells the bot when the person says no', async () => {
    const { desk, call, named } = setup();
    const answer = call();
    await tick();
    expect(desk.decline('bot_someone_else')).toBe(false);
    expect(desk.decline('bot_a')).toBe(true);
    const result = await answer;
    expect(result).toMatchObject({ ok: false, outcome: 'declined' });
    expect(result.result).toMatch(/said no.*ask_human/s);
    expect(named('browser.helpEnded')).toEqual([{ botId: 'bot_a', runId: 'run_1', outcome: 'declined' }]);
    expect(desk.decline('bot_a')).toBe(false);
  });

  it('lapses when nobody comes, and points at ask_human', async () => {
    const { desk, call, named } = setup({ ttlMs: 40 });
    const started = Date.now();
    const result = await call();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(result).toMatchObject({ ok: false, outcome: 'expired' });
    expect(result.result).toMatch(/Nobody came.*ask_human/s);
    expect(named('browser.helpEnded')).toEqual([{ botId: 'bot_a', runId: 'run_1', outcome: 'expired' }]);
    expect(desk.list()).toEqual([]);
  });

  it('does not lapse under a person who is driving, up to the ceiling', async () => {
    const { host, call } = setup({ ttlMs: 40, maxMs: 2000 });
    const answer = call();
    await tick(10);
    host.set('bot_a', { control: 'person', url: 'https://x.test/', title: 'X' });
    await tick(150);
    host.set('bot_a', { control: 'bot', url: 'https://x.test/', title: 'X' });
    expect((await answer).outcome).toBe('handed_back');

    const { host: h2, call: call2 } = setup({ ttlMs: 30, maxMs: 120 });
    const forgotten = call2();
    await tick(5);
    h2.set('bot_a', { control: 'person', url: 'https://x.test/', title: 'X' });
    expect((await forgotten).outcome).toBe('expired');
  });

  it('ends when its run ends, however it ended', async () => {
    for (const status of ['cancelled', 'failed', 'done', 'blocked'] as const) {
      const { bus, call, named, desk } = setup();
      const answer = call();
      await tick();
      // Another run's news changes nothing.
      bus.emit('run.updated', { run: { id: 'run_other', status: 'cancelled' } } as never);
      bus.emit('run.updated', { run: { id: 'run_1', status: 'running' } } as never);
      await tick(10);
      expect(desk.list()).toHaveLength(1);
      bus.emit('run.updated', { run: { id: 'run_1', status } } as never);
      expect((await answer).outcome).toBe('cancelled');
      expect(named('browser.helpEnded')).toEqual([{ botId: 'bot_a', runId: 'run_1', outcome: 'cancelled' }]);
    }
  });

  it('fails at once with nobody watching, without asking anyone', async () => {
    const { call, named } = setup({ unattended: true });
    const started = Date.now();
    expect(await call()).toEqual({ ok: false, error: UNATTENDED_HELP });
    expect(Date.now() - started).toBeLessThan(100);
    expect(UNATTENDED_HELP).toMatch(/ask_human/);
    expect(named('browser.help')).toEqual([]);
  });

  it('asks once per browser, needs a reason, and keeps secrets out of it', async () => {
    const { desk, call, setRun, tool } = setup();
    expect(await call('   ')).toMatchObject({ ok: false, error: expect.stringMatching(/one sentence/) });
    const first = call('Log in with token ghp_0123456789abcdefghijABCDEFGHIJ0123 please');
    await tick();
    expect(desk.list()[0]!.reason).not.toContain('ghp_0123456789');
    setRun('run_2');
    expect(await call()).toMatchObject({ ok: false, error: expect.stringMatching(/already asked.*ask_human/s) });
    desk.decline('bot_a');
    await first;
    // It changes nothing itself, so it never waits on an approval card.
    expect(tool.readOnly).toBe(true);
  });
});
