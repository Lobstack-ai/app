import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { htmlToText, isPrivateAddress, parseSearchPage, webFetch, webSearch } from './web.js';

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
    expect(r.text).toContain('searched in the browser');
    expect(r.text).toContain('1. The blue widget\n   https://widgets.example/blue\n   It costs 40 dollars.');
    expect(r.text).toContain('2. Direct link\n   https://direct.example/page');
    expect(r.text).not.toContain('AD');
  });

  it('falls back with no key at all, and says so when there is no browser either', async () => {
    const r = await webSearch('x', 5, { browse: async () => ({ error: 'no browser' }) });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/no Lobstack key.*no browser/);
  });

  it('caps the count at 10', () => {
    expect(parseSearchPage(DDG_PAGE, 'https://html.duckduckgo.com/html/', 1)).toHaveLength(1);
  });
});
