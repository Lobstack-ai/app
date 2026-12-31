import { mkdtempSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserHelpRequest, HumanCheckNote } from '@harness/core';
import { socketAsker } from '@harness/browser/human-check';
import { afterEach, describe, expect, it } from 'vitest';
import { BrowserHelpDesk, type HelpHost } from './browserHelp.js';
import { EventBus } from './bus.js';
import { HumanCheckDesk, answerFor, type CheckRun } from './humanCheck.js';
import type { DriverState } from './liveBrowser.js';

/*
 * Human checks end to end: the browser package's real asker talking to the
 * daemon's real desk over a real local socket, with the help desk deciding.
 * Every ending the brief names: Continue, Take Over and Hand Back, Skip,
 * timeout, unattended -- and the socket refusing anyone without the token.
 */

const desks: HumanCheckDesk[] = [];
afterEach(async () => {
  for (const d of desks.splice(0)) await d.stop();
});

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

async function setup(opts: { run?: CheckRun | null; ttlMs?: number } = {}) {
  const bus = new EventBus();
  const events: Array<{ event: string; data: unknown }> = [];
  bus.onAny((event, data) => void events.push({ event, data }));
  const host = fakeHost();
  const help = new BrowserHelpDesk(bus, host, opts.ttlMs ? { ttlMs: opts.ttlMs, maxMs: opts.ttlMs } : {});
  const run = opts.run === undefined ? { runId: 'run_1', threadId: 'thr_1', unattended: false } : opts.run;
  const path = process.platform === 'win32' ? `\\\\.\\pipe\\hcd-${process.pid}-${Date.now()}` : join(mkdtempSync(join(tmpdir(), 'hcd-')), 'c.sock');
  const desk = new HumanCheckDesk(bus, help, () => run, { path, token: 'tok', isBot: (id) => id === 'bot_a' });
  await desk.start();
  desks.push(desk);
  const ask = (token = 'tok') =>
    socketAsker({ path, token, botId: 'bot_a', threadId: 'thr_1', connectTimeoutMs: 1000 })({ url: 'https://clutch.co/profile/x', host: 'clutch.co', kind: 'cloudflare' });
  const named = (name: string) => events.filter((e) => e.event === name).map((e) => e.data);
  return { help, host, desk, ask, named };
}

const until = async (cond: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !cond(); i += 1) await new Promise((r) => setTimeout(r, 10));
};

describe('human checks through the daemon', () => {
  it('puts a human-check card up with the brief’s words, and Continue carries the call on', async () => {
    const { help, ask, named } = await setup();
    const t = ask();
    expect(await t.opened).toBe('waiting');
    const [shown] = named('browser.help') as Array<{ request: BrowserHelpRequest }>;
    expect(shown!.request).toMatchObject({
      botId: 'bot_a',
      runId: 'run_1',
      threadId: 'thr_1',
      kind: 'human_check',
      host: 'clutch.co',
      url: 'https://clutch.co/profile/x',
      reason: 'clutch.co wants to see a person. Do the check in the browser, and it carries on by itself.',
    });
    expect(help.proceed('bot_a')).toBe(true);
    expect(await t.answered).toBe('continue');
    expect(named('browser.helpEnded')).toEqual([{ botId: 'bot_a', runId: 'run_1', outcome: 'continued' }]);
  });

  it('Take Over then Hand Back counts as Continue', async () => {
    const { host, ask } = await setup();
    const t = ask();
    await t.opened;
    host.set('bot_a', { control: 'person', url: 'https://clutch.co/', title: 'c' });
    host.set('bot_a', { control: 'bot', url: 'https://clutch.co/', title: 'c' });
    expect(await t.answered).toBe('continue');
  });

  it('Skip', async () => {
    const { help, ask } = await setup();
    const t = ask();
    await t.opened;
    help.decline('bot_a');
    expect(await t.answered).toBe('skip');
  });

  it('timeout', async () => {
    const { ask } = await setup({ ttlMs: 50 });
    const t = ask();
    await t.opened;
    expect(await t.answered).toBe('timeout');
  });

  it('unattended: answered at once, no card, and one note per site in Needs You', async () => {
    const { ask, named, desk, help } = await setup({ run: { runId: 'run_9', threadId: 'thr_1', unattended: true } });
    expect(await ask().opened).toBe('unattended');
    expect(await ask().opened).toBe('unattended');
    expect(named('browser.help')).toEqual([]);
    expect(help.list()).toEqual([]);
    const notes = desk.list();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ botId: 'bot_a', runId: 'run_9', host: 'clutch.co' } satisfies Partial<HumanCheckNote>);
    expect(desk.dismiss(notes[0]!.id)).toBe(true);
    expect(desk.list()).toEqual([]);
    expect((named('browser.checkNotes').at(-1) as { notes: unknown[] }).notes).toEqual([]);
  });

  it('a bot with no run going is not waited for', async () => {
    const { ask } = await setup({ run: null });
    expect(await ask().opened).toBe('unattended');
  });

  it('the call going away takes the card down', async () => {
    const { help, ask, named } = await setup();
    const t = ask();
    await t.opened;
    t.cancel();
    await until(() => help.list().length === 0);
    expect(help.list()).toEqual([]);
    expect(named('browser.helpEnded')).toEqual([{ botId: 'bot_a', runId: 'run_1', outcome: 'cancelled' }]);
  });

  it('refuses a connection without the token, and puts nothing up', async () => {
    const { ask, named } = await setup();
    const t = ask('wrong');
    expect(await t.opened).toBe('unavailable');
    expect(named('browser.help')).toEqual([]);
  });

  it('refuses a check for a bot that does not exist', async () => {
    const { desk, named } = await setup();
    const sock = connect(desk.path);
    const reply = await new Promise<string>((resolve) => {
      let buf = '';
      sock.setEncoding('utf8');
      sock.on('data', (c: string) => (buf += c));
      sock.on('close', () => resolve(buf));
      sock.write(`${JSON.stringify({ type: 'hello', token: 'tok' })}\n${JSON.stringify({ type: 'check', botId: 'bot_zz', url: 'https://a.example/', host: 'a.example', kind: 'generic' })}\n`);
    });
    expect(JSON.parse(reply.trim())).toEqual({ type: 'answer', outcome: 'skip' });
    expect(named('browser.help')).toEqual([]);
  });

  it('maps every ending', () => {
    expect([answerFor('handed_back'), answerFor('continued'), answerFor('declined'), answerFor('expired'), answerFor('cancelled')]).toEqual([
      'continue',
      'continue',
      'skip',
      'timeout',
      'skip',
    ]);
  });
});
