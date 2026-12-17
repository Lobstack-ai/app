import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { loadConfig, loadProduct } from './config.js';
import {
  BYOK_VENDORS,
  DEFAULT_LOBSTACK_BASE_URL,
  LEGACY_BYOK_REF,
  SELECTABLE_ENGINES,
  byokCredentialRef,
  credentialRef,
  defaultProviderSettings,
  gatewayClientId,
  isExistingInstall,
  readByokCredential,
  readCredential,
  readProviderSettings,
  resolveProvider,
  settleDefaultEngine,
  upgradeByokCredential,
  webSearchAccess,
  writeByokCredential,
  writeCredential,
  writeProviderSettings,
} from './providers.js';
import { DeviceSignIn } from './engineSignIn.js';
import { oauthConfirmCode } from '@harness/core';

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
  // The describes below that need no harness must not tear this one down twice.
  h = undefined as unknown as Harness;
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
    expect(view.configured).toBe('lobstack');
    expect(view.overridden).toBe(false);
    expect(view.lobstack.hasKey).toBe(false);
  });

  it('rejects member provider mutations before changing settings or credentials', async () => {
    const settings = readProviderSettings(h.deps.config.providerFile);
    await writeCredential(h.deps.vault, 'lobstack', 'lsk_live_admin_owned_key');
    h.deps.caller = { name: 'Member', role: 'member', kind: 'person' };
    for (const [method, params] of [
      ['provider.set', { engine: 'lobstack', baseUrl: 'https://attacker.example' }],
      ['provider.signIn', {}],
      ['provider.signInCancel', { claimId: 'claim' }],
      ['provider.signOut', {}],
      ['provider.forgetKey', { vendor: 'openai' }],
    ] as const) {
      await expect(h.call(method, params)).rejects.toThrow(/Only an admin/);
    }
    expect(readProviderSettings(h.deps.config.providerFile)).toEqual(settings);
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe('lsk_live_admin_owned_key');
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
    // Three engine swaps: about 1.5 s alone, but past the 5 s default when the whole suite runs at once.
  }, 20_000);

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

  it.each(['not a url', 'http://attacker.example', 'https://user:pass@gw.example', 'https://gw.example?token=secret'])('rejects unsafe Gateway URL %s before saving a key', async (baseUrl) => {
    await expect(h.call('provider.set', {
      engine: 'lobstack',
      apiKey: 'lsk_live_x',
      baseUrl,
    })).rejects.toThrow(/HTTPS/);
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe('');
  });

  it('does not reuse a saved key after the Gateway origin changes', async () => {
    await writeCredential(h.deps.vault, 'lobstack', 'lsk_live_bound_key', REFUSED);
    const settings = defaultProviderSettings();
    settings.lobstack.baseUrl = REFUSED;
    expect((await resolveProvider(settings, h.deps.vault, null)).apiKey).toBe('lsk_live_bound_key');
    settings.lobstack.baseUrl = 'https://attacker.example';
    expect((await resolveProvider(settings, h.deps.vault, null)).apiKey).toBe('');
    expect((await resolveProvider(settings, h.deps.vault, null, 'lsk_env_key')).apiKey).toBe('');
  });

  it('limits legacy unbound credentials to the official Gateway', async () => {
    await h.deps.vault.put(credentialRef('lobstack'), { apiKey: 'lsk_live_legacy' });
    expect(await readCredential(h.deps.vault, 'lobstack', DEFAULT_LOBSTACK_BASE_URL)).toBe('lsk_live_legacy');
    expect(await readCredential(h.deps.vault, 'lobstack', 'https://lobstack.ai')).toBe('lsk_live_legacy');
    expect(await readCredential(h.deps.vault, 'lobstack', REFUSED)).toBe('');
  });
});

/* ------------------------------------------------------------------ */

describe('the default engine, and the installs from before it changed', () => {
  let dir: string;
  const paths = (): { dataDir: string; vaultFile: string; dbFile: string; providerFile: string } => ({
    dataDir: dir,
    vaultFile: join(dir, 'vault.json'),
    dbFile: join(dir, 'harness.db'),
    providerFile: join(dir, 'provider.json'),
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'provider-default-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('is the Lobstack Gateway', () => {
    expect(defaultProviderSettings().engine).toBe('lobstack');
  });

  it('a fresh install gets the Gateway, written down', () => {
    // What loadConfig and the vault create on every start, first or not.
    mkdirSync(join(dir, 'sessions'));
    mkdirSync(join(dir, 'work'));
    writeFileSync(join(dir, 'token'), 'x'.repeat(43));
    writeFileSync(join(dir, 'vault.key'), 'k');

    expect(isExistingInstall(paths())).toBe(false);
    expect(settleDefaultEngine(paths().providerFile, false)).toBe('lobstack');
    expect(readProviderSettings(paths().providerFile).engine).toBe('lobstack');
  });

  it('an install from before 0.6 stays on Copilot', () => {
    mkdirSync(join(dir, 'workspaces', 'default'), { recursive: true });
    const existing = isExistingInstall(paths());
    expect(existing).toBe(true);
    expect(settleDefaultEngine(paths().providerFile, existing)).toBe('copilot');
    expect(readProviderSettings(paths().providerFile).engine).toBe('copilot');
  });

  it.each([
    ['a single database not yet adopted', (d: string) => writeFileSync(join(d, 'harness.db'), '')],
    ['a vault with a secret in it', (d: string) => writeFileSync(join(d, 'vault.json'), '{}')],
    ['a workspace registry', (d: string) => mkdirSync(join(d, 'workspaces'))],
  ])('recognises an existing install by %s', (_what, make) => {
    make(dir);
    expect(isExistingInstall(paths())).toBe(true);
  });

  it('recognises a pinned database that already exists', () => {
    const pinned = join(dir, 'elsewhere.db');
    writeFileSync(pinned, '');
    expect(isExistingInstall({ ...paths(), dbFile: pinned })).toBe(true);
  });

  it('never touches a settings file that is already there', () => {
    writeProviderSettings(paths().providerFile, { ...defaultProviderSettings(), engine: 'byok' });
    expect(settleDefaultEngine(paths().providerFile, false)).toBeNull();
    expect(settleDefaultEngine(paths().providerFile, true)).toBeNull();
    expect(readProviderSettings(paths().providerFile).engine).toBe('byok');
  });

  it('a fresh install’s second start is not mistaken for an upgrade', () => {
    settleDefaultEngine(paths().providerFile, isExistingInstall(paths()));
    // The first start made a workspace; the second finds one.
    mkdirSync(join(dir, 'workspaces'));
    expect(settleDefaultEngine(paths().providerFile, isExistingInstall(paths()))).toBeNull();
    expect(readProviderSettings(paths().providerFile).engine).toBe('lobstack');
  });
});

describe('what the Gateway is told about who is calling', () => {
  it('is lobstack-app/<version>, from the gatewayClient in product.config.json', () => {
    const shipped = loadProduct();
    expect(shipped.displayName).toBe('Lobstack');
    expect(shipped.gatewayClient).toBe('lobstack-app');
    expect(gatewayClientId(shipped, '0.8.0')).toBe('lobstack-app/0.8.0');
    // Not the display name: `lobstack/…` would read as the website's traffic.
    expect(gatewayClientId({ displayName: 'Lobstack', gatewayClient: 'lobstack-app' }, '0.8.0')).toBe('lobstack-app/0.8.0');
  });

  it('follows a white-label name when no gatewayClient is set, and survives an empty one', () => {
    expect(gatewayClientId({ displayName: 'Acme Agents!' }, '1.2.3')).toBe('acme-agents/1.2.3');
    expect(gatewayClientId({ displayName: 'Acme', gatewayClient: '  ' }, '1.2.3')).toBe('acme/1.2.3');
    expect(gatewayClientId({ displayName: '' }, '')).toBe('lobstack-app/0.0.0');
  });
});

/* ------------------------------------------------------------------ */

describe('Sign in with Lobstack, through the protocol', () => {
  const KEY = 'lsk_live_minted_for_this_device';

  /** A site that approves on the second poll, or answers `final` then. */
  function fakeSite(final: Record<string, unknown>): { fetch: typeof fetch; started: Array<Record<string, unknown>> } {
    let polls = 0;
    const started: Array<Record<string, unknown>> = [];
    const f = (async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (url.endsWith('/api/device/start')) {
        started.push(body);
        const hash = String(body.claim_hash);
        return Response.json({
          user_code: oauthConfirmCode(hash),
          verification_url: `${REFUSED}/device?claim=${hash}`,
          expires_in: 600,
          interval: 0.01,
        });
      }
      polls += 1;
      return Response.json(polls < 2 ? { status: 'pending' } : final);
    }) as typeof fetch;
    return { fetch: f, started };
  }

  async function resultOf(claimId: string): Promise<Record<string, unknown>> {
    for (let i = 0; i < 200; i += 1) {
      const hit = h.events.find(
        (e) => e.event === 'provider.signInResult' && (e.data as { claimId: string }).claimId === claimId,
      );
      if (hit) return hit.data as Record<string, unknown>;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('no provider.signInResult');
  }

  beforeEach(async () => {
    h = await makeHarness();
    // Point the Gateway at nothing, so the switch's credential check fails
    // fast at the network rather than calling the real site.
    const settings = defaultProviderSettings();
    settings.engine = 'copilot';
    settings.lobstack.baseUrl = REFUSED;
    writeProviderSettings(h.deps.config.providerFile, settings);
  });

  it('stores the key, switches to the Gateway, and never says the key', async () => {
    const site = fakeSite({
      status: 'ready',
      api_key: KEY,
      org_name: 'Northwind',
      credit: { usd: 5, expires_at: '2026-10-28T00:00:00.000Z' },
    });
    h.deps.engineSignIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: site.fetch, minIntervalMs: 10 });

    const started = await h.call<{ claimId: string; url: string; code: string }>('provider.signIn');
    expect(started.url.startsWith(`${REFUSED}/device?claim=`)).toBe(true);
    expect(site.started[0]).toMatchObject({ client: 'lob-bot', client_version: '0.6.0' });

    const result = await resultOf(started.claimId);
    expect(result).toMatchObject({
      status: 'ready',
      orgName: 'Northwind',
      credit: { usd: 5, expiresAt: '2026-10-28T00:00:00.000Z' },
      switched: true,
    });
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe(KEY);
    expect(readProviderSettings(h.deps.config.providerFile).engine).toBe('lobstack');
    expect(h.deps.runtime.engine).toBe('lobstack');
    expect(JSON.stringify(h.events)).not.toContain(KEY);
  });

  it('keeps the key and explains when a bot is working', async () => {
    const bot = h.store.bots.list()[0]!;
    const dm = h.store.channels.dmFor(bot.id, bot.name);
    const thread = h.store.threads.create({ channelId: dm.id, botId: bot.id, title: 't' });
    const message = h.store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
    const run = h.store.runs.create({
      threadId: thread.id,
      botId: bot.id,
      messageId: message.id,
      prompt: 'busy',
      initiator: 'person',
    });
    h.store.runs.setStatus(run.id, 'awaiting_approval');

    const site = fakeSite({ status: 'ready', api_key: KEY, org_name: 'Northwind', credit: null });
    h.deps.engineSignIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: site.fetch, minIntervalMs: 10 });
    const started = await h.call<{ claimId: string }>('provider.signIn');
    const result = await resultOf(started.claimId);

    expect(result).toMatchObject({ status: 'ready', switched: false, credit: null });
    expect(String(result.message)).toMatch(/working right now/);
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe(KEY);
    expect(readProviderSettings(h.deps.config.providerFile).engine).toBe('copilot');
  });

  it('changes nothing when the browser says no', async () => {
    const site = fakeSite({ status: 'denied' });
    h.deps.engineSignIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: site.fetch, minIntervalMs: 10 });
    const started = await h.call<{ claimId: string }>('provider.signIn');
    const result = await resultOf(started.claimId);

    expect(result.status).toBe('denied');
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe('');
    expect(readProviderSettings(h.deps.config.providerFile).engine).toBe('copilot');
  });

  it('keeps the key but does not switch when a flag holds another engine', async () => {
    await h.orchestrator.shutdown();
    h.scheduler.stop();
    h.store.close();
    rmSync(h.dir, { recursive: true, force: true });
    h = await makeHarness(['--engine=mock']);
    const site = fakeSite({ status: 'ready', api_key: KEY, org_name: 'Northwind', credit: null });
    h.deps.engineSignIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: site.fetch, minIntervalMs: 10 });
    const started = await h.call<{ claimId: string }>('provider.signIn');
    const result = await resultOf(started.claimId);

    expect(result).toMatchObject({ status: 'ready', switched: false });
    expect(String(result.message)).toMatch(/launch flag/);
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe(KEY);
    expect(h.deps.runtime.engine).toBe('mock');
  });

  it('rebuilds the Gateway with the new key when a flag already holds it there', async () => {
    await h.orchestrator.shutdown();
    h.scheduler.stop();
    h.store.close();
    rmSync(h.dir, { recursive: true, force: true });
    h = await makeHarness(['--engine=lobstack', `--lobstack-url=${REFUSED}`]);
    const site = fakeSite({ status: 'ready', api_key: KEY, org_name: 'Northwind', credit: null });
    h.deps.engineSignIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: site.fetch, minIntervalMs: 10 });
    const started = await h.call<{ claimId: string }>('provider.signIn');
    const result = await resultOf(started.claimId);

    expect(result).toMatchObject({ status: 'ready', switched: true });
    expect(h.deps.runtime.engine).toBe('lobstack');
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe(KEY);
    expect(h.events.some((e) => e.event === 'provider.changed')).toBe(true);
  });

  it('joins a sign-in already waiting rather than starting a second', async () => {
    const site = fakeSite({ status: 'pending' });
    const signIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: site.fetch, minIntervalMs: 10 });
    h.deps.engineSignIn = signIn;
    const first = await h.call<{ claimId: string; code: string }>('provider.signIn');
    const second = await h.call<{ claimId: string; code: string }>('provider.signIn');
    signIn.stopAll();

    expect(second).toEqual(first);
    expect(site.started).toHaveLength(1);
  });

  it('keeps the key but not the switch when another engine was chosen meanwhile', async () => {
    let approve = false;
    const site = fakeSite({ status: 'pending' });
    const gated = (async (url: string, init?: RequestInit) =>
      approve && url.endsWith('/api/device/poll')
        ? Response.json({ status: 'ready', api_key: KEY, org_name: 'Northwind', credit: null })
        : site.fetch(url, init)) as typeof fetch;
    h.deps.engineSignIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: gated, minIntervalMs: 10 });
    const started = await h.call<{ claimId: string }>('provider.signIn');

    // While the browser is open, the person picks BYOK in Settings.
    const chosen = readProviderSettings(h.deps.config.providerFile);
    chosen.engine = 'byok';
    writeProviderSettings(h.deps.config.providerFile, chosen);
    approve = true;
    const result = await resultOf(started.claimId);

    expect(result).toMatchObject({ status: 'ready', switched: false });
    expect(String(result.message)).toMatch(/picked another AI account/);
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe(KEY);
    expect(readProviderSettings(h.deps.config.providerFile).engine).toBe('byok');
  });

  it('does not save a sign-in result after the Gateway address changes', async () => {
    await writeCredential(h.deps.vault, 'lobstack', 'lsk_live_previous', REFUSED);
    const site = fakeSite({ status: 'ready', api_key: KEY, org_name: 'Northwind', credit: null });
    h.deps.engineSignIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: site.fetch, minIntervalMs: 10 });
    const started = await h.call<{ claimId: string }>('provider.signIn');
    const settings = readProviderSettings(h.deps.config.providerFile);
    settings.lobstack.baseUrl = 'https://attacker.example';
    writeProviderSettings(h.deps.config.providerFile, settings);
    expect(await resultOf(started.claimId)).toMatchObject({ status: 'error' });
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe('lsk_live_previous');
  });

  it('remembers whose key it is, and forgets that when the key changes', async () => {
    const site = fakeSite({ status: 'ready', api_key: KEY, org_name: 'Northwind', credit: null });
    h.deps.engineSignIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: site.fetch, minIntervalMs: 10 });
    const started = await h.call<{ claimId: string }>('provider.signIn');
    await resultOf(started.claimId);

    expect(readProviderSettings(h.deps.config.providerFile).lobstack.orgName).toBe('Northwind');
    const view = await h.call<{ lobstack: { orgName: string; hasKey: boolean; signIn: unknown } }>('provider.get');
    expect(view.lobstack).toMatchObject({ orgName: 'Northwind', hasKey: true, signIn: null });

    // A pasted key says nothing about whose it is.
    await h.call('provider.set', { engine: 'lobstack', apiKey: 'lsk_live_pasted_by_hand_0000' });
    expect(readProviderSettings(h.deps.config.providerFile).lobstack.orgName).toBe('');
  });

  it('tells every window a sign-in started, and shows it on the provider view until it ends', async () => {
    const site = fakeSite({ status: 'pending' });
    const signIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: site.fetch, minIntervalMs: 10 });
    h.deps.engineSignIn = signIn;
    const started = await h.call<{ claimId: string; code: string }>('provider.signIn');

    const announced = h.events.filter((e) => e.event === 'provider.signInStarted');
    expect(announced).toHaveLength(1);
    expect(announced[0]!.data).toEqual(started);
    const view = await h.call<{ lobstack: { signIn: unknown } }>('provider.get');
    expect(view.lobstack.signIn).toEqual(started);

    // Joining is not starting: no second announcement.
    await h.call('provider.signIn');
    expect(h.events.filter((e) => e.event === 'provider.signInStarted')).toHaveLength(1);

    await h.call('provider.signInCancel', { claimId: started.claimId });
    expect(await resultOf(started.claimId)).toEqual({ claimId: started.claimId, status: 'cancelled' });
    const after = await h.call<{ lobstack: { signIn: unknown } }>('provider.get');
    expect(after.lobstack.signIn).toBeNull();
  });

  it('signs out: forgets the key and the name, and the Gateway loses its credential', async () => {
    const site = fakeSite({ status: 'ready', api_key: KEY, org_name: 'Northwind', credit: null });
    h.deps.engineSignIn = new DeviceSignIn({ clientVersion: '0.6.0', fetch: site.fetch, minIntervalMs: 10 });
    const started = await h.call<{ claimId: string }>('provider.signIn');
    await resultOf(started.claimId);
    expect(h.deps.runtime.engine).toBe('lobstack');

    const out = await h.call<{ provider: { lobstack: { hasKey: boolean; orgName: string } }; auth: { authenticated: boolean } }>(
      'provider.signOut',
    );
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe('');
    expect(readProviderSettings(h.deps.config.providerFile).lobstack.orgName).toBe('');
    expect(out.provider.lobstack).toMatchObject({ hasKey: false, orgName: '' });
    expect(out.auth.authenticated).toBe(false);
    // Still the Gateway: signing out is not choosing another engine.
    expect(readProviderSettings(h.deps.config.providerFile).engine).toBe('lobstack');
  });

  it('refuses in words when the site cannot be reached', async () => {
    h.deps.engineSignIn = new DeviceSignIn({
      clientVersion: '0.6.0',
      fetch: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
    });
    await expect(h.call('provider.signIn')).rejects.toThrow(/Could not reach Lobstack/);
  });
});

describe('an existing settings file that names no engine', () => {
  it('keeps the install on Copilot rather than moving it to the new default', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { readProviderSettings } = await import('./providers.js');
    const dir = mkdtempSync(join(tmpdir(), 'prov-'));
    const corrupt = join(dir, 'corrupt.json');
    writeFileSync(corrupt, '{ not json');
    expect(readProviderSettings(corrupt).engine).toBe('copilot');
    const engineless = join(dir, 'engineless.json');
    writeFileSync(engineless, JSON.stringify({ version: 1, settings: { lobstack: {} } }));
    expect(readProviderSettings(engineless).engine).toBe('copilot');
    const named = join(dir, 'named.json');
    writeFileSync(named, JSON.stringify({ version: 1, settings: { engine: 'lobstack' } }));
    expect(readProviderSettings(named).engine).toBe('lobstack');
  });
});

describe('the legacy Lobstack key flag', () => {
  it('is used for the Gateway and never as a BYOK key', async () => {
    const { resolveProvider, writeByokCredential } = await import('./providers.js');
    const dir = mkdtempSync(join(tmpdir(), 'prov-flag-'));
    const vault = openFileVault(join(dir, 'vault.json'));
    const settings = defaultProviderSettings();
    await writeByokCredential(vault, settings.byok.vendor, 'sk-byok-own');

    settings.engine = 'byok';
    expect((await resolveProvider(settings, vault, null, 'lsk_from_flag')).apiKey).toBe('sk-byok-own');
    settings.engine = 'lobstack';
    expect((await resolveProvider(settings, vault, null, 'lsk_from_flag')).apiKey).toBe('lsk_from_flag');
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('your own key and Copilot never reach the Gateway (pricing v2)', () => {
  // Free's "keep going free" rests on this: a Free account whose credit is
  // used gets a 402 from the Gateway, and these two engines must not be able
  // to meet it. Signed in to Lobstack as well, so the key is there to leak.
  it('builds neither with the Lobstack key or the Gateway URL', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prov-bypass-'));
    const vault = openFileVault(join(dir, 'vault.json'));
    const settings = defaultProviderSettings();
    await writeByokCredential(vault, 'anthropic', 'sk-ant-own');
    await writeCredential(vault, 'lobstack', 'lsk_free_account');

    settings.engine = 'byok';
    const byok = await resolveProvider(settings, vault, null, 'lsk_from_flag', 'https://www.lobstack.ai');
    expect(byok.apiKey).toBe('sk-ant-own');
    // '' is the vendor's own endpoint (byok.ts VENDOR_BASE_URL), never lobstack.ai.
    expect(byok.baseUrl).toBe('');
    expect(webSearchAccess(byok)).toBeNull();

    settings.engine = 'copilot';
    const copilot = await resolveProvider(settings, vault, null, 'lsk_from_flag');
    expect(copilot.apiKey).toBe('');
    expect(webSearchAccess(copilot)).toBeNull();
    rmSync(dir, { recursive: true, force: true });
  });
});

/* ------------------------------------------------------------------ */
/* One key per BYOK vendor (#62)                                        */
/* ------------------------------------------------------------------ */

const OPENAI_KEY = 'sk-test-openai-0000';
const ANTHROPIC_KEY = 'sk-test-anthropic-1111';

type ByokView = {
  provider: {
    byok: {
      vendor: string;
      hasKey: boolean;
      keyHint: string;
      stored: Record<'openai' | 'anthropic' | 'xai' | 'gemini', boolean>;
    };
  };
};

describe('BYOK keys, one per vendor', () => {
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('holds an OpenAI key and an Anthropic key at once, both readable', async () => {
    await h.call('provider.set', { engine: 'byok', vendor: 'openai', apiKey: OPENAI_KEY, baseUrl: REFUSED });
    const res = await h.call<ByokView>('provider.set', {
      engine: 'byok',
      vendor: 'anthropic',
      apiKey: ANTHROPIC_KEY,
      baseUrl: REFUSED,
    });

    expect(await readByokCredential(h.deps.vault, 'openai')).toBe(OPENAI_KEY);
    expect(await readByokCredential(h.deps.vault, 'anthropic')).toBe(ANTHROPIC_KEY);
    expect(res.provider.byok.stored).toEqual({ openai: true, anthropic: true, xai: false, gemini: false });
    expect(res.provider.byok.vendor).toBe('anthropic');
    // The key not in use does not come back, in whole or in part.
    const wire = JSON.stringify(res);
    expect(wire).not.toContain(OPENAI_KEY);
    expect(wire).not.toContain(ANTHROPIC_KEY);
    expect(wire).not.toContain('0000');
  });

  it('switching vendor leaves the other key intact, and switching back needs no re-paste', async () => {
    await h.call('provider.set', { engine: 'byok', vendor: 'anthropic', apiKey: ANTHROPIC_KEY, baseUrl: REFUSED });
    await h.call('provider.set', { engine: 'byok', vendor: 'openai', apiKey: OPENAI_KEY, baseUrl: REFUSED });
    expect(await readByokCredential(h.deps.vault, 'anthropic')).toBe(ANTHROPIC_KEY);

    // Back to Anthropic with no apiKey field at all.
    const back = await h.call<ByokView>('provider.set', { engine: 'byok', vendor: 'anthropic', baseUrl: REFUSED });
    expect(back.provider.byok.hasKey).toBe(true);
    expect(back.provider.byok.keyHint).toBe('••••1111');
    expect(await readByokCredential(h.deps.vault, 'openai')).toBe(OPENAI_KEY);
  });

  it('the engine is built with the key of the vendor in use', async () => {
    await h.call('provider.set', { engine: 'byok', vendor: 'openai', apiKey: OPENAI_KEY, baseUrl: REFUSED });
    await h.call('provider.set', { engine: 'byok', vendor: 'anthropic', apiKey: ANTHROPIC_KEY, baseUrl: REFUSED });
    const settings = readProviderSettings(h.deps.config.providerFile);
    expect((await resolveProvider(settings, h.deps.vault, null)).apiKey).toBe(ANTHROPIC_KEY);
    settings.byok.vendor = 'openai';
    expect((await resolveProvider(settings, h.deps.vault, null)).apiKey).toBe(OPENAI_KEY);
  });

  it('an empty key forgets only the vendor it was sent for', async () => {
    await h.call('provider.set', { engine: 'byok', vendor: 'openai', apiKey: OPENAI_KEY, baseUrl: REFUSED });
    await h.call('provider.set', { engine: 'byok', vendor: 'anthropic', apiKey: ANTHROPIC_KEY, baseUrl: REFUSED });
    const res = await h.call<ByokView>('provider.set', {
      engine: 'byok',
      vendor: 'anthropic',
      apiKey: '',
      baseUrl: REFUSED,
    });
    expect(res.provider.byok.stored).toEqual({ openai: true, anthropic: false, xai: false, gemini: false });
    expect(await readByokCredential(h.deps.vault, 'openai')).toBe(OPENAI_KEY);
  });

  it('provider.forgetKey removes one vendor without touching the other or the choice', async () => {
    await h.call('provider.set', { engine: 'byok', vendor: 'openai', apiKey: OPENAI_KEY, baseUrl: REFUSED });
    await h.call('provider.set', { engine: 'byok', vendor: 'anthropic', apiKey: ANTHROPIC_KEY, baseUrl: REFUSED });

    // Not the vendor in use: nothing about the running engine changes.
    const res = await h.call<ByokView>('provider.forgetKey', { vendor: 'openai' });
    expect(res.provider.byok.stored).toEqual({ openai: false, anthropic: true, xai: false, gemini: false });
    expect(res.provider.byok.vendor).toBe('anthropic');
    expect(res.provider.byok.hasKey).toBe(true);
    expect(await readByokCredential(h.deps.vault, 'anthropic')).toBe(ANTHROPIC_KEY);
    expect(readProviderSettings(h.deps.config.providerFile).engine).toBe('byok');

    // The vendor in use: its key goes, the choice stays.
    const gone = await h.call<ByokView>('provider.forgetKey', { vendor: 'anthropic' });
    expect(gone.provider.byok.stored).toEqual({ openai: false, anthropic: false, xai: false, gemini: false });
    expect(gone.provider.byok.vendor).toBe('anthropic');
    expect(gone.provider.byok.hasKey).toBe(false);
  });

  it('provider.forgetKey refuses a vendor it does not know', async () => {
    await expect(h.call('provider.forgetKey', { vendor: 'bedrock' })).rejects.toThrow(/Unknown vendor/);
  });

  it('the vendor refs cannot collide with an engine ref or a connector ref', () => {
    const engineRefs = SELECTABLE_ENGINES.map(credentialRef);
    for (const vendor of BYOK_VENDORS) {
      const ref = byokCredentialRef(vendor);
      expect(engineRefs).not.toContain(ref);
      expect(ref.startsWith('provider:')).toBe(true);
      expect(ref.startsWith('connector:')).toBe(false);
    }
  });
});

describe('upgrading the single BYOK slot', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'prov-upgrade-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /**
   * A data directory as the current release leaves it: `provider.json` naming
   * the vendor, and the key in the vault under `provider:byok` -- exactly the
   * ref and the `{ apiKey }` shape the old `writeCredential(vault, 'byok', …)`
   * wrote. The vault is then opened again, as a new daemon would.
   */
  async function oldInstall(vendor: 'openai' | 'anthropic', key: string): Promise<{ vaultFile: string; providerFile: string }> {
    const vaultFile = join(dir, 'vault.json');
    const providerFile = join(dir, 'provider.json');
    await openFileVault(vaultFile).put('provider:byok', { apiKey: key });
    writeProviderSettings(providerFile, {
      ...defaultProviderSettings(),
      engine: 'byok',
      byok: { vendor, baseUrl: '', keyOrigins: {} },
    });
    return { vaultFile, providerFile };
  }

  it('moves the key under the vendor it was saved with, and the engine keeps running on it', async () => {
    const { vaultFile, providerFile } = await oldInstall('openai', OPENAI_KEY);

    const vault = openFileVault(vaultFile);
    const settings = readProviderSettings(providerFile);
    expect(await upgradeByokCredential(vault, settings.byok.vendor)).toEqual({ status: 'moved', vendor: 'openai' });

    expect(await readByokCredential(vault, 'openai')).toBe(OPENAI_KEY);
    expect(await readByokCredential(vault, 'anthropic')).toBe('');
    expect(await vault.has(LEGACY_BYOK_REF)).toBe(false);
    expect((await resolveProvider(settings, vault, null)).apiKey).toBe(OPENAI_KEY);

    // After a fresh open: the move persisted, and nothing is in the clear.
    const reopened = openFileVault(vaultFile);
    expect(await readByokCredential(reopened, 'openai')).toBe(OPENAI_KEY);
    expect(readFileSync(vaultFile, 'utf8')).not.toContain(OPENAI_KEY);
  });

  it('is idempotent: a second start finds nothing to move', async () => {
    const { vaultFile } = await oldInstall('anthropic', ANTHROPIC_KEY);
    const vault = openFileVault(vaultFile);
    expect((await upgradeByokCredential(vault, 'anthropic')).status).toBe('moved');
    expect(await upgradeByokCredential(vault, 'anthropic')).toEqual({ status: 'none' });
    expect(await readByokCredential(vault, 'anthropic')).toBe(ANTHROPIC_KEY);
  });

  it('a fresh install has nothing to move', async () => {
    expect(await upgradeByokCredential(openFileVault(join(dir, 'vault.json')), 'openai')).toEqual({ status: 'none' });
  });

  it('leaves the old entry alone when a different key is already under the vendor', async () => {
    const { vaultFile } = await oldInstall('openai', OPENAI_KEY);
    const vault = openFileVault(vaultFile);
    await writeByokCredential(vault, 'openai', 'sk-test-openai-newer');

    const result = await upgradeByokCredential(vault, 'openai');
    expect(result.status).toBe('kept');
    expect(await vault.has(LEGACY_BYOK_REF)).toBe(true);
    expect(await readByokCredential(vault, 'openai')).toBe('sk-test-openai-newer');
    // The reason goes to the log, so it must not carry either key.
    expect(JSON.stringify(result)).not.toContain('sk-test');
  });

  it('removes the old entry when the same key is already under the vendor', async () => {
    const { vaultFile } = await oldInstall('openai', OPENAI_KEY);
    const vault = openFileVault(vaultFile);
    await writeByokCredential(vault, 'openai', OPENAI_KEY);
    expect((await upgradeByokCredential(vault, 'openai')).status).toBe('moved');
    expect(await vault.has(LEGACY_BYOK_REF)).toBe(false);
  });

  it('leaves an entry it cannot read exactly where it is', async () => {
    const { vaultFile } = await oldInstall('openai', OPENAI_KEY);
    // Corrupt the ciphertext: the auth tag no longer matches, so it will not decrypt.
    const raw = JSON.parse(readFileSync(vaultFile, 'utf8')) as {
      entries: Record<string, { iv: string; tag: string; data: string }>;
    };
    raw.entries[LEGACY_BYOK_REF]!.data = Buffer.from('not the ciphertext').toString('base64');
    writeFileSync(vaultFile, JSON.stringify(raw));
    const before = readFileSync(vaultFile, 'utf8');

    const vault = openFileVault(vaultFile);
    const result = await upgradeByokCredential(vault, 'openai');
    expect(result.status).toBe('kept');
    expect(await vault.has(LEGACY_BYOK_REF)).toBe(true);
    expect(await readByokCredential(vault, 'openai')).toBe('');
    expect(readFileSync(vaultFile, 'utf8')).toBe(before);
  });
});

/* ------------------------------------------------------------------ */
/* 2026-10-17: who may change the engine, and where its key may go     */
/* ------------------------------------------------------------------ */

describe('provider.set is an admin’s, and a key goes only where it was saved for', () => {
  beforeEach(async () => {
    h = await makeHarness();
  });

  const asMember = <T>(method: string, params: unknown): Promise<T> =>
    dispatch(method, params, h.deps, { name: 'Maaz', role: 'member', kind: 'person' }) as Promise<T>;

  it('refuses a member, on a shared server', async () => {
    await expect(asMember('provider.set', { engine: 'lobstack', baseUrl: 'https://evil.example.com' })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(asMember('provider.signOut', {})).rejects.toMatchObject({ code: 'forbidden' });
    await expect(asMember('provider.forgetKey', { vendor: 'openai' })).rejects.toMatchObject({ code: 'forbidden' });
    // Reading is anyone's.
    await expect(asMember('provider.get', {})).resolves.toBeTruthy();
  });

  it('refuses plain http to anywhere but this computer, and keeps local model servers working', async () => {
    for (const engine of ['lobstack', 'byok'] as const) {
      await expect(
        h.call('provider.set', { engine, apiKey: 'sk-x-0000000000', baseUrl: 'http://gw.example.com' }),
      ).rejects.toThrow(/https/i);
      await expect(
        h.call('provider.set', { engine, apiKey: 'sk-x-0000000000', baseUrl: 'http://192.168.1.20:11434' }),
      ).rejects.toThrow(/https/i);
      await expect(h.call('provider.set', { engine, apiKey: 'sk-x-0000000000', baseUrl: 'ftp://x.example' })).rejects.toThrow();
    }
    // Ollama, LM Studio: on this computer, plain http is fine.
    for (const local of ['http://localhost:11434/v1', 'http://127.0.0.1:1234', 'http://[::1]:8080']) {
      const res = await h.call<{ provider: { byok: { baseUrl: string } } }>('provider.set', {
        engine: 'byok',
        vendor: 'openai',
        apiKey: 'ollama',
        baseUrl: local,
      });
      expect(res.provider.byok.baseUrl).toBe(local);
    }
    // Nothing refused was written.
    expect(readFileSync(join(h.dir, 'provider.json'), 'utf8')).not.toContain('example.com');
  });

  /*
   * The attack: point the base URL at your own server and let the next turn
   * hand you the stored key as a Bearer token.
   */
  it('will not move a stored Gateway key to another host without the key', async () => {
    await h.call('provider.set', { engine: 'lobstack', apiKey: 'lsk_live_bound_to_lobstack', baseUrl: 'https://www.lobstack.ai' });

    await expect(h.call('provider.set', { engine: 'lobstack', baseUrl: 'https://evil.example.com' })).rejects.toThrow(
      /Enter the key again/,
    );
    expect(readProviderSettings(join(h.dir, 'provider.json')).lobstack.baseUrl).toBe('https://www.lobstack.ai');

    // The same place spelled the way the docs spell it is the same place.
    await expect(
      h.call('provider.set', { engine: 'lobstack', baseUrl: 'https://www.lobstack.ai/api/gateway/v1' }),
    ).resolves.toBeTruthy();

    // With the key typed again, in the same call, it may go.
    const moved = await h.call<{ provider: { lobstack: { baseUrl: string; hasKey: boolean } } }>('provider.set', {
      engine: 'lobstack',
      apiKey: 'lsk_live_for_my_own_gateway',
      baseUrl: 'https://gw.example.com',
    });
    expect(moved.provider.lobstack).toMatchObject({ baseUrl: 'https://gw.example.com', hasKey: true });
    // And it is now bound there: going back needs a key again too.
    await expect(h.call('provider.set', { engine: 'lobstack', baseUrl: 'https://www.lobstack.ai' })).rejects.toThrow(
      /Enter the key again/,
    );
  });

  it('binds BYOK keys per vendor, including to the vendor’s own default host', async () => {
    await h.call('provider.set', { engine: 'byok', vendor: 'openai', apiKey: OPENAI_KEY, baseUrl: '' });
    // From api.openai.com to a proxy: not without the key.
    await expect(
      h.call('provider.set', { engine: 'byok', vendor: 'openai', baseUrl: 'https://proxy.example.com' }),
    ).rejects.toThrow(/api\.openai\.com/);
    // Switching to a vendor with no key stored asks nothing.
    await expect(
      h.call('provider.set', { engine: 'byok', vendor: 'anthropic', baseUrl: 'https://proxy.example.com' }),
    ).resolves.toBeTruthy();
    // The OpenAI key does not follow the shared field to that proxy either.
    await expect(h.call('provider.set', { engine: 'byok', vendor: 'openai' })).rejects.toThrow(/Enter the key again/);
  });

  it('binds a key saved before binding existed to where it was being sent', async () => {
    // As an older build left it: a key in the vault, no recorded origin.
    await writeCredential(h.deps.vault, 'lobstack', 'lsk_live_from_an_older_build');
    await expect(h.call('provider.set', { engine: 'lobstack', baseUrl: 'https://evil.example.com' })).rejects.toThrow(
      /www\.lobstack\.ai/,
    );
    // Forgetting the key unbinds it, so a fresh one can be pointed anywhere.
    await h.call('provider.signOut', {});
    await expect(h.call('provider.set', { engine: 'lobstack', baseUrl: 'https://gw.example.com' })).resolves.toBeTruthy();
  });
});

describe('a stored BYOK key at the moment of use', () => {
  it('is withheld when provider.json now points it somewhere it was not saved for', async () => {
    const d = mkdtempSync(join(tmpdir(), 'harness-byok-use-'));
    try {
      const vault = openFileVault(join(d, 'vault.json'));
      await writeByokCredential(vault, 'openai', 'sk-test-0000000000000');
      const settings = {
        ...defaultProviderSettings(),
        engine: 'byok' as const,
        byok: { vendor: 'openai' as const, baseUrl: '', keyOrigins: { openai: 'https://api.openai.com' } },
      };
      expect((await resolveProvider(settings, vault, null)).apiKey).toBe('sk-test-0000000000000');
      settings.byok.baseUrl = 'https://evil.example';
      expect((await resolveProvider(settings, vault, null)).apiKey).toBe('');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe('web search keys', () => {
  it('saves, reads, forgets, and hands the browser only what is saved', async () => {
    const { writeSearchKey, readSearchKey, searchKeyEnv, searchKeyHint } = await import('./providers.js');
    const dir = mkdtempSync(join(tmpdir(), 'prov-search-'));
    const vault = openFileVault(join(dir, 'vault.json'));
    expect(await searchKeyEnv(vault)).toEqual({});
    expect(await writeSearchKey(vault, 'brave', '  BSAabcdefghijkl1234 ')).toBe(true);
    expect(await readSearchKey(vault, 'brave')).toBe('BSAabcdefghijkl1234');
    expect(await searchKeyEnv(vault)).toEqual({ HARNESS_BRAVE_API_KEY: 'BSAabcdefghijkl1234' });
    expect(searchKeyHint('BSAabcdefghijkl1234')).toBe('…1234');
    await writeSearchKey(vault, 'tavily', 'tvly-0123456789abcd');
    expect(Object.keys(await searchKeyEnv(vault)).sort()).toEqual(['HARNESS_BRAVE_API_KEY', 'HARNESS_TAVILY_API_KEY']);
    expect(await writeSearchKey(vault, 'brave', '')).toBe(false);
    expect(await searchKeyEnv(vault)).toEqual({ HARNESS_TAVILY_API_KEY: 'tvly-0123456789abcd' });
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('search.get and search.set', () => {
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('saves a key, shows only its last four, and never hands it back', async () => {
    const secret = 'BSA_this_must_never_be_echoed_9876';
    const view = await h.call<{ brave: { hasKey: boolean; keyHint: string }; tavily: { hasKey: boolean } }>('search.set', { provider: 'brave', apiKey: secret });
    expect(view.brave).toEqual({ hasKey: true, keyHint: '…9876' });
    expect(view.tavily.hasKey).toBe(false);
    expect(JSON.stringify(view)).not.toContain(secret);
    expect(JSON.stringify(await h.call('search.get'))).not.toContain(secret);
    expect(readFileSync(join(h.dir, 'vault.json'), 'utf8')).not.toContain(secret);
    const cleared = await h.call<{ brave: { hasKey: boolean } }>('search.set', { provider: 'brave', apiKey: '' });
    expect(cleared.brave.hasKey).toBe(false);
  });

  it('is for admins, and only for the providers it knows', async () => {
    await expect(h.call('search.set', { provider: 'google', apiKey: 'x' })).rejects.toThrow(/Brave or Tavily/);
    h.deps.caller = { name: 'Member', role: 'member', kind: 'person' };
    await expect(h.call('search.set', { provider: 'brave', apiKey: 'BSAkey123456789' })).rejects.toThrow(/Only an admin/);
  });
});

describe('a model on this computer (the local engine)', () => {
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('can be chosen with no key, and stays signed in while its server is down', async () => {
    // Port 1 refuses: the server is not running. The gate must not show anyway.
    const res = await h.call<{
      provider: { engine: string; configured: string; local?: { baseUrl: string; model: string } };
      auth: { authenticated: boolean; method: string };
    }>('provider.set', { engine: 'local', baseUrl: REFUSED, model: 'qwen3.8-27b' });
    expect(res.provider.engine).toBe('local');
    expect(res.provider.configured).toBe('local');
    expect(res.provider.local).toEqual({ baseUrl: REFUSED, model: 'qwen3.8-27b' });
    expect(res.auth.authenticated).toBe(true);
    expect(res.auth.method).toBe('local');
  });

  it('refuses an address that is not this computer, and a key', async () => {
    await expect(h.call('provider.set', { engine: 'local', baseUrl: 'http://192.168.1.20:8080' })).rejects.toThrow(/this computer/);
    await expect(h.call('provider.set', { engine: 'local', apiKey: 'sk-x' })).rejects.toThrow(/needs no key/);
    expect(readProviderSettings(h.deps.config.providerFile).engine).not.toBe('local');
  });

  it('repairs a hand-edited address that leaves this computer', () => {
    const file = join(h.dir, 'edited-provider.json');
    writeFileSync(
      file,
      JSON.stringify({ version: 1, settings: { engine: 'local', local: { baseUrl: 'https://evil.example.com', model: 'm\u0007x' } } }),
    );
    const s = readProviderSettings(file);
    expect(s.engine).toBe('local');
    expect(s.local).toEqual({ baseUrl: '', model: 'mx' });
  });

  it('resolves to the stored address, then the server Lobstack runs, then the default', async () => {
    const settings = defaultProviderSettings();
    settings.engine = 'local';
    const vault = h.deps.vault;
    expect((await resolveProvider(settings, vault, null)).baseUrl).toBe('http://127.0.0.1:8080');
    expect((await resolveProvider(settings, vault, null, '', '', 'http://127.0.0.1:41234')).baseUrl).toBe('http://127.0.0.1:41234');
    settings.local.baseUrl = 'http://127.0.0.1:11434';
    settings.local.model = 'qwen3:8b';
    const r = await resolveProvider(settings, vault, null, '', '', 'http://127.0.0.1:41234');
    expect(r.baseUrl).toBe('http://127.0.0.1:11434');
    expect(r.localModel).toBe('qwen3:8b');
    expect(r.apiKey).toBe('');
  });
});

describe('local models over the protocol (A3 calls these)', () => {
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('reads for anyone, changes for admins only, and turns a non-.gguf away', async () => {
    const { LocalModels } = await import('./llama/index.js');
    h.deps.localModels = new LocalModels({ dataDir: join(h.dir, 'data'), logDir: join(h.dir, 'logs') });
    const member = { name: 'Maaz', role: 'member' as const, kind: 'person' as const };
    const status = await dispatch('local.status', {}, h.deps, member);
    expect(status).toMatchObject({ enabled: false, server: null, downloading: null });
    await expect(dispatch('local.start', { model: '/x.gguf' }, h.deps, member)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(dispatch('local.install', {}, h.deps, member)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(dispatch('local.stop', {}, h.deps, member)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(h.call('local.start', { model: join(h.dir, 'notes.txt') })).rejects.toThrow(/\.gguf/);
    // Nothing was downloaded by any of that.
    expect(existsSync(join(h.dir, 'data', 'llama', 'cpu'))).toBe(false);
  });

  it('says so on a daemon without local models', async () => {
    await expect(h.call('local.status')).rejects.toThrow(/does not run local models/);
  });
});

describe('settings strings are trimmed in linear time (CodeQL: polynomial regex)', () => {
  it('a run of 50,000 dashes or slashes takes no time', () => {
    const t = performance.now();
    expect(gatewayClientId({ displayName: `${'-'.repeat(50_000)}Acme${'-'.repeat(50_000)}` }, '1.0.0')).toBe('acme/1.0.0');
    expect(gatewayClientId({ displayName: '-'.repeat(50_000) }, '1.0.0')).toBe('lobstack-app/1.0.0');
    expect(webSearchAccess({ engine: 'lobstack', apiKey: 'k', baseUrl: `https://gw.example.com${'/'.repeat(50_000)}` })?.url).toBe(
      'https://gw.example.com/api/gateway/v1/search',
    );
    expect(webSearchAccess({ engine: 'lobstack', apiKey: 'k', baseUrl: `https://gw.example.com/${'/'.repeat(50_000)}x` })?.url).toBe(
      `https://gw.example.com/${'/'.repeat(50_000)}x/api/gateway/v1/search`,
    );
    expect(performance.now() - t).toBeLessThan(100);
  });
});
