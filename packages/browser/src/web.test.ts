import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { turnAt, htmlToText, isBotCheck, needsBrowser, isPrivateAddress, looksRelevant, parseBingPage, parseSearchPage, webFetch, webSearch } from './web.js';

/*
 * web_fetch and web_search, against a real local HTTP server. Nothing here
 * reaches the internet; `allowPrivate` is what lets web_fetch read loopback,
 * and one block below proves that without it, loopback is refused.
 */

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;
let server: Server;
let base = '';
const routes = new Map<string, Handler>();
const seen: Array<{ method: string; url: string; auth: string | undefined; body: string }> = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', auth: req.headers.authorization, body });
      const handler = routes.get((req.url ?? '').split('?')[0] ?? '');
      if (handler) handler(req, res, body);
      else res.writeHead(404, { 'content-type': 'text/plain' }).end('nothing here');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  routes.set('/article', (_q, res) =>
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html><head>
      <title>Widgets &amp; more</title><style>.x{color:red}</style><script>var SCRIPTJUNK = 1</script></head>
      <body><nav>NAVJUNK <a href="/">Home</a></nav>
      <main><h1>The blue widget</h1><p>It costs <b>40&nbsp;dollars</b>.</p>
      <p>See <a href="/specs">the specs</a> or <a href="#top">top</a>.</p>
      <ul><li>Durable</li><li>Blue</li></ul></main>
      <footer>FOOTERJUNK</footer></body></html>`),
  );
  routes.set('/gz', (_q, res) =>
    res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' }).end(gzipSync('compressed hello')),
  );
  routes.set('/data', (_q, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"a":1,"b":[2,3]}'));
  routes.set('/file.pdf', (_q, res) => res.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF-1.4'));
  routes.set('/hop', (_q, res) => res.writeHead(302, { location: '/article' }).end());
  routes.set('/loop', (_q, res) => res.writeHead(302, { location: '/loop' }).end());
  routes.set('/huge', (_q, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    const chunk = 'x'.repeat(64 * 1024);
    for (let i = 0; i < 40; i += 1) res.write(chunk); // 2.5 MB
    res.end();
  });
  routes.set('/api/gateway/v1/search', (_q, res, body) => {
    const { query, count } = JSON.parse(body) as { query: string; count: number };
    res.writeHead(200, { 'content-type': 'application/json', 'x-lobstack-cost-usd': '0.005' }).end(
      JSON.stringify({
        query,
        results: Array.from({ length: count }, (_, i) => ({
          title: `Result ${i + 1} for ${query}`,
          url: `https://example.com/${i + 1}`,
          snippet: `Snippet ${i + 1}`,
        })),
      }),
    );
  });
  routes.set('/spa', (_q, res) =>
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html><head><title>App</title><script src="/app.js"></script></head><body><div id="root"></div></body></html>'),
  );
  routes.set('/cf', (_q, res) =>
    res.writeHead(403, { 'content-type': 'text/html', 'cf-mitigated': 'challenge' }).end('<html><head><title>Just a moment...</title></head><body></body></html>'),
  );
  routes.set('/down/search', (_q, res) => res.writeHead(503, { 'content-type': 'application/json' }).end('{"error":"search not configured"}'));
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('which addresses web_fetch refuses', () => {
  it('refuses loopback, private, link-local and metadata addresses, and allows public ones', () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1']) {
      expect(isPrivateAddress(a), a).toBe(true);
    }
    for (const a of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) {
      expect(isPrivateAddress(a), a).toBe(false);
    }
  });

  it('refuses the local server by default, by address and by name', async () => {
    const byAddress = await webFetch(`${base}/article`);
    expect(byAddress.isError).toBe(true);
    expect(byAddress.text).toMatch(/private or local network/);
    // `localhost` is a name: the refusal happens inside the DNS lookup itself.
    const byName = await webFetch(`${base.replace('127.0.0.1', 'localhost')}/article`);
    expect(byName.isError).toBe(true);
    expect(byName.text).toMatch(/private or local network/);
  });

  it('refuses anything but http and https', async () => {
    expect((await webFetch('file:///etc/passwd')).text).toMatch(/Only http and https/);
    expect((await webFetch('ftp://example.com/x')).isError).toBe(true);
  });
});

describe('web_fetch', () => {
  const opts = { allowPrivate: true };

  it('turns a page into readable text with its links, and without its chrome', async () => {
    const r = await webFetch(`${base}/article`, opts);
    expect(r.isError).toBeFalsy();
    expect(r.text).toContain(`URL: ${base}/article`);
    expect(r.text).toContain('Title: Widgets & more');
    expect(r.text).toContain('# The blue widget');
    expect(r.text).toContain('It costs 40 dollars.');
    expect(r.text).toContain(`[the specs](${base}/specs)`);
    expect(r.text).toContain('- Durable');
    for (const junk of ['NAVJUNK', 'FOOTERJUNK', 'SCRIPTJUNK', 'color:red']) expect(r.text).not.toContain(junk);
  });

  it('follows a redirect and reports where it landed', async () => {
    const r = await webFetch(`${base}/hop`, opts);
    expect(r.text).toContain(`URL: ${base}/article`);
  });

  it('stops following a redirect loop', async () => {
    const r = await webFetch(`${base}/loop`, opts);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/More than 5 redirects/);
  });

  it('pretty-prints JSON, reads gzip, and sends anything else to the browser', async () => {
    expect((await webFetch(`${base}/data`, opts)).text).toContain('"b": [\n    2,');
    expect((await webFetch(`${base}/gz`, opts)).text).toContain('compressed hello');
    const pdf = await webFetch(`${base}/file.pdf`, opts);
    expect(pdf.isError).toBe(true);
    expect(pdf.text).toMatch(/application\/pdf.*browser_navigate/);
  });

  it('reads at most 2 MB and at most 20,000 characters', async () => {
    const r = await webFetch(`${base}/huge`, opts);
    expect(r.text).toMatch(/larger than 2 MB/);
    expect(r.text).toMatch(/Truncated at 20000 characters/);
    expect(r.text.length).toBeLessThan(21_000);
  });

  it('obeys a domain policy when the connector has one', async () => {
    const r = await webFetch(`${base}/article`, { ...opts, policyCheck: () => 'example.com only.' });
    expect(r).toEqual({ text: 'example.com only.', isError: true });
  });

  it('says a 404 is an error', async () => {
    const r = await webFetch(`${base}/missing`, opts);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Status: 404');
  });
});

describe('read before browsing', () => {
  it('reads plainly and never opens the browser for an ordinary page', async () => {
    let rendered = 0;
    const r = await webFetch(`${base}/article`, { allowPrivate: true, render: async () => (rendered++, { error: 'no' }) });
    expect(rendered).toBe(0);
    expect(r.text).toContain('The blue widget');
  });

  it('opens the browser for a page a script builds, with the address the plain read reached', async () => {
    const asked: string[] = [];
    const r = await webFetch(`${base}/spa`, {
      allowPrivate: true,
      render: async (url) => (asked.push(url), { html: '<main><h1>Rendered</h1><p>Built by a script.</p></main>', url }),
    });
    expect(asked).toEqual([`${base}/spa`]);
    expect(r.text).toMatch(/Read in your browser \(the page is built by a script\)/);
    expect(r.text).toContain('Built by a script.');
    expect(r.meta).toEqual({ readIn: 'browser' });
  });

  it('opens the browser for a refused read, and passes on its human-check error', async () => {
    const r = await webFetch(`${base}/cf`, {
      allowPrivate: true,
      render: async () => ({ error: '127.0.0.1 requires a human check; skipped. The person skipped it.', challenged: true }),
    });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/requires a human check; skipped/);
  });

  it('never sends a private address to the browser: the plain read refuses it first', async () => {
    let rendered = 0;
    const r = await webFetch(`${base}/spa`, { render: async () => (rendered++, { error: 'no' }) });
    expect(rendered).toBe(0);
    expect(r.text).toMatch(/private or local/);
  });

  it('tells a script-built page and a blocked one from a page, and a 404 is neither', () => {
    expect(needsBrowser({ status: 200, html: '<html><script></script><div id="root"></div></html>', url: 'https://a/' })).toBe('script');
    expect(needsBrowser({ status: 403, html: '<html>Forbidden</html>', url: 'https://a/' })).toBe('blocked');
    expect(needsBrowser({ status: 404, html: '<html>Not found</html>', url: 'https://a/' })).toBeNull();
    expect(needsBrowser({ status: 200, html: `<main><p>${'words '.repeat(100)}</p></main><script></script>`, url: 'https://a/' })).toBeNull();
  });
});

describe('htmlToText', () => {
  it('prefers the largest article when there is no main', () => {
    const { text } = htmlToText(
      '<body><article>short</article><article><p>The long one wins.</p></article><div>SIDEJUNK</div></body>',
      'https://x.test/',
    );
    expect(text).toBe('The long one wins.');
  });
});

const DDG_PAGE = `<html><body>
  <div class="result results_links"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwidgets.example%2Fblue&amp;rut=abc">The <b>blue</b> widget</a>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=x">It costs <b>40</b> dollars.</a></div>
  <div class="result"><a class="result__a" href="https://duckduckgo.com/y.js?ad=1">AD</a><a class="result__snippet">ad</a></div>
  <div class="result"><a class="result__a" href="https://direct.example/page">Direct link</a><a class="result__snippet">Plain.</a></div>
</body></html>`;

const DDG_CHECK = `<html><body><div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div>
  <p>Please complete the following challenge to confirm this search was made by a human.</p></body></html>`;

const b64 = (u: string): string => Buffer.from(u).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const BING_PAGE = `<html><body><ol id="b_results">
  <li class="b_algo" data-id="1"><h2><a target="_blank" href="https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=a1${b64('https://thoughtbot.com/services/ai')}&amp;ntb=1">thoughtbot <strong>AI</strong> services</a></h2>
    <div class="b_caption"><p class="b_lineclamp2">Production <strong>AI</strong> for clients.</p></div></li>
  <li class="b_ad"><h2><a href="https://ads.example/">An ad</a></h2></li>
  <li class="b_algo"><h2><a href="https://8thlight.com/">8th Light</a></h2></li>
</ol></body></html>`;

describe('web_search', () => {
  it('asks the Gateway with the key, and returns titles, URLs and snippets', async () => {
    seen.length = 0;
    const r = await webSearch('blue widgets', 3, { gatewayUrl: `${base}/api/gateway/v1/search`, apiKey: 'lsk_test_123' });
    expect(r.isError).toBeFalsy();
    expect(r.text).toContain('Lobstack search');
    expect(r.text).toContain('1. Result 1 for blue widgets\n   https://example.com/1\n   Snippet 1');
    expect(r.text).toContain('https://example.com/3');
    const call = seen.find((s) => s.url === '/api/gateway/v1/search');
    expect(call).toMatchObject({ method: 'POST', auth: 'Bearer lsk_test_123' });
    expect(JSON.parse(call!.body)).toEqual({ query: 'blue widgets', count: 3 });
  });

  it('falls back to the browser when the Gateway has no search (503), unwrapping DDG links', async () => {
    let loaded = '';
    const r = await webSearch('blue widgets', 5, {
      gatewayUrl: `${base}/down/search`,
      apiKey: 'lsk_test_123',
      fallbackUrl: 'https://search.test/?q={query}',
      browse: async (url) => {
        loaded = url;
        return { html: DDG_PAGE, url };
      },
    });
    expect(loaded).toBe('https://search.test/?q=blue%20widgets');
    expect(r.text).toContain('searched the configured search page in your browser');
    expect(r.text).toContain('1. The blue widget\n   https://widgets.example/blue\n   It costs 40 dollars.');
    expect(r.text).toContain('2. Direct link\n   https://direct.example/page');
    expect(r.text).not.toContain('AD');
  });

  it('falls back with no key at all, and says so when there is no browser either', async () => {
    const r = await webSearch('x', 5, { browse: async () => ({ error: 'no browser' }) });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/no search key and no Lobstack sign-in.*DuckDuckGo: no browser; Bing: no browser/);
    expect(r.text).toMatch(/do not search the same words again/);
    expect(await webSearch('x', 5, {})).toMatchObject({ isError: true, text: expect.stringMatching(/no browser to search with/) });
  });

  it('moves on from a page that asks for a person, to Bing, and unwraps its links (Brandon, 2026-10-07)', async () => {
    const loaded: string[] = [];
    const r = await webSearch('thoughtbot services', 5, {
      browse: async (url) => {
        loaded.push(url);
        return url.includes('duckduckgo') ? { html: DDG_CHECK, url } : { html: BING_PAGE, url };
      },
    });
    expect(loaded.map((u) => new URL(u).hostname)).toEqual(['html.duckduckgo.com', 'www.bing.com']);
    expect(r.isError).toBeFalsy();
    expect(r.text).toContain('searched Bing in your browser');
    expect(r.text).toContain('1. thoughtbot AI services\n   https://thoughtbot.com/services/ai\n   Production AI for clients.');
    expect(r.text).toContain('2. 8th Light\n   https://8thlight.com/');
  });

  it('says how a person can help when every page asks for one, and never answers the check itself', async () => {
    const r = await webSearch('ai agencies', 5, { browse: async (url) => ({ html: DDG_CHECK, url }) });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/DuckDuckGo: html\.duckduckgo\.com requires a human check; skipped/);
    expect(r.text).toMatch(/Bing: www\.bing\.com requires a human check; skipped/);
    expect(r.text).toMatch(/Never try to answer the check yourself/);
  });

  it('reads Bing results, and tells a bot check from an empty page', () => {
    expect(parseBingPage(BING_PAGE, 1)).toEqual([
      { title: 'thoughtbot AI services', url: 'https://thoughtbot.com/services/ai', snippet: 'Production AI for clients.' },
    ]);
    expect(isBotCheck(DDG_CHECK)).toBe(true);
    expect(isBotCheck('<html><body>No results.</body></html>')).toBe(false);
  });

  it('does not pass off unrelated pages as results (Bing, 2026-10-07)', () => {
    const r = (title: string, url = 'https://x.example/') => ({ title, url, snippet: '' });
    expect(looksRelevant('8th Light agentic AI studio', [r('8th or 8st - Which is Correct?'), r('Ordinal Numbers in English')])).toBe(false);
    expect(looksRelevant('Qubika AccelerateAI', [r('Google Maps', 'https://maps.google.com/')])).toBe(false);
    expect(looksRelevant('thoughtbot AI services', [r('thoughtbot', 'https://thoughtbot.com/'), r('Giant Robots: thoughtbot Blog')])).toBe(true);
    expect(looksRelevant('AI', [r('Anything')])).toBe(true);
  });

  it('caps the count at 10', () => {
    expect(parseSearchPage(DDG_PAGE, 'https://html.duckduckgo.com/html/', 1)).toHaveLength(1);
  });
});

describe('asking one site again and again', () => {
  it('spaces it out, and never holds up another site', () => {
    expect([turnAt('a.example', 1_000), turnAt('a.example', 1_000), turnAt('a.example', 1_100), turnAt('b.example', 1_100), turnAt('a.example', 9_000)]).toEqual([1_000, 1_500, 2_000, 1_100, 9_000]);
  });
});
