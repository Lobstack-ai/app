import { describe, expect, it } from 'vitest';
import type {
  AgentRuntime,
  ModelDescriptor,
  RuntimeCapabilities,
  RuntimeEngine,
  RuntimeSession,
  StartSessionSpec,
  TurnOptions,
} from '@harness/core';

import { MultiplexRuntime } from './multiplex.js';

/**
 * The router in front of the engines: which engine a session goes to, which
 * engine a saved session id goes back to, and what the model picker is given.
 */

interface Fake extends AgentRuntime {
  log: string[];
  sends: Array<{ session: string; opts?: TurnOptions }>;
}

const model = (id: string, extra: Partial<ModelDescriptor> = {}): ModelDescriptor => ({
  id,
  name: id,
  tier: 'balanced',
  inputUsdPerMTok: 1,
  outputUsdPerMTok: 2,
  cachedInputUsdPerMTok: 0,
  ...extra,
});

function fake(
  engine: RuntimeEngine,
  opts: { models?: ModelDescriptor[]; failModels?: boolean; failStart?: boolean; slowStart?: Promise<void>; caps?: RuntimeCapabilities } = {},
): Fake {
  let n = 0;
  const log: string[] = [];
  const sends: Fake['sends'] = [];
  const session = (id: string): RuntimeSession => ({
    sessionId: id,
    async send(_p, _i, o) {
      sends.push({ session: id, ...(o ? { opts: o } : {}) });
    },
    decide() {},
    async interrupt() {},
    async close() {
      log.push(`close ${id}`);
    },
    on() {
      return () => undefined;
    },
  });
  return {
    engine,
    log,
    sends,
    capabilities: opts.caps ?? { images: false, imageMediaTypes: [] },
    async start() {
      log.push('start');
      await opts.slowStart;
      if (opts.failStart) throw new Error('will not start');
    },
    async stop() {
      log.push('stop');
    },
    async auth() {
      return { authenticated: true, method: 'none', detail: engine };
    },
    async models() {
      if (opts.failModels) throw new Error('cannot list');
      return opts.models ?? [];
    },
    async startSession(spec: StartSessionSpec) {
      const id = `${engine}-${++n}`;
      log.push(`start ${spec.model} -> ${id}`);
      return session(id);
    },
    async resumeSession(id: string, spec: StartSessionSpec) {
      log.push(`resume ${id} for ${spec.model}`);
      return session(id);
    },
  };
}

const spec = (m: string): StartSessionSpec => ({
  threadId: 'thr_1',
  botId: 'bot_1',
  systemPrompt: '',
  model: m,
  mcpServers: [],
  localTools: [],
});

describe('which engine a session goes to', () => {
  it('sends an outside agent to its route and everything else to the default engine', async () => {
    const base = fake('lobstack');
    const acp = fake('mock');
    const mux = new MultiplexRuntime(() => base, [{ prefix: 'acp:', runtime: acp }]);

    const a = await mux.startSession(spec('acp:claude-code'));
    const b = await mux.startSession(spec('claude-sonnet-4-6'));

    expect(acp.log).toEqual(['start acp:claude-code -> mock-1']);
    expect(base.log).toEqual(['start claude-sonnet-4-6 -> lobstack-1']);
    // The route's id carries the route's prefix; the default engine's is exactly its own.
    expect(a.sessionId).toBe('acp:mock-1');
    expect(b.sessionId).toBe('lobstack-1');
  });

  it('with no routes, is exactly the default engine', async () => {
    const base = fake('copilot');
    const mux = new MultiplexRuntime(() => base);
    const s = await mux.startSession(spec('acp:claude-code'));
    expect(s.sessionId).toBe('copilot-1');
    expect(base.log).toEqual(['start acp:claude-code -> copilot-1']);
  });

  it('follows the default engine when it is swapped, because it reads it on every call', async () => {
    let base = fake('copilot');
    const mux = new MultiplexRuntime(() => base);
    expect(mux.engine).toBe('copilot');
    base = fake('lobstack');
    expect(mux.engine).toBe('lobstack');
    expect((await mux.startSession(spec('gpt-5'))).sessionId).toBe('lobstack-1');
  });

  it('refuses a route with no prefix, which would take every model', () => {
    expect(() => new MultiplexRuntime(() => fake('mock'), [{ prefix: '', runtime: fake('mock') }])).toThrow(/prefix/);
  });
});

describe('which engine a saved session goes back to', () => {
  it('gives each id back only to the engine that minted it', async () => {
    const base = fake('lobstack');
    const acp = fake('mock');
    const mux = new MultiplexRuntime(() => base, [{ prefix: 'acp:', runtime: acp }]);

    const a = await mux.resumeSession('acp:claude-code:sess-9', spec('acp:claude-code'));
    const b = await mux.resumeSession('sess_abc', spec('gpt-5'));

    expect(acp.log).toEqual(['resume claude-code:sess-9 for acp:claude-code']);
    expect(base.log).toEqual(['resume sess_abc for gpt-5']);
    // Stored back under the same id it was resumed by.
    expect(a.sessionId).toBe('acp:claude-code:sess-9');
    expect(b.sessionId).toBe('sess_abc');
  });

  it('refuses an id from one engine for a model on the other, both ways, and asks neither engine', async () => {
    const base = fake('lobstack');
    const acp = fake('mock');
    const mux = new MultiplexRuntime(() => base, [{ prefix: 'acp:', runtime: acp }]);

    // The agent was on the Gateway, and has been moved to Claude Code since.
    await expect(mux.resumeSession('sess_abc', spec('acp:claude-code'))).rejects.toThrow(/different engine/);
    // ...and the other way.
    await expect(mux.resumeSession('acp:claude-code:sess-9', spec('gpt-5'))).rejects.toThrow(/different engine/);
    expect(base.log).toEqual([]);
    expect(acp.log).toEqual([]);
  });
});

describe('what the model picker is given', () => {
  it('is the default engine’s models, then the outside agents', async () => {
    const base = fake('lobstack', { models: [model('auto', { router: true }), model('gpt-5')] });
    const acp = fake('mock', { models: [model('acp:claude-code', { outsideAgent: true, inputUsdPerMTok: 0, outputUsdPerMTok: 0 })] });
    const mux = new MultiplexRuntime(() => base, [{ prefix: 'acp:', runtime: acp }]);
    expect((await mux.models()).map((m) => m.id)).toEqual(['auto', 'gpt-5', 'acp:claude-code']);
  });

  it('lets a route add only ids under its own prefix, so it cannot shadow or reprice a model', async () => {
    const base = fake('lobstack', { models: [model('gpt-5')] });
    const acp = fake('mock', { models: [model('gpt-5', { inputUsdPerMTok: 0 }), model('acp:codex')] });
    const mux = new MultiplexRuntime(() => base, [{ prefix: 'acp:', runtime: acp }]);
    const list = await mux.models();
    expect(list.map((m) => m.id)).toEqual(['gpt-5', 'acp:codex']);
    expect(list[0]!.inputUsdPerMTok).toBe(1);
  });

  it('still lists the default engine’s models when a route cannot list its own', async () => {
    const base = fake('lobstack', { models: [model('gpt-5')] });
    const mux = new MultiplexRuntime(() => base, [{ prefix: 'acp:', runtime: fake('mock', { failModels: true }) }]);
    expect((await mux.models()).map((m) => m.id)).toEqual(['gpt-5']);
  });

  it('still fails when the default engine does, so the caller reports it as before', async () => {
    const mux = new MultiplexRuntime(() => fake('lobstack', { failModels: true }), [{ prefix: 'acp:', runtime: fake('mock') }]);
    await expect(mux.models()).rejects.toThrow(/cannot list/);
  });
});

describe('a turn', () => {
  it('never hands the default engine a model another engine serves', async () => {
    const base = fake('lobstack');
    const mux = new MultiplexRuntime(() => base, [{ prefix: 'acp:', runtime: fake('mock') }]);
    const s = await mux.startSession(spec('gpt-5'));
    // Fast was set to an outside agent; Quick must not send `acp:codex` to the Gateway.
    await s.send('hi', [], { model: 'acp:codex', reasoning: false });
    await s.send('hi', [], { model: 'gpt-5-mini' });
    expect(base.sends).toEqual([
      { session: 'lobstack-1', opts: { reasoning: false } },
      { session: 'lobstack-1', opts: { model: 'gpt-5-mini' } },
    ]);
  });

  it('asks the engine serving the model what it can be handed', () => {
    const images: RuntimeCapabilities = { images: true, imageMediaTypes: ['image/png'], effort: true };
    const none: RuntimeCapabilities = { images: false, imageMediaTypes: [] };
    const mux = new MultiplexRuntime(() => fake('lobstack', { caps: images }), [{ prefix: 'acp:', runtime: fake('mock', { caps: none }) }]);
    expect(mux.capabilitiesFor('acp:claude-code')).toBe(none);
    expect(mux.capabilitiesFor('gpt-5')).toBe(images);
    expect(mux.capabilities).toBe(images);
  });
});

describe('starting and stopping', () => {
  it('never waits on, or fails because of, an outside-agent engine', async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const base = fake('lobstack');
    const acp = fake('mock', { slowStart: slow, failStart: true });
    const mux = new MultiplexRuntime(() => base, [{ prefix: 'acp:', runtime: acp }]);
    await mux.start(); // resolves although the route has not finished starting
    expect(base.log).toEqual(['start']);
    expect(acp.log).toEqual(['start']);
    release();
    await slow;
  });

  it('stops every engine, so no agent process outlives it', async () => {
    const base = fake('lobstack');
    const acp = fake('mock');
    const mux = new MultiplexRuntime(() => base, [{ prefix: 'acp:', runtime: acp }]);
    await mux.stop();
    expect(base.log).toEqual(['stop']);
    expect(acp.log).toEqual(['stop']);
  });
});

describe('setting up an agent program from Settings', () => {
  it('goes to the route that serves it, and says no for anything else', async () => {
    const acp = fake('mock');
    const asked: string[] = [];
    acp.setupAgent = async (model, action) => (asked.push(`${model} ${action}`), { ok: true, state: 'ready', message: 'done' });
    const mux = new MultiplexRuntime(() => fake('lobstack'), [{ prefix: 'acp:', runtime: acp }]);
    expect(await mux.setupAgent('acp:codex', 'install')).toMatchObject({ ok: true });
    expect(asked).toEqual(['acp:codex install']);
    expect(await mux.setupAgent('gpt-5', 'check')).toMatchObject({ ok: false });
  });
});

describe('only models on this computer', () => {
  const spec = (m: string): StartSessionSpec => ({ model: m, localTools: [] }) as unknown as StartSessionSpec;

  it('refuses every way to a model somewhere else, open conversations included', async () => {
    let on = false;
    const cloud = fake('lobstack');
    const outside = fake('acp');
    const program = fake('acp');
    const r = new MultiplexRuntime(() => cloud, [{ prefix: 'acp:', runtime: outside }, { prefix: 'astac:', runtime: program, here: true }], () => on);
    const open = await r.startSession(spec('sonnet'));
    const openOutside = await r.startSession(spec('acp:codex'));
    await open.send('hi');
    on = true;
    for (const s of [open, openOutside]) await expect(s.send('hi')).rejects.toThrow('only use models on this computer');
    for (const m of ['sonnet', 'acp:codex']) await expect(r.startSession(spec(m))).rejects.toThrow('only use models on this computer');
    await expect(r.resumeSession(open.sessionId, spec('sonnet'))).rejects.toThrow('only use models on this computer');
    expect(cloud.sends).toHaveLength(1);
    expect(outside.sends).toHaveLength(0);
    /* A program that runs here still runs; a model it asks for comes through this router too. */
    await (await r.startSession(spec('astac:x'))).send('go');
    expect(program.sends).toHaveLength(1);
    on = false;
    await open.send('again');
    expect(cloud.sends).toHaveLength(2);
  });

  it('lets a model on this computer through', async () => {
    const here = fake('local');
    const r = new MultiplexRuntime(() => here, [], () => true);
    await (await r.startSession(spec('qwen'))).send('hi');
    expect(here.sends).toHaveLength(1);
  });
});

describe('waiting before a turn', () => {
  it('sends nothing until it may, on every engine, and gives up when stopped', async () => {
    const base = fake('lobstack');
    const acp = fake('mock');
    let go = (): void => undefined;
    const wait = (stopped: AbortSignal): Promise<void> =>
      new Promise((resolve, reject) => {
        go = resolve;
        stopped.addEventListener('abort', () => reject(stopped.reason as Error));
      });
    const mux = new MultiplexRuntime(() => base, [{ prefix: 'acp:', runtime: acp }], () => false, wait);
    for (const [model, engine] of [['gpt-5', base], ['acp:claude-code', acp]] as const) {
      const s = await mux.startSession(spec(model));
      const first = s.send('hi');
      await Promise.resolve();
      expect(engine.sends).toHaveLength(0);
      go();
      await first;
      expect(engine.sends).toHaveLength(1);
      const second = s.send('again');
      await s.interrupt();
      await expect(second).rejects.toThrow('Stopped');
      expect(engine.sends).toHaveLength(1);
    }
  });
});

describe('every agent paused', () => {
  const paused = (): { on: boolean; over: () => Promise<void>; end: () => void } => {
    let go = (): void => undefined;
    const p = {
      on: true,
      over: () => new Promise<void>((r) => (go = r)),
      end: () => {
        p.on = false;
        go();
      },
    };
    return p;
  };

  it('holds a tool of ours and any step an engine asks about, then lets it go', async () => {
    const pause = paused();
    let got: StartSessionSpec | null = null;
    const base = { ...fake('lobstack'), startSession: async (s: StartSessionSpec) => ((got = s), fake('lobstack').startSession(s)) };
    const ran: string[] = [];
    const mux = new MultiplexRuntime(() => base, [], () => false, undefined, pause);
    await mux.startSession({ ...spec('m'), localTools: [{ name: 'note', description: '', readOnly: false, parameters: {}, handler: async () => ran.push('note') }] } as unknown as StartSessionSpec);
    const tool = got!.localTools[0]!.handler({}, undefined);
    let stepped = false;
    const step = Promise.resolve();
    await step;
    expect(ran).toEqual([]);
    pause.end();
    await tool;
    await got!.hold!().then(() => (stepped = true));
    expect(ran).toEqual(['note']);
    expect(stepped).toBe(true);
  });
});
