import { describe, expect, it } from 'vitest';
import type { StartSessionSpec } from '@harness/core';
import { createLobstackRuntime } from './lobstack.js';
import { AGENT_HEADER, TEAM_HEADER, agentIdHeaders } from './agentIds.js';

/*
 * Agent and team identity on the Gateway: two random ids on every model call,
 * for lobstack.ai's per-agent usage. Never a name, and never from another engine.
 */

const SPEC = (over: Partial<StartSessionSpec> = {}): StartSessionSpec => ({
  threadId: 'th_1',
  botId: 'bot_0123456789abcdef0123',
  systemPrompt: 'You are a bot.',
  model: 'claude-sonnet-5',
  mcpServers: [],
  localTools: [],
  ...over,
});

function sse(frames: unknown[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const text = `${frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('')}data: [DONE]\n\n`;
  return new ReadableStream({
    start(c) {
      c.enqueue(enc.encode(text));
      c.close();
    },
  });
}

function fakeGateway(): { fetchImpl: typeof fetch; seen: Array<{ url: string; headers: Record<string, string> }> } {
  const seen: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const u = String(url);
    seen.push({ url: u, headers: { ...((init?.headers as Record<string, string>) ?? {}) } });
    if (u.includes('/models')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
    if (u.includes('/finish')) return new Response(null, { status: 204 });
    return new Response(
      sse([{ choices: [{ delta: { content: 'ok' } }] }, { choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } }]),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
  };
  return { fetchImpl, seen };
}

describe('agent and team ids on the Lobstack Gateway', () => {
  it('only lets plain ids into a header, and a team only with an agent', () => {
    expect(agentIdHeaders('bot_1', 'ch_1')).toEqual({ [AGENT_HEADER]: 'bot_1', [TEAM_HEADER]: 'ch_1' });
    expect(agentIdHeaders('bot_1', null)).toEqual({ [AGENT_HEADER]: 'bot_1' });
    expect(agentIdHeaders('bot_1', 'Design team')).toEqual({ [AGENT_HEADER]: 'bot_1' });
    expect(agentIdHeaders('Research bot', 'ch_1')).toEqual({});
    expect(agentIdHeaders(null, 'ch_1')).toEqual({});
    expect(AGENT_HEADER).toBe('x-lobstack-agent');
    expect(TEAM_HEADER).toBe('x-lobstack-team');
  });

  it('sends the agent id on every model call, and the team read per call', async () => {
    const { fetchImpl, seen } = fakeGateway();
    const rt = createLobstackRuntime({ apiKey: 'lsk_live_test', fetchImpl });
    let team: string | null = 'ch_0123456789abcdef0123';
    const s = await rt.startSession(SPEC({ teamId: () => team }));
    await s.send('one');
    team = null;
    await s.send('two');
    const calls = seen.filter((x) => x.url.includes('/chat/completions'));
    expect(calls.map((c) => [c.headers[AGENT_HEADER], c.headers[TEAM_HEADER]])).toEqual([
      ['bot_0123456789abcdef0123', 'ch_0123456789abcdef0123'],
      ['bot_0123456789abcdef0123', undefined],
    ]);
  });

  it('never sends a name: only the ids it was given', async () => {
    const { fetchImpl, seen } = fakeGateway();
    const rt = createLobstackRuntime({ apiKey: 'lsk_live_test', fetchImpl });
    const s = await rt.startSession(SPEC({ systemPrompt: 'You are Ledger, the finance bot.' }));
    await s.send('hi');
    const call = seen.find((x) => x.url.includes('/chat/completions'))!;
    const values = Object.values(call.headers).join('\n');
    expect(values).not.toMatch(/Ledger/);
  });

  it('is never named by an engine that is not the Gateway', async () => {
    const { readFileSync } = await import('node:fs');
    for (const file of ['./copilot.ts', './byok.ts', './mock.ts', './acp.ts']) {
      const src = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(src, file).not.toMatch(/agentIdHeaders|x-lobstack-agent|x-lobstack-team|\.teamId\?\.\(/);
    }
  });
});
