import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { downloadedChromiums } from './launch.js';

/*
 * THE BUILT-IN WEB TOOLS, END TO END.
 *
 * The real server, spawned over stdio exactly as the daemon spawns it for
 * every bot (`--allow=*`, a per-bot profile), with a real MCP client on the
 * other end and a real Chromium behind it. Against a local site that plays
 * three parts: an ordinary page, a fake Lobstack Gateway search endpoint, and
 * a fake DuckDuckGo results page for the browser fallback.
 *
 * The browser is whatever this machine has -- the launch order in launch.ts
 * -- except that in a container with Playwright's Chromium on disk it is
 * pinned with HARNESS_BROWSER_EXECUTABLE, which is the variable a person sets
 * to choose one.
 */

const SERVER = join(dirname(fileURLToPath(import.meta.url)), 'server.ts');
let site: Server;
let base = '';
let gatewayCalls: Array<{ auth: string | undefined; body: string }> = [];
const profiles: string[] = [];

const ARTICLE = `<!doctype html><html><head><title>Widget facts</title></head><body>
  <nav>NAVJUNK</nav><main><h1>The blue widget</h1><p>It costs 40 dollars.</p>
  <p>Made by <a href="/maker">Acme</a>.</p></main><footer>FOOTERJUNK</footer></body></html>`;

beforeAll(async () => {
  site = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0];
      if (path === '/article') return res.writeHead(200, { 'content-type': 'text/html' }).end(ARTICLE);
      if (path === '/api/gateway/v1/search') {
        gatewayCalls.push({ auth: req.headers.authorization, body });
        const { query } = JSON.parse(body) as { query: string };
        return res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({ query, results: [{ title: 'Blue widget review', url: `${base}/article`, snippet: 'It costs 40 dollars.' }] }),
        );
      }
      if (path === '/down/v1/search') {
        return res.writeHead(503, { 'content-type': 'application/json' }).end('{"error":"search not configured"}');
      }
      if (path === '/fake-ddg') {
        const q = new URL(req.url ?? '', base).searchParams.get('q') ?? '';
        return res.writeHead(200, { 'content-type': 'text/html' }).end(`<html><body>
          <div class="result"><a class="result__a" href="/l/?uddg=${encodeURIComponent(`${base}/article`)}">Found for ${q}</a>
          <a class="result__snippet">A page about ${q}.</a></div></body></html>`);
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => site.close(() => r()));
  for (const dir of profiles) rmSync(dir, { recursive: true, force: true });
});

async function connect(env: Record<string, string>): Promise<Client> {
  const profile = mkdtempSync(join(tmpdir(), 'harness-e2e-'));
  profiles.push(profile);
  const pinned = process.env.HARNESS_BROWSER_EXECUTABLE ||
    (process.env.PLAYWRIGHT_BROWSERS_PATH ? downloadedChromiums(process.env.PLAYWRIGHT_BROWSERS_PATH)[0] : undefined);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', SERVER, '--allow=*', `--user-data-dir=${profile}`],
    env: {
      ...(process.env as Record<string, string>),
      ...(pinned ? { HARNESS_BROWSER_EXECUTABLE: pinned } : {}),
      // The local site is loopback, which web_fetch refuses everywhere else.
      HARNESS_WEB_ALLOW_PRIVATE: '1',
      HARNESS_SEARCH_FALLBACK_URL: `${base}/fake-ddg?q={query}`,
      LOBSTACK_SEARCH_URL: '',
      LOBSTACK_API_KEY: '',
      ...env,
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'e2e', version: '0.0.0' });
  await client.connect(transport);
  return client;
}

const text = (r: Awaited<ReturnType<Client['callTool']>>): string =>
  (r.content as Array<{ type: string; text?: string }>).map((c) => c.text ?? '').join('\n');

describe('a bot with no connector can search, fetch and browse', () => {
  it('searches through the Gateway, reads the result with web_fetch, then browses it', async () => {
    gatewayCalls = [];
    const client = await connect({ LOBSTACK_SEARCH_URL: `${base}/api/gateway/v1/search`, LOBSTACK_API_KEY: 'lsk_e2e_key' });
    try {
      const tools = (await client.listTools()).tools;
      const ro = Object.fromEntries(tools.map((t) => [t.name, t.annotations?.readOnlyHint === true]));
      expect(ro).toMatchObject({ web_search: true, web_fetch: true, browser_navigate: true, browser_read: true, browser_click: false });

      const search = text(await client.callTool({ name: 'web_search', arguments: { query: 'blue widget price', count: 3 } }));
      expect(search).toContain('Lobstack search');
      expect(search).toContain(`${base}/article`);
      expect(gatewayCalls).toEqual([{ auth: 'Bearer lsk_e2e_key', body: JSON.stringify({ query: 'blue widget price', count: 3 }) }]);

      const fetched = text(await client.callTool({ name: 'web_fetch', arguments: { url: `${base}/article` } }));
      expect(fetched).toContain('Title: Widget facts');
      expect(fetched).toContain('It costs 40 dollars.');
      expect(fetched).toContain(`[Acme](${base}/maker)`);
      expect(fetched).not.toContain('NAVJUNK');

      const nav = text(await client.callTool({ name: 'browser_navigate', arguments: { url: `${base}/article` } }));
      expect(nav).toContain(`Navigated to ${base}/article`);
      expect(nav).toContain('Title: Widget facts');
      const read = text(await client.callTool({ name: 'browser_read', arguments: {} }));
      expect(read).toContain('It costs 40 dollars.');
    } finally {
      await client.close();
    }
  });

  it('falls back to searching in its own browser when the Gateway has no search', async () => {
    const client = await connect({ LOBSTACK_SEARCH_URL: `${base}/down/v1/search`, LOBSTACK_API_KEY: 'lsk_e2e_key' });
    try {
      const search = text(await client.callTool({ name: 'web_search', arguments: { query: 'blue widget' } }));
      expect(search).toContain('searched in the browser');
      expect(search).toContain('1. Found for blue widget');
      // The results page's redirect link, unwrapped to the page itself.
      expect(search).toContain(`   ${base}/article`);
      expect(search).toContain('A page about blue widget.');
    } finally {
      await client.close();
    }
  });

  it('refuses a private address unless told otherwise, even with every domain allowed', async () => {
    const client = await connect({ HARNESS_WEB_ALLOW_PRIVATE: '0' });
    try {
      const r = await client.callTool({ name: 'web_fetch', arguments: { url: `${base}/article` } });
      expect(r.isError).toBe(true);
      expect(text(r)).toMatch(/private or local network/);
    } finally {
      await client.close();
    }
  });
});
