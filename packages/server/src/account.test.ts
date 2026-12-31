import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { parseDeviceHeader, type AccountView, type DevicesList, type EventName } from '@harness/core';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { Orchestrator } from './orchestrator.js';
import { Scheduler } from './routines.js';
import { dispatch, moveIntoCloud, signOutLobstack, type RpcDeps } from './rpc.js';
import { moveInOnce, type CloudWelcome } from './cloud.js';
import { RuntimeHost } from './runtimeHost.js';
import { openFileVault } from './vault.js';
import { loadConfig } from './config.js';
import { readCredential, readProviderSettings, writeCredential, writeProviderSettings } from './providers.js';
import { AccountService } from './account.js';
import { ThisDevice, computerNameOrNull, setThisDevice, thisDevice } from './device.js';
import { DeviceSignIn } from './engineSignIn.js';
import { log, setLogger, type Logger } from './logger.js';
import { fakeAccountSite, type FakeAccountSite } from './__fixtures__/fakeAccount.js';

/**
 * Accounts and devices, Phase 0, against a fake lobstack.ai built to the
 * contract (`__fixtures__/fakeAccount.ts`).
 *
 * What would be quietly wrong without these: the app breaking against
 * today's site (no `/me`), a revoked key left in the vault spending nothing
 * and failing every run, Log Out of this computer leaving the key alive on
 * the site, and a device name that smuggles a line break into a header.
 */

const BASE = 'https://www.lobstack.ai';

interface Harness {
  deps: RpcDeps;
  store: Store;
  site: FakeAccountSite;
  key: string;
  events: Array<{ event: EventName; data: unknown }>;
  logs: Array<[string, string, string]>;
  call: <T = unknown>(method: string, params?: unknown) => Promise<T>;
  dir: string;
  orchestrator: Orchestrator;
  scheduler: Scheduler;
}

let h: Harness;
let previousLog: Logger;

async function makeHarness(): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'account-test-'));
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  const config = loadConfig([`--data-dir=${dir}`]);
  const vault = openFileVault(config.vaultFile);
  const connectors = new ConnectorManager(store, vault);
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
  await runtime.start();
  const orchestrator = new Orchestrator(store, runtime, bus, connectors, { workDir: dir, attachmentDir: dir });
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  const scheduler = new Scheduler(store, orchestrator, bus, { intervalMs: 10_000 });
  const events: Array<{ event: EventName; data: unknown }> = [];
  bus.onAny((event, data) => events.push({ event, data }));

  const logs: Array<[string, string, string]> = [];
  previousLog = log();
  const line =
    (level: string) =>
    (scope: string, message: string): void =>
      void logs.push([level, scope, message]);
  setLogger({ dir: null, file: null, debug: line('debug'), info: line('info'), warn: line('warn'), error: line('error') });

  const site = fakeAccountSite();
  const key = site.user('dan@example.com', 'Dan');
  await writeCredential(vault, 'lobstack', key, BASE);
  const settings = readProviderSettings(config.providerFile);
  settings.lobstack.baseUrl = BASE;
  settings.lobstack.orgName = 'Northwind';
  writeProviderSettings(config.providerFile, settings);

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
    repos: {} as unknown as RpcDeps['repos'],
    workspaceDir: dir,
  };
  deps.account = new AccountService({
    site: async () => {
      const apiKey = await readCredential(vault, 'lobstack');
      return apiKey ? { baseUrl: BASE, apiKey } : null;
    },
    onChange: (view) => bus.emit('account.changed', view),
    onRevoked: async () => {
      await signOutLobstack(deps, { revoked: true });
    },
    fetch: site.fetch,
  });

  return {
    deps,
    store,
    site,
    key,
    events,
    logs,
    dir,
    orchestrator,
    scheduler,
    call: <T>(method: string, params: unknown = {}) => dispatch(method, params, deps) as Promise<T>,
  };
}

beforeEach(async () => {
  setThisDevice(new ThisDevice('0.11.28', { os: 'darwin', fallbackName: 'Dans-MacBook-Pro', computerName: async () => 'Dan’s MacBook Pro' }));
  h = await makeHarness();
});

afterEach(async () => {
  setLogger(previousLog);
  setThisDevice(null);
  h.deps.account?.stop();
  h.scheduler.stop();
  await h.orchestrator.shutdown();
  h.store.close();
  rmSync(h.dir, { recursive: true, force: true });
});

/** Every pending microtask and the revoke's sign-out, settled. */
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('account.get', () => {
  it('answers who this computer is logged in as, from /me, and tells every window', async () => {
    const view = await h.call<AccountView>('account.get', { refresh: true });
    expect(view.status).toBe('ready');
    expect(view.account).toMatchObject({
      email: 'dan@example.com',
      name: 'Dan',
      org: { id: 'org_1', name: 'Northwind' },
      plan: 'team',
    });
    expect(view.account?.deviceId).toMatch(/^dev_/);
    expect(view.checkedAt).not.toBeNull();
    const changed = h.events.filter((e) => e.event === 'account.changed');
    expect(changed.at(-1)?.data).toEqual(view);
    // Never the key, anywhere in what a window receives.
    expect(JSON.stringify(view)).not.toContain(h.key);
  });

  it('a key from before Phase 0 gets its device row from the header on the first /me', async () => {
    await thisDeviceWarm();
    await h.call('account.get', { refresh: true });
    const [row] = h.site.devices(h.key);
    expect(row).toMatchObject({ kind: 'desktop', platform: 'macos', name: "Dan's MacBook Pro", appVersion: '0.11.28' });
  });

  it('does not ask again while the answer is fresh, and reads signed-out with no key', async () => {
    await h.call('account.get', { refresh: true });
    await h.call('account.get', { refresh: true });
    expect(h.site.requests.filter((r) => r.path === '/api/v1/me')).toHaveLength(1);
    await writeCredential(h.deps.vault, 'lobstack', '');
    expect(await h.call<AccountView>('account.get')).toEqual({ status: 'signed-out', account: null, checkedAt: null });
  });

  it('against today’s site (no /me) says unavailable, once, quietly, and everything else works as before', async () => {
    h.site.missing = true;
    const view = await h.call<AccountView>('account.get', { refresh: true });
    expect(view).toEqual({ status: 'unavailable', account: null, checkedAt: null });
    await h.deps.account!.refresh();
    await h.deps.account!.refresh();
    expect(h.logs.filter(([level]) => level === 'warn' || level === 'error')).toEqual([]);
    expect(h.logs.filter(([, scope]) => scope === 'account')).toHaveLength(1);
    // Still signed in: a missing route is not a dead key.
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe(h.key);
    expect(await h.call<DevicesList>('devices.list')).toEqual({ status: 'unavailable', devices: [] });
    await expect(h.call('provider.get')).resolves.toMatchObject({ lobstack: { hasKey: true } });
  });

  it('a login the site no longer takes says "again", keeps the key, and is itself once they log in', async () => {
    await writeCredential(h.deps.vault, 'lobstack', 'lob_nobody_knows_this_one', BASE);
    const view = await h.call<AccountView>('account.get', { refresh: true });
    expect(view.status).toBe('again');
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe('lob_nobody_knows_this_one');
    await writeCredential(h.deps.vault, 'lobstack', h.key, BASE);
    await h.deps.account!.keyChanged();
    expect((await h.deps.account!.refresh()).status).toBe('ready');
  });

  it('offline keeps the last account on screen, marked offline, and asks again later', async () => {
    const ready = await h.call<AccountView>('account.get', { refresh: true });
    h.site.offline = true;
    const off = await h.deps.account!.refresh();
    expect(off.status).toBe('offline');
    expect(off.account).toEqual(ready.account);
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe(h.key);
  });
});

describe('a key revoked on lobstack.ai', () => {
  it('signs this computer out the way Log Out does, and every window sees signed-out', async () => {
    await h.call('account.get', { refresh: true });
    h.site.revokeKey(h.key);
    await h.deps.account!.refresh();
    await settle();
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe('');
    expect(readProviderSettings(h.deps.config.providerFile).lobstack.orgName).toBe('');
    const last = h.events.filter((e) => e.event === 'account.changed').at(-1)?.data as AccountView;
    expect(last.status).toBe('signed-out');
    expect(h.events.some((e) => e.event === 'provider.changed')).toBe(true);
    expect(await h.call<AccountView>('account.get')).toMatchObject({ status: 'signed-out' });
  });

  it('a devices call that meets the revoked key signs out too', async () => {
    h.site.revokeKey(h.key);
    expect(await h.call<DevicesList>('devices.list')).toEqual({ status: 'signed-out', devices: [] });
    await settle();
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe('');
  });
});

describe('Settings › Devices', () => {
  it('lists the person’s devices, this computer marked current', async () => {
    await h.call('account.get', { refresh: true });
    h.site.device(h.key, { kind: 'phone', platform: 'ios', name: 'Dan’s iPhone', appVersion: '1.0.0' });
    const list = await h.call<DevicesList>('devices.list');
    expect(list.status).toBe('ready');
    expect(list.devices.map((d) => [d.kind, d.platform, d.current])).toEqual([
      ['desktop', 'macos', true],
      ['phone', 'ios', false],
    ]);
  });

  it('renames a device, and refuses an empty name before asking the site', async () => {
    await h.call('account.get', { refresh: true });
    const phone = h.site.device(h.key, { kind: 'phone', platform: 'ios', name: 'iPhone' });
    const out = await h.call<{ device: { id: string; name: string } }>('devices.rename', { id: phone, name: '  Work   phone ' });
    expect(out.device).toMatchObject({ id: phone, name: 'Work phone' });
    expect(h.site.devices(h.key).find((d) => d.id === phone)?.name).toBe('Work phone');
    const before = h.site.requests.length;
    await expect(h.call('devices.rename', { id: phone, name: '   ' })).rejects.toThrow(/name/);
    expect(h.site.requests.length).toBe(before);
  });

  it('logs another device out on the site and stays signed in here', async () => {
    await h.call('account.get', { refresh: true });
    const phone = h.site.device(h.key, { kind: 'phone', platform: 'ios', name: 'iPhone' });
    expect(await h.call('devices.revoke', { id: phone })).toEqual({ ok: true, signedOut: false });
    expect(h.site.devices(h.key).map((d) => d.id)).not.toContain(phone);
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe(h.key);
  });

  it('logging this computer out revokes its key on the site and forgets it here', async () => {
    const me = await h.call<AccountView>('account.get', { refresh: true });
    expect(await h.call('devices.revoke', { id: me.account!.deviceId })).toEqual({ ok: true, signedOut: true });
    expect(h.site.revokedKeys.has(h.key)).toBe(true);
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe('');
  });

  it('logging this computer out works offline: the key is forgotten here anyway', async () => {
    const me = await h.call<AccountView>('account.get', { refresh: true });
    h.site.offline = true;
    expect(await h.call('devices.revoke', { id: me.account!.deviceId })).toEqual({ ok: true, signedOut: true });
    expect(await readCredential(h.deps.vault, 'lobstack')).toBe('');
  });

  it('offline: the list says so, and renaming another device refuses in words', async () => {
    await h.call('account.get', { refresh: true });
    const phone = h.site.device(h.key, { kind: 'phone', platform: 'ios', name: 'iPhone' });
    h.site.offline = true;
    expect(await h.call<DevicesList>('devices.list')).toEqual({ status: 'offline', devices: [] });
    await expect(h.call('devices.rename', { id: phone, name: 'Phone' })).rejects.toThrow(/Can’t reach Lobstack/);
    await expect(h.call('devices.revoke', { id: phone })).rejects.toThrow(/Can’t reach Lobstack/);
  });

  it('is the owner’s to change on a shared server; reading is anyone’s', async () => {
    h.deps.caller = { name: 'Maaz', role: 'member', kind: 'person' };
    await expect(h.call('devices.rename', { id: 'dev_1', name: 'x' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(h.call('devices.revoke', { id: 'dev_1' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(h.call('devices.list')).resolves.toMatchObject({ status: 'ready' });
  });
});

describe('X-Lobstack-Device', () => {
  it('goes on every account call, in the contract’s shape', async () => {
    await thisDeviceWarm();
    await h.call('account.get', { refresh: true });
    await h.call('devices.list');
    expect(h.site.requests.length).toBeGreaterThan(1);
    for (const r of h.site.requests) {
      expect(r.device).toBe("kind=desktop; platform=macos; name=Dan's MacBook Pro; version=0.11.28");
      expect(parseDeviceHeader(r.device)).toEqual({ kind: 'desktop', platform: 'macos', name: "Dan's MacBook Pro", version: '0.11.28' });
    }
  });

  it('a name the OS has not answered yet is the hostname; nothing waits for it', () => {
    const slow = new ThisDevice('1.0.0', { os: 'win32', fallbackName: 'DESKTOP-7Q2', computerName: () => new Promise(() => undefined) });
    void slow.warm();
    expect(slow.header()).toBe('kind=desktop; platform=windows; name=DESKTOP-7Q2; version=1.0.0');
  });

  it('a Computer Name that is an address or the login name is not used', () => {
    expect(computerNameOrNull('dan@example.com', 'dan')).toBeNull();
    expect(computerNameOrNull('dan', 'dan')).toBeNull();
    expect(computerNameOrNull('  Studio\n Mac  ', 'dan')).toBe('Studio Mac');
    expect(computerNameOrNull('x'.repeat(200), 'b')).toHaveLength(80);
  });

  it('is sent on the device sign-in, with the device in the body', async () => {
    let body: Record<string, unknown> = {};
    let header: string | null = null;
    const signIn = new DeviceSignIn({
      clientVersion: '0.11.28',
      fetch: (async (url: string, init: RequestInit) => {
        if (String(url).endsWith('/api/device/start')) {
          body = JSON.parse(String(init.body)) as Record<string, unknown>;
          header = (init.headers as Record<string, string>)['x-lobstack-device'] ?? null;
        }
        return new Response(JSON.stringify({ user_code: 'nope' }), { status: 200 });
      }) as typeof fetch,
    });
    const device = { kind: 'desktop' as const, platform: 'macos' as const, name: 'Studio', appVersion: '0.11.28' };
    await signIn.start({ baseUrl: BASE, deviceName: 'Studio', device }, () => undefined).catch(() => undefined);
    expect(body.device).toEqual(device);
    expect(body.client).toBe('lob-bot');
    expect(header).toBe('kind=desktop; platform=macos; name=Studio; version=0.11.28');
  });
});

async function thisDeviceWarm(): Promise<void> {
  const { thisDevice } = await import('./device.js');
  await thisDevice().warm();
}

/** Lobstack Cloud: seeing and making the one computer, and what a new one does the first time it starts. */
describe('a cloud computer', () => {
  const COMPUTER = { id: 'c1', name: 'Office', address: 'quiet-otter-48213.lobstack.cloud', state: 'new', paused: null };
  /** lobstack.ai's cloud routes, answering in turn. */
  const site = (...answers: Array<[status: number, body: unknown] | 'offline'>) => {
    const sent: Array<{ method: string; path: string; body: Record<string, unknown> | null }> = [];
    const fetch = (async (url: string, init: RequestInit) => {
      sent.push({ method: init.method ?? 'GET', path: new URL(url).pathname, body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null });
      const a = answers.shift();
      if (!a || a === 'offline') throw new TypeError('fetch failed');
      return Response.json(a[1], { status: a[0] });
    }) as unknown as typeof globalThis.fetch;
    h.deps.account = new AccountService({ site: async () => ({ baseUrl: BASE, apiKey: h.key }), onChange: () => undefined, onRevoked: async () => undefined, fetch });
    return { sent, fetch };
  };
  const offer = { available: true, computer: null, firstCapUsd: 10, pricePerHour: 0.1 };

  it('says what one would cost, or why there is none to have', async () => {
    const openUrl = `${BASE}/cloud`;
    for (const [answer, want] of [
      [[200, offer], { status: 'ready', computer: null, offer: { pricePerHour: 0.1, capUsd: 10, includedHours: null } }],
      [[200, { available: false, computer: null }], { status: 'unavailable', computer: null, offer: null }],
      [[503, { error: 'x', code: 'CLOUD_NOT_READY' }], { status: 'unavailable', computer: null, offer: null }],
      [[404, {}], { status: 'unavailable', computer: null, offer: null }],
      [[200, { available: true, computer: null }], { status: 'unavailable', computer: null, offer: null }],
      [[401, { code: 'key_expired' }], { status: 'again', computer: null, offer: null }],
      ['offline', { status: 'offline', computer: null, offer: null }],
      [[200, { available: true, computer: COMPUTER }], { status: 'ready', computer: COMPUTER, offer: null }],
    ] as const) {
      site(answer as never);
      expect(await h.call('cloud.get')).toEqual({ ...want, openUrl });
    }
  });

  it('is made with its name and the picked agents’ rules, and no key of theirs', async () => {
    const rae = h.store.bots.create({ name: 'Rae', role: 'Mail', systemPrompt: 'Answer the mail.' });
    h.store.bots.create({ name: 'Sol', role: 'Home', systemPrompt: 'Stay home.' });
    const s = site([201, { id: 'c1' }], [200, { available: true, computer: COMPUTER }]);
    expect(await h.call('cloud.create', { name: ' Office ', botIds: [rae.id], agreed: true })).toMatchObject({ status: 'ready', computer: { state: 'new' } });
    expect(s.sent[0]).toMatchObject({ method: 'POST', path: '/api/v1/cloud/computers', body: { name: 'Office', agreed: 'fly.io' } });
    const agents = String(s.sent[0]!.body!.agents);
    expect(agents).toContain('Answer the mail.');
    expect(agents).not.toContain('Stay home.');
    expect(agents).not.toContain(h.key);
  });

  it('one that was made though the answer was lost is found, and a refusal is said', async () => {
    site('offline', [200, { available: true, computer: COMPUTER }]);
    expect(await h.call('cloud.create', { name: 'Office' })).toMatchObject({ computer: { id: 'c1' } });
    site([409, { error: 'You already have one.', code: 'CLOUD_HAS_ONE' }], [200, { available: true, computer: COMPUTER }]);
    expect(await h.call('cloud.create', { name: 'Office' })).toMatchObject({ computer: { id: 'c1' } });
    const unasked = site([409, { error: 'You need to agree first.', code: 'CLOUD_AGREE_HOST' }]);
    await expect(h.call('cloud.create', { name: 'Office' })).rejects.toThrow('You need to agree first.');
    expect(unasked.sent[0]!.body).not.toHaveProperty('agreed');
    site([403, { error: 'Only owners can.', code: 'POLICY_KEY_CREATORS' }]);
    await expect(h.call('cloud.create', { name: 'Office' })).rejects.toThrow('Only owners can.');
    site('offline', 'offline');
    await expect(h.call('cloud.create', { name: 'Office' })).rejects.toThrow(/Can’t reach Lobstack/);
    await expect(h.call('cloud.create', { name: ' ' })).rejects.toThrow(/name/);
  });

  it('the first start brings the login, the name and the agents, once', async () => {
    h.store.bots.create({ name: 'Rae', role: 'Mail', systemPrompt: 'Answer the mail.' });
    const { text } = await h.call<{ text: string }>('pack.export', { knowledge: false });
    const there = await makeHarness();
    await writeCredential(there.deps.vault, 'lobstack', '', BASE);
    const names: string[] = [];
    const done: boolean[] = [];
    there.deps.workspaces = { active: () => ({ id: 'w1' }), rename: (_id: string, name: string) => void names.push(name) } as unknown as RpcDeps['workspaces'];
    const called = { name: null as string | null, set: (n: string) => void (called.name = n) };
    there.deps.names = called;
    there.deps.setup = { finish: () => void done.push(true) } as unknown as RpcDeps['setup'];
    const marker = join(there.dir, 'me', 'first');
    const settings = { alarmUrl: `${BASE}/api/cloud/alarm`, alarmKey: 'k'.repeat(43) };
    const key = `lsk_live_${'a'.repeat(56)}`;
    const s = site('offline', [200, { name: 'Office', login: { apiKey: key, orgName: 'Reef Co' }, agents: text }], [200, { ok: true }]);
    const first = moveInOnce(settings, marker, (it: CloudWelcome) => moveIntoCloud(there.deps, it), s.fetch, 1);
    expect(first.busy()).toBe(true);
    await first.over;
    expect(first.busy()).toBe(false);
    expect(s.sent.map((r) => [r.path, r.body])).toEqual([['/api/cloud/welcome', {}], ['/api/cloud/welcome', {}], ['/api/cloud/welcome', { done: true }]]);
    expect(await readCredential(there.deps.vault, 'lobstack')).toBe(key);
    expect(thisDevice().info()).toMatchObject({ kind: 'cloud', platform: 'cloud', name: 'Office' });
    expect(called.name, 'Settings and the files window say it, not the name of the machine').toBe('Office');
    expect([names, done, there.store.bots.list().map((b) => b.name)]).toEqual([['Office'], [true], ['Rae']]);
    expect(existsSync(marker)).toBe(true);
    /* The next start asks nothing. */
    await moveInOnce(settings, marker, async () => { throw new Error('again'); }, s.fetch, 1).over;
    expect(s.sent).toHaveLength(3);
    there.scheduler.stop();
    there.store.close();
    rmSync(there.dir, { recursive: true, force: true });
  });

  it('keeps a computer’s name as it was typed', async () => {
    const called = { name: 'Office' as string | null, set: (n: string) => void (called.name = n) };
    h.deps.names = called;
    expect(await h.call('machine.rename', { name: '  My cloud  computer ' })).toEqual({ name: 'My cloud computer' });
    expect(await h.call('machine.rename', { name: 'Zoë’s Mac (blue)' })).toEqual({ name: 'Zoë’s Mac (blue)' });
    for (const bad of ['', ' - ', 'me@example.com']) await expect(h.call('machine.rename', { name: bad })).rejects.toThrow(/letter or a number/);
    expect(called.name).toBe('Zoë’s Mac (blue)');
  });

  it('with nothing waiting it starts as any other, and does not mark it done', async () => {
    const marker = join(h.dir, 'first');
    const s = site([404, { code: 'CLOUD_NOTHING_WAITING' }]);
    await moveInOnce({ alarmUrl: `${BASE}/api/cloud/alarm`, alarmKey: 'k' }, marker, async () => { throw new Error('nothing to move'); }, s.fetch, 1).over;
    expect([s.sent.length, existsSync(marker)]).toEqual([1, false]);
  });
});
