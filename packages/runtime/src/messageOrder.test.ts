/**
 * Two calls in one message, where the second depends on what came of the first
 * (messageOrder.ts). Run through both engines that make their own calls.
 */
import { describe, expect, it } from 'vitest';
import type { LocalToolSpec, PermissionDecision, RuntimeEvent, StartSessionSpec } from '@harness/core';

import { createByokRuntime } from './byok.js';
import { createLobstackRuntime } from './lobstack.js';

type Call = [name: string, args?: Record<string, unknown>];

function sse(frames: unknown[]): Response {
  const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(text, { headers: { 'content-type': 'text/event-stream' } });
}

const USAGE = { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 }, model: 'm' };

/** First answer: these calls, all in one message. Every later one: "done". */
function model(calls: Call[], bodies: string[]): typeof fetch {
  return (async (url: unknown, init?: RequestInit) => {
    if (!String(url).includes('/chat/completions')) return Response.json({ data: [] });
    bodies.push(String(init?.body));
    if (bodies.length > 1) return sse([{ choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] }, USAGE]);
    return sse([
      ...calls.map(([name, args], index) => ({
        choices: [{ delta: { tool_calls: [{ index, id: `c${index}`, function: { name, arguments: JSON.stringify(args ?? {}) } }] } }],
      })),
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      USAGE,
    ]);
  }) as typeof fetch;
}

const engines = {
  gateway: (f: typeof fetch) => createLobstackRuntime({ apiKey: 'lsk_live_test', fetchImpl: f }),
  byok: (f: typeof fetch) => createByokRuntime({ apiKey: 'k', vendor: 'openai', baseUrl: 'https://api.example/v1', fetchImpl: f } as Parameters<typeof createByokRuntime>[0]),
};

const YES: PermissionDecision = { decision: 'approve_once' };
const PERSON_YES: PermissionDecision = { decision: 'approve_once', by: 'person' };
const RULE_NO: PermissionDecision = { decision: 'deny', feedback: 'A setting does not allow this.' };
const PERSON_NO: PermissionDecision = { decision: 'deny', by: 'person' };

for (const [engine, make] of Object.entries(engines)) {
  /** Runs one message of calls; says what ran, which cards were shown and what the model read. */
  async function run(
    calls: Call[],
    decide: Record<string, PermissionDecision | ((later: (d: PermissionDecision) => void) => void)> = {},
    cancel: () => Promise<unknown> = async () => 'cancelled',
  ) {
    const ran: string[] = [];
    const bodies: string[] = [];
    const tool = (name: string, over: Partial<LocalToolSpec>, handler: () => Promise<unknown> = async () => 'ok'): LocalToolSpec => ({
      name,
      description: name,
      parameters: { type: 'object', properties: {} },
      readOnly: false,
      handler: async () => {
        const out = await handler();
        ran.push(name);
        return out;
      },
      ...over,
    });
    const spec = {
      threadId: 't',
      botId: 'b',
      model: 'm',
      systemPrompt: 's',
      workingDirectory: '/tmp',
      mcpServers: [],
      localTools: [
        tool('cancel_visit', { irreversible: true }, cancel),
        tool('send_mail', { irreversible: true }),
        tool('note', {}),
        tool('look', { readOnly: true }),
        tool('ask_human', { readOnly: true, asksPerson: true }),
      ],
    } as unknown as StartSessionSpec;
    const s = await make(model(calls, bodies)).startSession(spec);
    const cards: string[] = [];
    const events: RuntimeEvent[] = [];
    s.on((e) => {
      events.push(e);
      if (e.type !== 'permission') return;
      cards.push(e.ask.target);
      const d = decide[e.ask.target] ?? YES;
      if (typeof d === 'function') d((x) => s.decide(e.ask.requestId, x));
      else s.decide(e.ask.requestId, d);
    });
    await s.send('go');
    const read = (JSON.parse(bodies[1] ?? '{"messages":[]}') as { messages: { role: string; tool_call_id?: string; content: string }[] }).messages.filter((m) => m.role === 'tool');
    expect(read.map((m) => m.tool_call_id).sort()).toEqual(calls.map((_, i) => `c${i}`).sort());
    return { ran, cards, events, told: (i: number) => read.find((m) => m.tool_call_id === `c${i}`)!.content };
  }

  describe(`calls in one message: ${engine}`, () => {
    it('does not tell someone it is off when a setting refused to cancel it, and shows no card for it', async () => {
      const r = await run([['cancel_visit'], ['send_mail']], { cancel_visit: RULE_NO });
      expect(r.ran).toEqual([]);
      expect(r.cards).toEqual(['cancel_visit']);
      expect(r.told(1)).toContain('Not run. cancel_visit');
      expect(r.events.find((e) => e.type === 'tool_end' && e.toolCallId === 'c1')).toMatchObject({ ok: false, notRun: true });
    });

    it('does not email one Alex while asking which', async () => {
      const r = await run([['ask_human'], ['send_mail']]);
      expect(r.ran).toEqual(['ask_human']);
      expect(r.cards).toEqual([]);
      expect(r.told(1)).toContain('waits for their answer');
    });

    it('holds it when the first one failed, even with a person’s yes', async () => {
      const r = await run([['cancel_visit'], ['send_mail']], { cancel_visit: PERSON_YES, send_mail: PERSON_YES }, async () => {
        await new Promise((ok) => setTimeout(ok, 20));
        throw new Error('calendar is down');
      });
      expect(r.cards).toEqual(['cancel_visit', 'send_mail']);
      expect(r.ran).toEqual([]);
      expect(r.told(1)).toContain('did not work');
    });

    it('holds it when the first call never ran because the tool does not exist', async () => {
      const r = await run([['zzz_nothing_like_it'], ['send_mail']]);
      expect(r.ran).toEqual([]);
    });

    it('shows both cards at once, and waits for the first answer', async () => {
      let answer: (d: PermissionDecision) => void = () => undefined;
      const going = run([['cancel_visit'], ['send_mail']], {
        cancel_visit: (later) => {
          answer = later;
        },
        send_mail: (later) => {
          later(YES);
          setTimeout(() => answer(PERSON_NO), 20);
        },
      });
      const r = await going;
      expect(r.cards).toEqual(['cancel_visit', 'send_mail']);
      expect(r.ran).toEqual([]);
    });

    it('runs what a person approved after refusing the other card themselves', async () => {
      const r = await run([['cancel_visit'], ['send_mail']], {
        cancel_visit: (later) => setTimeout(() => later(PERSON_NO), 10),
        send_mail: (later) => setTimeout(() => later(PERSON_YES), 20),
      });
      expect(r.ran).toEqual(['send_mail']);
    });

    it('runs both, in order, when the first one worked', async () => {
      const r = await run([['cancel_visit'], ['send_mail']], {}, () => new Promise((ok) => setTimeout(() => ok('cancelled'), 20)));
      expect(r.ran).toEqual(['cancel_visit', 'send_mail']);
    });

    it('leaves the rest alone: the same tool, reads, changes inside the app, and what came before', async () => {
      let n = 0;
      const mails = await run([['send_mail'], ['send_mail']], { send_mail: (later) => later(n++ === 0 ? RULE_NO : YES) });
      expect(mails.ran).toEqual(['send_mail']);
      const inside = await run([['cancel_visit'], ['note'], ['look']], { cancel_visit: RULE_NO });
      expect(inside.ran.sort()).toEqual(['look', 'note']);
      const before = await run([['send_mail'], ['ask_human']]);
      expect(before.ran.sort()).toEqual(['ask_human', 'send_mail']);
    });
  });
}
