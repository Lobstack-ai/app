import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import type { EventName } from '@harness/core';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { Orchestrator } from './orchestrator.js';
import { Scheduler } from './routines.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { RuntimeHost } from './runtimeHost.js';
import { openFileVault } from './vault.js';
import { seedIfEmpty } from './seed.js';
import { loadConfig } from './config.js';
import { DEFAULT_LOBSTACK_BASE_URL, readProviderSettings } from './providers.js';

/**
 * Choosing an engine, driven through the protocol.
 *
 * The engine used to be a launch flag: a packaged user always got Copilot, and
 * the 1153-line Gateway adapter this product ships could not be reached from
 * the window at all. These tests are about the three things that made that
 * fixable, and each one is a thing that would be quietly wrong if untested.
 *
 *   the key is write-only     a client can store one and can never read one
 *                             back. If it could, the vault would be pointless.
 *   undefined is not empty    omitting the key keeps it; sending '' forgets it.
 *                             Collapse those two and switching provider and
 *                             back silently destroys a stored credential.
 *   a swap forgets sessions   a resume id minted by one engine is meaningless
 *                             to the next. Left behind, a bot answers its own
 *                             thread with no memory of it.
 *
 * A real file vault, not the memory one: half of what is being asserted is that
 * the secret is on disk encrypted and absent from the settings file beside it.
 */

const REFUSED = 'http://127.0.0.1:1';

interface Harness {
  store: Store;
  deps: RpcDeps;
  events: Array<{ event: EventName; data: unknown }>;
  call: <T = unknown>(method: string, params?: unknown) => Promise<T>;
  dir: string;
  orchestrator: Orchestrator;
  scheduler: Scheduler;
}

/** `argv` lets a test decide whether a launch flag is pinning the engine. */
async function makeHarness(argv: string[] = []): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'provider-test-'));
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  const config = loadConfig([`--data-dir=${dir}`, ...argv]);
  const vault = openFileVault(config.vaultFile);
  const connectors = new ConnectorManager(store, vault);
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
  await runtime.start();

  const orchestrator = new Orchestrator(store, runtime, bus, connectors, {
    workDir: dir,
    attachmentDir: dir,
  });
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  const scheduler = new Scheduler(store, orchestrator, bus, { intervalMs: 10_000 });

  const events: Array<{ event: EventName; data: unknown }> = [];
  bus.onAny((event, data) => events.push({ event, data }));
  seedIfEmpty(store, bus);

  const deps: RpcDeps = {
    store,
    runtime: new RuntimeHost(runtime),
    bus,
    orchestrator,
    dispatcher,
    connectors,
    scheduler,
    vault,
    config,
    daemonVersion: '0.0.0-test',
    // The shell tool is never reached in these tests; a repo manager that is
    // never called is the honest stand-in for one.
    repos: {} as unknown as RpcDeps['repos'],
    workspaceDir: dir,
  };

  return {
    store,
    deps,
    events,
    dir,
    orchestrator,
    scheduler,
    call: <T>(method: string, params: unknown = {}) => dispatch(method, params, deps) as Promise<T>,
  };
}

let h: Harness;

afterEach(async () => {
  if (!h) return;
  h.scheduler.stop();
  await h.orchestrator.shutdown();
  h.store.close();
  rmSync(h.dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ */

describe('provider selection', () => {
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('starts on the shipped default with nothing stored', async () => {
    const view = await h.call<{ configured: string; overridden: boolean; lobstack: { hasKey: boolean } }>(
      'provider.get',
    );
    expect(view.configured).toBe('copilot');
    expect(view.overridden).toBe(false);
    expect(view.lobstack.hasKey).toBe(false);
  });

  it('stores a key and never hands it back', async () => {
    const secret = 'lsk_live_this_must_never_be_echoed';
    const res = await h.call<{ provider: { engine: string; lobstack: { hasKey: boolean; keyHint: string } } }>(
      'provider.set',
      { engine: 'lobstack', apiKey: secret, baseUrl: REFUSED },
    );

    expect(res.provider.engine).toBe('lobstack');
    expect(res.provider.lobstack.hasKey).toBe(true);
    // The whole reply, not just the field a careless assertion would check.
    expect(JSON.stringify(res)).not.toContain(secret);
    expect(res.provider.lobstack.keyHint).toBe('••••hoed');
  });

  it('keeps the key on disk encrypted, and out of the settings file', async () => {
    const secret = 'lsk_live_encrypted_at_rest_please';
    await h.call('provider.set', { engine: 'lobstack', apiKey: secret, baseUrl: REFUSED });

    const vaultRaw = readFileSync(join(h.dir, 'vault.json'), 'utf8');
    expect(vaultRaw).not.toContain(secret);

    const settingsRaw = readFileSync(join(h.dir, 'provider.json'), 'utf8');
    expect(settingsRaw).not.toContain(secret);
    expect(readProviderSettings(join(h.dir, 'provider.json')).engine).toBe('lobstack');
  });

  it('switching away and back keeps the stored key', async () => {
    await h.call('provider.set', { engine: 'lobstack', apiKey: 'lsk_live_keepme', baseUrl: REFUSED });
    await h.call('provider.set', { engine: 'copilot' });

    // No apiKey field at all: the client is saying nothing about the key.
    const back = await h.call<{ provider: { lobstack: { hasKey: boolean } } }>('provider.set', {
      engine: 'lobstack',
      baseUrl: REFUSED,
    });
    expect(back.provider.lobstack.hasKey).toBe(true);
  });

  it('an explicit empty key forgets it, which undefined must not', async () => {
    await h.call('provider.set', { engine: 'lobstack', apiKey: 'lsk_live_forgetme', baseUrl: REFUSED });
    const cleared = await h.call<{ provider: { lobstack: { hasKey: boolean } } }>('provider.set', {
      engine: 'lobstack',
      apiKey: '',
      baseUrl: REFUSED,
    });
    expect(cleared.provider.lobstack.hasKey).toBe(false);
  });

  it('carries BYOK vendor and base URL', async () => {
    const res = await h.call<{ provider: { engine: string; byok: { vendor: string; baseUrl: string } } }>(
      'provider.set',
      { engine: 'byok', vendor: 'anthropic', apiKey: 'sk-ant-test', baseUrl: REFUSED },
    );
    expect(res.provider.engine).toBe('byok');
    expect(res.provider.byok.vendor).toBe('anthropic');
    expect(res.provider.byok.baseUrl).toBe(REFUSED);
  });

  it('reports a rejected credential rather than throwing', async () => {
    // Nothing is listening on port 1, so auth() fails at the network. The swap
    // still has to succeed and the failure has to arrive as an AuthStatus —
    // that string is what the sign-in screen renders verbatim.
    const res = await h.call<{ auth: { authenticated: boolean; detail: string } }>('provider.set', {
      engine: 'byok',
      vendor: 'openai',
      apiKey: 'sk-bad',
      baseUrl: REFUSED,
    });
    expect(res.auth.authenticated).toBe(false);
    expect(res.auth.detail.length).toBeGreaterThan(0);
  });

  it('tells every connected client the engine changed', async () => {
    await h.call('provider.set', { engine: 'lobstack', apiKey: 'lsk_live_x', baseUrl: REFUSED });
    expect(h.events.some((e) => e.event === 'provider.changed')).toBe(true);
  });

  it('forgets every persisted runtime session id', async () => {
    // A thread with a live session from the outgoing engine.
    const bot = h.store.bots.list()[0]!;
    const dm = h.store.channels.dmFor(bot.id, bot.name);
    const thread = h.store.threads.create({ channelId: dm.id, botId: bot.id, title: 'before' });
    h.store.threads.setRuntimeSession(thread.id, 'session-minted-by-the-old-engine');
    expect(h.store.threads.withRuntimeSessions()).toHaveLength(1);

    await h.call('provider.set', { engine: 'lobstack', apiKey: 'lsk_live_x', baseUrl: REFUSED });

    expect(h.store.threads.withRuntimeSessions()).toHaveLength(0);
    // The conversation itself survives. Only the engine's hidden state is gone.
    expect(h.store.threads.require(thread.id).title).toBe('before');
  });

  it('refuses while a bot is working', async () => {
    const bot = h.store.bots.list()[0]!;
    const dm = h.store.channels.dmFor(bot.id, bot.name);
    const thread = h.store.threads.create({ channelId: dm.id, botId: bot.id, title: 't' });
    const message = h.store.messages.create({
      threadId: thread.id,
      authorKind: 'bot',
      authorId: bot.id,
      bodyMd: '',
    });
    const run = h.store.runs.create({
      threadId: thread.id,
      botId: bot.id,
      messageId: message.id,
      prompt: 'still going', initiator: 'person'
    });
    // A new run is born `queued`, which `runs.active()` deliberately does not
    // count — it counts the two states that survive a restart. `awaiting_approval`
    // is the one that matters here: a run parked on a question a human has not
    // answered is exactly the long-lived case a swap must not walk into.
    h.store.runs.setStatus(run.id, 'awaiting_approval');

    await expect(
      h.call('provider.set', { engine: 'lobstack', apiKey: 'lsk_live_x' }),
    ).rejects.toThrow(/working right now/i);
  });
});

describe('a launch flag outranks the stored setting', () => {
  beforeEach(async () => {
    h = await makeHarness(['--engine=mock']);
  });

  it('says the picker is inert', async () => {
    const view = await h.call<{ engine: string; overridden: boolean }>('provider.get');
    expect(view.overridden).toBe(true);
    expect(view.engine).toBe('mock');
  });

  it('refuses to pretend a change took effect', async () => {
    // Writing the file while the running engine stayed put is the silent no-op
    // this guard exists to prevent — every automated path here passes
    // --engine=mock, and one of them quietly switching to a paid engine is the
    // failure that costs money rather than time.
    await expect(h.call('provider.set', { engine: 'lobstack' })).rejects.toThrow(/launch flag/i);
  });
});

describe('the Gateway base URL accepts what people actually paste', () => {
  beforeEach(async () => {
    h = await makeHarness();
  });

  /*
   * The real bug, from a real install. `provider.json` on the author's own
   * machine held "https://www.lobstack.ai/api/gateway/v1" — the string our
   * docs hand you for an OpenAI SDK's `baseURL` — and the adapter appends its
   * own path to it, so every credential check went to
   * .../api/gateway/v1/api/v1/usage and came back 404. The UI reported "Could
   * not reach the Lobstack Gateway", which points anywhere but at the field.
   */
  it('strips the API path the docs hand out for an SDK', async () => {
    const res = await h.call<{ provider: { lobstack: { baseUrl: string } } }>('provider.set', {
      engine: 'lobstack',
      apiKey: 'lsk_live_x',
      baseUrl: 'https://www.lobstack.ai/api/gateway/v1',
    });
    expect(res.provider.lobstack.baseUrl).toBe('https://www.lobstack.ai');
  });

  it.each([
    ['https://www.lobstack.ai/api/gateway/v1/', 'https://www.lobstack.ai'],
    ['https://www.lobstack.ai/api/gateway', 'https://www.lobstack.ai'],
    ['https://www.lobstack.ai/api/v1', 'https://www.lobstack.ai'],
    ['https://www.lobstack.ai/v1', 'https://www.lobstack.ai'],
    ['https://www.lobstack.ai', 'https://www.lobstack.ai'],
    ['  https://www.lobstack.ai//  ', 'https://www.lobstack.ai'],
  ])('%s -> %s', async (input, expected) => {
    const res = await h.call<{ provider: { lobstack: { baseUrl: string } } }>('provider.set', {
      engine: 'lobstack',
      apiKey: 'lsk_live_x',
      baseUrl: input,
    });
    expect(res.provider.lobstack.baseUrl).toBe(expected);
  });

  /*
   * A self-hosted Gateway behind a path prefix is a real deployment, not a
   * mistake. Only the suffixes this product itself publishes are treated as
   * noise; everything else in the path survives.
   */
  it('keeps a genuine path prefix on a self-hosted Gateway', async () => {
    const res = await h.call<{ provider: { lobstack: { baseUrl: string } } }>('provider.set', {
      engine: 'lobstack',
      apiKey: 'lsk_live_x',
      baseUrl: 'https://gw.example.com/lobstack',
    });
    expect(res.provider.lobstack.baseUrl).toBe('https://gw.example.com/lobstack');
  });

  it('strips our suffix from a self-hosted host too', async () => {
    const res = await h.call<{ provider: { lobstack: { baseUrl: string } } }>('provider.set', {
      engine: 'lobstack',
      apiKey: 'lsk_live_x',
      baseUrl: 'https://gw.example.com/lobstack/api/gateway/v1',
    });
    expect(res.provider.lobstack.baseUrl).toBe('https://gw.example.com/lobstack');
  });

  it('falls back to the shipped default rather than storing something unusable', async () => {
    const res = await h.call<{ provider: { lobstack: { baseUrl: string } } }>('provider.set', {
      engine: 'lobstack',
      apiKey: 'lsk_live_x',
      baseUrl: 'not a url',
    });
    expect(res.provider.lobstack.baseUrl).toBe(DEFAULT_LOBSTACK_BASE_URL);
  });
});
