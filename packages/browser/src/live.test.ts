import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { downloadedChromiums } from './launch.js';
import { LiveChannel, liveSocketPath } from './live.js';
import { DomainPolicy } from './policy.js';
import { looksLikeCardNumber } from './redaction.js';
import { BrowserSession } from './session.js';

/*
 * The live view and Take Over (E8.1), against a real Chromium: the frames,
 * their rate, the person driving, the bot refused meanwhile, the token.
 */

const executable = process.env.HARNESS_BROWSER_EXECUTABLE ||
  (process.env.PLAYWRIGHT_BROWSERS_PATH ? downloadedChromiums(process.env.PLAYWRIGHT_BROWSERS_PATH)[0] : undefined);

let site: Server;
let base = '';
const dirs: string[] = [];

const ANIMATED = `<!doctype html><html><head><title>Moving</title><style>
  @keyframes slide { from { transform: translateX(0) } to { transform: translateX(600px) } }
  .box { width: 80px; height: 80px; background: #333; animation: slide 1s linear infinite alternate; }
</style></head><body><div class="box"></div>
<button id="b" style="position:absolute;left:20px;top:200px;width:200px;height:60px" onclick="document.title='clicked'">Press</button>
<input id="q" style="position:absolute;left:20px;top:300px">
</body></html>`;
const PAY = `<!doctype html><html><head><title>Pay</title></head><body>
  <label>Card number <input name="cardnumber" autocomplete="cc-number"></label>
  <label>Note <input name="note"></label></body></html>`;

beforeAll(async () => {
  site = createServer((req, res) => {
    if (req.url === '/moving') return res.writeHead(200, { 'content-type': 'text/html' }).end(ANIMATED);
    if (req.url === '/pay') return res.writeHead(200, { 'content-type': 'text/html' }).end(PAY);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => site.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function session(): BrowserSession {
  const dir = mkdtempSync(join(tmpdir(), 'live-'));
  dirs.push(dir);
  return new BrowserSession({ userDataDir: dir, policy: new DomainPolicy(['*']), ...(executable ? { executablePath: executable } : {}) });
}

/** A client on the live socket: what it receives, and a way to send. */
function client(path: string): Promise<{ socket: Socket; got: Array<Record<string, unknown>>; send: (m: unknown) => void; closed: Promise<void> }> {
  return new Promise((resolve, reject) => {
    const got: Array<Record<string, unknown>> = [];
    const socket = connect(path, () => resolve({ socket, got, send: (m) => socket.write(`${JSON.stringify(m)}\n`), closed }));
    const closed = new Promise<void>((r) => socket.on('close', () => r()));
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
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A JPEG's pixel size, from its start-of-frame marker. */
function jpegSize(base64: string): { width: number; height: number } {
  const b = Buffer.from(base64, 'base64');
  let i = 2;
  while (i < b.length) {
    const marker = b[i + 1]!;
    if (marker >= 0xc0 && marker <= 0xc2) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return { width: 0, height: 0 };
}

function pngWidth(base64: string): number {
  return Buffer.from(base64, 'base64').readUInt32BE(16);
}

describe('the live view', () => {
  it('drops a connection without the token', async () => {
    const s = session();
    const path = liveSocketPath(join(tmpdir(), `nope-${Date.now()}`));
    const live = new LiveChannel(s, path, 'right-token');
    await live.start();
    const c = await client(path);
    c.send({ type: 'hello', token: 'wrong' });
    await c.closed;
    expect(c.got).toEqual([]);
    await live.stop();
    await s.close();
  });

  it('streams at 5 fps or more, lets the person take over, and refuses the bot meanwhile', async () => {
    const s = session();
    const path = liveSocketPath(join(tmpdir(), `live-${Date.now()}`));
    const live = new LiveChannel(s, path, 't0k3n');
    await live.start();
    expect((await s.navigate(`${base}/moving`)).isError).toBeFalsy();

    const c = await client(path);
    c.send({ type: 'hello', token: 't0k3n' });
    c.send({ type: 'watch' });
    await wait(500);
    const before = c.got.filter((m) => m.type === 'frame').length;
    await wait(2000);
    const frames = c.got.filter((m) => m.type === 'frame');
    const fps = (frames.length - before) / 2;
    expect(fps).toBeGreaterThanOrEqual(5);
    // And not by repeating one picture: the moving page gives new frames at that rate.
    const distinct = new Set(frames.slice(before).map((f) => f.data)).size / 2;
    expect(distinct).toBeGreaterThanOrEqual(5);
    const last = frames.at(-1)!;
    expect(last).toMatchObject({ url: `${base}/moving`, title: 'Moving' });
    expect(Buffer.from(String(last.data), 'base64').subarray(0, 2).toString('hex')).toBe('ffd8'); // a JPEG

    // Frames follow the pane: a small view gets a small picture, a large one on a
    // 2x screen gets the page's full rendered pixels -- and w/h stay the page's
    // CSS size either way, which is what the person's clicks are mapped onto.
    /** The newest picture, once it is one of the size asked for: a busy computer takes longer over it. */
    const sized = async (ok: (width: number) => boolean): Promise<Record<string, unknown>> => {
      const end = Date.now() + 15_000;
      for (;;) {
        const f = c.got.filter((m) => m.type === 'frame').at(-1)!;
        if (ok(jpegSize(String(f.data)).width) || Date.now() > end) return f;
        await wait(100);
      }
    };
    c.send({ type: 'view', width: 640, height: 450 });
    const small = await sized((n) => n <= 640);
    expect(jpegSize(String(small.data)).width).toBeLessThanOrEqual(640);
    expect({ w: small.w, h: small.h }).toEqual({ w: 1280, h: 900 });
    c.send({ type: 'view', width: 2560, height: 1800 });
    const sharp = await sized((n) => n > 640);
    expect(jpegSize(String(sharp.data))).toEqual({ width: 2560, height: 1800 });
    expect({ w: sharp.w, h: sharp.h }).toEqual({ w: 1280, h: 900 });
    // The bot's own screenshot is not affected: still the page's CSS size.
    const own = await s.screenshot();
    expect(own.image?.data && pngWidth(own.image.data)).toBe(1280);

    // Take over: the bot's acting tools are refused, the person's click lands.
    c.send({ type: 'takeover' });
    await expect.poll(() => c.got.some((m) => m.type === 'state' && m.control === 'person'), { timeout: 5_000 }).toBe(true);
    expect(s.control).toBe('person');
    const refused = await s.navigate(`${base}/pay`);
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/taken over/);
    c.send({ type: 'input', event: { kind: 'click', x: 120, y: 230 } });
    await expect.poll(() => s.activePage()!.title(), { timeout: 5_000 }).toBe('clicked');
    c.send({ type: 'input', event: { kind: 'click', x: 60, y: 310 } });
    c.send({ type: 'input', event: { kind: 'type', text: 'typed by a person' } });
    // Polled, not a fixed wait: a key at a time on a loaded machine is not a race the test should lose.
    await expect.poll(() => s.activePage()!.inputValue('#q'), { timeout: 5_000 }).toBe('typed by a person');

    // Hand back: the bot drives again.
    c.send({ type: 'handback' });
    await expect.poll(() => s.control, { timeout: 5_000 }).toBe('bot');
    expect((await s.navigate(`${base}/pay`)).isError).toBeFalsy();

    // A screenshot for the timeline, on request, without watching.
    const d = await client(path);
    d.send({ type: 'hello', token: 't0k3n' });
    d.send({ type: 'shot', id: 'step_1' });
    await expect.poll(() => d.got.some((m) => m.type === 'shot'), { timeout: 10_000 }).toBe(true);
    const shot = d.got.find((m) => m.type === 'shot')!;
    expect(shot.id).toBe('step_1');
    expect(String(shot.data).length).toBeGreaterThan(100);
    d.socket.destroy();
    c.socket.destroy();
    await live.stop();
    await s.close();
  }, 30_000);
});

describe('payment fields', () => {
  it('a bot never types into a card field, or types a card number anywhere', async () => {
    const s = session();
    await s.navigate(`${base}/pay`);
    const found = await s.find('input');
    expect(found.text).toContain('Card number');
    const card = /\[(\d+)\][^\n]*Card number/.exec(found.text)?.[1];
    const note = /\[(\d+)\][^\n]*Note/.exec(found.text)?.[1];
    const typed = await s.type(Number(card), '4242 4242 4242 4242');
    expect(typed.isError).toBe(true);
    expect(typed.text).toMatch(/payment field/);
    const sneaky = await s.type(Number(note), '4242424242424242');
    expect(sneaky.isError).toBe(true);
    expect((await s.type(Number(note), 'Deliver after 5pm')).isError).toBeFalsy();
    expect(looksLikeCardNumber('4111-1111-1111-1111')).toBe(true);
    expect(looksLikeCardNumber('4111-1111-1111-1112')).toBe(false);
    expect(looksLikeCardNumber('12345')).toBe(false);
    await s.close();
  }, 30_000);
});
