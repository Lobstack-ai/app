import { createServer, type Server, type Socket } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NOBODY_TO_ASK, resolveHumanCheck, socketAsker, type HumanCheckAnswer, type HumanCheckTicket } from './humanCheck.js';

/* The human-check state machine: every way a check can end, with fakes for the page and the daemon. */

function ticket(opened: 'waiting' | HumanCheckAnswer, answered: HumanCheckAnswer = opened === 'waiting' ? 'continue' : opened): HumanCheckTicket {
  return { opened: Promise.resolve(opened), answered: Promise.resolve(answered), cancel: vi.fn() };
}

describe('resolveHumanCheck', () => {
  it('continue, and the page is clear: passed, after showing it', async () => {
    const show = vi.fn(async () => undefined);
    const recheck = vi.fn(async () => true);
    expect(await resolveHumanCheck({ ticket: ticket('waiting', 'continue'), show, recheck })).toEqual({ passed: true });
    expect(show).toHaveBeenCalledOnce();
    expect(recheck).toHaveBeenCalledOnce();
  });

  it('continue, and the page is still a check: not passed, and not asked again', async () => {
    const recheck = vi.fn(async () => false);
    expect(await resolveHumanCheck({ ticket: ticket('waiting', 'continue'), show: async () => undefined, recheck })).toEqual({
      passed: false,
      why: 'still_blocked',
    });
    expect(recheck).toHaveBeenCalledOnce();
  });

  it('the page moves on by itself: passed with nothing pressed, and the card comes down', async () => {
    const pages = [false, true, false, true, true];
    const t: HumanCheckTicket = { opened: Promise.resolve('waiting'), answered: new Promise(() => undefined), cancel: vi.fn() };
    const recheck = vi.fn(async () => true);
    const through = vi.fn(async () => pages.shift() ?? true);
    expect(await resolveHumanCheck({ ticket: t, show: async () => undefined, recheck, through, lookMs: 1 })).toEqual({ passed: true });
    /* Clear once and a check again is a page between two loads. */
    expect(through).toHaveBeenCalledTimes(5);
    expect(recheck).not.toHaveBeenCalled();
    expect(t.cancel).toHaveBeenCalledOnce();
  });

  it('skip and timeout end it without looking at the page again', async () => {
    const recheck = vi.fn(async () => true);
    expect(await resolveHumanCheck({ ticket: ticket('waiting', 'skip'), show: async () => undefined, recheck })).toEqual({ passed: false, why: 'skipped' });
    expect(await resolveHumanCheck({ ticket: ticket('waiting', 'timeout'), show: async () => undefined, recheck })).toEqual({ passed: false, why: 'timeout' });
    expect(recheck).not.toHaveBeenCalled();
  });

  it('unattended answers at once: nothing is shown and nothing waits', async () => {
    const show = vi.fn(async () => undefined);
    expect(await resolveHumanCheck({ ticket: ticket('unattended'), show, recheck: async () => true })).toEqual({ passed: false, why: 'unattended' });
    expect(show).not.toHaveBeenCalled();
  });

  it('nobody to ask is the same, at once', async () => {
    expect(await resolveHumanCheck({ ticket: NOBODY_TO_ASK({ url: 'https://a/', host: 'a', kind: 'generic' }), show: async () => undefined, recheck: async () => true })).toEqual({
      passed: false,
      why: 'unavailable',
    });
  });

  it('a window that will not open does not stop the ask', async () => {
    const r = await resolveHumanCheck({ ticket: ticket('waiting', 'continue'), show: async () => Promise.reject(new Error('no display')), recheck: async () => true });
    expect(r).toEqual({ passed: true });
  });

  it('keeps telling the caller it is alive while it waits', async () => {
    vi.useFakeTimers();
    let answer!: (a: HumanCheckAnswer) => void;
    const t: HumanCheckTicket = { opened: Promise.resolve('waiting'), answered: new Promise((r) => (answer = r)), cancel: () => undefined };
    const onWaiting = vi.fn();
    const done = resolveHumanCheck({ ticket: t, show: async () => undefined, recheck: async () => true, onWaiting, everyMs: 1000 });
    await vi.advanceTimersByTimeAsync(3500);
    expect(onWaiting).toHaveBeenCalledTimes(3);
    answer('skip');
    await expect(done).resolves.toEqual({ passed: false, why: 'skipped' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(onWaiting).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});

describe('socketAsker', () => {
  let server: Server | null = null;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  function daemon(onCheck: (msg: Record<string, unknown>, socket: Socket) => void): string {
    const path = process.platform === 'win32' ? `\\\\.\\pipe\\hc-test-${process.pid}-${Date.now()}` : join(mkdtempSync(join(tmpdir(), 'hc-')), 's.sock');
    server = createServer((socket) => {
      let buf = '';
      let hello = false;
      socket.setEncoding('utf8');
      socket.on('data', (c: string) => {
        buf += c;
        let i: number;
        while ((i = buf.indexOf('\n')) >= 0) {
          const msg = JSON.parse(buf.slice(0, i)) as Record<string, unknown>;
          buf = buf.slice(i + 1);
          if (!hello) {
            hello = msg.type === 'hello' && msg.token === 'tok';
            if (!hello) socket.destroy();
            continue;
          }
          if (msg.type === 'check') onCheck(msg, socket);
        }
      });
    });
    server.listen(path);
    return path;
  }

  it('sends the check, hears waiting, then the answer', async () => {
    let seen: Record<string, unknown> | null = null;
    const path = daemon((msg, socket) => {
      seen = msg;
      socket.write(`${JSON.stringify({ type: 'waiting' })}\n`);
      setTimeout(() => socket.write(`${JSON.stringify({ type: 'answer', outcome: 'continue' })}\n`), 20);
    });
    const t = socketAsker({ path, token: 'tok', botId: 'bot_1', threadId: 'thr_1' })({ url: 'https://clutch.co/x', host: 'clutch.co', kind: 'cloudflare' });
    expect(await t.opened).toBe('waiting');
    expect(await t.answered).toBe('continue');
    expect(seen).toMatchObject({ botId: 'bot_1', threadId: 'thr_1', host: 'clutch.co', url: 'https://clutch.co/x', kind: 'cloudflare' });
  });

  it('an unattended answer comes back as the first and last word', async () => {
    const path = daemon((_m, socket) => socket.write(`${JSON.stringify({ type: 'answer', outcome: 'unattended' })}\n`));
    const t = socketAsker({ path, token: 'tok', botId: 'bot_1' })({ url: 'https://a/', host: 'a', kind: 'generic' });
    expect(await t.opened).toBe('unattended');
    expect(await t.answered).toBe('unattended');
  });

  it('no daemon: nobody was asked', async () => {
    const t = socketAsker({ path: join(tmpdir(), 'no-such-hc.sock'), token: 'tok', botId: 'bot_1', connectTimeoutMs: 500 })({ url: 'https://a/', host: 'a', kind: 'generic' });
    expect(await t.opened).toBe('unavailable');
  });

  it('the daemon going away mid-wait is a timeout, not a pass', async () => {
    const path = daemon((_m, socket) => {
      socket.write(`${JSON.stringify({ type: 'waiting' })}\n`);
      setTimeout(() => socket.destroy(), 20);
    });
    const t = socketAsker({ path, token: 'tok', botId: 'bot_1' })({ url: 'https://a/', host: 'a', kind: 'generic' });
    expect(await t.opened).toBe('waiting');
    expect(await t.answered).toBe('timeout');
  });
});
