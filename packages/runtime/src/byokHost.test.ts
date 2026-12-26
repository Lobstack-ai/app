import { describe, expect, it } from 'vitest';
import type { RuntimeEvent } from '@harness/core';
import { createByokRuntime, type ByokHost } from './byok.js';

/** One streamed reply, with the cost the way OpenRouter sends it. */
const reply = (usage: Record<string, unknown>): Response =>
  new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello' }, finish_reason: 'stop' }] })}\n\ndata: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });

async function ask(host: ByokHost | undefined, answer: () => Response, model = 'anthropic/claude-haiku-5.5') {
  const sent: Record<string, unknown>[] = [];
  const rt = createByokRuntime({
    vendor: 'openai',
    apiKey: 'sk-test',
    baseUrl: 'https://openrouter.ai/api/v1',
    ...(host ? { host } : {}),
    fetchImpl: (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return answer();
    }) as unknown as typeof fetch,
  });
  const s = await rt.startSession({ threadId: 't', botId: 'b', systemPrompt: 'x', model, mcpServers: [], localTools: [] });
  const events: RuntimeEvent[] = [];
  s.on((e) => events.push(e));
  await s.send('hi');
  return { sent, events };
}

describe('a host with a monthly limit', () => {
  const host = (leftUsd: number, over: Partial<ByokHost> = {}): ByokHost => ({
    label: 'OpenRouter',
    body: () => ({ provider: { zdr: true, data_collection: 'deny' } }),
    budget: () => ({ leftUsd, price: { in: 0.1, out: 0.5 }, resetsAt: '2027-01-01T00:00:00.000Z' }),
    ...over,
  });

  it('sends the person’s choice of hosts, and counts what the host says it charged', async () => {
    const spent: number[] = [];
    const held: number[] = [];
    const r = await ask(host(20, { spent: (n) => spent.push(n), hold: (n) => (held.push(n), () => held.push(-n)) }), () => reply({ prompt_tokens: 10, completion_tokens: 2, cost: 0.0042 }));
    expect(r.sent[0]).toMatchObject({ model: 'anthropic/claude-haiku-5.5', provider: { zdr: true, data_collection: 'deny' } });
    expect(r.sent[0]).not.toHaveProperty('max_completion_tokens');
    expect(spent).toEqual([0.0042]);
    expect(held.reduce((a, b) => a + b, 0)).toBeCloseTo(0);
    const usage = r.events.find((e) => e.type === 'usage');
    expect(usage).toMatchObject({ usage: { costUsd: 0.0042, costBasis: 'metered' } });
  });

  it('sends nothing once the limit is reached, and says it is the limit', async () => {
    for (const left of [0, 0.0000001]) {
      const r = await ask(host(left), () => reply({}));
      expect(r.sent).toHaveLength(0);
      expect(r.events.find((e) => e.type === 'error')).toMatchObject({ stop: { why: 'ran_out', until: '2027-01-01T00:00:00.000Z' }, message: expect.stringContaining('monthly limit') });
    }
  });

  it('shortens the longest reply to what is left', async () => {
    const r = await ask(host(0.005), () => reply({ cost: 0 }));
    expect(r.sent[0]!['max_tokens']).toBeLessThanOrEqual(10_000);
  });

  it('a refusal another plan can get round says so; a plain error does not', async () => {
    const json = (status: number, message: string) => () => new Response(JSON.stringify({ error: { message } }), { status });
    const stop = async (a: () => Response) => ((await ask(undefined, a)).events.find((e) => e.type === 'error') as { stop?: unknown }).stop;
    expect(await stop(json(402, 'Insufficient credits'))).toEqual({ why: 'ran_out', until: null });
    expect(await stop(json(401, 'No auth'))).toEqual({ why: 'logged_out', until: null });
    expect(await stop(json(404, 'No such model'))).toEqual({ why: 'not_offered', until: null });
    expect(await stop(json(400, 'messages: field required'))).toBeUndefined();
  });
});
