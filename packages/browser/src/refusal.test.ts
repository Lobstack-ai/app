import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DomainPolicy } from './policy.js';
import { isRefusal, refusalSentence } from './refusal.js';
import { BrowserSession } from './session.js';
import { feedToText, webFetch } from './web.js';

/* What Reddit answered a cloud computer with, 2026-12-29, shortened. */
const REDDIT = '<html><body><p>You\'ve been blocked by network security. To continue, log in to your Reddit account or use your developer token</p></body></html>';
const LONG = `<html><body>${'<p>A real page, with a lot to say about being blocked.</p>'.repeat(60)}</body></html>`;

const FEED = `<?xml version="1.0"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Front Page</title><atom:link href="https://news.example/self"/>
<item><title><![CDATA[Rates & rents]]></title><link>https://news.example/a?x=1&amp;y=2</link><description>&lt;p&gt;What &lt;b&gt;changed&lt;/b&gt;.&lt;/p&gt;</description><pubDate>Tue, 29 Dec 2026</pubDate></item>
<item><title>Second</title><link>javascript:alert(1)</link></item></channel></rss>`;

let server: Server;
let base = '';
let dir = '';
let session: BrowserSession;

beforeAll(async () => {
  server = createServer((req, res) => {
    const html = { 'content-type': 'text/html' };
    if (req.url === '/reddit') res.writeHead(403, html).end(REDDIT);
    else if (req.url === '/empty') res.writeHead(403).end();
    else if (req.url === '/slow-down') res.writeHead(429, html).end('<p>Too many requests</p>');
    else if (req.url === '/long') res.writeHead(403, html).end(LONG);
    else if (req.url === '/feed') res.writeHead(200, { 'content-type': 'application/xml' }).end(FEED);
    else res.writeHead(200, html).end('<title>Fine</title><p>Access denied is a film from 1996.</p>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  dir = mkdtempSync(join(tmpdir(), 'refusal-'));
  session = new BrowserSession({ userDataDir: dir, policy: new DomainPolicy('*'), headless: true, navigationTimeoutMs: 20_000 });
});

afterAll(async () => {
  await session.close();
  await new Promise<void>((r) => server.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

describe('a site that turns this browser away', () => {
  it('is told from a page', () => {
    expect(isRefusal({ status: 403, html: REDDIT })).toBe(true);
    expect(isRefusal({ status: 403, html: '' })).toBe(true);
    expect(isRefusal({ status: 200, html: '<p>Access denied is a film.</p>' })).toBe(false);
    expect(isRefusal({ status: 403, html: LONG })).toBe(false);
    expect(isRefusal({ status: 404, html: '<p>Not found</p>' })).toBe(false);
  });

  it('offers no way round it', () => {
    expect(refusalSentence('x.com', 403)).toMatch(/do not look for a way round it/i);
  });

  for (const path of ['/reddit', '/empty']) {
    it(`is an error in the browser, never the page's words (${path})`, async () => {
      for (const r of [await session.navigate(base + path)]) {
        expect(r.isError).toBe(true);
        expect(r.text).toMatch(/refused this browser/);
        expect(r.text).not.toMatch(/blocked by network security/);
      }
      expect(await session.searchPageHtml(base + path)).toMatchObject({ error: expect.stringMatching(/refused this browser/) });
    }, 60_000);
  }

  it('does not spoil the page after it', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await session.navigate(`${base}/empty`)).isError).toBe(true);
      expect((await session.navigate(`${base}/fine`)).text).toContain('film from 1996');
      expect(await session.searchPageHtml(`${base}/empty`)).toHaveProperty('error');
      expect(await session.searchPageHtml(`${base}/fine`)).toHaveProperty('html');
    }
  }, 60_000);

  it('says to slow down when that is what the site said', async () => {
    expect((await session.navigate(`${base}/slow-down`)).text).toMatch(/limiting how often/);
  }, 60_000);

  it('leaves an ordinary page, and a long one, alone', async () => {
    expect((await session.navigate(`${base}/fine`)).text).toContain('film from 1996');
    expect((await session.navigate(`${base}/long`)).text).toContain('A real page');
  }, 60_000);

  it('holds for a plain read too', async () => {
    const r = await webFetch(`${base}/reddit`, { allowPrivate: true });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/refused this browser/);
  });
});

describe('a feed', () => {
  it('is read as a list, with addresses that can be opened', async () => {
    const r = await webFetch(`${base}/feed`, { allowPrivate: true });
    expect(r.isError).toBeFalsy();
    expect(r.text).toContain('Feed: Front Page');
    expect(r.text).toContain('1. Rates & rents (Tue, 29 Dec 2026)\n   https://news.example/a?x=1&y=2\n   What changed.');
    expect(r.text).toContain('2. Second');
    expect(r.text).not.toContain('javascript:');
  });

  it('cannot be written to hang the agent', () => {
    const start = Date.now();
    for (const bad of ['<item>', '<item><title><![CDATA[a', '<link', '<item><link ', '<entry></entry'] ) {
      feedToText(`<rss>${bad.repeat(150_000)}`, 'https://a.example');
      feedToText(`<rss><item><title>${bad.repeat(150_000)}</title></item>`, 'https://a.example');
    }
    expect(Date.now() - start).toBeLessThan(5_000);
  });

  it('is not other XML', () => {
    expect(feedToText('<sitemap><loc>x</loc></sitemap>', 'https://a.example')).toBeNull();
    expect(feedToText('<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><entry><title>E</title><link rel="self" href="/s"/><link rel="alternate" href="/e"/></entry></feed>', 'https://a.example')).toContain('https://a.example/e');
  });
});
