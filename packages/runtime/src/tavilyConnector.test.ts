import { afterAll, describe, expect, it } from 'vitest';

import type { McpServerSpec, StartSessionSpec } from '@harness/core';
import { createLobstackRuntime } from './lobstack.js';
import { McpPool } from './mcp.js';
// @ts-expect-error -- a plain .mjs fixture, no types.
import { startTavilyStub, TAVILY_TOOLS } from './__fixtures__/tavily-stub-mcp.mjs';

/**
 * Tavily's tools never reached Prospecting (0.11.17, Gateway engine). These pin
 * the runtime half: a Tavily-shaped server -- Streamable HTTP, a 401 without
 * its key, hyphenated tool names -- bound beside many other connectors is in
 * the tool list the Gateway is sent, and the agent is TOLD which connectors
 * started for this session, so a transcript that already says "no Tavily"
 * is contradicted by the newest system prompt rather than believed.
 */

type Stub = { url: string; close: () => Promise<void> };
const stubs: Stub[] = [];
afterAll(async () => {
  await Promise.all(stubs.splice(0).map((s) => s.close()));
});
async function stub(opts: { key?: string; tools?: string[]; name?: string } = {}): Promise<Stub> {
  const s = (await startTavilyStub(opts)) as Stub;
  stubs.push(s);
  return s;
}

/** Twelve other connectors, three tools each, like a busy prospecting agent. */
async function others(): Promise<McpServerSpec[]> {
  const kinds = ['apollo', 'hunter', 'attio', 'hubspot', 'zapier', 'gmail', 'exa', 'firecrawl', 'clay', 'lusha', 'notion', 'slack'];
  return Promise.all(
    kinds.map(async (k) => {
      const s = await stub({ key: `${k}-key`, name: k, tools: [`${k}_search`, `${k}_get`, `${k}_create-record`] });
      return { name: k, transport: 'http' as const, url: s.url, headers: { Authorization: `Bearer ${k}-key` } };
    }),
  );
}

describe('a Tavily-shaped connector', () => {
  it('connects with the key as a bearer header or as ?tavilyApiKey=, and refuses without one', async () => {
    const t = await stub({ key: 'tvly-abc' });
    const viaHeader = await McpPool.connect([{ name: 'tavily', transport: 'http', url: t.url, headers: { Authorization: 'Bearer tvly-abc' } }]);
    const viaQuery = await McpPool.connect([{ name: 'tavily', transport: 'http', url: `${t.url}?tavilyApiKey=tvly-abc` }]);
    const without = await McpPool.connect([{ name: 'tavily', transport: 'http', url: t.url }], undefined, { timeoutMs: 5_000 });
    try {
      expect(viaHeader.tools().map((x) => x.wireName).sort()).toEqual(TAVILY_TOOLS.map((n: string) => `tavily__${n}`).sort());
      expect(viaQuery.tools()).toHaveLength(4);
      expect(viaHeader.tools().every((x) => x.readOnly)).toBe(true);
      expect(without.status()).toEqual([expect.objectContaining({ name: 'tavily', connected: false, toolCount: 0 })]);
      expect(without.status()[0]?.error).toMatch(/401|Unauthorized/i);
    } finally {
      await Promise.all([viaHeader.close(), viaQuery.close(), without.close()]);
    }
  });

  it('reaches the Gateway’s tool list beside twelve other connectors, and the agent is told it has it', async () => {
    const t = await stub({ key: 'tvly-abc' });
    const bodies: string[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async (url, init) => {
        if (String(url).includes('/models')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        bodies.push(String((init as RequestInit).body));
        const enc = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'ok' } }] })}\n\n`));
              c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 }, model: 'claude-sonnet-5' })}\n\n`));
              c.enqueue(enc.encode('data: [DONE]\n\n'));
              c.close();
            },
          }),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        );
      },
    });
    const spec: StartSessionSpec = {
      threadId: 'th_1',
      botId: 'bot_1',
      systemPrompt: 'You are Prospecting.',
      model: 'claude-sonnet-5',
      mcpServers: [
        ...(await others()),
        { name: 'tavily', transport: 'http', url: t.url, headers: { Authorization: 'Bearer tvly-abc' } },
        // And one that does not start, which must not take Tavily down with it.
        { name: 'broken', transport: 'http', url: 'http://127.0.0.1:1/mcp' },
      ],
      localTools: [],
    };
    const s = await rt.startSession(spec);
    await s.send('find me dentists in Chicago');
    await s.close?.();

    const sent = JSON.parse(bodies[0] ?? '{}') as { tools?: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string }> };
    const names = (sent.tools ?? []).map((x) => x.function.name);
    for (const tool of TAVILY_TOOLS) expect(names).toContain(`tavily__${tool}`);
    expect(names).toHaveLength(12 * 3 + 4);

    const system = sent.messages.find((m) => m.role === 'system')?.content ?? '';
    // The per-session statement: what started, with its tools, and what did not.
    expect(system).toMatch(/Connectors started for this session: .*tavily \(4 tools: tavily__tavily-search, tavily__tavily-extract, tavily__tavily-crawl, tavily__tavily-map\)/);
    expect(system).toMatch(/whatever earlier messages in this conversation said/);
    expect(system).toMatch(/did not start and their tools cannot be called: broken/);
  });
});
