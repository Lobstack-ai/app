import { describe, expect, it } from 'vitest';
import type {
  AgentRuntime,
  AuthStatus,
  ModelDescriptor,
  RuntimeEngine,
  RuntimeSession,
  StartSessionSpec,
} from '@harness/core';

import { RuntimeHost } from './runtimeHost.js';

/**
 * The order a swap tears things down in, and why it is worth a test file.
 *
 * This is the bug that made "switch to the Lobstack Gateway" unusable, and it
 * was invisible in every test we had because the mock engine does not mind
 * being spoken to after it has stopped. A real one does: Copilot's `stop()`
 * kills its CLI child process, so closing a session afterwards writes to a dead
 * pipe. That surfaces as an asynchronous `EventEmitter` error rather than a
 * rejected promise, which means the `.catch()` around the close does not see
 * it — it reaches `process.on('uncaughtException')`, and the daemon's handler
 * for that shuts the daemon down. The user clicked a radio button and the app
 * lost its socket.
 *
 * So the assertion below is not about tidiness. `release` strictly before
 * `stop` is the difference between a working provider switch and a daemon that
 * exits, and nothing else in the suite would notice it flipping back.
 */

/** A runtime that writes down what was called on it, in order. */
function recorder(engine: RuntimeEngine, log: string[], opts: { failStop?: boolean } = {}): AgentRuntime {
  return {
    engine,
    capabilities: { images: false, imageMediaTypes: [] },
    async start() {
      log.push(`${engine}.start`);
    },
    async stop() {
      log.push(`${engine}.stop`);
      if (opts.failStop) throw new Error('the CLI did not exit');
    },
    async auth(): Promise<AuthStatus> {
      log.push(`${engine}.auth`);
      return { authenticated: true, method: 'none', detail: `${engine} is up` };
    },
    async models(): Promise<ModelDescriptor[]> {
      return [];
    },
    async startSession(_spec: StartSessionSpec): Promise<RuntimeSession> {
      throw new Error('not used');
    },
    async resumeSession(_id: string, _spec: StartSessionSpec): Promise<RuntimeSession> {
      throw new Error('not used');
    },
  };
}

describe('swapping the engine', () => {
  it('releases the old engine\'s sessions BEFORE stopping it', async () => {
    const log: string[] = [];
    const host = new RuntimeHost(recorder('copilot', log));

    await host.swap(recorder('lobstack', log), async () => {
      log.push('release');
    });

    // The whole point. Reversed, every close in `release` talks to a dead
    // engine — see this file's header.
    expect(log.indexOf('release')).toBeLessThan(log.indexOf('copilot.stop'));
    expect(log).toEqual(['release', 'copilot.stop', 'lobstack.start', 'lobstack.auth']);
  });

  it('still stops the old engine when releasing threw', async () => {
    const log: string[] = [];
    const host = new RuntimeHost(recorder('copilot', log));

    const auth = await host.swap(recorder('lobstack', log), async () => {
      log.push('release');
      throw new Error('a session refused to close');
    });

    // The sessions are being abandoned either way. Refusing to continue would
    // leave the user on an engine they have already been told they are leaving,
    // with the new one's credential already written to disk.
    expect(log).toEqual(['release', 'copilot.stop', 'lobstack.start', 'lobstack.auth']);
    expect(auth.authenticated).toBe(true);
  });

  it('completes the swap even when the old engine will not stop', async () => {
    const log: string[] = [];
    const host = new RuntimeHost(recorder('copilot', log, { failStop: true }));

    const auth = await host.swap(recorder('lobstack', log), async () => {
      log.push('release');
    });

    expect(host.engine).toBe('lobstack');
    expect(auth.authenticated).toBe(true);
  });

  it('reports the new engine even when it failed to start', async () => {
    const log: string[] = [];
    const broken: AgentRuntime = {
      ...recorder('byok', log),
      async start() {
        log.push('byok.start');
        throw new Error('no key');
      },
      async auth(): Promise<AuthStatus> {
        return { authenticated: false, method: 'none', detail: 'no key' };
      },
    };

    const host = new RuntimeHost(recorder('copilot', log));
    const auth = await host.swap(broken);

    // Selected and honest about itself, rather than rolled back to an engine
    // the user has just been told they left. The sign-in screen renders this.
    expect(host.engine).toBe('byok');
    expect(auth.authenticated).toBe(false);
    expect(auth.detail).toBe('no key');
  });
});

/**
 * Outside agents beside the swappable engine (runtime multiplex.ts): a swap
 * moves the default engine and leaves the outside-agent engine where it is.
 */
describe('outside agents beside the default engine', () => {
  /** A recorder that can open sessions and list models. */
  function serving(engine: RuntimeEngine, log: string[], models: string[]): AgentRuntime {
    let n = 0;
    return {
      ...recorder(engine, log),
      async models(): Promise<ModelDescriptor[]> {
        return models.map((id) => ({ id, name: id, tier: 'balanced', inputUsdPerMTok: 0, outputUsdPerMTok: 0, cachedInputUsdPerMTok: 0 }));
      },
      async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
        const id = `${engine}-${++n}`;
        log.push(`${engine}.session ${spec.model}`);
        return { sessionId: id, async send() {}, decide() {}, async interrupt() {}, async close() {}, on: () => () => undefined };
      },
      async resumeSession(id: string, spec: StartSessionSpec): Promise<RuntimeSession> {
        log.push(`${engine}.resume ${id} ${spec.model}`);
        return { sessionId: id, async send() {}, decide() {}, async interrupt() {}, async close() {}, on: () => () => undefined };
      },
    };
  }
  const spec = (model: string): StartSessionSpec => ({ threadId: 't', botId: 'b', systemPrompt: '', model, mcpServers: [], localTools: [] });

  it('lists both engines’ models, and keeps the outside agents across a swap', async () => {
    const log: string[] = [];
    const acp = serving('mock', log, ['acp:claude-code']);
    const host = new RuntimeHost(serving('copilot', log, ['gpt-5']), [{ prefix: 'acp:', runtime: acp }]);
    expect((await host.models()).map((m) => m.id)).toEqual(['gpt-5', 'acp:claude-code']);

    await host.swap(serving('lobstack', log, ['auto', 'claude-sonnet-4-6']));
    expect((await host.models()).map((m) => m.id)).toEqual(['auto', 'claude-sonnet-4-6', 'acp:claude-code']);
    // Only the outgoing DEFAULT engine is stopped by a swap; the outside-agent engine keeps running.
    expect(log).toContain('copilot.stop');
    expect(log).not.toContain('mock.stop');
  });

  it('routes each session by its model, before and after a swap', async () => {
    const log: string[] = [];
    const host = new RuntimeHost(serving('copilot', log, []), [{ prefix: 'acp:', runtime: serving('mock', log, []) }]);
    expect((await host.startSession(spec('acp:codex'))).sessionId).toBe('acp:mock-1');
    expect((await host.startSession(spec('gpt-5'))).sessionId).toBe('copilot-1');

    await host.swap(serving('lobstack', log, []));
    expect((await host.startSession(spec('acp:codex'))).sessionId).toBe('acp:mock-2');
    expect((await host.startSession(spec('auto'))).sessionId).toBe('lobstack-1');
    // A saved outside-agent id still goes back to the engine that minted it.
    await host.resumeSession('acp:mock-1', spec('acp:codex'));
    expect(log).toContain('mock.resume mock-1 acp:codex');
  });

  it('stops the outside-agent engine with the daemon', async () => {
    const log: string[] = [];
    const host = new RuntimeHost(recorder('lobstack', log), [{ prefix: 'acp:', runtime: recorder('mock', log) }]);
    await host.stop();
    expect(log.sort()).toEqual(['lobstack.stop', 'mock.stop']);
  });
});
