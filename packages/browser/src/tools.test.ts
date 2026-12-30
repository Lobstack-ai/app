import { describe, expect, it } from 'vitest';
import { TOOL_NAMES, TOOL_READ_ONLY, registerTools, toCallToolResult } from './tools.js';
import type { BrowserSession } from './session.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

/**
 * The read-only annotation decides whether the harness stops and asks a human
 * before a call runs (`PermissionAsk.readOnly` in `@harness/core`). Getting one
 * of these wrong silently removes an approval gate, and no other test in the
 * suite would notice, so the expected table is written out here in full rather
 * than imported -- a test that asserts `X === X` proves nothing.
 */
const EXPECTED_READ_ONLY: Record<string, boolean> = {
  // Every bot has these now, with no connector: they must never ask.
  web_search: true,
  web_fetch: true,
  browser_navigate: true,
  browser_read: true,
  browser_find: true,
  browser_screenshot: true,
  browser_tabs: true,
  browser_current: true,
  browser_signin_required: true,

  browser_click: false,
  browser_type: false,
  browser_select: false,
  browser_back: false,
  browser_reload: false,
  browser_new_tab: false,
  browser_close_tab: false,
};

interface Registered {
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    openWorldHint?: boolean;
  };
}

/** Captures what `registerTools` actually hands the SDK. */
function captureRegistrations(): { registered: Map<string, Registered>; server: McpServer } {
  const registered = new Map<string, Registered>();
  const server = {
    registerTool(name: string, config: Registered) {
      registered.set(name, config);
      return {};
    },
  };
  return { registered, server: server as unknown as McpServer };
}

describe('tool registration', () => {
  const { registered, server } = captureRegistrations();
  registerTools(server, {} as BrowserSession, {
    profile: 'default',
    policyDescription: 'example.com',
  });

  it('registers exactly the documented tools', () => {
    expect([...registered.keys()].sort()).toEqual([...TOOL_NAMES].sort());
  });

  it('marks read-only exactly the tools that change nothing in the world', () => {
    const actual: Record<string, boolean> = {};
    for (const [name, config] of registered) {
      actual[name] = config.annotations?.readOnlyHint === true;
    }
    expect(actual).toEqual(EXPECTED_READ_ONLY);
  });

  it('keeps the exported table in step with what is registered', () => {
    expect(TOOL_READ_ONLY).toEqual(EXPECTED_READ_ONLY);
  });

  it('tells the model every tool reaches the open web', () => {
    for (const [name, config] of registered) {
      expect(config.annotations?.openWorldHint, name).toBe(true);
    }
  });

  it('describes every tool, and mentions the domain limit where it bites', () => {
    for (const [name, config] of registered) {
      expect(config.description, name).toBeTruthy();
    }
    expect(registered.get('browser_navigate')?.description).toContain('example.com');
  });

  it('passes zod raw shapes, not z.object(), as inputSchema', () => {
    // The SDK wants a plain object of validators. A z.object() here type-checks
    // and then produces a tool the model cannot call.
    const navigate = registered.get('browser_navigate');
    expect(navigate?.inputSchema).toBeTypeOf('object');
    expect(Object.keys(navigate?.inputSchema ?? {})).toEqual(['url']);
    expect(registered.get('browser_tabs')?.inputSchema).toBeUndefined();
  });

  it('tells the model search results carry URLs and web_fetch is the cheap way to read', () => {
    expect(registered.get('web_search')?.description).toMatch(/URL/);
    expect(registered.get('web_fetch')?.description).toMatch(/use it for all reading, rather than browser_navigate/i);
    expect(registered.get('web_fetch')?.description).toMatch(/do not retry that site/i);
    expect(Object.keys(registered.get('web_search')?.inputSchema ?? {})).toEqual(['query', 'count']);
  });

  it('tells sign-in seekers to stop rather than to type a password', () => {
    const description = registered.get('browser_signin_required')?.description ?? '';
    expect(description).toMatch(/never type one/i);
    expect(description).toMatch(/does not log you in/i);
  });
});

describe('toCallToolResult', () => {
  it('carries text, and an image when there is one', () => {
    expect(toCallToolResult({ text: 'hello' })).toEqual({
      content: [{ type: 'text', text: 'hello' }],
    });

    const withImage = toCallToolResult({
      text: 'shot',
      image: { data: 'AAAA', mimeType: 'image/png' },
    });
    expect(withImage.content).toHaveLength(2);
    expect(withImage.content[1]).toEqual({ type: 'image', data: 'AAAA', mimeType: 'image/png' });
  });

  it('flags refusals as errors so the model does not read them as success', () => {
    expect(toCallToolResult({ text: 'refused', isError: true }).isError).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Through the real SDK                                                */
/* ------------------------------------------------------------------ */

/**
 * The tests above assert what `registerTools` *hands* the SDK. This one
 * asserts what a client actually *sees*, over a real transport, because the
 * annotations only matter if they survive the trip -- and the harness's
 * approval gate reads them at the far end.
 */
describe('over a real MCP connection', () => {
  it('lists every tool with its read-only annotation intact', async () => {
    const server = new McpServer({ name: 'harness-browser-test', version: '0.0.0' });
    registerTools(server, stubSession(), {
      profile: 'default',
      policyDescription: 'example.com',
    });

    const client = new Client({ name: 'test', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const listed = await client.listTools();
      const seen: Record<string, boolean> = {};
      for (const tool of listed.tools) seen[tool.name] = tool.annotations?.readOnlyHint === true;
      expect(seen).toEqual(EXPECTED_READ_ONLY);

      const result = await client.callTool({ name: 'browser_current', arguments: {} });
      expect(result.content).toEqual([{ type: 'text', text: 'https://example.com/' }]);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

/** Just enough session for the transport test; the real one is exercised in session.test.ts. */
function stubSession(): BrowserSession {
  return {
    current: async () => ({ text: 'https://example.com/' }),
    mask: (o: unknown) => o,
  } as unknown as BrowserSession;
}
