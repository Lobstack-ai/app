import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, Bot, ModelDescriptor, PlanId, PlanProgress, RuntimeEvent, RuntimeEventHandler, StartSessionSpec, WayStop } from '@harness/core';
import type { AcpAgentLaunch, LoginFrom, PlanProgram, ProgramFacts } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from '../bus.js';
import { ConnectorManager } from '../connectors/manager.js';
import { Orchestrator } from '../orchestrator.js';
import { modelsHandlers } from '../rpcModels.js';
import type { RpcDeps } from '../rpc.js';
import { RuntimeHost } from '../runtimeHost.js';
import { memoryVault, type SecretVault } from '../vault.js';
import { EnginePool, parseVia, VIA_PREFIX, viaModel, type PoolEngine } from './engines.js';
import { ModelsCatalog } from './catalog.js';
import { PlanKeys } from './keys.js';
import { ModelsList } from './list.js';
import { ModelsService } from './service.js';
import { cleanOrder, cleanState, StateFile } from './state.js';

/*
 * The whole path with nothing real behind it: the person's plans, the pool of
 * engines, and agents run by the daemon's own orchestrator. Each fake engine
 * answers with its name, or stops the way a company's does.
 */

const dirs: string[] = [];
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

type Behave = { stop?: WayStop; tool?: boolean };

/** An engine that says who answered, or fails the way it is told to. */
function fakeEngine(name: string, engine: AgentRuntime['engine'], offers: string[], seen: Array<{ engine: string; spec: StartSessionSpec; prompt: string; model: string | undefined }>, behave: () => Behave): AgentRuntime {
  let n = 0;
  const session = (spec: StartSessionSpec, id: string) => {
    const handlers = new Set<RuntimeEventHandler>();
    const emit = (e: RuntimeEvent): void => handlers.forEach((h) => h(e));
    return {
      sessionId: id,
      async send(prompt: string, _i?: unknown, opts?: { model?: string }) {
        seen.push({ engine: name, spec, prompt, model: opts?.model });
        const b = behave();
        if (b.tool) {
          emit({ type: 'tool_start', toolCallId: 't1', server: 'x', tool: 'send', args: {} });
          emit({ type: 'tool_end', toolCallId: 't1', ok: true, result: 'sent' });
        }
        if (b.stop) {
          emit({ type: 'text_delta', text: 'You have hit your limit.' });
          return emit({ type: 'error', message: 'You have hit your limit.', stop: b.stop });
        }
        emit({ type: 'usage', usage: { model: opts?.model ?? spec.model, tokensIn: 1, tokensOut: 1, tokensCached: 0, costUsd: 0, costBasis: 'unpriced', latencyMs: 1 } });
        emit({ type: 'message', text: `${name} answered.` });
        emit({ type: 'idle' });
      },
      decide() {},
      async interrupt() {},
      async close() {},
      on(h: RuntimeEventHandler) {
        handlers.add(h);
        return () => handlers.delete(h);
      },
    };
  };
  const list = offers.map((id): ModelDescriptor => ({ id, name: id, tier: 'balanced', inputUsdPerMTok: 0, outputUsdPerMTok: 0, cachedInputUsdPerMTok: 0 }));
  return {
    engine,
    capabilities: { images: false, imageMediaTypes: [], effort: true },
    start: async () => undefined,
    stop: async () => undefined,
    auth: async () => ({ authenticated: true, method: 'byok', detail: '' }),
    models: async () => list,
    offered: async () => list,
    startSession: async (spec) => session(spec, `${name}-${++n}`),
    resumeSession: async (id, spec) => session(spec, id),
  };
}

const LOGGED_IN: ProgramFacts = { loggedIn: true, account: 'dana@northwind.example', planName: 'Max 5×', used: { share: 0.38, resetsAt: null }, out: false, models: [{ value: 'opus', name: 'Opus 5.5', description: null }, { value: 'sonnet', name: 'Sonnet 5.5', description: null }] };

interface Kit {
  store: Store;
  service: ModelsService;
  orchestrator: Orchestrator;
  host: RuntimeHost;
  bot: Bot;
  vault: SecretVault;
  seen: Array<{ engine: string; spec: StartSessionSpec; prompt: string; model: string | undefined }>;
  behave: Record<string, Behave>;
  steps: PlanProgress[];
  programs: { facts: ProgramFacts; loggedOut: number; logins: number; from: LoginFrom | undefined; brought: string | null };
  net: { spentMonth: number; keyOk: boolean; openList: boolean; answer?: (url: string, init?: RequestInit) => Response | null };
  flags: { hereOnly: boolean; gateway: boolean; now: number; installed: boolean; share: number };
  dir: string;
  local: string[];
  coming: { at: { name: string; percent: number } | null };
  say: (prompt: string) => Promise<{ text: string; run: ReturnType<Store['runs']['require']> }>;
  deps: (kind?: 'owner' | 'person') => RpcDeps;
}

async function kit(opts: { base?: 'lobstack' | 'mock' } = {}): Promise<Kit> {
  const dir = mkdtempSync(join(tmpdir(), 'plans-'));
  dirs.push(dir);
  const store = openStore({ file: ':memory:', workspaceName: 'Acme' });
  const vault = memoryVault();
  const seen: Kit['seen'] = [];
  const behave: Kit['behave'] = {};
  const steps: PlanProgress[] = [];
  const programs: Kit['programs'] = { facts: { ...LOGGED_IN }, loggedOut: 0, logins: 0, from: undefined, brought: null };
  const net: Kit['net'] = { spentMonth: 1.25, keyOk: true, openList: false };
  const flags = { hereOnly: false, gateway: true, now: Date.parse('2026-12-26T12:00:00Z'), installed: true, share: 0 };
  const local: string[] = [];
  const coming: Kit['coming'] = { at: null };
  const engine = (name: string, kind: AgentRuntime['engine'], offers: string[]) => fakeEngine(name, kind, offers, seen, () => behave[name] ?? {});
  const base = engine('base', opts.base ?? 'lobstack', ['claude-sonnet-5', 'claude-sonnet-5-5', 'gpt-6.2-sol']);
  const outside = engine('claude', 'acp', []);
  const pooled: Partial<Record<PoolEngine, AgentRuntime>> = {
    gateway: engine('gateway', 'lobstack', ['claude-sonnet-5', 'claude-sonnet-5-5', 'gpt-6.2-sol']),
    copilot: engine('copilot', 'copilot', ['claude-sonnet-5.5']),
    openai: engine('openai', 'byok', ['gpt-6.2-sol']),
    anthropic: { ...engine('anthropic', 'byok', ['claude-sonnet-5-5']), auth: async () => ({ authenticated: net.keyOk, method: 'byok', detail: net.keyOk ? '' : 'The vendor rejected that key: no' }) },
    openrouter: engine('openrouter', 'byok', []),
    'at-groq': { ...engine('groq', 'byok', ['openai/gpt-oss-120b']), auth: async () => ({ authenticated: net.keyOk, method: 'byok', detail: net.keyOk ? '' : 'The vendor rejected that key: no' }) },
    local: engine('local', 'local', []),
  };
  const pool = new EnginePool({ make: async (e) => pooled[e] ?? (net.answer && e.startsWith('at-') ? (pooled[e] = engine(e, 'byok', [])) : undefined) ?? Promise.reject(new Error(`no ${e}`)), hereOnly: () => flags.hereOnly });
  const list = new ModelsList({ file: null, now: () => flags.now, online: () => false });
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const own = net.answer?.(url, init);
    if (own) return own;
    if (url === 'https://api.groq.com/openai/v1/models') return new Response('{}', { status: net.openList ? 200 : 401 });
    if (url.endsWith('/api/v1/key')) return net.keyOk ? Response.json({ data: { usage_monthly: net.spentMonth } }) : new Response('', { status: 401 });
    if (url.endsWith('/api/v1/models')) return Response.json({ data: [
      { id: 'anthropic/claude-haiku-5.5', name: 'Anthropic: Claude Haiku 5.5', supported_parameters: ['tools'], pricing: { prompt: '0.0000001', completion: '0.0000005' }, context_length: 1_000_000 },
      { id: 'qwen/qwen4-tiny:free', name: 'Qwen: Qwen4 Tiny (free)', supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' }, context_length: 32_000 },
      { id: 'some/painter', name: 'Painter', supported_parameters: [], pricing: {} },
    ] });
    if (url.endsWith('/endpoints/zdr')) return Response.json({ data: [{ model_id: 'anthropic/claude-haiku-5.5' }] });
    throw new Error(`unexpected ${url}`);
  }) as unknown as typeof fetch;
  const program: PlanProgram = {
    facts: async () => programs.facts,
    login: async (onStep, _signal, from) => {
      programs.logins += 1;
      programs.from = from;
      onStep({ url: null, code: null });
      if (from?.away) {
        onStep({ url: 'https://claude.ai/oauth/authorize?a=1', code: null, paste: true });
        programs.brought = await from.code();
      }
      programs.facts = { ...LOGGED_IN };
    },
    logout: async () => void (programs.loggedOut += 1),
  };
  const launch = async (runtime: string): Promise<AcpAgentLaunch | null> => (runtime === 'acp:claude-code' ? { id: 'claude-code', name: 'Claude Code (your login)', command: 'x', args: [], installed: flags.installed, install: { sizeMb: 440, what: 'it', run: async () => undefined, share: async () => flags.share } } : null);
  const service = new ModelsService({
    state: new StateFile(join(dir, 'plans.json')),
    list,
    catalog: new ModelsCatalog(null),
    keys: new PlanKeys(vault, join(dir, 'provider.json')),
    pool,
    base: () => base,
    hereOnly: () => flags.hereOnly,
    gatewayOn: async () => flags.gateway,
    program: (p: PlanId) => (p === 'claude' ? program : null),
    launch,
    lookMs: 2,
    install: async () => {
      for (const at of [0.25, 0.25, 0.7, 1]) {
        flags.share = at;
        await tick(20);
      }
      flags.installed = true;
    },
    local: { chosen: () => ({ alias: local[0] ?? null, backend: null }), backends: async () => ['vulkan', 'cpu'], runOn: async () => undefined, ollama: async () => [], coming: async () => coming.at },
    emit: { changed: () => undefined, step: (p) => void steps.push(p) },
    fetchImpl,
    now: () => flags.now,
  });
  const host = new RuntimeHost(base, [{ prefix: 'acp:', runtime: outside }, { prefix: VIA_PREFIX, runtime: pool, here: true }], () => flags.hereOnly);
  host.plans = service;
  const orchestrator = new Orchestrator(store, host, new EventBus(), new ConnectorManager(store, vault), { workDir: dir, attachmentDir: dir });
  const bot = store.bots.create({ name: 'Mira', role: '', systemPrompt: '', approvalPolicy: 'auto' });
  const dm = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: dm.id, botId: bot.id });
  closers.push(async () => {
    service.stop();
    await orchestrator.shutdown();
    await host.stop();
  });
  return {
    store, service, orchestrator, host, bot, vault, seen, behave, steps, programs, net, flags, dir, local, coming,
    say: async (prompt) => {
      const user = store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'you', bodyMd: prompt });
      const r = await orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt, trigger: { messageId: user.id, depth: 0 } });
      await orchestrator.waitFor(r.runId);
      const run = store.runs.require(r.runId);
      return { text: store.messages.get(run.messageId)!.bodyMd, run };
    },
    deps: (kind = 'owner') => ({ store, runtime: host, bus: new EventBus(), caller: { name: 'x', role: 'admin', kind } }) as unknown as RpcDeps,
  };
}

const tick = (ms = 10): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function connectClaude(k: Kit): Promise<void> {
  k.service.connectPlan('claude');
  for (let i = 0; i < 100 && k.steps.at(-1)?.state !== 'ready'; i++) await tick();
  await k.service.finish(k.store, { plan: 'claude', agents: [k.bot.id] });
}
const SONNET = 'pick:anthropic/claude-sonnet-5-5';

describe('somebody with no plan and no account', () => {
  const start = async (): Promise<Kit> => {
    const k = await kit();
    k.flags.gateway = false;
    /* What setup sets: this computer first. */
    k.service.order(['local', 'plans', 'gateway']);
    return k;
  };

  it('names the model on this computer once it is what answers', async () => {
    const k = await start();
    expect((await k.service.view(k.store)).default).toMatch(/claude/);
    k.local.push('Nemotron 3 Nano');
    expect((await k.service.view(k.store)).default).toBe('local:Nemotron 3 Nano');
    k.service.set(k.store, SONNET);
    expect((await k.service.view(k.store)).default).toBe(SONNET);
  });

  it('says a model is still coming, instead of that nothing is connected', async () => {
    const k = await start();
    k.coming.at = { name: 'Nemotron 3 Nano', percent: 49 };
    const { run } = await k.say('Hello');
    expect(run.error).toContain('Nemotron 3 Nano is still coming to this computer, 49% so far');
    expect(k.seen).toHaveLength(0);
  });
});

describe('an install that never opened Models and Plans', () => {
  it('runs exactly as before, and nothing is written down', async () => {
    const k = await kit();
    const r = await k.say('hello');
    expect(r.text).toBe('base answered.');
    expect(k.seen[0]!.spec.model).toBe('claude-sonnet-5');
    expect(k.seen[0]!.spec).not.toHaveProperty('agentModel');
    expect(r.run.route?.paid).toBeUndefined();
    expect(existsSync(join(k.dir, 'plans.json'))).toBe(false);
  });

  it('shows what it has in today’s words without changing it', async () => {
    const k = await kit();
    k.store.bots.update(k.bot.id, { modelPolicy: { primary: 'gpt-5.6-luna', light: 'gpt-5.6-luna' } });
    const coder = k.store.bots.create({ name: 'Coder', role: '', systemPrompt: '', runtime: 'acp:claude-code' } as never);
    k.store.bots.update(coder.id, { runtime: 'acp:claude-code' });
    const v = await k.service.view(k.store);
    expect(v.agents).toEqual({ [k.bot.id]: 'pick:openai/gpt-5.6-luna', [coder.id]: 'pick:anthropic/default' });
    for (const id of [v.default, ...Object.values(v.agents)]) expect(v.models.map((m) => m.id)).toContain(id);
    expect(k.store.bots.get(k.bot.id)!.modelPolicy.primary).toBe('gpt-5.6-luna');
    expect(v.order).toEqual(['plans', 'local', 'gateway']);
  });
});

describe('connecting a plan', () => {
  it('asks the program first, and keeps nothing until it is allowed', async () => {
    const k = await kit();
    k.service.connectPlan('claude');
    for (let i = 0; i < 50 && k.steps.at(-1)?.state !== 'ready'; i++) await tick();
    expect(k.steps.at(-1)).toMatchObject({ state: 'ready', account: 'dana@northwind.example', planName: 'Max 5×' });
    expect(k.programs.logins).toBe(0);
    expect((await k.service.view(k.store)).plans.find((p) => p.id === 'claude')!.on).toBe(false);
    await k.service.finish(k.store, { plan: 'claude', agents: [k.bot.id] });
    const v = await k.service.view(k.store);
    expect(v.plans.find((p) => p.id === 'claude')).toMatchObject({ on: true, by: 'login', plan: 'Max 5×', account: 'dana@northwind.example', used: { share: 0.38 } });
    /* The everyday model among those the plan really lists, not a newer one it doesn't. */
    expect(v.agents[k.bot.id]).toBe(SONNET);
    expect(v.models.find((m) => m.id === SONNET)?.pays).toEqual({ way: 'plans', plan: 'claude', label: 'Your Claude plan' });
  });

  it('installs, then logs in, and a login that isn’t allowed is undone', async () => {
    const k = await kit();
    k.flags.installed = false;
    k.programs.facts = { ...LOGGED_IN, loggedIn: false };
    k.service.connectPlan('claude');
    for (let i = 0; i < 50 && k.steps.at(-1)?.state !== 'ready'; i++) await tick();
    expect(k.steps.map((s) => s.state).filter((s, i, all) => s !== all[i - 1])).toEqual(['installing', 'checking', 'waiting', 'checking', 'ready']);
    /* How much is here, said once for each change, and never all of it before it is. */
    expect(k.steps.filter((s) => s.state === 'installing').map((s) => s.progress)).toEqual([null, 0.25, 0.7, 0.99]);
    expect(k.steps.filter((s) => s.state !== 'installing').every((s) => s.progress === null)).toBe(true);
    await k.service.cancel('claude');
    expect(k.steps.at(-1)!.state).toBe('cancelled');
    expect(k.programs.loggedOut).toBe(1);
    await expect(k.service.finish(k.store, { plan: 'claude', agents: [] })).rejects.toThrow(/isn’t connected/);
  });

  it('OpenRouter’s page is never lost to the answer that comes after it', async () => {
    const k = await kit();
    /* What the window gets: the answer to `plan.start`, and the news. They cross on the way. */
    const answer = k.service.connectPlan('openrouter');
    for (let i = 0; i < 100 && !k.steps.at(-1)?.url; i++) await tick();
    const news = k.steps.at(-1)!;
    expect(news).toMatchObject({ state: 'waiting', url: expect.stringMatching(/^https:\/\/openrouter\.ai\/auth\?/) });
    expect(answer).toMatchObject({ state: 'checking', url: null });
    expect(news.n).toBeGreaterThan(answer.n);
    /* A second try's news is later than anything the first one said. */
    const last = Math.max(...k.steps.map((s) => s.n));
    expect(k.service.connectPlan('openrouter').n).toBeGreaterThan(last);
    await k.service.cancel('openrouter');
  });

  it('from another computer, Claude’s page ends with a code that is brought back', async () => {
    const k = await kit();
    k.programs.facts = { ...LOGGED_IN, loggedIn: false };
    expect(() => k.service.code('claude', 'abc#def')).toThrow('That log in has ended');
    k.service.connectPlan('claude', true);
    for (let i = 0; i < 100 && !k.steps.at(-1)?.paste; i++) await tick();
    expect(k.steps.at(-1)).toMatchObject({ state: 'waiting', url: 'https://claude.ai/oauth/authorize?a=1', paste: true });
    for (const bad of ['', '  ', 'a\nb', 'x'.repeat(2001), null]) expect(() => k.service.code('claude', bad)).toThrow('doesn’t look like the code');
    expect(() => k.service.code('openai', 'abc#def')).toThrow('That log in has ended');
    k.service.code('claude', ' abc#def ');
    /* Taken once, and the place for it goes away. */
    expect(k.steps.at(-1)).toMatchObject({ state: 'checking' });
    expect(k.steps.at(-1)!.paste).toBeUndefined();
    expect(() => k.service.code('claude', 'abc#def')).toThrow('That log in has ended');
    for (let i = 0; i < 100 && k.steps.at(-1)?.state !== 'ready'; i++) await tick();
    expect(k.steps.at(-1)!.state).toBe('ready');
    expect(k.programs.brought).toBe('abc#def');
    expect(JSON.stringify(k.steps)).not.toContain('abc#def');
  });

  it('on the computer itself nothing asks for a code', async () => {
    const k = await kit();
    k.programs.facts = { ...LOGGED_IN, loggedIn: false };
    k.service.connectPlan('claude');
    for (let i = 0; i < 100 && k.steps.at(-1)?.state !== 'ready'; i++) await tick();
    expect(k.programs.from).toMatchObject({ away: false });
    expect(k.steps.some((s) => s.paste)).toBe(false);
  });

  it('from another computer, OpenRouter’s page is given no address, and its code is brought back', async () => {
    const k = await kit();
    const sent: string[] = [];
    k.net.answer = (url, init) => (url.endsWith('/auth/keys') ? (sent.push(String(init?.body)), Response.json({ key: 'sk-or-v1-made' })) : null);
    k.service.connectPlan('openrouter', true);
    for (let i = 0; i < 100 && !k.steps.at(-1)?.paste; i++) await tick();
    const at = new URL(k.steps.at(-1)!.url!);
    expect(at.origin + at.pathname).toBe('https://openrouter.ai/auth');
    expect(at.searchParams.has('callback_url')).toBe(false);
    expect(at.searchParams.get('code_challenge')).toBeTruthy();
    k.service.code('openrouter', 'the-code');
    for (let i = 0; i < 100 && k.steps.at(-1)?.state !== 'ready'; i++) await tick();
    expect(k.steps.at(-1)!.state).toBe('ready');
    expect(JSON.parse(sent[0]!)).toMatchObject({ code: 'the-code', code_verifier: expect.any(String) });
    await k.service.cancel('openrouter');
  });

  it('a no on OpenRouter’s page, which brings no state back, ends the log in; a code without it doesn’t', async () => {
    const k = await kit();
    k.service.connectPlan('openrouter');
    for (let i = 0; i < 100 && !k.steps.at(-1)?.url; i++) await tick();
    const back = new URL(k.steps.at(-1)!.url!).searchParams.get('callback_url')!;
    expect((await fetch(`${back}?code=somebody`)).status).toBe(400);
    expect((await fetch(`${back}?error=access_denied&state=wrong`)).status).toBe(400);
    expect(k.steps.at(-1)!.state).toBe('waiting');
    expect((await fetch(back)).status).toBe(200);
    for (let i = 0; i < 100 && k.steps.at(-1)?.state !== 'error'; i++) await tick();
    expect(k.steps.at(-1)).toMatchObject({ state: 'error', message: expect.stringContaining('OpenRouter wasn’t allowed') });
  });

  it('Gemini asks for a key, and says why', async () => {
    const k = await kit();
    for (const plan of ['googlegemini']) {
      expect(k.service.connectPlan(plan)).toMatchObject({ state: 'waiting', needsKey: true, url: expect.stringMatching(/^https:/), message: expect.stringContaining('key') });
    }
  });

  it('a wrong key is refused and the one before it stays', async () => {
    const k = await kit();
    await k.service.key('claude', 'sk-ant-good-key-1');
    k.net.keyOk = false;
    await expect(k.service.key('claude', 'sk-ant-bad-key-2')).rejects.toThrow(/didn’t accept/);
    expect(await new PlanKeys(k.vault, join(k.dir, 'provider.json')).read('claude')).toMatchObject({ key: 'sk-ant-good-key-1' });
    await expect(k.service.key('openrouter', 'sk-or-v1-bad')).rejects.toThrow(/doesn’t know that key/);
  });

  it('logging out of a program the person logged in to themselves leaves it logged in', async () => {
    const k = await kit();
    await connectClaude(k);
    await k.service.logout('claude');
    expect(k.programs.loggedOut).toBe(0);
    /* And it isn't picked up again by itself. */
    await k.service.view(k.store);
    await tick(30);
    expect((await k.service.view(k.store)).plans.find((p) => p.id === 'claude')!.on).toBe(false);
  });
});

describe('a run', () => {
  it('goes to the plan, runs the exact model, and the receipt says what paid', async () => {
    const k = await kit();
    await connectClaude(k);
    const r = await k.say('hello');
    expect(r.text).toBe('claude answered.');
    expect(k.seen[0]!.spec).toMatchObject({ model: 'acp:claude-code', agentModel: 'claude-sonnet-5-5' });
    expect(r.run.route?.paid).toEqual({ way: 'plans', plan: 'claude', label: 'Your Claude plan', model: 'claude-sonnet-5-5' });
  });

  it('takes the next way on the same turn when the plan has run out, and skips it until it is back', async () => {
    const k = await kit();
    await connectClaude(k);
    const until = new Date(k.flags.now + 60 * 60_000).toISOString();
    k.behave.claude = { stop: { why: 'ran_out', until } };
    const r = await k.say('hello');
    expect(r.run.status).toBe('done');
    expect(r.text).toBe('gateway answered.');
    expect(r.run.route?.paid).toMatchObject({ way: 'gateway', plan: null });
    expect(k.seen.map((s) => s.engine)).toEqual(['claude', 'gateway']);
    expect(k.seen[1]!.model).toBe('claude-sonnet-5-5');
    const p = (await k.service.view(k.store)).plans.find((x) => x.id === 'claude')!;
    expect(p).toMatchObject({ on: true, outUntil: until });

    k.behave.claude = {};
    await k.say('again');
    expect(k.seen.at(-1)!.engine).toBe('gateway');
    k.flags.now += 61 * 60_000;
    await k.say('later');
    const back = k.seen.at(-1)!;
    expect(back.engine).toBe('claude');
    /* A new session on another plan is told what was said before. */
    expect(back.prompt).toContain('gateway answered.');
    expect(k.store.bots.get(k.bot.id)!.modelPolicy.primary).toBe(SONNET);
  });

  it('never starts work again that was already done: the next message goes the new way', async () => {
    const k = await kit();
    await connectClaude(k);
    k.behave.claude = { tool: true, stop: { why: 'ran_out', until: null } };
    const r = await k.say('send it');
    expect(r.run.status).toBe('failed');
    expect(r.run.error).toContain('part way through');
    expect(r.run.error).toContain('Lobstack');
    expect(k.seen).toHaveLength(1);
    expect((await k.say('and now?')).text).toBe('gateway answered.');
    /* It never said for how long, so no time is shown. */
    const p = (await k.service.view(k.store)).plans.find((x) => x.id === 'claude')!;
    expect(p.outUntil).toBeNull();
    expect(p.problem).toContain('not for how long');
  });

  it('logging out never breaks an agent', async () => {
    const k = await kit();
    await connectClaude(k);
    await k.service.logout('claude');
    expect(k.store.bots.get(k.bot.id)!.modelPolicy.primary).toBe(SONNET);
    expect((await k.say('hello')).text).toBe('gateway answered.');
  });

  it('an agent nobody touched keeps its own model when another agent gets a plan', async () => {
    const k = await kit();
    const other = k.store.bots.create({ name: 'Ledger', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    await connectClaude(k);
    const v = await k.service.view(k.store);
    expect(v.agents[other.id]).toBeUndefined();
    expect(v.default).toBe('pick:anthropic/claude-sonnet-5');
    expect((await k.service.waysForBot(other))!.ways[0]!.model).toBe('claude-sonnet-5');
    k.service.set(k.store, 'pick:openai/gpt-6.2-sol');
    expect((await k.service.view(k.store)).default).toBe('pick:openai/gpt-6.2-sol');
    expect((await k.service.waysForBot(k.store.bots.get(other.id)!))!.ways[0]!.model).toBe('gpt-6.2-sol');
    /* One that picked for itself is not the default's to change. */
    expect(k.store.bots.get(k.bot.id)!.modelPolicy.primary).toBe(SONNET);
  });

  it('says what to do when nothing connected can run the pick', async () => {
    const k = await kit();
    k.flags.gateway = false;
    k.service.set(k.store, SONNET, k.bot.id);
    const r = await k.say('hello');
    expect(r.run.status).toBe('failed');
    expect(r.run.error).toContain('Settings › Models and Plans');
  });

  it('two agents run on two companies at the same time', async () => {
    const k = await kit();
    await connectClaude(k);
    await k.service.key('openai', 'sk-openai-key-123');
    const other = k.store.bots.create({ name: 'Ledger', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    k.service.set(k.store, 'pick:openai/gpt-6.2-sol', other.id);
    const thread = k.store.threads.create({ channelId: k.store.channels.dmFor(other.id, 'Ledger').id, botId: other.id });
    const [, b] = await Promise.all([k.say('hi'), k.orchestrator.startRun({ threadId: thread.id, botId: other.id, prompt: 'hi' }).then(async (r) => (await k.orchestrator.waitFor(r.runId), k.store.runs.require(r.runId)))]);
    expect(k.seen.map((s) => s.engine).sort()).toEqual(['claude', 'openai']);
    expect(b.route?.paid).toMatchObject({ way: 'key', plan: 'openai', model: 'gpt-6.2-sol' });
  });

  it('“only on this computer” holds for every run and every session already open', async () => {
    const k = await kit();
    await connectClaude(k);
    k.flags.hereOnly = true;
    expect((await k.say('hello')).run.error).toContain('only use models on this computer');
    expect(k.seen).toHaveLength(0);
    k.local.push('Nemotron');
    expect((await k.say('hello')).text).toBe('local answered.');
    await expect(k.host.startSession({ threadId: 't', botId: 'b', systemPrompt: '', model: viaModel('gateway', 'gpt-6.2-sol'), mcpServers: [], localTools: [] })).rejects.toThrow(/on this computer/);
    k.flags.hereOnly = false;
    const open = await k.host.startSession({ threadId: 't', botId: 'b', systemPrompt: '', model: viaModel('gateway', 'gpt-6.2-sol'), mcpServers: [], localTools: [] });
    k.flags.hereOnly = true;
    await expect(open.send('hi')).rejects.toThrow(/on this computer/);
    expect(() => k.service.connectPlan('claude')).toThrow(/on this computer/);
  });

  it('a side job never starts a whole program for a small question', async () => {
    const k = await kit();
    await connectClaude(k);
    const spec = { threadId: 't', botId: 'b', systemPrompt: '', model: SONNET, mcpServers: [], localTools: [] };
    expect((await k.service.sessionModel({ ...spec, side: true })).model).toBe('via:gateway:claude-sonnet-5-5');
    expect(await k.service.sessionModel(spec)).toMatchObject({ model: 'acp:claude-code', agentModel: 'claude-sonnet-5-5' });
  });
});

describe('OpenRouter', () => {
  it('keeps the monthly limit, counts from what OpenRouter says, and starts agents on a cheap private one', async () => {
    const k = await kit();
    await k.service.key('openrouter', 'sk-or-v1-abcdefgh');
    await k.service.finish(k.store, { plan: 'openrouter', agents: [k.bot.id], capUsd: 10, keepPrivate: true });
    const v = await k.service.view(k.store);
    expect(v.plans.find((p) => p.id === 'openrouter')).toMatchObject({ on: true, by: 'key', credits: { capUsd: 10, spentUsd: 1.25, keepPrivate: true } });
    expect(v.order).toEqual(['plans', 'credits', 'local', 'gateway']);
    expect(v.agents[k.bot.id]).toBe('or:anthropic/claude-haiku-5.5');
    expect((await k.service.search('')).models.map((m) => m.id)).toEqual(['or:qwen/qwen4-tiny:free']);
    expect((await k.service.search('haiku')).found).toBe(1);

    const h = k.service.openRouterHost;
    expect(h.body!()).toEqual({ provider: { zdr: true, data_collection: 'deny' } });
    const release = h.hold!(5);
    expect(h.budget!('anthropic/claude-haiku-5.5')).toMatchObject({ leftUsd: 3.75, price: { in: 0.1, out: 0.5 }, resetsAt: '2027-01-01T00:00:00.000Z' });
    release();
    h.spent!(8.75);
    expect(h.budget!('x')!.leftUsd).toBe(0);
    /* Over it: the credits rest until the month turns, and the model runs elsewhere if anything has it. */
    expect((await k.service.view(k.store)).plans.find((p) => p.id === 'openrouter')!.outUntil).toBe('2027-01-01T00:00:00.000Z');
    k.flags.now = Date.parse('2027-01-01T00:00:01Z');
    expect(h.budget!('x')!.leftUsd).toBe(10);
    await k.service.finish(k.store, { plan: 'openrouter', keepPrivate: false });
    expect(h.body!()).toEqual({});
    await expect(k.service.finish(k.store, { plan: 'openrouter', capUsd: 0 })).rejects.toThrow(/between/);
  });
});

describe('what is let out, and to whom', () => {
  const KEYS = ['sk-ant-secret-aaaa', 'sk-or-v1-secret-bbbb', 'sk-openai-secret-cccc'];

  it('no answer, event or file ever holds a key', async () => {
    const k = await kit();
    await k.service.key('claude', KEYS[0]);
    await k.service.key('openrouter', KEYS[1]);
    await k.service.key('openai', KEYS[2]);
    const out = [JSON.stringify(await k.service.view(k.store)), JSON.stringify(k.steps), JSON.stringify(await k.service.search('haiku')), ...readdirSync(k.dir).filter((f) => f.endsWith('.json')).map((f) => readFileSync(join(k.dir, f), 'utf8'))].join('\n');
    for (const key of KEYS) expect(out).not.toContain(key);
    k.net.keyOk = false;
    const err = await k.service.key('claude', 'sk-ant-secret-dddd').catch((e: Error) => e.message);
    expect(err).not.toContain('sk-ant-secret-dddd');
  });

  it('every method is the owner’s alone', async () => {
    const k = await kit();
    const h = modelsHandlers({ forget: async () => undefined, replaced: async () => undefined });
    const params: Record<string, unknown> = { model: 'auto', order: ['plans'], plan: 'claude', key: 'x', q: '', value: 'auto', agents: [] };
    expect(Object.keys(h)).toHaveLength(15);
    for (const [name, fn] of Object.entries(h)) {
      await expect((async () => (fn as (p: unknown, d: RpcDeps) => unknown)(params, k.deps('person')))(), name).rejects.toThrow(/Only the person/);
    }
    await expect((async () => h['models.view']({}, k.deps()))()).resolves.toMatchObject({ default: expect.any(String) });
  });

  it('refuses what isn’t a model, an order or a part of this computer', async () => {
    const k = await kit();
    for (const m of ['acp:codex', 'claude-sonnet-5', 'pick:', 42, null, 'via:gateway:x']) expect(() => k.service.set(k.store, m, k.bot.id)).toThrow(/isn’t a model/);
    expect(() => k.service.order([])).toThrow();
    await expect(k.service.runOn('toaster')).rejects.toThrow();
    expect(() => k.service.connectPlan('netflix')).toThrow();
  });
});

describe('small rules', () => {
  it('an order always has every way once', () => {
    expect(cleanOrder(['gateway', 'gateway', 'nonsense'], false)).toEqual(['gateway', 'plans', 'local']);
    expect(cleanOrder(['local', 'plans', 'gateway'], true)).toEqual(['local', 'plans', 'credits', 'gateway']);
    expect(cleanOrder(['credits', 'plans', 'local', 'gateway'], false)).toEqual(['plans', 'local', 'gateway']);
  });

  it('a file somebody edited can’t break or widen anything', () => {
    const s = cleanState({ default: 'acp:codex', order: 'x', plans: { claude: { by: 'magic', restUntil: 'soon' }, nope: {} }, credits: { capUsd: -5, keepPrivate: 0 } });
    expect(s.default).toBeNull();
    expect(s.plans.claude).toMatchObject({ by: 'login', restUntil: 0, ours: false });
    expect(s.credits).toMatchObject({ capUsd: 0, keepPrivate: true });
  });

  it('a pooled engine’s id says which engine it is, and nothing else is one', () => {
    expect(parseVia('via:openrouter:qwen/qwen4:free')).toEqual({ engine: 'openrouter', rest: 'qwen/qwen4:free' });
    for (const x of ['via:nope:x', 'via:openai:', 'openai:x', 'via:openai']) expect(parseVia(x)).toBeNull();
  });
});

describe('a key for a company in the catalog', () => {
  const groqModel = (k: Kit): string => k.service.offersOf(k.service.catalogPage({ seller: 'groq', only: ['tools'] }).models[0]!.id).offers.find((o) => o.seller === 'groq')!.model;

  it('is asked about, kept in the vault with its address, and runs the agent there', async () => {
    const k = await kit();
    await k.service.sellerKey('groq', 'gsk_test_1234567890');
    const v = await k.service.view(k.store);
    expect(v.sellers).toEqual([expect.objectContaining({ id: 'groq', name: 'Groq', checked: true, problem: null })]);
    expect(v.sellers[0]!.models).toBeGreaterThan(0);
    expect(v.makers.some((m) => m.id === 'groq')).toBe(true);
    expect(JSON.stringify(v)).not.toContain('gsk_test');
    expect(readFileSync(join(k.dir, 'plans.json'), 'utf8')).not.toContain('gsk_test');
    const id = `sell:groq/${groqModel(k)}`;
    k.service.set(k.store, id, k.bot.id);
    expect((await k.service.view(k.store)).models.find((m) => m.id === id)?.pays).toEqual({ way: 'key', plan: null, label: 'Your Groq key' });
    const r = await k.say('hello');
    expect(r.text).toBe('groq answered.');
    expect(r.run.route?.paid).toMatchObject({ way: 'key', plan: null, label: 'Your Groq key' });
  });

  it('that is wrong costs nothing that worked before', async () => {
    const k = await kit();
    await k.service.sellerKey('groq', 'gsk_good_1234567890');
    k.net.keyOk = false;
    await expect(k.service.sellerKey('groq', 'gsk_bad_1234567890')).rejects.toThrow(/Groq didn’t accept that key/);
    expect((await new PlanKeys(k.vault, join(k.dir, 'provider.json')).readSeller('groq'))?.key).toBe('gsk_good_1234567890');
    expect((await k.service.view(k.store)).sellers).toHaveLength(1);
  });

  it('says when the company answers its list to anybody, so nothing was proven', async () => {
    const k = await kit();
    k.net.openList = true;
    await k.service.sellerKey('groq', 'gsk_test_1234567890');
    expect((await k.service.view(k.store)).sellers[0]!.checked).toBe(false);
  });

  it('is refused later: said once, and the agent goes another way', async () => {
    const k = await kit();
    await k.service.sellerKey('groq', 'gsk_test_1234567890');
    k.service.set(k.store, `sell:groq/${groqModel(k)}`, k.bot.id);
    k.local.push('qwen');
    k.behave['groq'] = { stop: { why: 'logged_out', until: null } };
    await k.say('hello');
    expect((await k.service.view(k.store)).sellers[0]!.problem).toMatch(/doesn’t accept your key/);
  });

  it('is forgotten with an empty one, and never used with "only on this computer" on', async () => {
    const k = await kit();
    await k.service.sellerKey('groq', 'gsk_test_1234567890');
    k.flags.hereOnly = true;
    expect(await k.service.waysForModel(`sell:groq/${groqModel(k)}`)).toMatchObject({ ways: [] });
    await expect(k.service.sellerKey('groq', 'gsk_other_1234567890')).rejects.toThrow(/only use models on this computer/);
    k.flags.hereOnly = false;
    await k.service.sellerKey('groq', '');
    expect((await k.service.view(k.store)).sellers).toEqual([]);
    expect(await new PlanKeys(k.vault, join(k.dir, 'provider.json')).readSeller('groq')).toBeNull();
  });

  it('can’t be given to somebody Lobstack has no address for', async () => {
    const k = await kit();
    for (const id of ['azure', 'lmstudio', 'nobody', '../x', '__proto__']) await expect(k.service.sellerKey(id, 'k_1234567890')).rejects.toThrow(/can’t use a key there/);
  });

  it('only the owner may add one or look', async () => {
    const k = await kit();
    const h = modelsHandlers({ forget: async () => undefined, replaced: async () => undefined });
    await expect((async () => h['models.sellerKey']({ seller: 'groq', key: 'x' }, k.deps('person')))()).rejects.toThrow(/Only the person who runs/);
    await expect((async () => h['models.catalog']({}, k.deps('person')))()).rejects.toThrow(/Only the person who runs/);
  });
});

describe('plans that are companies in the catalog', () => {
  const HF = 'https://huggingface.co';
  const FILE = 'https://www.lobstack.ai/.well-known/oauth-cimd';
  /** Hugging Face, and Lobstack's own file about itself, as `fetch`. */
  function company(k: Kit, o: { file?: boolean; lasts?: number } = {}): { asked: Array<{ url: string; body: string; auth: string }>; refuse: { again: boolean } } {
    const asked: Array<{ url: string; body: string; auth: string }> = [];
    const refuse = { again: false };
    let n = 0;
    k.net.answer = (url, init) => {
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      const body = String(init?.body ?? '');
      asked.push({ url, body, auth });
      if (url === FILE) return o.file === false ? new Response('', { status: 404 }) : Response.json({ client_id: FILE, client_name: 'Lobstack' });
      if (url === `${HF}/oauth/token`) return body.includes('refresh_token=') && refuse.again ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : Response.json({ access_token: `hf_oauth_${(n += 1)}`, refresh_token: `hf_refresh_${n}`, expires_in: o.lasts ?? 28_800 });
      if (url === `${HF}/api/whoami-v2`) return /hf_(oauth|good)_/.test(auth) ? Response.json({ name: 'dana', isPro: true }) : Response.json({ error: 'no' }, { status: 401 });
      if (url === `${HF}/oauth/revoke`) return new Response('');
      if (url.endsWith('/models')) return Response.json({ data: [] });
      return null;
    };
    return { asked, refuse };
  }
  const until = async (k: Kit, state: string): Promise<PlanProgress> => {
    for (let i = 0; i < 200 && k.steps.at(-1)?.state !== state; i++) await tick();
    expect(k.steps.at(-1)?.state).toBe(state);
    return k.steps.at(-1)!;
  };
  /** The person says yes on the page: it comes back to this computer with a code. */
  const allow = async (url: string): Promise<void> => {
    const at = new URL(url);
    expect(at.origin).toBe(HF);
    expect(at.searchParams.get('client_id')).toBe(FILE);
    expect(at.searchParams.get('scope')).toBe('openid profile inference-api');
    const back = new URL(at.searchParams.get('redirect_uri')!);
    expect(back.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    back.searchParams.set('code', 'abc');
    back.searchParams.set('state', at.searchParams.get('state')!);
    expect((await fetch(back)).status).toBe(200);
  };
  const connect = async (k: Kit): Promise<void> => {
    k.service.connectPlan('huggingface');
    await allow((await until(k, 'waiting')).url!);
    const ready = await until(k, 'ready');
    expect(ready).toMatchObject({ account: 'dana', planName: 'PRO' });
    await k.service.finish(k.store, { plan: 'huggingface', agents: [k.bot.id] });
  };
  const planIn = async (k: Kit, id: PlanId) => (await k.service.view(k.store)).plans.find((x) => x.id === id)!;

  it('Hugging Face is logged in to on its own page, and an agent works on it', async () => {
    const k = await kit();
    const { asked } = company(k);
    await connect(k);
    expect(asked.find((a) => a.url.endsWith('/oauth/token'))!.body).toMatch(/grant_type=authorization_code.*code_verifier=/);
    expect(await planIn(k, 'huggingface')).toMatchObject({ on: true, by: 'login', plan: 'PRO', account: 'dana', problem: null });
    const { text, run } = await k.say('hello');
    expect(text).toBe('at-huggingface answered.');
    expect(run.route?.paid).toMatchObject({ way: 'key', plan: 'huggingface', label: 'Your Hugging Face plan' });
    expect(k.seen.at(-1)!.model ?? k.seen.at(-1)!.spec.model).toMatch(/GLM-/);
    /* No key and no token in the file of what is known. */
    expect(readFileSync(join(k.dir, 'plans.json'), 'utf8')).not.toMatch(/hf_/);
  });

  it('from another computer, Hugging Face gives a code to type on its page, and a new one when that runs out', async () => {
    const k = await kit();
    company(k);
    const usual = k.net.answer!;
    let codes = 0;
    let asks = 0;
    k.net.answer = (url, init) => {
      if (url === `${HF}/oauth/device`) return Response.json({ device_code: `d${(codes += 1)}`, user_code: `CODE-${codes}`, verification_uri: 'https://hf.co/oauth/device', expires_in: 300, interval: 0.001 });
      if (url === `${HF}/oauth/token` && String(init?.body).includes('device_code')) {
        asks += 1;
        if (asks === 2) return Response.json({ error: 'expired_token' }, { status: 400 });
        if (asks < 4) return Response.json({ error: 'authorization_pending' }, { status: 400 });
      }
      return usual(url, init);
    };
    k.service.connectPlan('huggingface', true);
    expect(await until(k, 'ready')).toMatchObject({ account: 'dana', planName: 'PRO' });
    expect(k.steps.filter((s) => s.code).map((s) => [s.url, s.code])).toEqual([['https://hf.co/oauth/device', 'CODE-1'], ['https://hf.co/oauth/device', 'CODE-2']]);
    await k.service.finish(k.store, { plan: 'huggingface', agents: [k.bot.id] });
    expect(await planIn(k, 'huggingface')).toMatchObject({ on: true, by: 'login' });
  });

  it('its key is changed for a new one before it runs out, without stopping what runs', async () => {
    const k = await kit();
    const { asked, refuse } = company(k);
    await connect(k);
    await k.say('hello');
    const again = (): number => asked.filter((a) => a.body.includes('grant_type=refresh_token')).length;
    expect(again()).toBe(0);
    expect(k.service.sellerKeyNow('huggingface')).toBe('hf_oauth_1');
    k.flags.now += 7 * 3_600_000;
    await k.say('hello again');
    expect(again()).toBe(1);
    expect(k.service.sellerKeyNow('huggingface')).toBe('hf_oauth_2');
    /* Refused, it is used to its end; then the person is told, and work goes on another way. */
    refuse.again = true;
    k.flags.now += 7 * 3_600_000;
    await k.say('still here');
    expect((await planIn(k, 'huggingface')).problem).toBeNull();
    k.flags.now += 2 * 3_600_000;
    await k.say('later');
    expect(await planIn(k, 'huggingface')).toMatchObject({ on: false, by: 'login', problem: 'Hugging Face logged Lobstack out. Log in again' });
  });

  it('asks for a key instead when its log-in page can’t be used from here', async () => {
    const k = await kit();
    company(k, { file: false });
    k.service.connectPlan('huggingface');
    for (let i = 0; i < 100 && !k.steps.at(-1)?.needsKey; i++) await tick();
    expect(k.steps.at(-1)).toMatchObject({ state: 'waiting', needsKey: true });
    /* The page works again: a second try starts clean, and isn't sent to a key by the first one's end. */
    company(k);
    const from = k.steps.length;
    k.service.connectPlan('huggingface');
    expect((await until(k, 'waiting')).url).toContain('/oauth/authorize');
    expect(k.steps.slice(from).some((x) => x.needsKey)).toBe(false);
    await expect(k.service.key('huggingface', 'hf_bad_1234')).rejects.toThrow('Hugging Face doesn’t know that key');
    await k.service.key('huggingface', 'hf_good_1234');
    expect(k.steps.at(-1)).toMatchObject({ state: 'ready', planName: 'PRO' });
    expect(await planIn(k, 'huggingface')).toMatchObject({ on: true, by: 'key', account: 'dana' });
    await k.service.logout('huggingface');
    expect(await planIn(k, 'huggingface')).toMatchObject({ on: false, by: null });
    expect((await k.service.view(k.store)).sellers).toEqual([]);
  });

  it('logged in but not allowed, nothing is kept and the key is given back', async () => {
    const k = await kit();
    const { asked } = company(k);
    k.service.connectPlan('huggingface');
    await allow((await until(k, 'waiting')).url!);
    await until(k, 'ready');
    await k.service.cancel('huggingface');
    await tick();
    expect(asked.some((a) => a.url.endsWith('/oauth/revoke') && a.body.includes('hf_oauth_1'))).toBe(true);
    expect(await planIn(k, 'huggingface')).toMatchObject({ on: false, by: null });
    await expect(k.service.finish(k.store, { plan: 'huggingface', agents: [] })).rejects.toThrow('isn’t connected yet. Log in first');
  });

  it('says why DeepSeek is a key, and each plan starts agents on its own newest model', async () => {
    const k = await kit();
    company(k);
    expect(k.service.connectPlan('deepseek')).toMatchObject({ needsKey: true, url: 'https://platform.deepseek.com/api_keys', message: expect.stringMatching(/has no plan to log in to/) });
    for (const [plan, model] of [['deepseek', /flash/], ['opencode', /^sell:opencode-go\/glm-/], ['minimax', /\/MiniMax-M/], ['ollama', /\/glm-/], ['stepfun', /\/step-\d/], ['poe', /flash$/]] as Array<[PlanId, RegExp]>) {
      await k.service.key(plan, 'key_good_12345678');
      await k.service.finish(k.store, { plan, agents: [k.bot.id] });
      expect(k.store.bots.get(k.bot.id)!.modelPolicy.primary, plan).toMatch(model);
      expect((await planIn(k, plan)).on, plan).toBe(true);
    }
  });

  it('a plan sold for work you’re there for isn’t used by an agent on its own', async () => {
    const k = await kit();
    company(k);
    k.flags.gateway = false;
    await k.service.key('minimax', 'sk-cp-good_12345678');
    await k.service.finish(k.store, { plan: 'minimax', agents: [k.bot.id] });
    const bot = k.store.bots.get(k.bot.id)!;
    expect((await k.service.waysForBot(bot))!.ways[0]!.paid.plan).toBe('minimax');
    const alone = (await k.service.waysForBot(bot, { alone: true }))!;
    expect(alone.ways).toEqual([]);
    expect(alone.none).toContain('MiniMax sells its plan for work you’re there for');
    /* With another way connected, that one does the work. */
    k.service.set(k.store, 'auto', bot.id);
    await k.service.key('deepseek', 'key_good_12345678');
    expect((await k.service.waysForBot(k.store.bots.get(bot.id)!, { alone: true }))!.ways.map((w) => w.paid.plan)).toEqual(['deepseek']);
  });

  it('says which connected companies make pictures and video, at the addresses their keys are really saved for', async () => {
    const k = await kit();
    company(k);
    const makes = async (plan: PlanId) => (await planIn(k, plan)).makes;
    expect(await makes('minimax')).toBeUndefined();
    await k.service.key('minimax', 'sk-cp-good_12345678');
    await k.service.key('huggingface', 'hf_good_12345678');
    await k.service.key('deepseek', 'key_good_12345678');
    /* As it is on disk: a saved key and the address it belongs to (keys.ts). */
    const keys = new PlanKeys(k.vault, join(k.dir, 'provider.json'));
    for (const plan of ['openai', 'googlegemini', 'x'] as const) await keys.write(plan, 'key_good_12345678');
    expect(await makes('minimax')).toEqual({ kinds: ['image', 'video'], needs: 'Video needs Explore or a bigger plan' });
    expect((await makes('huggingface'))?.kinds).toEqual(['image', 'video']);
    expect(await makes('openai')).toEqual({ kinds: ['image'], needs: null });
    expect((await makes('googlegemini'))?.kinds).toEqual(['image', 'video']);
    expect((await makes('x'))?.kinds).toEqual(['image', 'video']);
    expect(await makes('deepseek')).toBeUndefined();
    k.flags.hereOnly = true;
    expect(await makes('x')).toBeUndefined();
  });
});
