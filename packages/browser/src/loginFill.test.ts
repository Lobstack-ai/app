import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomainPolicy } from './policy.js';
import { BrowserSession } from './session.js';
import { LiveChannel, type LiveLogin } from './live.js';
import { TOOL_NAMES } from './toolTable.js';

/*
 * SAVED LOGINS IN A REAL CHROMIUM.
 *
 * A local site on 127.0.0.1 with a sign-in form, and the daemon's half played
 * by a plain socket client: the login goes down the live socket (`fill`), as
 * the daemon sends it, and the browser checks the page's address, finds the
 * fields, types, and submits. Then every read tool is asked about the page
 * and none of them may say the password -- even after the page has echoed
 * it, put it in its address, and turned the password box into plain text.
 */

const PASSWORD = 'Hunter2-correct-horse';
const USER = 'TDFYU4410';

const LOGIN = `<!doctype html><html><head><title>Sign in</title></head><body>
  <h1>Sign in to Fixture Trader</h1>
  <form method="GET" action="/session">
    <label>Email or user name <input name="email" type="text" autocomplete="username"></label>
    <label>Password <input id="pw" name="pw" type="password" autocomplete="current-password"></label>
    <button type="button" id="show" onclick="document.getElementById('pw').type='text'">Show password</button>
    <button type="submit">Log In</button>
  </form>
  <input name="search" placeholder="Search the site">
</body></html>`;

const SIGNUP = `<!doctype html><html><head><title>Join</title></head><body><form>
  <input name="email" type="email"><input name="p1" type="password"><input name="p2" type="password">
</form></body></html>`;

const IFRAME_ONLY = (inner: string): string => `<!doctype html><html><head><title>Framed</title></head><body>
  <iframe src="${inner}" width="600" height="300"></iframe></body></html>`;

const TWO_STEP = `<!doctype html><html><head><title>Step one</title></head><body><form>
  <input name="identifier" type="email" autocomplete="username"><button>Next</button></form></body></html>`;

let server: Server;
let base = '';
let other = '';
let otherServer: Server;
const dirs: string[] = [];
const channels: LiveChannel[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', base);
    const html = (body: string): void => void res.writeHead(200, { 'content-type': 'text/html' }).end(body);
    if (url.pathname === '/login') return html(LOGIN);
    if (url.pathname === '/signup') return html(SIGNUP);
    if (url.pathname === '/framed') return html(IFRAME_ONLY(`${other}/login`));
    if (url.pathname === '/step1') return html(TWO_STEP);
    if (url.pathname === '/session') {
      const ok = url.searchParams.get('email') === USER && url.searchParams.get('pw') === PASSWORD;
      // A careless site: it says the password back on the page.
      return html(`<!doctype html><html><head><title>${ok ? 'Dashboard' : 'Wrong'}</title></head><body>
        <p>${ok ? `Welcome, ${USER}.` : 'Wrong user name or password.'}</p>
        <p>Debug: you typed ${url.searchParams.get('pw') ?? ''}</p></body></html>`);
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  otherServer = createServer((_req, res) => void res.writeHead(200, { 'content-type': 'text/html' }).end(LOGIN));
  await new Promise<void>((r) => otherServer.listen(0, '127.0.0.1', r));
  other = `http://127.0.0.1:${(otherServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const c of channels) await c.stop();
  await new Promise<void>((r) => server.close(() => r()));
  await new Promise<void>((r) => otherServer.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function session(): BrowserSession {
  const dir = mkdtempSync(join(tmpdir(), 'login-fill-'));
  dirs.push(dir);
  return new BrowserSession({ userDataDir: dir, policy: new DomainPolicy('*'), headless: true, navigationTimeoutMs: 20_000, canShowWindow: () => false });
}

/** The daemon's side of `fill`: a fresh connection, hello with the token, one fill, one answer. */
async function fillOverSocket(s: BrowserSession, login: LiveLogin): Promise<{ ok: boolean; text: string; host: string | null; raw: string }> {
  const path = process.platform === 'win32' ? `\\\\.\\pipe\\lf-${Date.now()}` : join(tmpdir(), `lf-${Date.now()}-${Math.random().toString(36).slice(2)}.sock`);
  const live = new LiveChannel(s, path, 'test-token');
  channels.push(live);
  await live.start();
  return new Promise((resolve, reject) => {
    const sock = connect(path);
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('data', (c: string) => {
      buf += c;
      for (const line of buf.split('\n')) {
        if (!line) continue;
        try {
          const m = JSON.parse(line) as { type: string; ok: boolean; text: string; host: string | null };
          if (m.type === 'filled') {
            sock.destroy();
            resolve({ ok: m.ok, text: m.text, host: m.host, raw: buf });
          }
        } catch {
          /* partial */
        }
      }
    });
    sock.on('error', reject);
    sock.write(`${JSON.stringify({ type: 'hello', token: 'test-token' })}\n`);
    sock.write(`${JSON.stringify({ type: 'fill', id: 'f1', login })}\n`);
  });
}

const savedFor = (origin: string, extra: Partial<LiveLogin> = {}): LiveLogin => ({
  site: origin,
  includeSubdomains: false,
  username: USER,
  password: PASSWORD,
  submit: true,
  ...extra,
});

describe('filling a saved login', () => {
  it('fills and submits on its own site, and no read tool can say the password afterwards', async () => {
    const s = session();
    try {
      await s.navigate(`${base}/login`);
      const filled = await fillOverSocket(s, savedFor(base));
      expect(filled.ok).toBe(true);
      expect(filled.text).toMatch(/^Filled the sign-in form on 127\.0\.0\.1 and pressed Enter\./);
      expect(filled.text).toContain('Welcome, TDFYU4410.');
      // The site echoed it, and sent it in the address (a GET form): both masked.
      expect(filled.raw).not.toContain(PASSWORD);
      expect(filled.text).toContain('«withheld»');

      const reads = [await s.read(), await s.current(), await s.tabs(), await s.find('*')].map((o) => s.mask(o).text);
      for (const r of reads) expect(r).not.toContain(PASSWORD);
      expect(reads[1]).toContain('«withheld»');
    } finally {
      await s.close();
    }
  }, 60_000);

  it('a password box the page turns into plain text still reads as withheld', async () => {
    const s = session();
    try {
      await s.navigate(`${base}/login`);
      const filled = await fillOverSocket(s, savedFor(base, { submit: false }));
      expect(filled.text).toBe('Filled the sign-in form on 127.0.0.1. Press its sign-in button to send it.');
      await s.find('Show password');
      const refs = await s.find('Show password');
      const ref = Number(/\[(\d+)\]/.exec(refs.text)?.[1]);
      await s.click(ref);
      const page = s.activePage()!;
      expect(await page.locator('#pw').getAttribute('type')).toBe('text');
      const all = s.mask(await s.find('*')).text;
      expect(all).not.toContain(PASSWORD);
      expect(all).toMatch(/Password.*withheld/i);
      // Typing into it is refused like any credential field.
      const pwRef = Number(/\[(\d+)\][^\n]*Password/.exec(all)?.[1]);
      expect((await s.type(pwRef, 'x')).text).toMatch(/Refused/);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('refuses a page on another origin -- another port, or the same machine by another name', async () => {
    const s = session();
    try {
      await s.navigate(`${base}/login`);
      const wrongPort = await fillOverSocket(s, savedFor(other));
      expect(wrongPort.ok).toBe(false);
      expect(wrongPort.text).toMatch(/^Refused: this page is on 127\.0\.0\.1:\d+, a different port\./);
      expect(await s.activePage()!.locator('#pw').inputValue()).toBe('');

      const byName = base.replace('127.0.0.1', 'localhost');
      await s.navigate(`${byName}/login`);
      const wrongHost = await fillOverSocket(s, savedFor(base));
      expect(wrongHost.ok).toBe(false);
      expect(wrongHost.text).toMatch(/this page is on localhost/);
      expect(await s.activePage()!.locator('#pw').inputValue()).toBe('');

      // An https login never goes into an unencrypted page of the same host.
      const https = await fillOverSocket(s, savedFor(byName.replace('http://', 'https://')));
      expect(https.text).toMatch(/not encrypted/);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('types only into a top-frame password box: a framed sign-in form and a sign-up form get nothing', async () => {
    const s = session();
    try {
      await s.navigate(`${base}/framed`);
      const framed = await fillOverSocket(s, savedFor(base));
      expect(framed.ok).toBe(false);
      expect(framed.text).toMatch(/no sign-in form on this page/);
      const frame = s.activePage()!.frames().find((f) => f !== s.activePage()!.mainFrame());
      expect(await frame?.locator('#pw').inputValue()).toBe('');

      await s.navigate(`${base}/signup`);
      const signup = await fillOverSocket(s, savedFor(base));
      expect(signup.ok).toBe(false);
      expect(signup.text).toMatch(/more than one password box/);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('the first step of a two-step sign-in gets the user name only', async () => {
    const s = session();
    try {
      await s.navigate(`${base}/step1`);
      const step = await fillOverSocket(s, savedFor(base));
      expect(step.ok).toBe(true);
      expect(step.text).toMatch(/Typed the saved user name/);
      expect(await s.activePage()!.locator('input[name=identifier]').inputValue()).toBe(USER);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('screenshots draw a filled password box as dots: its pixels do not depend on the password', async () => {
    const s = session();
    try {
      await s.navigate(`${base}/login`);
      await fillOverSocket(s, savedFor(base, { submit: false }));
      const page = s.activePage()!;
      const box = page.locator('#pw');
      await page.mouse.click(1, 1); // no caret in the picture
      const withSaved = await box.screenshot();
      // Another password of the same length paints the same picture: the field shows bullets, not text.
      await box.evaluate((el, v) => ((el as HTMLInputElement).value = v), 'X'.repeat(PASSWORD.length));
      expect((await box.screenshot()).equals(withSaved)).toBe(true);
      // ...and the same text in a plain box does not, so the comparison can fail.
      await box.evaluate((el) => ((el as HTMLInputElement).type = 'text'));
      expect((await box.screenshot()).equals(withSaved)).toBe(false);
      const shot = await s.screenshot();
      expect(shot.text).not.toContain(PASSWORD);
    } finally {
      await s.close();
    }
  }, 60_000);
});

describe('no tool can run script on a page', () => {
  /*
   * Rule 5's other half. A filled password is in the page's memory, and any
   * tool that ran the agent's own JavaScript there could read it back
   * (`document.querySelector('[type=password]').value`). This package has
   * none, and that is a decision: adding one means first deciding how it is
   * kept away from a page a login was typed into. This test is the reminder.
   */
  it('has no evaluate, script or JavaScript tool', () => {
    for (const name of TOOL_NAMES) expect(name).not.toMatch(/eval|script|javascript|js|console|cdp|devtools|cookie|storage/i);
  });
});
