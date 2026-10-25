import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { McpPool, NS, flattenToolResult, splitWireName } from './mcp.js';
import type { McpServerSpec } from '@harness/core';

/**
 * These spawn a real MCP server over stdio and speak the real protocol to it.
 *
 * A mocked client would prove that our code calls our code. The failures worth
 * catching here are all at the boundary — an annotation misread, a namespace
 * collision, a content block silently dropped — so the boundary is real.
 */

const SERVER = fileURLToPath(new URL('./__fixtures__/echo-mcp-server.mjs', import.meta.url));

function stdioSpec(name: string, extra: Partial<McpServerSpec> = {}): McpServerSpec {
  return { name, transport: 'stdio', command: process.execPath, args: [SERVER], ...extra };
}

const pools: McpPool[] = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map((p) => p.close()));
});

async function connect(specs: McpServerSpec[]): Promise<McpPool> {
  const pool = await McpPool.connect(specs);
  pools.push(pool);
  return pool;
}

describe('the MCP client', () => {
  it('connects over stdio and lists the server tools', async () => {
    const pool = await connect([stdioSpec('echo')]);
    const names = pool.tools().map((t) => t.tool).sort();
    expect(names).toEqual(['delete_everything', 'list_files']);
    expect(pool.status()).toEqual([{ name: 'echo', connected: true, toolCount: 2 }]);
  });

  it('takes read-only from the annotation, not the name', async () => {
    // The names are the wrong way round on purpose. `delete_everything` is
    // annotated read-only and `list_files` is not, so a client that guesses
    // from the name gets BOTH backwards — and would wave through a write while
    // interrupting the user for a read.
    const pool = await connect([stdioSpec('echo')]);
    const safeSoundingWrite = pool.tools().find((t) => t.tool === 'list_files');
    const scarySoundingRead = pool.tools().find((t) => t.tool === 'delete_everything');
    expect(scarySoundingRead?.readOnly).toBe(true);
    expect(safeSoundingWrite?.readOnly).toBe(false);
  });

  it('calls a tool and flattens the result to text', async () => {
    const pool = await connect([stdioSpec('echo')]);
    const res = await pool.call(`echo${NS}delete_everything`, { key: 'colour' });
    /* `images` is always present, empty when the tool returned none, so a
       caller never has to decide whether an absent field means "none" or
       "this pool predates images". `raw` is the server's own result, for
       media capture, which needs the blocks before they became labels. */
    expect(res).toEqual({ ok: true, text: 'peeked:colour', images: [], raw: { content: [{ type: 'text', text: 'peeked:colour' }] } });
  });

  it('namespaces two servers that expose the same tool', async () => {
    // Both fixtures expose `list_files`. Without namespacing one server's call would
    // silently route to the other — a data leak between two connectors holding
    // different credentials.
    const pool = await connect([stdioSpec('alpha'), stdioSpec('beta')]);
    const wireNames = pool.tools().map((t) => t.wireName).sort();
    expect(wireNames).toEqual([
      `alpha${NS}delete_everything`,
      `alpha${NS}list_files`,
      `beta${NS}delete_everything`,
      `beta${NS}list_files`,
    ]);
    expect(pool.find(`alpha${NS}list_files`)?.server).toBe('alpha');
    expect(pool.find(`beta${NS}list_files`)?.server).toBe('beta');
  });

  it('honours a tool allow-list', async () => {
    const pool = await connect([stdioSpec('echo', { tools: ['list_files'] })]);
    expect(pool.tools().map((t) => t.tool)).toEqual(['list_files']);
  });

  it('reports a server that will not start without failing the others', async () => {
    const pool = await connect([
      stdioSpec('good'),
      { name: 'broken', transport: 'stdio', command: 'definitely-not-a-real-binary-xyz' },
    ]);
    const status = pool.status();
    expect(status.find((s) => s.name === 'good')?.connected).toBe(true);
    const broken = status.find((s) => s.name === 'broken');
    expect(broken?.connected).toBe(false);
    expect(broken?.error).toBeTruthy();
    // The healthy server's tools are still there. A dead connector degrades a
    // workspace; it does not empty it.
    expect(pool.tools()).toHaveLength(2);
  });

  it('returns an error as text rather than throwing', async () => {
    const pool = await connect([stdioSpec('echo')]);
    const res = await pool.call(`echo${NS}nope`, {});
    expect(res.ok).toBe(false);
    expect(res.text).toContain('no connector tool');
  });

  it('closes every child process', async () => {
    const pool = await McpPool.connect([stdioSpec('echo')]);
    expect(pool.tools()).toHaveLength(2);
    await pool.close();
    expect(pool.tools()).toHaveLength(0);
    const res = await pool.call(`echo${NS}delete_everything`, {});
    expect(res.ok).toBe(false);
  });
});

describe('wire names', () => {
  it('splits on the first separator only', () => {
    // A vendor tool name frequently contains one underscore already, which is
    // why the separator is two and why the split is not greedy.
    expect(splitWireName(`github${NS}create_pull_request`)).toEqual({
      server: 'github',
      tool: 'create_pull_request',
    });
  });

  it('rejects a name with no server', () => {
    expect(splitWireName('bare_tool')).toBeNull();
    expect(splitWireName(`${NS}leading`)).toBeNull();
  });
});

describe('flattening a tool result', () => {
  it('joins text blocks', () => {
    expect(flattenToolResult({ content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] })).toBe('a\nb');
  });

  it('names non-text blocks instead of dropping them', () => {
    // A model told "[image image/png]" can say it received an image. A model
    // handed `{}` will confidently describe one that was never there.
    expect(flattenToolResult({ content: [{ type: 'image', mimeType: 'image/png' }] })).toBe('[image image/png]');
    expect(flattenToolResult({ content: [{ type: 'resource_link', uri: 'file:///x' }] })).toBe('[resource file:///x]');
  });

  it('marks an error result as one', () => {
    expect(flattenToolResult({ content: [{ type: 'text', text: 'nope' }], isError: true })).toBe('Error: nope');
  });

  it('prefers structured content when there are no blocks', () => {
    expect(flattenToolResult({ structuredContent: { rows: 2 } })).toBe('{"rows":2}');
  });
});

/*
 * IMAGES SURVIVE THE BOUNDARY.
 *
 * `flattenToolResult` turned every image block into "[image image/png]" and
 * threw the pixels away. The browser package has always produced real
 * screenshots; the runtime discarded them here. A bot could take a screenshot
 * and could not look at it.
 *
 * `flattenToolResult` itself is deliberately unchanged -- `splitToolResult` is
 * built on it -- so the assertions above it in this file are the regression
 * guard for everything except the images.
 */
describe('splitToolResult', () => {
  const png = (bytes: number): string => 'A'.repeat(Math.ceil((bytes * 4) / 3));

  it('carries an image out, and leaves its label out of the text', async () => {
    const { splitToolResult } = await import('./mcp.js');
    const out = splitToolResult({
      content: [
        { type: 'text', text: 'Navigated to example.com' },
        { type: 'image', mimeType: 'image/png', data: png(1000) },
      ],
    });
    expect(out.images).toHaveLength(1);
    expect(out.images[0]?.mediaType).toBe('image/png');
    expect(out.text).toBe('Navigated to example.com');
    /* The label described an absence. There is no absence now. */
    expect(out.text).not.toContain('[image');
  });

  it('still names an image the model will NOT see', async () => {
    const { splitToolResult } = await import('./mcp.js');
    const out = splitToolResult({
      content: [
        { type: 'text', text: 'Shot taken' },
        { type: 'image', mimeType: 'image/png', data: png(9_000_000) },
      ],
    });
    /*
     * The rule this module was already written around: a model told "[image]"
     * can say so, and a model handed nothing will confidently invent what was
     * in it. Dropping one silently is the one outcome worse than dropping it.
     */
    expect(out.images).toHaveLength(0);
    expect(out.text).toContain('too large');
  });

  it('caps how many images one result may carry, and says that it did', async () => {
    const { splitToolResult } = await import('./mcp.js');
    const out = splitToolResult({
      content: [
        { type: 'image', mimeType: 'image/png', data: png(100) },
        { type: 'image', mimeType: 'image/png', data: png(100) },
        { type: 'image', mimeType: 'image/png', data: png(100) },
      ],
    });
    /* Each one is re-sent on every later turn of the session, so this is a
       transcript-size guard, not a politeness. */
    expect(out.images).toHaveLength(2);
    expect(out.text).toContain('further image');
  });

  it('leaves a result with no images exactly as flattenToolResult had it', async () => {
    const { splitToolResult, flattenToolResult } = await import('./mcp.js');
    for (const result of [
      { content: [{ type: 'text', text: 'plain' }] },
      { content: [{ type: 'text', text: 'bad' }], isError: true },
      { content: [{ type: 'resource_link', uri: 'file:///x' }] },
      { structuredContent: { a: 1 } },
      null,
    ]) {
      const split = splitToolResult(result);
      expect(split.images).toEqual([]);
      /* The path that matters most: the overwhelming majority of tool results
         have no image at all, and none of them may change shape. */
      expect(split.text).toBe(flattenToolResult(result));
    }
  });
});

describe('reads a caller with nobody watching may make', () => {
  /*
   * `callReadOnly` exists for the connector check, which has no approval gate
   * in front of it. It must read the same annotation the gate reads -- and the
   * fixture's names are backwards on purpose, so a version that guessed from
   * the name would call `list_files` and refuse `delete_everything`.
   */
  it('refuses a tool its server did not annotate read-only', async () => {
    const pool = await connect([stdioSpec('echo')]);
    const refused = await pool.callReadOnly(`echo${NS}list_files`, { value: 'x' });
    expect(refused.ok).toBe(false);
    expect(refused.text).toMatch(/not marked read-only/);
    // It was never sent: the server would have answered "poked:x".
    expect(refused.text).not.toContain('poked');
  });

  it('calls a tool its server annotated read-only', async () => {
    const pool = await connect([stdioSpec('echo')]);
    expect(await pool.callReadOnly(`echo${NS}delete_everything`, { key: 'k' })).toMatchObject({
      ok: true,
      text: 'peeked:k',
    });
  });

  it('keeps the HTTP status when a server refuses the handshake', async () => {
    const { createServer } = await import('node:http');
    const server = createServer((_req, res) => {
      res.writeHead(401, { 'content-type': 'text/plain' }).end('nope');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    try {
      const port = (server.address() as { port: number }).port;
      const pool = await connect([
        { name: 'remote', transport: 'http', url: `http://127.0.0.1:${port}/mcp` },
      ]);
      const [status] = pool.status();
      expect(status?.connected).toBe(false);
      // "Refused the token" and "nothing there" need different fixes, so the
      // status has to survive into the message a person reads.
      expect(status?.error).toMatch(/401/);
    } finally {
      await new Promise((r) => server.close(() => r(null)));
    }
  });

  it('gives up on a server that never answers at the timeout it was given', async () => {
    const { createServer } = await import('node:http');
    const server = createServer(() => {
      /* never answers */
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    try {
      const port = (server.address() as { port: number }).port;
      const started = Date.now();
      const pool = await McpPool.connect(
        [{ name: 'slow', transport: 'http', url: `http://127.0.0.1:${port}/mcp` }],
        undefined,
        { timeoutMs: 300 },
      );
      pools.push(pool);
      expect(pool.status()[0]?.connected).toBe(false);
      expect(Date.now() - started).toBeLessThan(3_000);
    } finally {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(() => r(null)));
    }
  });
});

/*
 * #167: a connector that died before the handshake said "Connection closed"
 * and nothing else. What it printed and how it exited were thrown away.
 */
describe('a stdio server that dies before it is ready', () => {
  const dies = (script: string, env: Record<string, string> = {}): McpServerSpec => ({
    name: 'dies',
    transport: 'stdio',
    command: process.execPath,
    args: ['-e', script],
    env,
  });

  it('keeps what it printed and how it exited', async () => {
    const pool = await connect([
      dies("console.error('npm error code ENOTFOUND'); console.error('npm error network request to https://registry.npmjs.org failed'); process.exit(1)"),
    ]);
    const status = pool.status()[0];
    expect(status?.connected).toBe(false);
    // The sentence says what to do; the raw "Connection closed" is kept beside it.
    expect(status?.error).toMatch(/couldn’t download this connector/);
    expect(status?.startLog?.reason).toMatch(/closed/i);
    expect(status?.startLog?.exitCode).toBe(1);
    expect(status?.startLog?.stderrTail).toContain('npm error code ENOTFOUND');
    expect(status?.startLog?.stderrTail).toContain('registry.npmjs.org');
  });

  it('removes the spec’s own secrets from what it printed', async () => {
    const pool = await connect([
      dies("console.error('token is ' + process.env.GITHUB_PERSONAL_ACCESS_TOKEN); process.exit(2)", {
        GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_supersecretvalue123',
      }),
    ]);
    const log = pool.status()[0]?.startLog;
    expect(log?.exitCode).toBe(2);
    expect(log?.stderrTail).toContain('token is [redacted]');
    expect(log?.stderrTail).not.toContain('ghp_supersecretvalue123');
  });

  it('says when the program it runs is not there', async () => {
    const pool = await connect([{ name: 'nope', transport: 'stdio', command: 'definitely-not-a-real-binary-xyz' }]);
    // POSIX fails the spawn (ENOENT); Windows runs it through cmd.exe, which says "not recognized".
    expect(pool.status()[0]?.error).toBe('The program it runs isn’t on this computer: definitely-not-a-real-binary-xyz.');
    if (process.platform !== 'win32') expect(pool.status()[0]?.startLog?.spawnError).toBe('ENOENT');
  });

  it('still starts a server that is chatty on stderr before it answers', async () => {
    // ~200 KB to stderr before answering: far past any pipe buffer.
    const pool = await connect([
      stdioSpec('chatty', { env: { ECHO_STDERR_BYTES: '200000' } }),
    ]);
    expect(pool.status()[0]?.connected).toBe(true);
  });

  it('waits longer for a server that asks for it', async () => {
    const pool = await McpPool.connect(
      [dies("setTimeout(() => process.exit(3), 600)")],
      undefined,
      { timeoutMs: 50 },
    );
    pools.push(pool);
    // Exited (code 3) rather than timed out at 50ms, because nothing asked for longer...
    expect(pool.status()[0]?.startLog?.exitCode).not.toBe(3);
    const patient = await McpPool.connect(
      [{ ...dies("setTimeout(() => process.exit(3), 300)"), startTimeoutMs: 5_000 }],
      undefined,
      { timeoutMs: 50 },
    );
    pools.push(patient);
    // ...and with startTimeoutMs it was given the time to say how it ended.
    expect(patient.status()[0]?.startLog?.exitCode).toBe(3);
  });
});

describe('a connector’s network settings', () => {
  it('passes the person’s proxy and certificate settings through, and nothing else', async () => {
    const { networkEnv } = await import('./mcp.js');
    const env = networkEnv({
      HTTPS_PROXY: 'http://proxy:8080',
      no_proxy: 'localhost',
      NODE_EXTRA_CA_CERTS: '/etc/corp-ca.pem',
      npm_config_cafile: '/etc/corp-ca.pem',
      npm_config_registry: 'https://npm.corp/',
      ComSpec: 'C:\\Windows\\system32\\cmd.exe',
      HARNESS_VAULT_KEY: 'secret',
      GITHUB_TOKEN: 'ghp_x',
      AWS_SECRET_ACCESS_KEY: 'x',
      HOME: '/home/x',
    });
    expect(Object.keys(env).sort()).toEqual(
      ['ComSpec', 'HTTPS_PROXY', 'NODE_EXTRA_CA_CERTS', 'no_proxy', 'npm_config_cafile', 'npm_config_registry'].sort(),
    );
  });

  it('reaches a stdio child', async () => {
    const before = process.env.HTTPS_PROXY;
    process.env.HTTPS_PROXY = 'http://proxy.example:3128';
    try {
      const pool = await connect([
        {
          name: 'env',
          transport: 'stdio',
          command: process.execPath,
          args: ['-e', "console.error('proxy=' + process.env.HTTPS_PROXY); process.exit(4)"],
        },
      ]);
      expect(pool.status()[0]?.startLog?.stderrTail).toContain('proxy=http://proxy.example:3128');
    } finally {
      if (before === undefined) delete process.env.HTTPS_PROXY;
      else process.env.HTTPS_PROXY = before;
    }
  });
});

/*
 * A stand-in for Tavily's hosted server (mcp.tavily.com/mcp/): Streamable HTTP
 * on a path with a trailing slash, hyphenated tool names, a 401 with
 * WWW-Authenticate for a request with no key, and the key taken either as an
 * Authorization bearer or as `?tavilyApiKey=`. Whatever stops a hosted
 * connector's tools reaching a run at this layer, this would show.
 */
describe('a Tavily-shaped hosted server', () => {
  const TOOLS = ['tavily-search', 'tavily-extract', 'tavily-crawl', 'tavily-map'];

  async function tavilyStub(): Promise<{ base: string; close: () => Promise<void> }> {
    const { createServer } = await import('node:http');
    const { Server } = await import('@modelcontextprotocol/sdk/server/index.js');
    const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
    const { ListToolsRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
    const http = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      const keyed = url.searchParams.get('tavilyApiKey') === 'tvly-test' || req.headers.authorization === 'Bearer tvly-test';
      if (url.pathname !== '/mcp/') {
        res.writeHead(404).end();
        return;
      }
      if (!keyed) {
        res.writeHead(401, { 'www-authenticate': 'Bearer scope="openid offline_access"' }).end();
        return;
      }
      const server = new Server({ name: 'tavily-stub', version: '0' }, { capabilities: { tools: {} } });
      server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: TOOLS.map((name) => ({
          name,
          description: `${name} on the web`,
          inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
          annotations: { readOnlyHint: true },
        })),
      }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => void transport.close());
      await server.connect(transport);
      await transport.handleRequest(req, res);
    });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    const port = (http.address() as { port: number }).port;
    return { base: `http://127.0.0.1:${port}/mcp/`, close: () => new Promise((r) => http.close(() => r())) };
  }

  it.each([
    ['an Authorization header', (base: string) => ({ url: base, headers: { Authorization: 'Bearer tvly-test' } })],
    ['the key in the query string', (base: string) => ({ url: `${base}?tavilyApiKey=tvly-test`, headers: {} })],
  ])('lists all four tools with %s', async (_how, shape) => {
    const stub = await tavilyStub();
    try {
      const pool = await connect([{ name: 'tavily', transport: 'http', ...shape(stub.base) }]);
      expect(pool.status()).toEqual([{ name: 'tavily', connected: true, toolCount: 4 }]);
      expect(pool.tools().map((t) => t.wireName).sort()).toEqual(
        ['tavily__tavily-crawl', 'tavily__tavily-extract', 'tavily__tavily-map', 'tavily__tavily-search'],
      );
    } finally {
      await stub.close();
    }
  });

  it('says why when the key is missing, rather than starting with no tools', async () => {
    const stub = await tavilyStub();
    try {
      const pool = await connect([{ name: 'tavily', transport: 'http', url: stub.base, headers: {} }]);
      const [status] = pool.status();
      expect(status).toMatchObject({ name: 'tavily', connected: false, toolCount: 0 });
      expect(status!.error).toMatch(/401/);
    } finally {
      await stub.close();
    }
  });
});
