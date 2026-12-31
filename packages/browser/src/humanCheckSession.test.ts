import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomainPolicy } from './policy.js';
import { BrowserSession } from './session.js';
import type { HumanCheckAnswer, HumanCheckAsker, HumanCheckRequest } from './humanCheck.js';

/*
 * The human-check flow in a real Chromium, against a local page that is a
 * DuckDuckGo anomaly page until the "person" passes it. The person is a fake
 * asker; nothing here answers the check -- the test flips the server.
 */

const CHECK = readFileSync(new URL('./__fixtures__/challenges/ddg-anomaly.html', import.meta.url), 'utf8');
const RESULTS = readFileSync(new URL('./__fixtures__/challenges/ddg-results.html', import.meta.url), 'utf8');

let server: Server;
let base = '';
let passed = false;
let hits = 0;
const dirs: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    hits += 1;
    res.writeHead(200, { 'content-type': 'text/html' }).end(req.url?.startsWith('/check') && !passed ? CHECK : RESULTS);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function session(asker: HumanCheckAsker, canShowWindow = false): BrowserSession {
  const dir = mkdtempSync(join(tmpdir(), 'hc-session-'));
  dirs.push(dir);
  return new BrowserSession({
    userDataDir: dir,
    policy: new DomainPolicy('*'),
    headless: true,
    navigationTimeoutMs: 20_000,
    humanCheck: asker,
    canShowWindow: () => canShowWindow,
  });
}

/** A person who answers `answer`, after doing `meanwhile` (passing the check, or not). */
function person(answer: HumanCheckAnswer, meanwhile: () => void = () => undefined, asked: HumanCheckRequest[] = []): HumanCheckAsker {
  return (request) => {
    asked.push(request);
    if (answer === 'unattended') {
      const done = Promise.resolve<HumanCheckAnswer>('unattended');
      return { opened: done, answered: done, cancel: () => undefined };
    }
    return {
      opened: Promise.resolve('waiting'),
      answered: new Promise((r) =>
        setTimeout(() => {
          meanwhile();
          r(answer);
        }, 50),
      ),
      cancel: () => undefined,
    };
  };
}

describe('a human check in the agent’s browser', () => {
  it('pauses, asks once, and carries on from the page after Continue', async () => {
    passed = false;
    const asked: HumanCheckRequest[] = [];
    const s = session(person('continue', () => (passed = true), asked));
    try {
      const page = await s.searchPageHtml(`${base}/check?q=thoughtbot`);
      expect('html' in page && page.html).toContain('thoughtbot services');
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({ host: '127.0.0.1', kind: 'duckduckgo' });
    } finally {
      await s.close();
    }
  }, 60_000);

  it('sees the person get through, and carries on with nothing pressed', async () => {
    passed = false;
    let down = false;
    const s = session(() => {
      /* They tick the box, and the site loads the real page. */
      setTimeout(() => ((passed = true), void s.activePage()?.reload()), 300);
      return { opened: Promise.resolve('waiting'), answered: new Promise(() => undefined), cancel: () => (down = true) };
    });
    try {
      const page = await s.searchPageHtml(`${base}/check?q=thoughtbot`);
      expect('html' in page && page.html).toContain('thoughtbot services');
      expect(down).toBe(true);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('Continue on a page that is still a check: an error, not a loop', async () => {
    passed = false;
    const asked: HumanCheckRequest[] = [];
    const s = session(person('continue', () => undefined, asked));
    try {
      const page = await s.searchPageHtml(`${base}/check?q=a`);
      expect(page).toMatchObject({ challenged: true, error: expect.stringMatching(/127\.0\.0\.1 requires a human check; skipped\. The page still showed the check/) });
      expect(asked).toHaveLength(1);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('Skip returns the error, and the same site is not loaded or asked again', async () => {
    passed = false;
    const asked: HumanCheckRequest[] = [];
    const s = session(person('skip', () => undefined, asked));
    try {
      const first = await s.searchPageHtml(`${base}/check?q=a`);
      expect(first).toMatchObject({ challenged: true, error: expect.stringMatching(/requires a human check; skipped\. The person skipped it/) });
      const before = hits;
      const second = await s.searchPageHtml(`${base}/check?q=b`);
      expect(second).toMatchObject({ challenged: true, error: expect.stringMatching(/skipped a few minutes ago/) });
      expect(hits).toBe(before);
      expect(asked).toHaveLength(1);
      const nav = await s.navigate(`${base}/check?q=c`);
      expect(nav).toMatchObject({ isError: true, text: expect.stringMatching(/skipped a few minutes ago/) });
    } finally {
      await s.close();
    }
  }, 60_000);

  it('unattended: the error at once, nothing waited for', async () => {
    passed = false;
    const s = session(person('unattended'));
    try {
      const started = Date.now();
      const page = await s.searchPageHtml(`${base}/check?q=a`);
      expect(page).toMatchObject({ challenged: true, error: expect.stringMatching(/Nobody is watching this run/) });
      /* Only the page's own few seconds to clear itself; no person was waited for. */
      expect(Date.now() - started).toBeLessThan(15_000);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('browser_navigate hands its check over too', async () => {
    passed = false;
    const s = session(person('continue', () => (passed = true)));
    try {
      const r = await s.navigate(`${base}/check?q=nav`);
      expect(r.isError).toBeFalsy();
      expect(r.text).toContain('thoughtbot services');
    } finally {
      await s.close();
    }
  }, 60_000);

  it('reuses one reader tab', async () => {
    passed = true;
    const s = session(person('skip'));
    try {
      await s.searchPageHtml(`${base}/one`);
      const tabs1 = await s.tabs();
      await s.searchPageHtml(`${base}/two`);
      await s.searchPageHtml(`${base}/three`);
      const tabs2 = await s.tabs();
      expect(tabs2.text.split('\n')[0]).toBe(tabs1.text.split('\n')[0]);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('web_fetch’s browser read keeps the public-internet rule', async () => {
    const s = session(person('skip'));
    try {
      const r = await s.renderForRead(`${base}/one`);
      expect(r).toMatchObject({ error: expect.stringMatching(/private or local network/) });
    } finally {
      await s.close();
    }
  }, 60_000);

  it('opens no window by itself, even on a computer with a screen: the check is shown in the canvas', async () => {
    passed = false;
    let windowedWhileAsked: boolean | null = null;
    let s!: BrowserSession;
    const asker: HumanCheckAsker = (request) => {
      const inner = person('continue', () => (passed = true))(request);
      return { ...inner, answered: inner.answered.then((a) => ((windowedWhileAsked = s.windowed), a)) };
    };
    s = session(asker, true);
    try {
      const r = await s.navigate(`${base}/check?q=canvas`);
      expect(r.text).toContain('thoughtbot services');
      expect(windowedWhileAsked).toBe(false);
      expect(s.windowed).toBe(false);
      /* One browser, one tab: nothing was relaunched or opened beside it. */
      expect((await s.tabs()).text).toMatch(/^1 tab/);
    } finally {
      await s.close();
    }
  }, 60_000);

  it('a window only at the person’s word, and only while the agent is not mid-step', async () => {
    passed = true;
    const noScreen = session(person('skip'), false);
    const screen = session(person('skip'), true);
    try {
      await noScreen.navigate(`${base}/one`);
      expect(noScreen.canOpenWindow()).toBe(false);
      expect(await noScreen.moveBrowser(true)).toMatchObject({ isError: true, text: expect.stringMatching(/no screen/) });

      await screen.navigate(`${base}/one`);
      expect(screen.canOpenWindow()).toBe(true);
      /* The agent has the browser and no check is waiting: nothing moves under it. */
      expect(await screen.moveBrowser(true)).toMatchObject({ isError: true, text: expect.stringMatching(/Take over first/) });
      expect(screen.windowed).toBe(false);
      /* Keeping it in the canvas is always fine, and changes nothing here. */
      expect(await screen.moveBrowser(false)).toMatchObject({ text: 'It is in the canvas.' });
    } finally {
      await noScreen.close();
      await screen.close();
    }
  }, 60_000);

  /* Needs a screen: run under xvfb-run to see the window open and close. */
  it.skipIf(!process.env.DISPLAY)('Open in a window during a check moves the page there, and back to the canvas', async () => {
    passed = false;
    let s!: BrowserSession;
    const asker: HumanCheckAsker = () => ({
      opened: Promise.resolve('waiting'),
      answered: (async () => {
        await new Promise((r) => setTimeout(r, 100));
        const out = await s.moveBrowser(true);
        expect(out.isError).toBeFalsy();
        expect(s.windowed).toBe(true);
        passed = true;
        return 'continue' as const;
      })(),
      cancel: () => undefined,
    });
    s = session(asker, true);
    try {
      const r = await s.navigate(`${base}/check?q=window`);
      expect(r.text).toContain('thoughtbot services');
      expect(s.windowed).toBe(true);
      s.setControl('person');
      expect(await s.moveBrowser(false)).toMatchObject({ text: 'It is back in the canvas.' });
      expect(s.windowed).toBe(false);
      s.setControl('bot');
      expect((await s.current()).text).toContain('/check?q=window');
    } finally {
      await s.close();
    }
  }, 90_000);
});
