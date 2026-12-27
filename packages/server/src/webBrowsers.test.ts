import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchTargets } from '@harness/browser/launch';
import type { WebState } from '@harness/core';
import { easyToGuess, LoginVault } from './logins.js';
import { openFileVault } from './vault.js';
import { nearlySame, type WebBrowser } from './webBrowser.js';
import { loginIsFor, WebBrowsers } from './webBrowsers.js';

const KEY = randomBytes(32);
const dirs: string[] = [];
const temp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'lob-webs-'));
  dirs.push(d);
  return d;
};
let site: Server;
let base = '';
const LOGIN = `<title>Log in</title><form method=post action=/session>
  <input name=email type=email autocomplete=username style="position:absolute;left:20px;top:20px;width:200px;height:24px">
  <input name=password type=password style="position:absolute;left:20px;top:60px;width:200px;height:24px">
  <button style="position:absolute;left:20px;top:100px;width:100px;height:30px">Log In</button></form>`;
const PAGES: Record<string, string> = {
  '/login': LOGIN,
  '/signup': '<title>Join</title><form><input name=email><input type=password autocomplete=new-password autofocus></form>',
  '/home': '<title>Welcome</title><h1>Welcome back</h1>',
  '/plain': '<title>Plain</title><h1>Plain</h1><button style="position:absolute;left:0;top:0;width:300px;height:200px">Press</button>',
  '/drop': '<title>Drop</title><script>setTimeout(()=>{const a=document.createElement("a");a.href="/file";a.download="surprise.exe";document.body.append(a);a.click()},7500)</script>',
  '/bell': '<title>Bell</title><button onclick="Notification.requestPermission().then(p=>{document.title=p;if(p===\'granted\')new Notification(\'Table is ready\',{body:\'Come on in\'})})" style="position:absolute;left:0;top:0;width:300px;height:200px">Tell me</button>',
  '/tracked': '<title>Tracked</title><script src="https://www.google-analytics.com/analytics.js"></script>',
};
beforeAll(async () => {
  site = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    if (url.pathname === '/session') {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      return void req.on('end', () => (/password=right-horse-9/.test(body) ? res.writeHead(303, { location: '/home' }).end() : res.writeHead(401, { 'content-type': 'text/html' }).end(LOGIN)));
    }
    if (url.pathname === '/file') return void res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="surprise.exe"' }).end('MZ');
    if (url.pathname === '/find') {
      const none = url.searchParams.get('q') === 'nothing at all';
      return void res.writeHead(200, { 'content-type': 'text/html' }).end(
        none ? '<div class="no-results">No results found</div>' : `<div><a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(`${base}/home`)}">Lily &amp; bulbs</a><a class="result__snippet" href="#">Plant them <b>now</b></a></div>`,
      );
    }
    const page = PAGES[url.pathname];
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

const vault = (dir: string): LoginVault => new LoginVault(dir, openFileVault(join(dir, 'vault.json'), { key: KEY }), { emit: () => undefined });
const front = (s: WebState) => s.tabs.find((t) => t.id === s.active)!;
const until = async (w: WebBrowser, ok: (s: WebState) => boolean, what: string): Promise<WebState> => {
  const end = Date.now() + 60_000;
  while (!ok(w.state())) {
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify({ ...w.state(), marks: 0 })}`);
    await w.next({ rev: w.state().rev, frame: Number.MAX_SAFE_INTEGER }, 300);
  }
  return w.state();
};
const press = async (w: WebBrowser, x: number, y: number): Promise<void> => {
  const id = w.state().active;
  await w.input(id, { kind: 'mouse', type: 'down', x, y });
  await w.input(id, { kind: 'mouse', type: 'up', x, y });
};

describe('saved logins', () => {
  it('knows an easy password from a good one', () => {
    for (const bad of ['short1!', 'password2024!', 'aaaaaaaaaaaa', 'northwindoffice', 'flyNorthwind2024']) expect(easyToGuess(bad, ['fly.io', 'billing@northwind.example']), bad).toBe(true);
    for (const good of ['Cedar-Harbor-42-Maple', 'wK7#qz-Lm2!vR9', 'correct horse battery staple']) expect(easyToGuess(good, ['oak.example', 'dana@northwind.example']), good).toBe(false);
  });
  it('gives a login to its own site and to no other', () => {
    const l = { site: 'shop.example', includeSubdomains: false };
    expect(loginIsFor(l, 'https://shop.example/login')).toBe(true);
    expect(loginIsFor(l, 'https://www.shop.example/login')).toBe(true);
    expect(loginIsFor(l, 'http://shop.example/login')).toBe(false);
    expect(loginIsFor(l, 'https://evil.shop.example/')).toBe(false);
    expect(loginIsFor(l, 'https://shop.example.evil.example/')).toBe(false);
    expect(loginIsFor({ ...l, includeSubdomains: true }, 'https://pay.shop.example/')).toBe(true);
  });
  it('checks them, keeps a deleted one for a while, and hides it and a “never” from agents', async () => {
    const v = vault(temp());
    const a = await v.save(null, { site: 'a.example', username: 'dana', password: 'Cedar-Harbor-42-Maple' });
    const b = await v.save(null, { site: 'b.example', username: 'dana', password: 'Cedar-Harbor-42-Maple' });
    const c = await v.save(null, { site: 'c.example', username: 'dana', password: 'password1' });
    expect(await v.check(null)).toEqual({ weak: [c.id], reused: [a.id, b.id] });
    await v.save(null, { id: b.id, site: b.site, username: b.username, never: true });
    const run = { botId: 'bot', startedBy: null, unattended: false };
    expect(v.forRun(run).map((l) => l.site)).toEqual(['a.example', 'c.example']);
    expect([v.usable(b.id, run), v.never('b.example', run), v.never('a.example', run)]).toEqual([null, true, false]);
    // Changing its password leaves the "never" as it was.
    expect((await v.save(null, { id: b.id, site: b.site, username: b.username, password: 'Willow-Copper-77-Tidal' })).never).toBe(true);

    await v.remove(null, a.id, true);
    expect(v.usable(a.id, run)).toBeNull();
    expect((await v.deleted(null)).map((l) => l.id)).toEqual([a.id]);
    await v.restore(null, a.id);
    expect(await v.reveal(null, a.id)).toBe('Cedar-Harbor-42-Maple');
    expect(await v.deleted(null)).toEqual([]);
  });
});

describe('addresses', () => {
  it('spots one slip of the keys', () => {
    expect(nearlySame('northwnd.example', 'northwind.example')).toBe(true);
    expect(nearlySame('githbu.com', 'github.com')).toBe(true);
    expect(nearlySame('fly.io', 'flh.io')).toBe(true);
    expect(nearlySame('github.com', 'github.com')).toBe(false);
    expect(nearlySame('github.com', 'gitlab.com')).toBe(false);
  });
});

describe('bookmarks from another browser', () => {
  it('go into a profile nobody has opened yet, once each, and stay there', async () => {
    const dir = temp();
    const webs = new WebBrowsers({ dataDir: dir });
    webs.addMarks([
      { name: 'Lily bulbs', url: 'https://lily.example/' },
      { name: '', url: 'https://shop.example/a' },
      { name: 'Again', url: 'https://lily.example/' },
      { name: 'Bad', url: 'javascript:alert(1)' },
    ]);
    const marks = webs.of().state().marks;
    expect(marks.map((m) => [m.name, m.url])).toEqual([['Lily bulbs', 'https://lily.example/'], ['shop.example', 'https://shop.example/a']]);
    await webs.close();
    const again = new WebBrowsers({ dataDir: dir });
    expect(again.of().state().marks).toEqual(marks);
    again.use('Personal');
    expect(again.of().state().marks).toEqual([]);
    await again.close();
  });
});

const HAS = launchTargets().some((t) => t.kind === 'executable');
describe.skipIf(!HAS)('the person’s browsers', { timeout: 120_000 }, () => {
  it('offers a login on its own form, types it, and offers to save a new one only once it worked', async () => {
    const dir = temp();
    const logins = vault(dir);
    const webs = new WebBrowsers({ dataDir: dir, downloadsDir: temp(), logins: () => logins });
    const w = webs.of();
    try {
      const id = w.state().active;
      await w.go(id, `${base}/login`);
      await until(w, (s) => front(s).title === 'Log in' && !front(s).loading, 'opens');
      await press(w, 60, 30);
      let s = await until(w, (x) => x.field !== null, 'sees the box');
      expect(s.field).toMatchObject({ kind: 'username', box: { x: 20, y: 20 } });

      // Wrong password: the form comes back, so nothing is offered.
      const type = async (password: string): Promise<void> => {
        await press(w, 60, 30);
        await w.input(id, { kind: 'key', type: 'down', key: 'a', modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
        await w.input(id, { kind: 'text', text: 'dana@shop.example' });
        expect(w.state().field).toBeNull();
        await press(w, 60, 70);
        await w.input(id, { kind: 'text', text: password });
        await press(w, 60, 115);
      };
      await type('wrong-horse-9');
      await until(w, (x) => front(x).title === 'Log in' && front(x).url.endsWith('/session') && !front(x).loading, 'is refused');
      await new Promise((r) => setTimeout(r, 2_500));
      expect(w.state().keep).toBeNull();

      await type('right-horse-9');
      s = await until(w, (x) => x.keep !== null, 'offers to save');
      expect(s.keep).toMatchObject({ username: 'dana@shop.example', changed: false });
      expect(JSON.stringify(s)).not.toContain('right-horse-9');
      await w.keep(s.keep!.id, 'save');
      expect(logins.list(null).map((l) => [l.site, l.username])).toEqual([[base, 'dana@shop.example']]);

      // Next time it is there to fill, and using it again offers nothing.
      await w.go(id, `${base}/login`);
      await until(w, (x) => front(x).title === 'Log in' && !front(x).loading, 'opens again');
      const [mine] = w.loginsFor(id);
      await w.fillLogin(id, mine!.id);
      await w.input(id, { kind: 'key', type: 'down', key: 'Enter' });
      await until(w, (x) => front(x).title === 'Welcome', 'logs in');
      await new Promise((r) => setTimeout(r, 2_500));
      expect(w.state().keep).toBeNull();

      // Another site's login stays out, and so does any login on a sign-up form.
      const other = await logins.save(null, { site: 'other.example', username: 'dana', password: 'Cedar-Harbor-42' });
      await w.go(id, `${base}/signup`);
      await until(w, (x) => front(x).title === 'Join' && !front(x).loading, 'joins');
      await expect(w.fillLogin(id, other.id)).rejects.toThrow('another site');
      await expect(w.fillLogin(id, mine!.id)).rejects.toThrow('no log-in form');
      expect(w.state().field).toBeNull();
    } finally {
      await webs.close();
    }
  });

  it('asks before a site sends notices or drops a file, stops trackers, and draws what a search found', async () => {
    const downloads = temp();
    const webs = new WebBrowsers({ dataDir: temp(), downloadsDir: downloads, resultsAt: `${base}/find?q=` });
    const w = webs.of();
    try {
      const id = w.state().active;
      await w.go(id, `${base}/bell`);
      await until(w, (s) => front(s).title === 'Bell' && !front(s).loading, 'opens');
      await press(w, 50, 50);
      let s = await until(w, (x) => x.ask?.kind === 'permit', 'asks');
      expect(s.ask).toMatchObject({ what: 'notifications' });
      await w.answer(s.ask!.id, { ok: true });
      s = await until(w, (x) => x.said !== null, 'says it');
      expect(s.said).toMatchObject({ title: 'Table is ready', body: 'Come on in' });
      expect(s.permits).toEqual({ notifications: 'allow' });
      await w.setPermit(id, 'notifications', 'block');
      await w.step(id, 'reload');
      await new Promise((r) => setTimeout(r, 1_500));
      await until(w, (x) => front(x).title === 'Bell' && !front(x).loading, 'reloads');
      await press(w, 50, 50);
      await until(w, (x) => front(x).title === 'denied', 'is refused without asking');

      await w.go(id, 'lily bulbs');
      s = await until(w, (x) => front(x).results?.state === 'ok', 'searches');
      expect(front(s)).toMatchObject({ title: 'lily bulbs · Search', results: { q: 'lily bulbs', found: [{ title: 'Lily & bulbs', url: `${base}/home`, about: 'Plant them now' }] } });
      await w.go(id, front(s).results!.found[0]!.url);
      s = await until(w, (x) => front(x).title === 'Welcome' && front(x).canBack, 'opens a result');
      expect(front(s).results).toBeNull();
      await w.step(id, 'back');
      await until(w, (x) => front(x).results?.state === 'ok', 'goes back to the list');
      await w.go(id, 'nothing at all');
      await until(w, (x) => front(x).results?.state === 'none', 'finds nothing');

      await w.go(id, `${base}/home`);
      await until(w, (x) => front(x).title === 'Welcome' && !front(x).loading, 'opens a page to print');
      const paper = await webs.paper(id);
      expect([paper.name, paper.pdf.subarray(0, 5).toString()]).toEqual(['Welcome', '%PDF-']);

      await w.go(id, `${base}/tracked`);
      await until(w, (x) => x.stopped > 0, 'stops a tracker');

      await w.go(id, `${base}/drop`);
      s = await until(w, (x) => x.ask?.kind === 'permit' && x.ask.what === 'downloads', 'asks about the file');
      expect(s.ask).toMatchObject({ file: 'surprise.exe' });
      await w.answer(s.ask!.id, { ok: false });
      await new Promise((r) => setTimeout(r, 500));
      expect(readdirSync(downloads)).toEqual([]);
    } finally {
      await webs.close();
    }
  });

  it('keeps each profile and each app window apart, and forgets an app that is taken off', async () => {
    const dir = temp();
    const webs = new WebBrowsers({ dataDir: dir, downloadsDir: temp() });
    try {
      const work = webs.of();
      await work.go(work.state().active, `${base}/plain`);
      await until(work, (s) => front(s).title === 'Plain', 'opens at work');
      const waiting = webs.next(undefined, { rev: work.state().rev, pictures: false });
      webs.use('Personal');
      const { state } = await waiting;
      expect(state).toMatchObject({ profile: 'Personal', tabs: [{ url: '' }] });
      expect(webs.of().history('', 10)).toEqual([]);

      webs.addApp({ name: 'Home', url: `${base}/home` });
      const [app] = webs.apps();
      const own = webs.of(`app:${app!.id}`);
      expect(front(own.state()).url).toBe(`${base}/home`);
      expect(() => webs.of('app:nope')).toThrow('isn’t on this computer');
      expect(() => webs.of('app:../../x')).toThrow();
      expect(() => webs.addApp({ url: 'file:///etc/passwd' })).toThrow('Only a web page');
      await webs.removeApp(app!.id);
      expect(webs.apps()).toEqual([]);
      expect(new WebBrowsers({ dataDir: dir }).of().state().profile).toBe('Personal');
    } finally {
      await webs.close();
    }
  });
});
