/* A human check holds a tool call for minutes: progress is what keeps the caller from timing it out (tools.ts checkOptionsFor, runtime/src/mcp.ts callOptions). */
import { describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { checkOptionsFor } from './tools.js';

describe('progress keeps a long call alive', () => {
  it('outlives the client timeout while progress flows', async () => {
    const server = new McpServer({ name: 's', version: '1' });
    server.registerTool('wait', { description: 'w' }, async (extra) => {
      const o = checkOptionsFor(extra as never);
      const t = setInterval(() => o.onWaiting?.(), 100);
      await new Promise((r) => setTimeout(r, 1200));
      clearInterval(t);
      return { content: [{ type: 'text', text: 'done' }] };
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'c', version: '1' });
    await client.connect(b);
    const r = await client.callTool({ name: 'wait', arguments: {} }, undefined, { timeout: 400, resetTimeoutOnProgress: true, maxTotalTimeout: 5000, onprogress: () => undefined });
    expect((r.content as Array<{ text: string }>)[0]!.text).toBe('done');
    await expect(client.callTool({ name: 'wait', arguments: {} }, undefined, { timeout: 400 })).rejects.toThrow(/timed out/i);
  });
});
