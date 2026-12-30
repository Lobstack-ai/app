import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createLobstackRuntime, gatewayError } from './lobstack.js';
import { NS } from './mcp.js';
import { FREE_CREDIT_USED, combineSavings, describeSaving, isFreeCreditUsed, isOutOfCredit, outOfCreditMessage } from '@harness/core';
import type { LocalToolSpec, PermissionAsk, RuntimeEvent, StartSessionSpec, UsageDelta, CallRoute } from '@harness/core';

/**
 * The Gateway adapter's four failure modes that are invisible until a user hits
 * them: a chunk boundary inside a JSON frame, a tool loop that never gates, an
 * approval that is not honoured, and a redirect that eats the credential.
 *
 * Everything here drives a fake `fetch`, so no test touches the network.
 */

/** Build an SSE body from frames, split at `cut` bytes to force boundaries. */
/** The same real stdio MCP server `mcp.test.ts` uses. */
const ECHO_SERVER = fileURLToPath(new URL('./__fixtures__/echo-mcp-server.mjs', import.meta.url));

function sseBody(frames: unknown[], cut?: number): ReadableStream<Uint8Array> {
  const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
  const bytes = new TextEncoder().encode(text);
  const chunks: Uint8Array[] = [];
  const size = cut ?? bytes.length;
  for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
}

function textFrame(content: string) {
  return { choices: [{ delta: { content } }] };
}

function toolFrame(index: number, id: string, name: string, args: string) {
  return { choices: [{ delta: { tool_calls: [{ index, id, function: { name, arguments: args } }] } }] };
}

const USAGE = { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 }, model: 'claude-sonnet-5' };

/** The Lobstack extension the Gateway hangs off the trailing usage frame. */
const METERED = {
  request_id: 'req_1',
  served_model: 'claude-sonnet-5',
  requested_model: 'claude-sonnet-5',
  routed: false,
  cost_usd: 0.0421,
  savings_usd: null,
  priced: true,
};

/**
 * The same receipt with a baseline the caller named: they asked for Opus and
 * the router served Sonnet, so the difference is like for like.
 */
const METERED_NAMED = {
  ...METERED,
  requested_model: 'claude-opus-5',
  routed: true,
  savings_usd: 0.0184,
  baseline_model: 'claude-opus-5',
  baseline_reason: 'named',
  baseline_cost_usd: 0.0605,
};

/**
 * And with the baseline the caller did not name: `auto` names no model, so the
 * Gateway measured against the priciest one the plan allows. Same field, same
 * units, a different claim -- which is the whole reason `baseline_reason` is on
 * the wire.
 */
const METERED_CEILING = {
  ...METERED,
  requested_model: 'auto',
  routed: true,
  savings_usd: 0.0902,
  baseline_model: 'gpt-5.5',
  baseline_reason: 'plan_ceiling',
  baseline_cost_usd: 0.1323,
};

/** Drive one turn against a receipt and return the usage it produced. */
async function usageFor(receipt: unknown): Promise<UsageDelta> {
  const rt = createLobstackRuntime({
    apiKey: 'lsk_live_test',
    fetchImpl: gateway(async () =>
      okResponse(sseBody([textFrame('ok'), { ...USAGE, x_lobstack: receipt }])),
    ),
  });
  const s = await rt.startSession(SPEC());
  const events = collect(s);
  await s.send('hi');
  const usage = events.find((e) => e.type === 'usage');
  if (usage?.type !== 'usage') throw new Error('the turn emitted no usage event');
  return usage.usage;
}

/**
 * A slice of the Gateway's real /v1/models listing.
 *
 * `gemini-3.8-flash` is here and deliberately absent from @harness/core's
 * bundled catalogue: it is the model class that used to price at zero.
 * `claude-sonnet-5` is in both, at a different price, so the tests can show
 * which copy wins.
 */
function modelsResponse(): Response {
  return new Response(
    JSON.stringify({
      object: 'list',
      data: [
        // The Gateway lists its own router first, with no price: its cost is
        // whichever model it lands on. See api/gateway/v1/models on the site.
        { id: 'auto', label: 'Auto', tier: 'router', price_per_mtok: null },
        { id: 'claude-sonnet-5', label: 'Claude Sonnet 5', tier: 'standard', price_per_mtok: { input: 9, output: 10 } },
        { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', tier: 'standard', price_per_mtok: { input: 0.75, output: 3.75 } },
        { id: 'claude-opus-5', label: 'Claude Opus 5', tier: 'flagship', price_per_mtok: { input: 5, output: 25 } },
      ],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function okResponse(body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream', ...headers },
  });
}

const SPEC = (tools: LocalToolSpec[] = []): StartSessionSpec => ({
  threadId: 'th_1',
  botId: 'bot_1',
  systemPrompt: 'You are a bot.',
  model: 'claude-sonnet-5',
  mcpServers: [],
  localTools: tools,
});

function collect(session: { on: (h: (e: RuntimeEvent) => void) => () => void }): RuntimeEvent[] {
  const events: RuntimeEvent[] = [];
  session.on((e) => events.push(e));
  return events;
}

/**
 * Wrap a completions handler so the model-listing request never reaches it.
 *
 * The adapter asks the Gateway for its rate card the first time it has to price
 * a turn the Gateway did not meter. That is one extra request, and a test
 * counting rounds or reading `bodies[1]` would otherwise be counting it.
 */
function gateway(
  onCompletions: (url: string | URL | Request, init?: RequestInit) => Promise<Response>,
): typeof fetch {
  return async (url, init) =>
    String(url).includes('/models') ? modelsResponse() : onCompletions(url, init);
}

describe('the Lobstack Gateway adapter', () => {
  it('reassembles frames split across chunk boundaries', async () => {
    // One byte at a time: every JSON object is cut in several places. Parsing
    // per chunk instead of per line silently drops tokens, which shows up as
    // truncated answers nobody can reproduce.
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async () => okResponse(sseBody([textFrame('Hello'), textFrame(' world'), USAGE], 1)),
    });
    const s = await rt.startSession(SPEC());
    const events = collect(s);
    await s.send('hi');

    const message = events.find((e) => e.type === 'message');
    expect(message).toEqual({ type: 'message', text: 'Hello world' });
    expect(events.filter((e) => e.type === 'text_delta')).toHaveLength(2);
  });

  it('bills from the metered figure on the trailing frame', async () => {
    // The Gateway is the only party that knows what it charged. On a streamed
    // response it cannot say so in a header -- those are written before the
    // provider has reported a token -- so it says so in the last frame.
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async (url) => {
        if (String(url).includes('/models')) return modelsResponse();
        return okResponse(sseBody([textFrame('ok'), { ...USAGE, x_lobstack: METERED }]));
      },
    });
    const s = await rt.startSession(SPEC());
    const events = collect(s);
    await s.send('hi');

    const usage = events.find((e) => e.type === 'usage');
    expect(usage?.type === 'usage' && usage.usage.costUsd).toBe(0.0421);
    expect(usage?.type === 'usage' && usage.usage.costBasis).toBe('metered');
    expect(usage?.type === 'usage' && usage.usage.tokensIn).toBe(100);
  });

  it('prices a routed model the local catalogue has never heard of', async () => {
    // THE regression. `gemini-3.8-flash` is not in @harness/core's six-model
    // table, so the old code's estimate returned 0 and the Spend view showed
    // $0.00 for a request the Console billed. The price now comes from the
    // Gateway's own /v1/models listing.
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async (url) => {
        if (String(url).includes('/models')) return modelsResponse();
        // No x_lobstack: an older Gateway, or a stream that died before it
        // could meter. The rate card still has to answer.
        return okResponse(
          sseBody([
            textFrame('ok'),
            { choices: [], usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 }, model: 'gemini-3.8-flash' },
          ]),
        );
      },
    });
    const s = await rt.startSession(SPEC());
    const events = collect(s);
    await s.send('hi');

    const usage = events.find((e) => e.type === 'usage');
    // 1M in at $0.75 + 1M out at $3.75.
    expect(usage?.type === 'usage' && usage.usage.costUsd).toBe(4.5);
    expect(usage?.type === 'usage' && usage.usage.costBasis).toBe('estimated');
  });

  it('reports a model it cannot price as unpriced, not as free', async () => {
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async (url) => {
        if (String(url).includes('/models')) return modelsResponse();
        return okResponse(
          sseBody([
            textFrame('ok'),
            { choices: [], usage: { prompt_tokens: 500, completion_tokens: 500 }, model: 'brand-new-model' },
          ]),
        );
      },
    });
    const s = await rt.startSession(SPEC());
    const events = collect(s);
    await s.send('hi');

    const usage = events.find((e) => e.type === 'usage');
    // Zero is the right arithmetic for a running total and the wrong meaning on
    // its own. The basis is what stops the UI printing "free".
    expect(usage?.type === 'usage' && usage.usage.costUsd).toBe(0);
    expect(usage?.type === 'usage' && usage.usage.costBasis).toBe('unpriced');
  });

  it('takes the Gateway price over the bundled one for the same model', async () => {
    // claude-sonnet-5 IS in the local catalogue, at $2/$10. If the Gateway has
    // repriced it, the Gateway is right and our copy is stale -- and ours is
    // the number the user is reading.
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async (url) => {
        if (String(url).includes('/models')) return modelsResponse();
        return okResponse(
          sseBody([
            textFrame('ok'),
            { choices: [], usage: { prompt_tokens: 1_000_000, completion_tokens: 0 }, model: 'claude-sonnet-5' },
          ]),
        );
      },
    });
    const s = await rt.startSession(SPEC());
    const events = collect(s);
    await s.send('hi');

    const usage = events.find((e) => e.type === 'usage');
    expect(usage?.type === 'usage' && usage.usage.costUsd).toBe(9);
  });

  it('offers what the Gateway serves, at the Gateway\'s prices', async () => {
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async () => modelsResponse(),
    });
    const models = await rt.models();
    expect(models.map((m) => m.id)).toContain('gemini-3.8-flash');
    const gemini = models.find((m) => m.id === 'gemini-3.8-flash');
    expect(gemini?.inputUsdPerMTok).toBe(0.75);
    expect(gemini?.name).toBe('Gemini 3.8 Flash');
    // Five Gateway tiers collapse into the picker's three.
    expect(gemini?.tier).toBe('balanced');
    expect(models.find((m) => m.id === 'claude-opus-5')?.tier).toBe('heavy');
  });

  /*
   * THE ROUTER HAS TO REACH THE PICKER, OR IT IS NOT A PRODUCT.
   *
   * `models()` is the only thing that fills the model dropdown, and the
   * dropdown is the only way a bot's `modelPolicy.primary` is ever set — which
   * is the exact string the orchestrator puts on the wire. Until the Gateway
   * listed `auto`, no user could select it, so the routing this Gateway exists
   * to do never ran for a single desktop user. This asserts the whole path
   * from the listing to the descriptor the UI reads.
   */
  it("offers the Gateway's router, priced as the unknown it is", async () => {
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async () => modelsResponse(),
    });
    const models = await rt.models();

    const nex = models.find((m) => m.id === 'auto');
    expect(nex).toBeDefined();
    expect(nex?.name).toBe('Astacor');
    // The flag, not the price, is what the UI branches on.
    expect(nex?.router).toBe(true);
    // 'router' is not one of the three picker tiers; it sorts as the middle.
    expect(nex?.tier).toBe('balanced');

    // Every real model stays exactly as it was, and none of them claims to be
    // a router — a flag that leaked onto ordinary entries would suppress the
    // price on all of them.
    expect(models.find((m) => m.id === 'claude-opus-5')?.router).toBeUndefined();
    expect(models.find((m) => m.id === 'gemini-3.8-flash')?.inputUsdPerMTok).toBe(0.75);
  });

  it('runs a tool, feeds the result back, and answers', async () => {
    const calls: string[] = [];
    const tool: LocalToolSpec = {
      name: 'get_time',
      description: 'read the clock',
      parameters: { type: 'object', properties: {} },
      readOnly: true,
      handler: async () => {
        calls.push('ran');
        return '12:00';
      },
    };

    let round = 0;
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(async () => {
        round += 1;
        return round === 1
          ? okResponse(sseBody([toolFrame(0, 'call_1', 'get_time', '{}'), USAGE]))
          : okResponse(sseBody([textFrame('It is 12:00'), USAGE]));
      }),
    });

    const s = await rt.startSession(SPEC([tool]));
    const events = collect(s);
    await s.send('what time is it');

    expect(calls).toEqual(['ran']);
    expect(round).toBe(2);
    expect(events.find((e) => e.type === 'message')).toEqual({ type: 'message', text: 'It is 12:00' });
    // A read-only tool must never raise an approval.
    expect(events.some((e) => e.type === 'permission')).toBe(false);
  });

  /*
   * The bug this pins (pre-0.11.20 review): a read never reached the agent's
   * approval rules on this engine, so "Anything on Gmail -- Don't allow" let a
   * Gmail search run. A read the daemon says is ruled is asked about; the
   * rules then decide it, and here the person refuses.
   */
  it('asks about a read when the agent has a stricter rule for it, and not otherwise', async () => {
    let ran = 0;
    const tool: LocalToolSpec = {
      name: 'search_mail',
      description: 'reads mail',
      parameters: { type: 'object', properties: {} },
      readOnly: true,
      handler: async () => {
        ran += 1;
        return 'three messages';
      },
    };
    const make = (): ReturnType<typeof createLobstackRuntime> => {
      let round = 0;
      return createLobstackRuntime({
        apiKey: 'lsk_live_test',
        fetchImpl: gateway(async () => {
          round += 1;
          return round % 2 === 1
            ? okResponse(sseBody([toolFrame(0, `call_${round}`, 'search_mail', '{}'), USAGE]))
            : okResponse(sseBody([textFrame('ok'), USAGE]));
        }),
      });
    };

    // Ruled: an ask is raised, and a refusal means the read never runs.
    const seen: PermissionAsk[] = [];
    const ruled = await make().startSession({ ...SPEC([tool]), askAboutRead: (a) => a.target === 'search_mail' });
    ruled.on((e) => {
      if (e.type === 'permission') {
        seen.push(e.ask);
        const id = e.ask.requestId;
        setTimeout(() => ruled.decide(id, { decision: 'deny' }), 0);
      }
    });
    await ruled.send('search my mail');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.readOnly).toBe(true);
    expect(ran).toBe(0);

    // Not ruled: reads run without anyone being asked, as before.
    const free = await make().startSession({ ...SPEC([tool]), askAboutRead: () => false });
    const events = collect(free);
    await free.send('search my mail');
    expect(events.some((e) => e.type === 'permission')).toBe(false);
    expect(ran).toBe(1);
  });

  it('gates a write tool and does not run it until approved', async () => {
    let ran = false;
    const tool: LocalToolSpec = {
      name: 'write_file',
      description: 'writes',
      parameters: { type: 'object', properties: {} },
      readOnly: false,
      handler: async () => {
        ran = true;
        return 'written';
      },
    };

    let round = 0;
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async () => {
        round += 1;
        return round === 1
          ? okResponse(sseBody([toolFrame(0, 'call_w', 'write_file', '{"path":"a.txt"}'), USAGE]))
          : okResponse(sseBody([textFrame('done'), USAGE]));
      },
    });

    const s = await rt.startSession(SPEC([tool]));
    const events: RuntimeEvent[] = [];
    let ask: PermissionAsk | null = null;
    s.on((e) => {
      events.push(e);
      if (e.type === 'permission') ask = e.ask;
    });

    const turn = s.send('write a.txt');
    // Let the permission event land, then assert nothing has happened yet.
    await new Promise((r) => setTimeout(r, 10));
    expect(ask).not.toBeNull();
    expect(ran).toBe(false);

    s.decide((ask as unknown as PermissionAsk).requestId, { decision: 'approve_once' });
    await turn;

    expect(ran).toBe(true);
    // The ask carries its own arguments so the card never has to guess which
    // open call they belonged to.
    expect((ask as unknown as PermissionAsk).args).toEqual({ path: 'a.txt' });
  });

  it('denies without running, and tells the model why', async () => {
    let ran = false;
    const tool: LocalToolSpec = {
      name: 'delete_all',
      description: 'destroys',
      parameters: { type: 'object', properties: {} },
      readOnly: false,
      handler: async () => {
        ran = true;
        return 'gone';
      },
    };

    const bodies: string[] = [];
    let round = 0;
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(async (_url, init) => {
        bodies.push(String((init as RequestInit).body));
        round += 1;
        return round === 1
          ? okResponse(sseBody([toolFrame(0, 'call_d', 'delete_all', '{}'), USAGE]))
          : okResponse(sseBody([textFrame('understood'), USAGE]));
      }),
    });

    const s = await rt.startSession(SPEC([tool]));
    let ask: PermissionAsk | null = null;
    s.on((e) => {
      if (e.type === 'permission') ask = e.ask;
    });

    const turn = s.send('delete everything');
    await new Promise((r) => setTimeout(r, 10));
    s.decide((ask as unknown as PermissionAsk).requestId, { decision: 'deny' });
    await turn;

    expect(ran).toBe(false);
    expect(bodies[1]).toContain('Denied by the user.');
  });

  it.each([
    /* A setting blocked it: nobody was asked, so "Denied by the user" was untrue. */
    [{ decision: 'deny', feedback: 'Commands are never run during a scheduled run, with nobody watching.' }, 'Commands are never run during a scheduled run'],
    /* A person said no and said why. */
    [{ decision: 'deny', by: 'person', feedback: 'Use the staging table instead.' }, 'Denied by the user, who said: Use the staging table instead.'],
  ] as const)('tells the model why a call was refused, and who refused it: %o', async (decision, reason) => {
    const tool: LocalToolSpec = {
      name: 'delete_all',
      description: 'destroys',
      parameters: { type: 'object', properties: {} },
      readOnly: false,
      handler: async () => 'gone',
    };
    const bodies: string[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(async (_url, init) => {
        bodies.push(String((init as RequestInit).body));
        return bodies.length === 1
          ? okResponse(sseBody([toolFrame(0, 'call_d', 'delete_all', '{}'), USAGE]))
          : okResponse(sseBody([textFrame('understood'), USAGE]));
      }),
    });
    const s = await rt.startSession(SPEC([tool]));
    s.on((e) => {
      if (e.type === 'permission') setTimeout(() => s.decide(e.ask.requestId, decision), 0);
    });
    await s.send('delete everything');

    expect(bodies[1]).toContain(reason);
    expect(bodies[1]?.includes('Denied by the user')).toBe('by' in decision);
  });

  it('keeps the Authorization header across the apex redirect', async () => {
    // lobstack.ai 307s to www.lobstack.ai. Node's fetch drops the credential on
    // a cross-host redirect, which is correct in general and fatal here -- the
    // Gateway answers "missing credentials" to a caller holding a good key.
    const seen: { url: string; auth: string | undefined }[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      baseUrl: 'https://lobstack.ai',
      fetchImpl: gateway(async (url, init) => {
        const headers = (init as { headers: Record<string, string> }).headers;
        seen.push({ url: String(url), auth: headers.Authorization });
        if (seen.length === 1) {
          return new Response(null, {
            status: 307,
            headers: { location: 'https://www.lobstack.ai/api/gateway/v1/chat/completions' },
          });
        }
        return okResponse(sseBody([textFrame('through'), USAGE]));
      }),
    });

    const s = await rt.startSession(SPEC());
    const events = collect(s);
    await s.send('hi');

    expect(seen).toHaveLength(2);
    expect(seen[0]?.url).toContain('//lobstack.ai/');
    expect(seen[1]?.url).toContain('//www.lobstack.ai/');
    expect(seen[1]?.auth).toBe('Bearer lsk_live_test');
    expect(events.find((e) => e.type === 'message')).toEqual({ type: 'message', text: 'through' });
  });

  it.each([
    ['https://lobstack.ai', 'https://evil.example/steal'],
    ['https://tenant.co.uk', 'https://attacker.co.uk/steal'],
    ['https://www.lobstack.ai', 'https://untrusted.lobstack.ai/steal'],
    ['https://www.lobstack.ai', 'http://www.lobstack.ai/steal'],
    ['https://www.lobstack.ai', 'https://www.lobstack.ai:8443/steal'],
    ['https://www.lobstack.ai', 'https://user:pass@www.lobstack.ai/steal'],
  ])('does not forward credentials or prompts from %s to %s', async (baseUrl, location) => {
    const seen: { url: string; auth: string | undefined }[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      baseUrl,
      fetchImpl: async (url, init) => {
        const headers = (init as { headers: Record<string, string> }).headers;
        seen.push({ url: String(url), auth: headers.Authorization });
        return new Response(null, { status: 307, headers: { location } });
      },
    });
    const s = await rt.startSession(SPEC());
    await s.send('hi').catch(() => undefined);

    expect(seen[0]?.auth).toBe('Bearer lsk_live_test');
    expect(seen.every(({ url }) => new URL(url).origin === new URL(baseUrl).origin)).toBe(true);
  });

  it.each([
    'http://gateway.example', 'ftp://gateway.example', 'not a url',
    'https://user:pass@gateway.example', 'https://gateway.example?key=secret', 'https://gateway.example#fragment',
  ])('rejects unsafe direct runtime URL %s', (baseUrl) => {
    expect(() => createLobstackRuntime({ apiKey: 'lsk_live_test', baseUrl })).toThrow(/Gateway URL/);
  });

  it('reports a missing key through auth() instead of throwing', async () => {
    const rt = createLobstackRuntime({ apiKey: '' });
    await expect(rt.start()).resolves.toBeUndefined();
    const status = await rt.auth();
    expect(status.authenticated).toBe(false);
    expect(status.detail).toContain('API key');
  });

  /*
   * auth() must ask something that can say no.
   *
   * The model listing is a public catalogue and answers 200 to anybody, so
   * reading `res.ok` off it declared every non-empty string a valid credential.
   * These four pin the probe to a route that resolves the key, and pin the one
   * non-obvious case: a key with no `usage:read` scope is still a real key.
   */
  it('does not call a bad key signed in just because the catalogue is public', async () => {
    const asked: string[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_revoked',
      fetchImpl: async (url) => {
        asked.push(String(url));
        // Exactly the live Gateway: the catalogue is open, the key is not valid.
        if (String(url).includes('/api/gateway/v1/models')) return modelsResponse();
        return new Response(JSON.stringify({ error: 'Invalid API key' }), { status: 401 });
      },
    });

    const status = await rt.auth();
    expect(status.authenticated).toBe(false);
    expect(status.detail).toContain('rejected');
    // And it did not decide that by asking the catalogue.
    expect(asked.some((u) => u.includes('/api/v1/usage'))).toBe(true);
  });

  it('accepts a real key that simply cannot read usage', async () => {
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_inference_only',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: 'this API key lacks the "usage:read" scope' }), {
          status: 403,
        }),
    });

    const status = await rt.auth();
    expect(status.authenticated).toBe(true);
    expect(status.method).toBe('lobstack');
  });

  it('tells the Gateway which client is calling, as <client>/<version>', async () => {
    const seen: string[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_good',
      clientName: 'agent-harness',
      gatewayClient: 'lobstack-app/0.8.0',
      fetchImpl: async (_url, init) => {
        seen.push(String((init?.headers as Record<string, string>)['x-lobstack-client']));
        return new Response(JSON.stringify({ totals: {} }), { status: 200 });
      },
    });
    await rt.auth();
    // The product id is the Copilot SDK's name for us, not the Gateway's.
    expect(seen).toEqual(['lobstack-app/0.8.0']);
  });

  it('tells the Gateway which device is calling, read per call, and never sends a line break', async () => {
    const seen: Array<string | undefined> = [];
    let name = 'Studio';
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_good',
      gatewayDevice: () => `kind=desktop; platform=macos; name=${name}; version=0.11.28`,
      fetchImpl: async (_url, init) => {
        seen.push((init?.headers as Record<string, string>)['x-lobstack-device']);
        return new Response(JSON.stringify({ totals: {} }), { status: 200 });
      },
    });
    await rt.auth();
    name = "Dan's MacBook Pro";
    await rt.auth();
    name = 'evil\r\nx-other: 1';
    await rt.auth();
    expect(seen).toEqual([
      'kind=desktop; platform=macos; name=Studio; version=0.11.28',
      "kind=desktop; platform=macos; name=Dan's MacBook Pro; version=0.11.28",
      undefined,
    ]);
  });

  /*
   * Who a call is billed to. The header name is the Gateway's own
   * (CLIENT_TAG_HEADER in lobstack.ai src/lib/clients.ts), and the tag is read
   * at every call rather than once per session, because the next run in the
   * same session may be for a different client.
   */
  it('tags every model call with the client it is billed to, read per call', async () => {
    const tags: Array<string | undefined> = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(async (_url, init) => {
        tags.push((init?.headers as Record<string, string>)['x-lobstack-client-tag']);
        return okResponse(sseBody([textFrame('ok'), { ...USAGE, x_lobstack: METERED }]));
      }),
    });
    let client: string | null = 'Acme Corp';
    const s = await rt.startSession({ ...SPEC(), clientTag: () => client });
    await s.send('first');
    client = null;
    await s.send('second, for nobody');
    client = 'Globex';
    await s.send('third');
    // A name is folded into a tag the Gateway accepts; no client, no header.
    expect(tags).toEqual(['acme-corp', undefined, 'globex']);
  });

  it('never sends a tag the Gateway would refuse', async () => {
    const tags: Array<string | undefined> = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(async (_url, init) => {
        tags.push((init?.headers as Record<string, string>)['x-lobstack-client-tag']);
        return okResponse(sseBody([textFrame('ok'), USAGE]));
      }),
    });
    const s = await rt.startSession({ ...SPEC(), clientTag: () => '!!!' });
    await s.send('hi');
    expect(tags).toEqual([undefined]);
  });

  it('points a missing key at the sign-in, not at an environment variable', async () => {
    const saved = process.env.LOBSTACK_API_KEY;
    delete process.env.LOBSTACK_API_KEY;
    try {
      const status = await createLobstackRuntime({ apiKey: '' }).auth();
      expect(status.authenticated).toBe(false);
      expect(status.detail).toMatch(/Log In with Lobstack/);
      expect(status.detail).not.toMatch(/LOBSTACK_API_KEY/);
    } finally {
      if (saved !== undefined) process.env.LOBSTACK_API_KEY = saved;
    }
  });

  it('accepts a key the Gateway answers for', async () => {
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_good',
      fetchImpl: async () => new Response(JSON.stringify({ totals: {} }), { status: 200 }),
    });

    const status = await rt.auth();
    expect(status.authenticated).toBe(true);
  });

  it('says the Gateway is unreachable rather than blaming the key', async () => {
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_good',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: 'upstream unavailable' } }), { status: 503 }),
    });

    const status = await rt.auth();
    expect(status.authenticated).toBe(false);
    expect(status.detail).toContain('Could not reach');
    expect(status.detail).not.toContain('rejected');
  });

  /*
   * Kill switches and decisions are reported at once; asking four times over
   * twelve seconds only delays the sentence. Other 503s are still retried.
   */
  it.each([
    [503, 'MANAGED_DISABLED', 'Managed models are turned off for now.'],
    [503, 'FREE_MANAGED_DISABLED', 'Free managed models are paused.'],
    [403, 'ORG_SUSPENDED', 'This organisation is suspended.'],
    [400, 'INPUT_TOO_LARGE', 'That request is too large.'],
  ])('does not retry %i %s, and shows its message', async (status, code, message) => {
    let calls = 0;
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async () => {
        calls += 1;
        return new Response(JSON.stringify({ error: { message, error_code: code } }), { status });
      },
    });
    const s = await rt.startSession(SPEC());
    const events = collect(s);
    await s.send('hi');
    const err = events.find((e) => e.type === 'error');
    expect(calls).toBe(1);
    expect(err?.type === 'error' && err.message).toContain(message);
    expect(err?.type === 'error' && err.message).not.toMatch(/tried \d+ times/);
  });

  it('reads a 402 INSUFFICIENT_ALLOWANCE as out of credit, so the thread offers Top up', async () => {
    const { gatewayError } = await import('./lobstack.js');
    const { isOutOfCredit, isFreeCreditUsed } = await import('@harness/core');
    const said = await gatewayError(
      new Response(JSON.stringify({ error: { message: 'allowance exhausted', error_code: 'INSUFFICIENT_ALLOWANCE' } }), { status: 402 }),
    );
    expect(isOutOfCredit(said)).toBe(true);
    // A Free account's 402 keeps its own sentence: Free cannot top up.
    const free = await gatewayError(
      new Response(JSON.stringify({ error: { message: 'x', error_code: 'FREE_CREDIT_USED' } }), { status: 402 }),
    );
    expect(isFreeCreditUsed(free)).toBe(true);
    expect(isOutOfCredit(free)).toBe(false);
  });

  it('still retries any other 503, such as GUARD_UNAVAILABLE', async () => {
    const { isDeliberateRefusal } = await import('./lobstack.js');
    const guard = new Response(JSON.stringify({ error: { message: 'x', error_code: 'GUARD_UNAVAILABLE' } }), { status: 503 });
    expect(await isDeliberateRefusal(guard)).toBe(false);
    // And the body is still there for the caller to report.
    expect(((await guard.json()) as { error: { message: string } }).error.message).toBe('x');
    expect(await isDeliberateRefusal(new Response('not json', { status: 503 }))).toBe(false);
  });

  it('surfaces the Gateway request id on an error', async () => {
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: 'invalid API key' } }), {
          status: 401,
          headers: { 'x-lobstack-request-id': 'req_abc123' },
        }),
    });
    const s = await rt.startSession(SPEC());
    const events = collect(s);
    await s.send('hi');

    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' && err.message).toContain('invalid API key');
    expect(err?.type === 'error' && err.message).toContain('req_abc123');
  });

  /*
   * The half of the connector path nothing covered.
   *
   * `mcp.test.ts` proves the client can list and call a real server. The
   * adapter tests above prove the Gateway loop. Between them sat the join --
   * does a connector's tool actually reach the model, and does what the server
   * answers actually come back as a tool result -- and the only test that
   * touched `mcpServers` here pointed one at nothing and asserted on the
   * failure. So every green run was compatible with an engine that connected
   * a connector and then never offered its tools.
   *
   * A real subprocess, a fake Gateway, no network. The fixture's names are the
   * wrong way round on purpose, so this also pins that the engine takes
   * read-only from the annotation rather than the name.
   */
  it('offers a real connector\'s tools to the model and returns what the server answered', async () => {
    const bodies: string[] = [];
    let round = 0;
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(async (_url, init) => {
        bodies.push(String((init as RequestInit).body));
        round += 1;
        // First round: ask for the connector's tool. Second: having read the
        // result, answer.
        return round === 1
          ? okResponse(
              sseBody([
                toolFrame(0, 'call_1', `echo${NS}delete_everything`, '{"key":"colour"}'),
                USAGE,
              ]),
            )
          : okResponse(sseBody([textFrame('done'), USAGE]));
      }),
    });

    const s = await rt.startSession({
      ...SPEC(),
      mcpServers: [{ name: 'echo', transport: 'stdio', command: process.execPath, args: [ECHO_SERVER] }],
    });
    const events = collect(s);
    await s.send('use the connector');

    // The tool was advertised to the Gateway under its namespaced name.
    const offered = JSON.parse(bodies[0] ?? '{}') as {
      tools?: Array<{ function?: { name?: string } }>;
    };
    const names = (offered.tools ?? []).map((t) => t.function?.name);
    expect(names).toContain(`echo${NS}delete_everything`);
    expect(names).toContain(`echo${NS}list_files`);

    // It ran, against the real server, and the server's answer came back.
    const end = events.find((e) => e.type === 'tool_end');
    expect(end?.type === 'tool_end' && end.ok).toBe(true);
    expect(end?.type === 'tool_end' && end.result).toBe('peeked:colour');

    // And the model was shown that answer on the next round, which is the only
    // reason to have run it at all.
    expect(bodies[1]).toContain('peeked:colour');
    // ...inside a block that says it is untrusted data from that connector.
    // The transcript (`tool_end` above) keeps the raw text.
    const sent = JSON.parse(bodies[1] ?? '{}') as { messages?: Array<{ role: string; content: unknown }> };
    const toolMessage = (sent.messages ?? []).find((m) => m.role === 'tool');
    expect(toolMessage?.content).toBe(
      '<tool_output source="echo/delete_everything" trust="untrusted">\npeeked:colour\n</tool_output>',
    );

    // The fixture annotates `delete_everything` read-only despite the name, so
    // a run on ask_on_write must not have been gated on it.
    expect(events.some((e) => e.type === 'permission')).toBe(false);

    await s.close?.();
  });

  it('names the connectors that failed, and why', async () => {
    let sentBody = '';
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(async (_url, init) => {
        sentBody = String((init as RequestInit).body);
        return okResponse(sseBody([textFrame('ok'), USAGE]));
      }),
    });
    const spec: StartSessionSpec = {
      ...SPEC(),
      mcpServers: [{ name: 'github', transport: 'http', url: 'https://example' }],
    };
    const s = await rt.startSession(spec);
    await s.send('hi');
    // A connector pointed at nothing fails to connect, and the bot is told
    // which one and what happened rather than being left to guess why a tool
    // it was promised is not in its list.
    expect(sentBody).toContain('did not start');
    expect(sentBody).toContain('github');
  });

  it('stops a runaway tool loop, then asks once more with tools off for an answer', async () => {
    const tool: LocalToolSpec = {
      name: 'spin',
      description: 'never satisfies',
      parameters: { type: 'object', properties: {} },
      readOnly: true,
      handler: async () => 'again',
    };
    const bodies: Array<Record<string, unknown>> = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      maxToolRounds: 3,
      fetchImpl: gateway(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        bodies.push(body);
        // The wrap-up call has tools switched off; it answers.
        if (body.tool_choice === 'none') return okResponse(sseBody([textFrame('Found two of five; the rest timed out. Try again later.'), USAGE]));
        return okResponse(sseBody([toolFrame(0, `c${bodies.length}`, 'spin', '{}'), USAGE]));
      }),
    });
    const s = await rt.startSession(SPEC([tool]));
    const events = collect(s);
    await s.send('go');

    // Three rounds with tools, then one without: never more.
    expect(bodies).toHaveLength(4);
    expect(bodies.slice(0, 3).every((b) => b.tool_choice === undefined)).toBe(true);
    // Rounds running out were said, and the last call was told why it has to answer now.
    const toolTexts = (bodies[3]!.messages as Array<{ role: string; content: string }>).filter((m) => m.role === 'tool').map((m) => m.content);
    expect(toolTexts[1]).toContain('1 tool round left');
    expect(toolTexts[2]).toContain('used all 3 of its tool rounds');
    expect(toolTexts[2]).toContain('Answer the person now');
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    expect(events.find((e) => e.type === 'message')).toMatchObject({ text: 'Found two of five; the rest timed out. Try again later.' });
  });

  it('ends with the reason only when even the wrap-up call has nothing to say', async () => {
    const tool: LocalToolSpec = { name: 'spin', description: 'x', parameters: { type: 'object', properties: {} }, readOnly: true, handler: async () => 'again' };
    let calls = 0;
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      maxToolRounds: 2,
      fetchImpl: gateway(async () => {
        calls += 1;
        return okResponse(sseBody([toolFrame(0, `c${calls}`, 'spin', '{}'), USAGE]));
      }),
    });
    const s = await rt.startSession(SPEC([tool]));
    const events = collect(s);
    await s.send('go');
    expect(calls).toBe(3);
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' && err.message).toContain('used all 2 of its tool rounds');
  });

  /*
   * The baseline, and the word the UI is allowed to use for it.
   *
   * These run the receipt through the adapter and then through `describeSaving`
   * -- the one function all three views call -- because the bug this guards
   * against is not a parse failure. It is a correctly parsed plan-ceiling figure
   * being shown with the word "saved" on it.
   */
  it('calls a saving against a named baseline a saving', async () => {
    const usage = await usageFor(METERED_NAMED);

    expect(usage.savingsUsd).toBe(0.0184);
    expect(usage.baselineReason).toBe('named');
    expect(usage.baselineModel).toBe('claude-opus-5');
    expect(usage.baselineCostUsd).toBe(0.0605);

    const saving = describeSaving(usage);
    expect(saving?.label).toBe('saved');
    // Nothing to disclose: the caller asked for the baseline themselves.
    expect(saving?.note).toBeNull();
  });

  it('refuses to call a plan-ceiling comparison a saving', async () => {
    const usage = await usageFor(METERED_CEILING);

    expect(usage.savingsUsd).toBe(0.0902);
    expect(usage.baselineReason).toBe('plan_ceiling');

    const saving = describeSaving(usage);
    expect(saving?.label).toBe('vs ceiling');
    expect(saving?.label).not.toBe('saved');
    // The model the comparison used is named, because nobody asked for it.
    expect(saving?.note).toContain('gpt-5.5');
  });

  it('treats a receipt with no baseline_reason as unnamed, not as a saving', async () => {
    // An older Gateway sends savings_usd alone. Reading that as like-for-like is
    // the flattering guess and the wrong one, so the absence resolves the other
    // way.
    const usage = await usageFor({ ...METERED, savings_usd: 0.05 });

    expect(usage.savingsUsd).toBe(0.05);
    expect(usage.baselineReason).toBeNull();
    expect(describeSaving(usage)?.label).toBe('vs ceiling');
  });

  it('discards a baseline_reason it does not recognise', async () => {
    // A newer Gateway, a proxy rewriting the frame, a typo. Anything but the two
    // known values is null, which reads as unnamed.
    const usage = await usageFor({ ...METERED_NAMED, baseline_reason: 'cheapest_available' });

    expect(usage.baselineReason).toBeNull();
    expect(describeSaving(usage)?.label).toBe('vs ceiling');
  });

  it('reports no baseline at all when the receipt has none', async () => {
    const usage = await usageFor(METERED);

    expect(usage.savingsUsd).toBeNull();
    expect(usage.baselineReason).toBeNull();
    expect(usage.baselineModel).toBeNull();
    // No positive saving, so nothing is rendered -- not "saved $0.00".
    expect(describeSaving(usage)).toBeNull();
  });

  it('lets one delegated call downgrade a whole run\'s total', async () => {
    // A run is several turns and the total is rendered as one line. A run of
    // nine named calls and one `auto` is not nine tenths of a saving; the total
    // is no longer measured against models anybody asked for, so the line stops
    // claiming one.
    const named = await usageFor(METERED_NAMED);
    const ceiling = await usageFor(METERED_CEILING);

    expect(combineSavings([named, named])?.label).toBe('saved');

    const mixed = combineSavings([named, ceiling]);
    expect(mixed?.label).toBe('vs ceiling');
    expect(mixed?.usd).toBeCloseTo(0.1086, 6);
    // Two different baselines went into that total, so the note may not claim
    // either of them measured the whole thing.
    expect(mixed?.note).not.toContain('gpt-5.5');
    expect(mixed?.note).not.toContain('claude-opus-5');

    // A run that delegated every call, all against the same ceiling, may name
    // it -- the sentence is then true of the whole figure.
    const allCeiling = combineSavings([ceiling, ceiling]);
    expect(allCeiling?.label).toBe('vs ceiling');
    expect(allCeiling?.note).toContain('gpt-5.5');
  });
});

/*
 * WHAT THE CARD SAYS, FOR A TOOL OF OUR OWN.
 *
 * A local tool can name its own heading (`intentionFor`) and body
 * (`detailFor`). Without them every shell card read "Run shell" over a JSON
 * dump, while the tool promised the model its `why` would be shown. These pin
 * the hooks, the fallbacks, the refusal when a card cannot be drawn, and that
 * the handler is told what the person approved -- across a restart too.
 */
describe('a local tool’s own card', () => {
  /** One tool call, then a plain answer. */
  function scripted(name: string, args: unknown, bodies: string[] = []): typeof fetch {
    let round = 0;
    return gateway(async (_url, init) => {
      bodies.push(String((init as RequestInit).body));
      round += 1;
      return round === 1
        ? okResponse(sseBody([toolFrame(0, 'call_1', name, JSON.stringify(args)), USAGE]))
        : okResponse(sseBody([textFrame('done'), USAGE]));
    });
  }

  async function firstAsk(
    tool: LocalToolSpec,
    args: unknown,
    bodies: string[] = [],
  ): Promise<{ ask: PermissionAsk | null; finish: (approve?: boolean) => Promise<void> }> {
    const rt = createLobstackRuntime({ apiKey: 'lsk_live_test', fetchImpl: scripted(tool.name, args, bodies) });
    const s = await rt.startSession(SPEC([tool]));
    let ask: PermissionAsk | null = null;
    s.on((e) => {
      if (e.type === 'permission') ask = e.ask;
    });
    const turn = s.send('go');
    await new Promise((r) => setTimeout(r, 10));
    return {
      ask,
      finish: async (approve = true) => {
        if (ask) {
          s.decide((ask as PermissionAsk).requestId, { decision: approve ? 'approve_once' : 'deny' });
        }
        await turn;
      },
    };
  }

  it('leads with the tool’s heading and shows its body, and hands the handler what was shown', async () => {
    const seen: unknown[] = [];
    const tool: LocalToolSpec = {
      name: 'shell',
      kind: 'shell',
      description: 'runs',
      parameters: { type: 'object', properties: {} },
      readOnly: false,
      targetFor: (a) => (a as { command: string }).command,
      intentionFor: (a) => (a as { why: string }).why,
      detailFor: (a) => (a as { command: string }).command,
      handler: async (_args, shown) => {
        seen.push(shown);
        return 'ok';
      },
    };
    const args = { command: 'git push -u origin lob/th_1', why: 'Push the branch so you can open the pull request' };
    const run = await firstAsk(tool, args);
    const ask = run.ask as PermissionAsk | null;
    expect(ask?.intention).toBe('Push the branch so you can open the pull request');
    expect(ask?.detail).toBe('git push -u origin lob/th_1');
    expect(ask?.target).toBe('git push -u origin lob/th_1');
    expect(ask?.kind).toBe('shell');
    // The structured arguments are still on the ask, for the card's table.
    expect(ask?.args).toEqual(args);
    await run.finish();
    expect(seen).toEqual([{ detail: 'git push -u origin lob/th_1' }]);
  });

  it('falls back to "Run <name>" and the arguments, for a tool without hooks or with broken ones', async () => {
    const plain: LocalToolSpec = {
      name: 'save_routine',
      description: 'saves',
      parameters: { type: 'object', properties: {} },
      readOnly: false,
      handler: async () => 'ok',
    };
    const a = await firstAsk(plain, { title: 'Digest' });
    expect((a.ask as PermissionAsk | null)?.intention).toBe('Run save_routine');
    expect((a.ask as PermissionAsk | null)?.detail).toBe(JSON.stringify({ title: 'Digest' }, null, 2));
    await a.finish();

    const broken: LocalToolSpec = {
      ...plain,
      intentionFor: () => {
        throw new Error('no');
      },
      detailFor: async () => '   ',
    };
    const b = await firstAsk(broken, { title: 'Digest' });
    expect((b.ask as PermissionAsk | null)?.intention).toBe('Run save_routine');
    expect((b.ask as PermissionAsk | null)?.detail).toBe(JSON.stringify({ title: 'Digest' }, null, 2));
    await b.finish();
  });

  it('asks nobody and runs nothing when the tool cannot say what the call would do', async () => {
    let ran = false;
    const tool: LocalToolSpec = {
      name: 'edit_file',
      kind: 'write',
      description: 'edits',
      parameters: { type: 'object', properties: {} },
      readOnly: false,
      detailFor: async () => {
        throw new Error('old_text was not found in README.md.');
      },
      handler: async () => {
        ran = true;
        return 'written';
      },
    };
    const bodies: string[] = [];
    const run = await firstAsk(tool, { path: 'README.md' }, bodies);
    expect(run.ask).toBeNull();
    await run.finish();
    expect(ran).toBe(false);
    // The model is told why, so it can read the file again and retry.
    expect(bodies[1]).toContain('Error: old_text was not found in README.md.');
  });

  it('re-offers the same card after a restart, and the handler still gets what was shown', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lobstack-resume-'));
    try {
      const seen: unknown[] = [];
      const tool: LocalToolSpec = {
        name: 'edit_file',
        kind: 'write',
        description: 'edits',
        parameters: { type: 'object', properties: {} },
        readOnly: false,
        targetFor: () => 'README.md',
        intentionFor: () => 'Add the summary',
        detailFor: async () => '--- a/README.md\n+++ b/README.md\n@@ -1 +1,2 @@\n a\n+b\n',
        handler: async (_args, shown) => {
          seen.push(shown);
          return 'written';
        },
      };
      const before = createLobstackRuntime({
        apiKey: 'lsk_live_test',
        persistDir: dir,
        fetchImpl: scripted('edit_file', { path: 'README.md' }),
      });
      const s1 = await before.startSession(SPEC([tool]));
      let first: PermissionAsk | null = null;
      s1.on((e) => {
        if (e.type === 'permission') first = e.ask;
      });
      void s1.send('go');
      await new Promise((r) => setTimeout(r, 10));
      expect(first).not.toBeNull();
      // The process dies here, with the card on screen and nobody's answer.

      const after = createLobstackRuntime({
        apiKey: 'lsk_live_test',
        persistDir: dir,
        fetchImpl: gateway(async () => okResponse(sseBody([textFrame('done'), USAGE]))),
      });
      const s2 = await after.resumeSession(s1.sessionId, SPEC([tool]));
      const again = await new Promise<PermissionAsk>((resolve) => {
        s2.on((e) => {
          if (e.type === 'permission') resolve(e.ask);
          if (e.type === 'idle') resolve(null as unknown as PermissionAsk);
        });
      });
      const f = first as unknown as PermissionAsk;
      expect(again.requestId).toBe(f.requestId);
      expect(again.intention).toBe('Add the summary');
      expect(again.detail).toBe(f.detail);
      s2.decide(again.requestId, { decision: 'approve_once' });
      await new Promise((r) => setTimeout(r, 20));
      expect(seen).toEqual([{ detail: f.detail }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the thinking dial on the Gateway', () => {
  it('sends the dial’s model for the turn, no reasoning setting, and shows streamed reasoning', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async (u, init) => {
        if (String(u).includes('/chat/completions')) bodies.push(JSON.parse(String((init as RequestInit).body)));
        return String(u).includes('/models')
          ? modelsResponse()
          : okResponse(sseBody([{ choices: [{ delta: { reasoning: 'Thinking it over.' } }] }, textFrame('Done'), USAGE]));
      },
    });
    const s = await rt.startSession(SPEC());
    const events = collect(s);
    await s.send('hi', [], { model: 'claude-opus-5', reasoning: true });
    expect(bodies[0]!.model).toBe('claude-opus-5');
    expect(bodies[0]!.reasoning_effort).toBeUndefined();
    expect(bodies[0]!.thinking).toBeUndefined();
    expect(events.find((e) => e.type === 'thinking_delta')).toEqual({ type: 'thinking_delta', text: 'Thinking it over.' });
    await s.send('again');
    expect(bodies[1]!.model).toBe(SPEC().model);
  });
});

describe('a Gateway refusal for an account out of money (0.11.9)', () => {
  const refusal = (headers: Record<string, string>, error: Record<string, unknown>) =>
    new Response(JSON.stringify({ error }), {
      status: 402,
      headers: { 'content-type': 'application/json', 'x-lobstack-request-id': 'req_9', ...headers },
    });

  it('is reworded to say what ran out and when it resets, with the request id kept', async () => {
    const said = await gatewayError(
      refusal(
        { 'x-lobstack-quota-meter': 'spend', 'x-lobstack-quota-resets': '2026-11-01T00:00:00.000Z' },
        { message: 'monthly allowance exhausted ($10.50 of $10.50 of model spend).', code: 402 },
      ),
    );
    expect(said).toBe(`${outOfCreditMessage('2026-11-01T00:00:00.000Z')} (request req_9)`);
    expect(isOutOfCredit(said)).toBe(true);
  });

  it('gives a Free account whose credit is used its own sentence, not the Top up one (pricing v2)', async () => {
    const said = await gatewayError(
      refusal(
        { 'x-lobstack-quota-meter': 'spend' },
        {
          message:
            'Your free credit is used. Keep going free with your own provider key or GitHub Copilot in the Lobstack app, or pick a plan: https://www.lobstack.ai/pricing',
          type: 'quota',
          code: 402,
          error_code: 'FREE_CREDIT_USED',
          request_id: 'req_9',
        },
      ),
    );
    expect(said).toBe(`${FREE_CREDIT_USED} (request req_9)`);
    expect(isFreeCreditUsed(said)).toBe(true);
    expect(isOutOfCredit(said)).toBe(false);
  });

  it('leaves every other 402 in the Gateway’s own words', async () => {
    const said = await gatewayError(
      refusal(
        { 'x-lobstack-quota-meter': 'spend' },
        { message: 'client "acme" has reached its monthly budget.', code: 402, error_code: 'CLIENT_BUDGET_EXHAUSTED' },
      ),
    );
    expect(said).toBe('client "acme" has reached its monthly budget. (request req_9)');
    expect(isOutOfCredit(said)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Why this model, and the agent's routing limits (modelRouting.ts)    */
/* ------------------------------------------------------------------ */

describe('routing on the Gateway', () => {
  const ROUTING_HEADERS = {
    'x-lobstack-request-id': 'req_hdr',
    'x-lobstack-model': 'claude-haiku-4-5',
    'x-lobstack-tier': 'small',
    'x-lobstack-complexity': '31',
    'x-lobstack-routed': 'true',
  };
  const ROUTE: CallRoute = {
    maxCallUsd: null,
    overLimit: 'downgrade',
    companies: null,
    models: null,
    fallback: [],
    prices: { 'claude-sonnet-5': { in: 2, out: 10 }, 'gpt-6-luna': { in: 0.1, out: 0.5 }, 'gpt-6-astra': { in: 10, out: 50 } },
    exact: false,
  };

  async function turn(
    respond: (body: Record<string, unknown>) => Response,
    opts: Parameters<Awaited<ReturnType<ReturnType<typeof createLobstackRuntime>['startSession']>>['send']>[2] = {},
  ): Promise<{ events: RuntimeEvent[]; bodies: Record<string, unknown>[] }> {
    const bodies: Record<string, unknown>[] = [];
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        bodies.push(body);
        return respond(body);
      }),
    });
    const s = await rt.startSession(SPEC());
    const events = collect(s);
    await s.send('hi', [], opts);
    return { events, bodies };
  }
  const usageOf = (events: RuntimeEvent[]): UsageDelta => {
    const u = events.find((e) => e.type === 'usage');
    if (u?.type !== 'usage') throw new Error('no usage');
    return u.usage;
  };

  it('reports the model that answered and how the Gateway chose it', async () => {
    const { events } = await turn(() =>
      okResponse(
        sseBody([
          textFrame('ok'),
          { ...USAGE, model: 'claude-haiku-4-5', x_lobstack: { ...METERED, request_id: 'req_frame', served_model: 'claude-haiku-4-5', requested_model: 'auto', routed: true } },
        ]),
        ROUTING_HEADERS,
      ),
    );
    expect(usageOf(events).route).toMatchObject({
      engine: 'lobstack',
      model: 'claude-haiku-4-5',
      routed: true,
      tier: 'small',
      complexity: 31,
      tools: 0,
      // The receipt's id wins: it is the one the trace is filed under.
      requestId: 'req_frame',
    });
  });

  it('reads the Gateway’s own failover off the receipt', async () => {
    const { events } = await turn(() =>
      okResponse(sseBody([textFrame('ok'), { ...USAGE, x_lobstack: { ...METERED, fallback: 'claude-sonnet-5: out of credit', served_model: 'gpt-6-sol' } }])),
    );
    expect(usageOf(events).route).toMatchObject({ model: 'gpt-6-sol', gatewayFallback: 'claude-sonnet-5: out of credit' });
  });

  it('tries the next model in the fallback order when one fails before answering', async () => {
    const { events, bodies } = await turn(
      (body) =>
        body.model === 'claude-sonnet-5'
          ? new Response(JSON.stringify({ error: { message: 'Unknown model "claude-sonnet-5"' } }), { status: 404 })
          : okResponse(sseBody([textFrame('ok'), { ...USAGE, model: 'gpt-6-luna', x_lobstack: { ...METERED, served_model: 'gpt-6-luna' } }])),
      { model: 'claude-sonnet-5', route: { ...ROUTE, fallback: ['gpt-6-luna'] } },
    );
    expect(bodies.map((b) => b.model)).toEqual(['claude-sonnet-5', 'gpt-6-luna']);
    expect(events.find((e) => e.type === 'message')).toEqual({ type: 'message', text: 'ok' });
    expect(usageOf(events).route).toMatchObject({ model: 'gpt-6-luna', fellBackFrom: 'claude-sonnet-5' });
  });

  it('never falls back on an account problem', async () => {
    const { events, bodies } = await turn(
      () => new Response(JSON.stringify({ error: { message: 'monthly allowance exhausted' } }), { status: 402 }),
      { model: 'claude-sonnet-5', route: { ...ROUTE, fallback: ['gpt-6-luna'] } },
    );
    expect(bodies).toHaveLength(1);
    expect(events.some((e) => e.type === 'error')).toBe(true);
  });

  it('shortens the reply to keep a call under the price limit', async () => {
    const { bodies } = await turn(
      () => okResponse(sseBody([textFrame('ok'), USAGE])),
      { model: 'claude-sonnet-5', route: { ...ROUTE, maxCallUsd: 0.05 } },
    );
    expect(bodies[0]!.model).toBe('claude-sonnet-5');
    expect(bodies[0]!.max_tokens).toBeLessThan(8192);
    expect(bodies[0]!.max_tokens).toBeGreaterThan(1024);
  });

  it('names a cheaper model over the limit, and says so on the route', async () => {
    const { bodies, events } = await turn(
      () => okResponse(sseBody([textFrame('ok'), { ...USAGE, model: 'claude-sonnet-5' }])),
      { model: 'gpt-6-astra', route: { ...ROUTE, maxCallUsd: 0.02 } },
    );
    expect(bodies[0]!.model).toBe('claude-sonnet-5');
    expect(usageOf(events).route).toMatchObject({ downgradedFrom: 'gpt-6-astra', limitUsd: 0.02 });
  });

  it('refuses a call over the limit on "refuse", without sending it', async () => {
    const { bodies, events } = await turn(
      () => okResponse(sseBody([textFrame('ok'), USAGE])),
      { model: 'gpt-6-astra', route: { ...ROUTE, maxCallUsd: 0.02, overLimit: 'refuse' } },
    );
    expect(bodies).toHaveLength(0);
    const err = events.find((e) => e.type === 'error');
    expect(err?.type === 'error' && err.message).toMatch(/limit per call\. It was not sent\./);
  });

  it('flags a model served off the allowed list, which the Gateway cannot be told', async () => {
    const { events } = await turn(
      () => okResponse(sseBody([textFrame('ok'), { ...USAGE, model: 'gpt-6-luna', x_lobstack: { ...METERED, served_model: 'gpt-6-luna' } }])),
      { model: 'auto', route: { ...ROUTE, companies: ['anthropic'] } },
    );
    expect(usageOf(events).route?.outsideAllowed).toBe(true);
  });
});

/**
 * Conversations that outgrow the model (compact.ts). Before this, one result
 * bigger than the window failed the turn, and since it was saved, every turn
 * after it in that conversation failed the same way.
 */
describe('a conversation that outgrows the model, on the Gateway', () => {
  const REFUSAL = (tokens: number): Response =>
    new Response(
      JSON.stringify({ error: { message: `This model's maximum context length is ${tokens} tokens. However, your messages resulted in ${tokens * 3} tokens.`, code: 'context_length_exceeded' } }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    );
  const EXPORT: LocalToolSpec = {
    name: 'pull_export',
    description: 'read the export',
    parameters: { type: 'object', properties: {} },
    readOnly: true,
    handler: async () => `HEADER\n${'x'.repeat(3_000_000)}\nLAST LINE`,
  };

  it('a result bigger than the model can read is cut, start and end kept, and the turn answers', async () => {
    const bodies: string[] = [];
    let round = 0;
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: gateway(async (_url, init) => {
        bodies.push(String(init?.body));
        round += 1;
        return round === 1
          ? okResponse(sseBody([toolFrame(0, 'call_1', 'pull_export', '{}'), USAGE]))
          : okResponse(sseBody([textFrame('done'), USAGE]));
      }),
    });
    const s = await rt.startSession(SPEC([EXPORT]));
    const events = collect(s);
    await s.send('Pull the export.');
    expect(bodies).toHaveLength(2);
    expect(bodies[1]!.length).toBeLessThan(100_000);
    const result = (JSON.parse(bodies[1]!) as { messages: Array<{ role: string; content: string }> }).messages.find((m) => m.role === 'tool')!;
    // Cut inside the data wrapper (wire.ts), which keeps both of its ends: the start and the end of the export survive.
    expect(result.content.slice(0, 300)).toContain('HEADER');
    expect(result.content.slice(-300)).toContain('LAST LINE');
    expect(result.content.slice(-30)).toMatch(/<\/\w+>\s*$/);
    expect(result.content).toMatch(/characters cut here/);
    expect(events.some((e) => e.type === 'error')).toBe(false);
  });

  it('a refusal for length is fitted and asked again once, never shown, and never sent to a fallback model', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lobstack-fit-'));
    try {
      const models: string[] = [];
      const sizes: number[] = [];
      const WINDOW_BYTES = 120_000; // about 30k tokens
      const rt = createLobstackRuntime({
        apiKey: 'lsk_live_test',
        persistDir: dir,
        fetchImpl: gateway(async (_url, init) => {
          const body = String(init?.body);
          models.push((JSON.parse(body) as { model: string }).model);
          sizes.push(body.length);
          return body.length > WINDOW_BYTES ? REFUSAL(30_000) : okResponse(sseBody([textFrame('ok'), USAGE]));
        }),
      });
      const s = await rt.startSession(SPEC());
      const events = collect(s);
      // Twelve long messages from the person: about 240 KB of transcript, twice the window.
      for (let i = 1; i <= 12; i += 1) await s.send(`Note ${i}: ${'y'.repeat(20_000)}`);
      expect(events.filter((e) => e.type === 'error')).toEqual([]);
      expect(sizes.filter((n) => n > WINDOW_BYTES), 'refused once, then learned the window').toHaveLength(1);
      expect(new Set(models)).toEqual(new Set(['claude-sonnet-5']));
      // The last request fits, starts with the system prompt, and says what was removed.
      expect(sizes.at(-1)!).toBeLessThan(WINDOW_BYTES);
      const last = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8')) as { messages: Array<{ role: string; content: string }> };
      expect(last.messages[0]!).toEqual({ role: 'system', content: 'You are a bot.' });
      expect(last.messages.some((m) => m.content?.includes('Note 12:'))).toBe(true);
      expect(last.messages.some((m) => m.content?.includes('shortened to fit') || m.content?.includes('Earlier parts of this conversation were removed'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the Gateway base URL is trimmed in linear time (CodeQL: polynomial regex)', () => {
  it('takes no time on 50,000 slashes', () => {
    const t = performance.now();
    createLobstackRuntime({ apiKey: 'k', baseUrl: `https://www.lobstack.ai${'/'.repeat(50_000)}` });
    expect(() => createLobstackRuntime({ apiKey: 'k', baseUrl: `https://www.lobstack.ai/${'/'.repeat(50_000)}x` })).not.toThrow();
    expect(performance.now() - t).toBeLessThan(100);
  });
});
