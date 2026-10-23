/**
 * A local stand-in for Tavily's hosted MCP server (https://mcp.tavily.com/mcp/).
 *
 * What it copies from the real one, as probed on 2026-10-22: Streamable HTTP,
 * a 401 with a `WWW-Authenticate: Bearer` challenge when no key comes with the
 * request, the key accepted either as `?tavilyApiKey=` or as
 * `Authorization: Bearer`, and four tools whose names carry a hyphen
 * (tavily-search, tavily-extract, tavily-crawl, tavily-map), annotated
 * read-only.
 *
 * `startTavilyStub({ key, tools, name })` returns `{ url, close }`. `tools` and
 * `name` let one stub play any other connector too, so a test can give an
 * agent many of them.
 */
import { createServer } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

export const TAVILY_TOOLS = ['tavily-search', 'tavily-extract', 'tavily-crawl', 'tavily-map'];

export async function startTavilyStub({ key = 'tvly-test-key', tools = TAVILY_TOOLS, name = 'tavily-mcp' } = {}) {
  const http = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (url.searchParams.get('tavilyApiKey') !== key && bearer !== key) {
      res.writeHead(401, { 'www-authenticate': 'Bearer scope="openid offline_access"' }).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    const server = new McpServer({ name, version: '4.1.0' });
    for (const tool of tools) {
      server.registerTool(
        tool,
        { description: `${tool} (stub)`, inputSchema: { query: z.string().optional() }, annotations: { readOnlyHint: true } },
        async (args) => ({ content: [{ type: 'text', text: `${tool}:${args.query ?? ''}` }] }),
      );
    }
    // Stateless, like a hosted server behind a load balancer.
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    let body = '';
    for await (const chunk of req) body += chunk;
    await transport.handleRequest(req, res, body ? JSON.parse(body) : undefined);
  });
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  const { port } = http.address();
  return {
    url: `http://127.0.0.1:${port}/mcp/`,
    close: () => new Promise((resolve) => http.close(() => resolve())),
  };
}
