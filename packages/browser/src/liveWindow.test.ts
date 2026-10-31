import { mkdtempSync, rmSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, onTestFinished } from 'vitest';
import { LiveChannel, type LiveSession } from './live.js';

/*
 * "Open in a window" and "Keep it in the canvas" over the live socket, with a
 * stand-in session: the channel asks the session, answers the one who asked,
 * and tells every watcher where the browser is now. The session's own side
 * (what may move, and when) is in humanCheckSession.test.ts.
 */

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function fakeSession(): LiveSession & { calls: boolean[] } {
  let windowed = false;
  const calls: boolean[] = [];
  return {
    calls,
    control: 'bot',
    setControl: () => undefined,
    activePage: () => null,
    get windowed() {
      return windowed;
    },
    canOpenWindow: () => !windowed,
    moveBrowser: async (on: boolean) => {
      calls.push(on);
      windowed = on;
      return { text: on ? 'It is open in a window on this computer too.' : 'It is back in the canvas.' };
    },
  };
}

async function channel(session: LiveSession): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'lw-'));
  dirs.push(dir);
  const path = process.platform === 'win32' ? `\\\\.\\pipe\\lw-${Date.now()}` : join(dir, 's.sock');
  const live = new LiveChannel(session, path, 'tok');
  await live.start();
  onTestFinished(() => live.stop());
  return path;
}

function client(path: string): Promise<{ socket: Socket; got: Array<Record<string, unknown>>; send: (m: unknown) => void }> {
  return new Promise((resolve, reject) => {
    const got: Array<Record<string, unknown>> = [];
    const socket = connect(path, () => resolve({ socket, got, send: (m) => socket.write(`${JSON.stringify(m)}\n`) }));
    let buf = '';
    socket.setEncoding('utf8');
    socket.on('data', (c: string) => {
      buf += c;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        got.push(JSON.parse(buf.slice(0, i)) as Record<string, unknown>);
        buf = buf.slice(i + 1);
      }
    });
    socket.on('error', reject);
    onTestFinished(() => {
      socket.destroy();
    });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('a window, at the person’s word, over the live socket', () => {
  it('says in its state whether there is a window and whether one can open', async () => {
    const path = await channel(fakeSession());
    const c = await client(path);
    c.send({ type: 'hello', token: 'tok' });
    await wait(100);
    expect(c.got[0]).toMatchObject({ type: 'state', window: false, canWindow: true });
  });

  it('moves the browser, answers the asker, and tells the watchers', async () => {
    const s = fakeSession();
    const path = await channel(s);
    const watcher = await client(path);
    watcher.send({ type: 'hello', token: 'tok' });
    watcher.send({ type: 'watch' });
    const asker = await client(path);
    asker.send({ type: 'hello', token: 'tok' });
    await wait(100);
    asker.send({ type: 'window', id: 'w1', on: true });
    await wait(150);
    expect(s.calls).toEqual([true]);
    expect(asker.got.find((m) => m.type === 'windowed')).toEqual({ type: 'windowed', id: 'w1', ok: true, text: 'It is open in a window on this computer too.' });
    expect(watcher.got.filter((m) => m.type === 'state').at(-1)).toMatchObject({ window: true, canWindow: false });

    asker.send({ type: 'window', id: 'w2', on: false });
    await wait(150);
    expect(s.calls).toEqual([true, false]);
    expect(watcher.got.filter((m) => m.type === 'state').at(-1)).toMatchObject({ window: false, canWindow: true });
  });

  it('refuses before the token, and says so for a session that cannot move', async () => {
    const s = fakeSession();
    const path = await channel(s);
    const stranger = await client(path);
    stranger.send({ type: 'window', id: 'x', on: true });
    await wait(100);
    expect(s.calls).toEqual([]);

    const fixed: LiveSession = { control: 'bot', setControl: () => undefined, activePage: () => null };
    const path2 = await channel(fixed);
    const c = await client(path2);
    c.send({ type: 'hello', token: 'tok' });
    c.send({ type: 'window', id: 'y', on: true });
    await wait(100);
    expect(c.got.find((m) => m.type === 'windowed')).toMatchObject({ id: 'y', ok: false });
    expect(c.got.find((m) => m.type === 'state')).toMatchObject({ window: false, canWindow: false });
  });
});
