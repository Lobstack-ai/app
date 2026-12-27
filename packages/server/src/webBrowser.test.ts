import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchTargets } from '@harness/browser/launch';
import type { WebState } from '@harness/core';
import { downloadName, explain, keepFile, WebBrowser } from './webBrowser.js';
import { checkWebInput, webHandlers } from './rpcWeb.js';
import type { RpcDeps } from './rpc.js';

/*
 * A real Chromium against a real site on this machine, as the agents' browser
 * is tested: what is promised here (a login survives a restart, a download
 * never lands on a file) is about what the browser does.
 */

const dirs: string[] = [];
const temp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'lob-web-'));
  dirs.push(d);
  return d;
};
let site: Server;
let base = '';
const uploads: string[] = [];

const PAGES: Record<string, string> = {
  '/': `<title>Shop</title><link rel=icon href=/icon.svg><h1>Shop</h1>
    <a id=next href="/two" style="position:absolute;left:20px;top:100px">Second page</a>
    <a id=pop href="/two" target=_blank style="position:absolute;left:20px;top:140px">Opens a window</a>
    <a id=dl href="/file" style="position:absolute;left:20px;top:180px">Get the file</a>
    <input id=name style="position:absolute;left:20px;top:220px;width:200px">
    <select id=size style="position:absolute;left:20px;top:260px;width:120px"><option value=s>Small<option value=l>Large</select>
    <input type=file id=up style="position:absolute;left:20px;top:300px">
    <button id=ask style="position:absolute;left:20px;top:340px" onclick="document.title=confirm('Delete it?')?'yes':'no'">Ask</button>
    <p style="position:absolute;left:20px;top:380px">A needle in the hay<b>stack</b>, and a Needle</p>
    <script>document.querySelector('#size').onchange=e=>document.title='size '+e.target.value;
      document.querySelector('#up').onchange=async e=>{await fetch('/up',{method:'POST',body:await e.target.files[0].text()});document.title='sent '+e.target.files[0].name}</script>`,
  '/two': '<title>Second</title><h1>Second page</h1>',
  '/spam': '<title>Spam</title><script>setTimeout(()=>window.open("/two"),300)</script>',
  '/leave': '<title>Draft</title><textarea autofocus></textarea><script>onbeforeunload=e=>{e.preventDefault();return "x"}</script>',
};

beforeAll(async () => {
  site = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (path === '/file') return void res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="report.csv"' }).end('a,b\n1,2\n');
    if (path === '/icon.svg') return void res.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg"/>');
    if (path === '/login') return void res.writeHead(302, { 'set-cookie': 'who=brandon; Max-Age=86400; Path=/', location: '/me' }).end();
    if (path === '/me') return void res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>${/who=(\w+)/.exec(req.headers.cookie ?? '')?.[1] ?? 'nobody'}</title>`);
    if (path === '/up') {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      return void req.on('end', () => (uploads.push(body), res.end('ok')));
    }
    const page = PAGES[path];
    res.writeHead(page ? 200 : 404, { 'content-type': 'text/html' }).end(page ?? '<title>Missing</title>');
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
afterAll(async () => {
  site.closeAllConnections();
  await new Promise((r) => site.close(r));
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const until = async (w: WebBrowser, ok: (s: WebState) => boolean, what: string): Promise<WebState> => {
  const end = Date.now() + 20_000;
  let s = w.state();
  while (!ok(s)) {
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(s.tabs)} ${JSON.stringify(s.ask)}`);
    await w.next({ rev: s.rev, pictures: true, frame: Number.MAX_SAFE_INTEGER }, 300);
    s = w.state();
  }
  return s;
};
/** The next picture of a page this wide. */
const picture = async (w: WebBrowser, wide: number): Promise<{ w: number; h: number; tabId: string }> => {
  const end = Date.now() + 10_000;
  for (let n = 0; Date.now() < end; ) {
    const { frame } = await w.next({ rev: w.state().rev, frame: n }, 1_000);
    if (frame?.w === wide) return { w: frame.w, h: frame.h, tabId: frame.tabId };
    n = frame?.n ?? n;
  }
  throw new Error(`no picture ${wide} wide`);
};
const front = (s: WebState) => s.tabs.find((t) => t.id === s.active)!;
const press = async (w: WebBrowser, x: number, y: number, more: { button?: 'left' | 'middle'; modifiers?: ['Control'] } = {}): Promise<void> => {
  const id = w.state().active;
  await w.input(id, { kind: 'mouse', type: 'down', x, y, ...more });
  await w.input(id, { kind: 'mouse', type: 'up', x, y, ...more });
};

describe('names and words', () => {
  it('gives a download a name every system takes', () => {
    expect(downloadName('../../etc/passwd')).toBe('passwd');
    expect(downloadName('C:\\x\\..\\.bashrc')).toBe('bashrc');
    expect(downloadName('con.txt')).toBe('_con.txt');
    expect(downloadName('inv\u202efdp.exe')).toBe('inv_fdp.exe');
    expect(downloadName('  ')).toBe('download');
    expect(downloadName(`${'a'.repeat(400)}.pdf`)).toMatch(/^a+\.pdf$/);
    expect(downloadName(`${'a'.repeat(400)}.pdf`).length).toBeLessThanOrEqual(180);
  });
  it('never puts a file where there is one', async () => {
    const d = temp();
    const from = join(d, 'from');
    writeFileSync(from, 'new');
    const to = join(d, 'Downloads');
    mkdirSync(to);
    writeFileSync(join(to, 'a.tar.gz'), 'mine');
    const saved = await Promise.all([keepFile(from, to, 'a.tar.gz'), keepFile(from, to, 'a.tar.gz')]);
    expect(new Set(saved).size).toBe(2);
    expect(readdirSync(to).sort()).toEqual(['a (1).tar.gz', 'a (2).tar.gz', 'a.tar.gz']);
    expect(readFileSync(join(to, 'a.tar.gz'), 'utf8')).toBe('mine');
  });
  it('says why a page did not open in plain words', () => {
    expect(explain('ERR_NAME_NOT_RESOLVED', 'https://nope.example/a').title).toBe('Can’t Find This Site');
    expect(explain('ERR_CERT_DATE_INVALID', 'https://old.example/').kind).toBe('unsafe');
    expect(explain('ERR_SOMETHING', 'https://x.example/').code).toBe('ERR_SOMETHING');
  });
  it('takes only input it knows', () => {
    expect(checkWebInput({ kind: 'key', type: 'down', key: ' ' })).toMatchObject({ key: 'Space' });
    expect(() => checkWebInput({ kind: 'key', type: 'down', key: 'LaunchMail' })).toThrow();
    expect(() => checkWebInput({ kind: 'mouse', type: 'down', x: NaN, y: 1 })).toThrow();
    expect(() => checkWebInput({ kind: 'mouse', type: 'down', x: 1, y: 1, modifiers: ['Fn'] })).toThrow();
    expect(() => checkWebInput({ kind: 'eval', text: '1' })).toThrow();
  });
  it('is the owner’s alone', () => {
    const deps = { caller: { kind: 'person', name: 'Sam' }, webBrowser: {} } as unknown as RpcDeps;
    for (const [method, handler] of Object.entries(webHandlers)) {
      let said = '';
      try {
        const out = (handler as (p: unknown, d: RpcDeps) => unknown)({ id: 'x', do: 'add', how: 'back', event: { kind: 'text', text: 'a' }, x: 1, y: 1 }, deps);
        if (out instanceof Promise) out.catch(() => undefined);
        void Promise.resolve(out).catch((e: unknown) => (said = String(e)));
      } catch (err) {
        said = String(err);
      }
      if (said) expect(said, method).toContain("someone else's computer");
    }
  });
});

const HAS = launchTargets().some((t) => t.kind === 'executable');
describe.skipIf(!HAS)('the person’s browser', { timeout: 120_000 }, () => {
  it('opens pages, goes back and forward, opens windows as tabs, and answers a page', async () => {
    const downloads = temp();
    writeFileSync(join(downloads, 'report.csv'), 'mine');
    const w = new WebBrowser({ dir: temp(), downloadsDir: downloads });
    try {
      await w.fit({ width: 900, height: 600, scale: 2 });
      const id = w.state().active;
      await w.go(id, base);
      let s = await until(w, (x) => front(x).title === 'Shop' && !front(x).loading && front(x).icon !== null, 'opens');
      expect(front(s)).toMatchObject({ canBack: false, canForward: false, error: null });
      // A picture, sharp on a sharp screen, and the page the size of the window.
      expect(await picture(w, 900)).toEqual({ w: 900, h: 600, tabId: id });

      await press(w, 40, 110);
      s = await until(w, (x) => front(x).title === 'Second' && front(x).canBack, 'follows a link');
      await w.step(id, 'back');
      await until(w, (x) => front(x).title === 'Shop' && front(x).canForward && !front(x).loading, 'goes back');

      // A list on the page is drawn by the window, and picking from it changes the page.
      await press(w, 60, 270);
      s = await until(w, (x) => x.ask?.kind === 'choose', 'offers a list');
      expect(s.ask).toMatchObject({ options: [{ label: 'Small', on: true }, { label: 'Large' }] });
      await w.answer(s.ask!.id, { ok: true, index: 1 });
      await until(w, (x) => front(x).title === 'size l', 'picks from it');

      // Typing, selecting and copying.
      await press(w, 60, 230);
      await w.input(id, { kind: 'text', text: 'héllo' });
      await w.input(id, { kind: 'key', type: 'down', key: '!' });
      await w.input(id, { kind: 'key', type: 'down', key: 'a', modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
      expect(await w.copy(id, false)).toBe('héllo!');
      expect(await w.copy(id, true)).toBe('héllo!');
      expect(await w.copy(id, false)).toBe('');

      // Finds words, over the edge of an element and whatever their case.
      expect(await w.find(id, 'needle', 1)).toEqual({ at: 1, of: 2 });
      expect(await w.find(id, 'needle', 1)).toEqual({ at: 2, of: 2 });
      expect(await w.find(id, 'needle', 1)).toEqual({ at: 1, of: 2 });
      expect(await w.find(id, 'haystack', 1)).toEqual({ at: 1, of: 1 });
      expect(await w.find(id, 'nothing', 1)).toEqual({ at: 0, of: 0 });

      // A question from the page.
      void press(w, 40, 350);
      s = await until(w, (x) => x.ask?.kind === 'confirm', 'asks');
      expect(s.ask).toMatchObject({ text: 'Delete it?' });
      await w.answer(s.ask!.id, { ok: true });
      await until(w, (x) => front(x).title === 'yes', 'hears the answer');

      // A file goes up.
      await press(w, 50, 310);
      s = await until(w, (x) => x.ask?.kind === 'files', 'wants a file');
      await w.answer(s.ask!.id, { ok: true, files: [{ name: 'note.txt', type: 'text/plain', base64: Buffer.from('hi there').toString('base64') }] });
      await until(w, (x) => front(x).title === 'sent note.txt', 'sends it');
      expect(uploads.at(-1)).toBe('hi there');

      // A file comes down, beside the one already there.
      await press(w, 40, 190);
      s = await until(w, (x) => x.downloads[0]?.state === 'done', 'downloads');
      expect(s.downloads[0]).toMatchObject({ name: 'report (1).csv', path: join(downloads, 'report (1).csv'), got: 8 });
      expect(readFileSync(join(downloads, 'report.csv'), 'utf8')).toBe('mine');
      expect(front(s).url).toBe(`${base}/`);

      // A window it opens is a tab in front; a middle click's stays behind.
      await press(w, 40, 150);
      s = await until(w, (x) => x.tabs.length === 2 && front(x).title === 'Second', 'opens a tab');
      await w.shut(s.active);
      // An open window never stops asking for pictures: that must not open the tab again.
      s = await until(w, (x) => x.tabs.length === 1, 'closes it');
      await new Promise((r) => setTimeout(r, 300));
      expect(w.state().tabs.map((t) => t.id)).toEqual([id]);
      expect(s.closed).toBe(1);
      await press(w, 40, 110, { button: 'middle' });
      s = await until(w, (x) => x.tabs.length === 2, 'opens behind');
      expect(s.active).toBe(id);

      // Right-click.
      expect(await w.point(id, 40, 110)).toMatchObject({ link: `${base}/two`, own: false, editable: false });

      // Zoom makes a smaller page, drawn larger, and is kept for the site.
      await w.zoom(id, 1.5);
      await until(w, (x) => front(x).zoom === 1.5, 'zooms');
      expect(await picture(w, 600)).toMatchObject({ h: 400 });
    } finally {
      await w.close();
    }
  });

  it('holds back a window nobody clicked for, and asks before losing unsaved work', async () => {
    const w = new WebBrowser({ dir: temp(), downloadsDir: temp() });
    try {
      await w.go(w.state().active, `${base}/spam`);
      let s = await until(w, (x) => x.held !== null, 'holds it back');
      expect(s.held).toEqual({ url: `${base}/two`, from: new URL(base).host });
      expect(s.tabs).toHaveLength(1);
      const later = await w.open(`${base}/leave`);
      await until(w, (x) => front(x).title === 'Draft', 'opens a draft');
      await press(w, 30, 20);
      await w.input(later, { kind: 'key', type: 'down', key: 'x' });
      await w.shut(later);
      s = await until(w, (x) => x.ask?.kind === 'leave', 'asks first');
      await w.answer(s.ask!.id, { ok: false });
      // Said at once, and still true when the wait for a stuck page is over.
      await new Promise((r) => setTimeout(r, 6_500));
      expect(w.state().tabs.some((t) => t.id === later)).toBe(true);
      await w.shut(later);
      s = await until(w, (x) => x.ask?.kind === 'leave', 'asks again');
      await w.answer(s.ask!.id, { ok: true });
      await until(w, (x) => !x.tabs.some((t) => t.id === later), 'closes');
    } finally {
      await w.close();
    }
  });

  it('keeps tabs, bookmarks, history and logins over a restart, for this person only', async () => {
    const dir = temp();
    const one = new WebBrowser({ dir, downloadsDir: temp() });
    await one.go(one.state().active, `${base}/login`);
    await until(one, (x) => front(x).title === 'brandon', 'logs in');
    one.mark('Me', `${base}/me`);
    await one.open();
    await one.close();
    if (process.platform !== 'win32') {
      expect(statSync(join(dir, 'history.json')).mode & 0o077).toBe(0);
      expect(statSync(join(dir, 'profile')).mode & 0o077).toBe(0);
    }

    const two = new WebBrowser({ dir, downloadsDir: temp() });
    try {
      const s = two.state();
      expect(s.tabs.map((t) => t.url)).toEqual([`${base}/me`, '']);
      expect(s.marks).toMatchObject([{ name: 'Me' }]);
      expect(two.history('brandon', 10)).toHaveLength(1);
      await two.pick(s.tabs[0]!.id);
      await two.step(s.tabs[0]!.id, 'reload');
      await until(two, (x) => front(x).title === 'brandon' && !front(x).loading, 'is still logged in');
      await two.clear({ cookies: true, history: true });
      await two.step(s.tabs[0]!.id, 'reload');
      await until(two, (x) => front(x).title === 'nobody', 'forgets');
      expect(two.history('', 10).every((v) => v.title !== 'brandon')).toBe(true);
    } finally {
      await two.close();
    }
  });

  it('says so when a page can’t open, and goes to sleep without losing a tab', async () => {
    const w = new WebBrowser({ dir: temp(), downloadsDir: temp(), sleepMs: 1_500 });
    try {
      const id = w.state().active;
      await w.go(id, 'http://127.0.0.1:9');
      let s = await until(w, (x) => front(x).error !== null, 'fails');
      expect(front(s).error?.title.length).toBeGreaterThan(5);
      await w.go(id, `${base}/two`);
      await until(w, (x) => front(x).title === 'Second' && !front(x).loading, 'recovers');
      expect(() => w.state()).not.toThrow();
      await expect(w.go(id, 'file:///etc/passwd')).rejects.toThrow('Only web pages open here');
      await new Promise((r) => setTimeout(r, 4_000));
      expect((w as unknown as { context: unknown }).context).toBeNull();
      s = w.state();
      expect(s.tabs).toHaveLength(1);
      expect(front(s)).toMatchObject({ url: `${base}/two`, title: 'Second', error: null });
      await w.next({ rev: s.rev }, 200);
      await until(w, (x) => front(x).title === 'Second' && x.status === 'ready' && !front(x).loading && (w as unknown as { context: unknown }).context !== null, 'wakes');
    } finally {
      await w.close();
    }
  });
});
