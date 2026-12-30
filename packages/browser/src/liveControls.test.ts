import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { downloadedChromiums } from './launch.js';
import { LiveChannel, liveSocketPath, type LiveInput } from './live.js';
import { DomainPolicy } from './policy.js';
import { BrowserSession } from './session.js';

/*
 * The canvas update, against a real Chromium: the person's full set of
 * controls after Take Over (B3), and what the bot just did, reported to a
 * watcher (B1).
 */

const executable = process.env.HARNESS_BROWSER_EXECUTABLE ||
  (process.env.PLAYWRIGHT_BROWSERS_PATH ? downloadedChromiums(process.env.PLAYWRIGHT_BROWSERS_PATH)[0] : undefined);

let site: Server;
let port = 0;
let base = '';
const dirs: string[] = [];

const CONTROLS = `<!doctype html><html><head><title>Controls</title></head>
<body style="margin:0;width:3000px;height:3000px">
<button id="b" style="position:absolute;left:20px;top:20px;width:200px;height:60px">Press</button>
<input id="q" style="position:absolute;left:20px;top:120px;width:300px" value="hello">
<div id="pad" style="position:absolute;left:20px;top:200px;width:400px;height:100px;background:#ddd"></div>
<script>
  const log = (window.__log = []);
  const b = document.getElementById('b');
  b.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  b.addEventListener('click', (e) => log.push('click:' + e.button + ':' + e.detail + (e.shiftKey ? ':shift' : '')));
  b.addEventListener('dblclick', () => log.push('dblclick'));
  b.addEventListener('contextmenu', (e) => { e.preventDefault(); log.push('contextmenu'); });
  b.addEventListener('auxclick', (e) => log.push('auxclick:' + e.button));
  document.getElementById('q').addEventListener('keydown', (e) => log.push('keydown:' + e.key + (e.ctrlKey ? ':ctrl' : '')));
  const pad = document.getElementById('pad');
  pad.addEventListener('mousedown', (e) => log.push('down:' + e.clientX));
  pad.addEventListener('mousemove', (e) => { if (e.buttons) log.push('move'); });
  pad.addEventListener('mouseup', (e) => log.push('up:' + e.clientX));
</script></body></html>`;

const FORM = `<!doctype html><html><head><title>Form</title></head><body>
<button id="go" style="position:absolute;left:40px;top:30px;width:160px;height:40px">Sign in</button>
<label style="position:absolute;left:40px;top:100px">Notes <textarea id="notes">first draft</textarea></label>
<textarea id="bare" style="position:absolute;left:40px;top:200px">old words</textarea>
<label style="position:absolute;left:40px;top:300px">Size <select id="size"><option value="sm">Small</option><option value="lg">Large</option></select></label>
</body></html>`;

beforeAll(async () => {
  site = createServer((req, res) => {
    const html = (b: string) => res.writeHead(200, { 'content-type': 'text/html' }).end(b);
    if (req.url === '/controls') return html(CONTROLS);
    if (req.url === '/form') return html(FORM);
    if (req.url === '/other') return html('<!doctype html><title>Other</title><p>Somewhere else</p>');
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  port = (site.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => site.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function session(allow: string[] = ['*']): BrowserSession {
  const dir = mkdtempSync(join(tmpdir(), 'controls-'));
  dirs.push(dir);
  const browser = new BrowserSession({ userDataDir: dir, policy: new DomainPolicy(allow), ...(executable ? { executablePath: executable } : {}) });
  onTestFinished(() => browser.close());
  return browser;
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
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function open(s: BrowserSession, token: string) {
  const path = liveSocketPath(join(tmpdir(), `controls-${token}-${Date.now()}`));
  const live = new LiveChannel(s, path, token);
  await live.start();
  const c = await client(path);
  onTestFinished(async () => {
    c.socket.destroy();
    await live.stop();
  });
  c.send({ type: 'hello', token });
  return { live, c, input: (event: LiveInput) => c.send({ type: 'input', event }) };
}

describe('the person’s controls after Take Over', () => {
  it.each((['type', 'click', 'select', 'navigate', 'back', 'reload', 'newTab', 'closeTab'] as const).flatMap((action) =>
    [false, true].map((handback) => ({ action, handback })),
  ))('refuses prepared $action after takeover (immediate handback: $handback)', async ({ action, handback }) => {
    const s = session();
    try {
      await s.navigate(`${base}/form`);
      const found = await s.find(action === 'select' ? 'Size' : 'Notes');
      const ref = Number(found.text.match(/\[(\d+)\]/)?.[1]);
      expect(ref).toBeGreaterThan(0);
      const page = s.activePage()!;
      let navigations = 0;
      let reportedActions = 0;
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigations += 1;
      });
      s.setActionListener(() => { reportedActions += 1; });
      const actions = {
        type: () => s.type(ref, 'should not be typed'),
        click: () => s.click(ref),
        select: () => s.select(ref, 'Large'),
        navigate: () => s.navigate(`${base}/other`),
        back: () => s.back(),
        reload: () => s.reload(),
        newTab: () => s.newTab(`${base}/other`),
        closeTab: () => s.closeTab(0),
      };
      const pending = actions[action]();
      s.setControl('person');
      if (handback) s.setControl('bot');
      const result = await pending;
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/taken over/);
      expect(s.activePage()).toBe(page);
      expect(page.context().pages()).toEqual([page]);
      expect(page.url()).toBe(`${base}/form`);
      expect(await page.inputValue('#notes')).toBe('first draft');
      expect(await page.inputValue('#size')).toBe('sm');
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
      expect(navigations).toBe(0);
      expect(reportedActions).toBe(0);
      if (!handback) s.setControl('bot');
      expect((await s.navigate(`${base}/other`)).isError).toBeFalsy();
      expect(page.url()).toBe(`${base}/other`);
    } finally {
      await s.close();
    }
  });

  it('clicks with any button, double clicks, holds modifiers, presses chords, pastes, scrolls sideways and drags', async () => {
    const s = session();
    expect((await s.navigate(`${base}/controls`)).isError).toBeFalsy();
    const { live, c, input } = await open(s, 'tk1');
    const page = s.activePage()!;
    const log = () => page.evaluate(() => (window as unknown as { __log: string[] }).__log.splice(0));

    // Before Take Over, nothing the person sends lands.
    input({ kind: 'click', x: 100, y: 50 });
    await wait(300);
    expect(await log()).toEqual([]);

    c.send({ type: 'takeover' });
    await wait(200);
    input({ kind: 'click', x: 100, y: 50, button: 'right' });
    input({ kind: 'click', x: 100, y: 50, button: 'middle' });
    input({ kind: 'click', x: 100, y: 50, modifiers: ['Shift'] });
    await wait(400);
    const clicked = await log();
    expect(clicked.slice(0, 2).sort()).toEqual(['auxclick:2', 'contextmenu']);
    expect(clicked.slice(2)).toEqual(['auxclick:1', 'click:0:1:shift']);
    // The modifier was let go: a plain click afterwards is plain.
    input({ kind: 'click', x: 100, y: 50, clicks: 2 });
    await wait(400);
    expect(await log()).toEqual(['click:0:1', 'click:0:2', 'dblclick']);

    // Control+A then a key replaces what was in the field; a paste is one insertion, no key per character.
    input({ kind: 'click', x: 100, y: 130 });
    input({ kind: 'key', key: 'a', modifiers: ['Control'] });
    input({ kind: 'paste', text: 'pasted by a person' });
    await wait(400);
    expect(await page.inputValue('#q')).toBe('pasted by a person');
    expect(await log()).toEqual(['keydown:Control:ctrl', 'keydown:a:ctrl']);

    // A drag: press, travel, release, in order.
    input({ kind: 'drag', from: { x: 40, y: 250 }, to: { x: 300, y: 250 } });
    await wait(500);
    const dragged = await log();
    expect(dragged[0]).toBe('down:40');
    expect(dragged.at(-1)).toBe('up:300');
    expect(dragged.filter((e) => e === 'move').length).toBeGreaterThan(3);

    // Scrolling sideways as well as down.
    input({ kind: 'scroll', dy: 300, dx: 500 });
    await wait(500);
    const scrolled = await page.evaluate(() => [window.scrollX, window.scrollY]);
    expect(scrolled[0]).toBeGreaterThan(0);
    expect(scrolled[1]).toBeGreaterThan(0);

    c.socket.destroy();
    await live.stop();
    await s.close();
  }, 30_000);

  it('opens any http(s) address and walks history, while the bot reads nothing off its list and leaves the tab alone', async () => {
    // The bot may use 127.0.0.1 only; "localhost" is somewhere else to it.
    const s = session(['127.0.0.1']);
    expect((await s.navigate(`${base}/controls`)).isError).toBeFalsy();
    const { live, c, input } = await open(s, 'tk2');
    const page = s.activePage()!;
    c.send({ type: 'takeover' });
    await wait(200);

    input({ kind: 'navigate', url: `http://localhost:${port}/other` });
    await wait(1200);
    expect(page.url()).toBe(`http://localhost:${port}/other`);
    expect(await page.title()).toBe('Other');

    // The bot reading meanwhile is refused, and the person's tab is not blanked under them.
    const read = await s.read();
    expect(read.isError).toBe(true);
    expect(read.text).toMatch(/person has the browser/);
    expect(read.text).not.toMatch(/Somewhere else/);
    expect(page.url()).toBe(`http://localhost:${port}/other`);

    // Not a scheme the person can reach through the side door, even skipping the daemon's check.
    input({ kind: 'navigate', url: 'javascript:document.title="owned"' });
    await wait(300);
    expect(await page.title()).toBe('Other');

    input({ kind: 'history', action: 'back' });
    await wait(800);
    expect(page.url()).toBe(`${base}/controls`);
    input({ kind: 'history', action: 'forward' });
    await wait(800);
    expect(page.url()).toBe(`http://localhost:${port}/other`);
    await page.evaluate(() => {
      document.title = 'changed';
    });
    input({ kind: 'history', action: 'reload' });
    await wait(800);
    expect(await page.title()).toBe('Other');

    // Handed back on a page off the bot's list: its first call gets off it, and says so.
    c.send({ type: 'handback' });
    await wait(200);
    const after = await s.read();
    expect(after.isError).toBe(true);
    expect(after.text).toMatch(/Refused: the browser ended up at http:\/\/localhost/);
    expect(page.url()).not.toContain('localhost');

    c.socket.destroy();
    await live.stop();
    await s.close();
  }, 30_000);
});

describe('what the bot does, shown to a watcher', () => {
  it('reports each acting tool with a plain label and the element’s box, and never what was typed', async () => {
    const s = session();
    const { live, c } = await open(s, 'tk3');
    c.send({ type: 'watch' });
    await wait(100);
    const actions = () => c.got.filter((m) => m.type === 'action');

    expect((await s.navigate(`${base}/form`)).isError).toBeFalsy();
    const found = await s.find('*');
    const ref = (label: RegExp) => Number(new RegExp(`\\[(\\d+)\\][^\\n]*${label.source}`).exec(found.text)?.[1]);
    expect((await s.click(ref(/Sign in/))).isError).toBeFalsy();
    expect((await s.type(ref(/Notes/), 'hello there')).isError).toBeFalsy();
    // An unlabelled text area is "named" by its contents in browser_find; never in the live view.
    const bare = Number(/\[(\d+)\] textbox "old words"/.exec(found.text)?.[1]);
    expect((await s.type(bare, 'more words', true)).isError).toBeFalsy();
    expect((await s.select(ref(/Size/), 'Large')).isError).toBeFalsy();
    await s.navigate(`${base}/controls`);
    await s.back();
    await s.reload();
    await wait(300);

    const got = actions();
    expect(got.map((a) => [a.tool, a.label])).toEqual([
      ['browser_navigate', 'Opened 127.0.0.1'],
      ['browser_click', 'Clicked "Sign in"'],
      ['browser_type', 'Typed into "Notes"'],
      ['browser_type', 'Typed into a text box and pressed Enter'],
      ['browser_select', 'Chose "Large" in "Size"'],
      ['browser_navigate', 'Opened 127.0.0.1'],
      ['browser_back', 'Went back'],
      ['browser_reload', 'Reloaded'],
    ]);
    // The button's box, in the page's CSS pixels (the frame's w x h).
    expect(got[1]).toMatchObject({ box: { x: 40, y: 30, w: 160, h: 40 }, url: `${base}/form` });
    expect(got[0]!.box).toBeNull();
    expect(Number.isNaN(Date.parse(String(got[1]!.at)))).toBe(false);
    const wire = JSON.stringify(got);
    for (const secret of ['hello there', 'first draft', 'old words', 'more words']) expect(wire).not.toContain(secret);

    // Nobody watching: no listener on the session, and nothing sent.
    c.send({ type: 'unwatch' });
    await wait(200);
    expect((s as unknown as { actionListener: unknown }).actionListener).toBeNull();
    const before = actions().length;
    await s.reload();
    await wait(200);
    expect(actions().length).toBe(before);

    c.socket.destroy();
    await live.stop();
    await s.close();
  }, 30_000);
});
