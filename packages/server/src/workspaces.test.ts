import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import type { EventName } from '@harness/core';
import { dispatch, type RpcDeps } from './rpc.js';
import { RuntimeHost } from './runtimeHost.js';
import { memoryVault } from './vault.js';
import { seedIfEmpty } from './seed.js';
import { EventBus } from './bus.js';
import { loadConfig } from './config.js';
import { WorkspaceRegistry, census } from './workspaces/registry.js';
import { WorkspaceManager } from './workspaces/manager.js';

/**
 * Multi-workspace.
 *
 * The store layer already made one workspace per FILE the design; these tests
 * are about the half that is not free -- a daemon holding several of them,
 * routing every call to the right one, and adopting the single database an
 * installed user already has without losing a row of it.
 */

const dirs: string[] = [];
const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-ws-'));
  dirs.push(dir);
  return dir;
}

interface Rig {
  dir: string;
  manager: WorkspaceManager;
  deps: RpcDeps;
  call: <T = unknown>(method: string, params?: unknown) => Promise<T>;
  /** Everything the socket would have been sent. Active workspace only. */
  events: Array<{ event: EventName; data: unknown }>;
}

async function rig(dir = tempDir()): Promise<Rig> {
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
  await runtime.start();
  const vault = memoryVault();

  const registry = WorkspaceRegistry.open({
    dataDir: dir,
    legacyDbFile: join(dir, 'harness.db'),
    defaultName: 'Lobstack',
  });

  const manager = new WorkspaceManager({
    registry,
    runtime,
    vault,
    workDir: join(dir, 'work'),
    schedulerIntervalMs: 10_000,
  });

  const events: Array<{ event: EventName; data: unknown }> = [];
  manager.onAny((event, data) => events.push({ event, data }));

  const deps: RpcDeps = {
    get store() {
      return manager.active().store;
    },
    runtime: new RuntimeHost(runtime),
    get bus() {
      return manager.active().bus;
    },
    get orchestrator() {
      return manager.active().orchestrator;
    },
    get dispatcher() {
      return manager.active().dispatcher;
    },
    get connectors() {
      return manager.active().connectors;
    },
    get scheduler() {
      return manager.active().scheduler;
    },
    vault,
    config: loadConfig([`--data-dir=${dir}`, '--engine=mock']),
    workspaces: manager,
  };

  closers.push(async () => {
    await manager.shutdown();
    await runtime.stop().catch(() => undefined);
  });

  return {
    dir,
    manager,
    deps,
    events,
    call: <T,>(method: string, params: unknown = {}) =>
      dispatch(method, params, deps) as Promise<T>,
  };
}

/* ------------------------------------------------------------------ */

describe('a new workspace', () => {
  it('is its own seeded, isolated store', async () => {
    const h = await rig();

    const first = h.manager.active();
    const firstBots = first.store.bots.list();
    expect(firstBots.length).toBeGreaterThan(0);

    const second = h.manager.create('Brandon Inc');
    const secondHandle = h.manager.get(second.id)!;

    // Its own file, not the first one's.
    expect(secondHandle.dbFile).not.toBe(first.dbFile);
    expect(existsSync(secondHandle.dbFile)).toBe(true);

    // Seeded in its own right: `seedIfEmpty` guards on any bot existing, and
    // with one database per workspace that guard is now per workspace.
    expect(secondHandle.store.bots.list().length).toBe(firstBots.length);
    expect(secondHandle.store.channels.list().some((c) => c.name === 'general')).toBe(true);

    // And nothing in common. Not "filtered out" -- absent.
    const firstIds = new Set(firstBots.map((b) => b.id));
    for (const bot of secondHandle.store.bots.list()) {
      expect(firstIds.has(bot.id)).toBe(false);
    }
    expect(secondHandle.store.workspace.get().id).not.toBe(first.store.workspace.get().id);
  });

  it('cannot see the other workspace through the protocol either', async () => {
    const h = await rig();

    await h.call('bot.create', { name: 'Kestrel', role: 'flies', systemPrompt: '' });
    await h.call('channel.create', { name: 'engineering', memberBotIds: [] });

    const created = await h.call<{ activeId: string; bootstrap: { bots: Array<{ name: string }>; channels: Array<{ name: string }> } }>(
      'workspace.create',
      { name: 'Marketing' },
    );

    expect(created.bootstrap.bots.some((b) => b.name === 'Kestrel')).toBe(false);
    expect(created.bootstrap.channels.some((c) => c.name === 'engineering')).toBe(false);

    /*
     * The same question the other way round. `bot.create` refuses a duplicate
     * name, and the name it checks is whatever the ACTIVE workspace has -- so
     * a name taken in Engineering being free in Marketing is the isolation
     * proving itself through a handler that knows nothing about workspaces.
     */
    const twin = await h.call<{ id: string; name: string }>('bot.create', {
      name: 'Kestrel',
      role: 'also flies',
      systemPrompt: '',
    });
    expect(twin.name).toBe('Kestrel');
    expect(h.manager.active().store.bots.findByName('Kestrel')?.id).toBe(twin.id);
    await expect(
      h.call('bot.create', { name: 'Kestrel', role: '', systemPrompt: '' }),
    ).rejects.toThrow(/already a bot/i);
  });

  /*
   * The bug this catches is the one the "every workspace runs" decision exists
   * to prevent, arrived at from the other side: schedulers are started once
   * when the daemon begins serving, so a workspace created after that would
   * have had a scheduler that never ticked -- and a routine written in a
   * brand-new workspace would silently do nothing until the next restart.
   */
  it('gets a running scheduler, even though it was made after the daemon started', async () => {
    const h = await rig();
    h.manager.startSchedulers();
    expect(h.manager.active().scheduler.running).toBe(true);

    const second = h.manager.create('Brandon Inc');
    expect(h.manager.get(second.id)!.scheduler.running).toBe(true);
  });

  it('refuses a duplicate name', async () => {
    const h = await rig();
    await h.call('workspace.create', { name: 'Marketing' });
    await expect(h.call('workspace.create', { name: 'marketing' })).rejects.toThrow(
      /already a workspace/i,
    );
  });
});

describe('switching', () => {
  it('changes what every handler answers for, and says so in bootstrap', async () => {
    const h = await rig();
    const firstId = h.manager.activeId;
    await h.call('bot.create', { name: 'Kestrel', role: '', systemPrompt: '' });

    const created = await h.call<{ activeId: string }>('workspace.create', { name: 'Marketing' });
    expect(h.manager.activeId).toBe(created.activeId);
    expect(h.manager.activeId).not.toBe(firstId);

    const back = await h.call<{
      activeId: string;
      bootstrap: { bots: Array<{ name: string }>; activeWorkspaceId: string };
    }>('workspace.switch', { workspaceId: firstId });

    expect(back.activeId).toBe(firstId);
    expect(back.bootstrap.activeWorkspaceId).toBe(firstId);
    expect(back.bootstrap.bots.some((b) => b.name === 'Kestrel')).toBe(true);
  });

  it('survives a restart of the daemon', async () => {
    const h = await rig();
    const created = await h.call<{ activeId: string }>('workspace.create', { name: 'Marketing' });
    const dir = h.dir;

    // Everything the process held, let go of -- as a shutdown does.
    for (const close of closers.splice(0)) await close();

    const again = await rig(dir);
    expect(again.manager.activeId).toBe(created.activeId);
    expect(again.manager.active().store.workspace.get().name).toBe('Marketing');
    expect(again.manager.list().map((w) => w.name).sort()).toEqual(['Lobstack', 'Marketing']);
  });

  it('leaves work where it is rather than tearing it down', async () => {
    const h = await rig();
    const home = h.manager.activeId;
    const bot = h.manager.active().store.bots.list()[0]!;
    const channel = h.manager.active().store.channels.dmFor(bot.id, bot.name);
    const thread = h.manager.active().store.threads.create({ channelId: channel.id, botId: bot.id });

    await h.call('workspace.create', { name: 'Marketing' });

    // The thread is still there, in the workspace it belongs to, untouched by
    // the switch. Switching subscribes a socket elsewhere; it does not stop
    // anything.
    const away = h.manager.get(home)!;
    expect(away.store.threads.get(thread.id)).toBeTruthy();
    expect(away.scheduler).toBeTruthy();
  });

  it('does not deliver another workspace’s events to the active socket', async () => {
    const h = await rig();
    const home = h.manager.get(h.manager.activeId)!;
    await h.call('workspace.create', { name: 'Marketing' });

    h.events.length = 0;
    // Something loud, in the workspace nobody is looking at.
    home.bus.emit('message.delta', { messageId: 'm1', threadId: 't1', text: 'secret' });

    expect(h.events.some((e) => e.event === 'message.delta')).toBe(false);
  });

  it('tells the switcher when a background workspace needs a person', async () => {
    const h = await rig();
    const home = h.manager.get(h.manager.activeId)!;
    await h.call('workspace.create', { name: 'Marketing' });

    h.events.length = 0;
    home.bus.emit('run.updated', {
      run: { id: 'r1', botId: 'b1', threadId: 't1', status: 'failed' } as never,
    });

    const notice = h.events.find((e) => e.event === 'workspace.updated');
    expect(notice).toBeTruthy();
    // Counts and names, and nothing from inside the other database.
    expect(JSON.stringify(notice?.data)).not.toContain('r1');
  });
});

describe('deleting a workspace', () => {
  it('needs the name typed exactly, at the daemon and not only in the dialog', async () => {
    const h = await rig();
    const first = h.manager.activeId;
    await h.call('workspace.create', { name: 'Marketing' });

    await expect(
      h.call('workspace.remove', { workspaceId: first, confirmName: 'lobstack' }),
    ).rejects.toThrow(/type its name exactly/i);

    // Still there.
    expect(h.manager.get(first)).toBeTruthy();
  });

  it('never deletes the last one', async () => {
    const h = await rig();
    await expect(
      h.call('workspace.remove', {
        workspaceId: h.manager.activeId,
        confirmName: 'Lobstack',
      }),
    ).rejects.toThrow(/only workspace/i);
  });

  it('removes the directory, sweeps the vault, and lands somewhere', async () => {
    const h = await rig();
    const first = h.manager.activeId;

    // A connector with a secret, so the sweep has something to sweep.
    const store = h.manager.active().store;
    const connector = store.connectors.create({
      kind: 'custom_http',
      label: 'Thing',
      transport: 'http',
      config: { url: 'https://example.invalid' },
      credentialRef: 'cred-1',
    });
    h.deps.vault.put('cred-1', { token: 'shhh' });
    expect(h.deps.vault.has('cred-1')).toBe(true);
    expect(connector.id).toBeTruthy();

    await h.call('workspace.create', { name: 'Marketing' });
    const dir = h.manager.registry.dir(first);
    expect(existsSync(dir)).toBe(true);

    await h.call('workspace.remove', { workspaceId: first, confirmName: 'Lobstack' });

    expect(existsSync(dir)).toBe(false);
    expect(h.deps.vault.has('cred-1')).toBe(false);
    expect(h.manager.get(first)).toBeUndefined();
    expect(h.manager.active().store.workspace.get().name).toBe('Marketing');
  });
});

describe('adopting the database an installed user already has', () => {
  /** A pre-workspaces install: one `harness.db` with real work in it. */
  function installedUser(dir: string): { rows: Record<string, number>; botNames: string[] } {
    const file = join(dir, 'harness.db');
    const store = openStore({ file, workspaceName: 'Lobstack' });
    seedIfEmpty(store, new EventBus());

    const bot = store.bots.list()[0]!;
    const channel = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: channel.id, botId: bot.id });
    for (let i = 0; i < 20; i += 1) {
      store.messages.create({
        threadId: thread.id,
        authorKind: i % 2 === 0 ? 'human' : 'bot',
        authorId: i % 2 === 0 ? 'user' : bot.id,
        bodyMd: `message ${i}`,
        triggerDepth: 0,
      });
    }
    store.routines.create({
      botId: bot.id,
      name: 'Morning report',
      instructionMd: 'do the thing',
      toolAllowlist: [],
      sourceThreadId: thread.id,
      scheduleCron: '0 8 * * 1-5',
    });
    store.workspace.update({ knowledgeMd: '# We make lobsters' });

    const botNames = store.bots.list().map((b) => b.name);
    store.close();
    return { rows: census(file), botNames };
  }

  it('preserves every row, and does not delete the original', async () => {
    const dir = tempDir();
    const { rows, botNames } = installedUser(dir);

    const h = await rig(dir);

    // One workspace, and it is the one that was there.
    expect(h.manager.list()).toHaveLength(1);
    const handle = h.manager.active();
    expect(handle.store.workspace.get().name).toBe('Lobstack');
    expect(handle.store.workspace.get().knowledgeMd).toContain('We make lobsters');
    expect(handle.store.bots.list().map((b) => b.name)).toEqual(botNames);

    // Every table, to the row. This is the assertion that catches a migration
    // that silently cascaded something empty.
    expect(census(handle.dbFile)).toEqual(rows);

    // The original is archived, not deleted, and it is where the log says.
    expect(existsSync(join(dir, 'harness.db'))).toBe(false);
    const backup = join(dir, 'pre-workspaces-backup', 'harness.db');
    expect(existsSync(backup)).toBe(true);
    expect(census(backup)).toEqual(rows);
  });

  it('is a no-op the second time, and the third', async () => {
    const dir = tempDir();
    const { rows } = installedUser(dir);

    const first = await rig(dir);
    const id = first.manager.activeId;
    for (const close of closers.splice(0)) await close();

    const second = await rig(dir);
    expect(second.manager.list()).toHaveLength(1);
    expect(second.manager.activeId).toBe(id);
    expect(census(second.manager.active().dbFile)).toEqual(rows);
    for (const close of closers.splice(0)) await close();

    const third = await rig(dir);
    expect(third.manager.list()).toHaveLength(1);
    expect(census(third.manager.active().dbFile)).toEqual(rows);
  });

  it('resumes rather than duplicating when it was interrupted', async () => {
    const dir = tempDir();
    const { rows } = installedUser(dir);

    /*
     * The worst window: the claim ticket is written and the copy is not there
     * yet. A registry that did not look for the ticket would make a SECOND
     * workspace and adopt the database into it, leaving the user with two of
     * everything under two names.
     */
    const root = join(dir, 'workspaces');
    const halfway = join(root, 'lobstack');
    rmSync(halfway, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(halfway, { recursive: true });
    writeFileSync(
      join(halfway, 'adopted-from.json'),
      JSON.stringify({ source: join(dir, 'harness.db'), startedAt: new Date().toISOString() }),
    );

    const h = await rig(dir);
    expect(h.manager.list()).toHaveLength(1);
    expect(h.manager.activeId).toBe('lobstack');
    expect(census(h.manager.active().dbFile)).toEqual(rows);
  });

  it('leaves a file it does not recognise alone', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'harness.db'), 'this is not a database');

    const h = await rig(dir);

    // A fresh, empty workspace beside it -- and the stranger untouched.
    expect(h.manager.list()).toHaveLength(1);
    expect(h.manager.active().store.bots.list().length).toBeGreaterThan(0);
    expect(readFileSync(join(dir, 'harness.db'), 'utf8')).toBe('this is not a database');
  });
});

describe('a daemon pinned to one database', () => {
  it('says so instead of pretending to switch', async () => {
    const dir = tempDir();
    const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
    await runtime.start();
    const registry = WorkspaceRegistry.pinned(join(dir, 'pinned.db'), 'Pinned');
    const manager = new WorkspaceManager({
      registry,
      runtime,
      vault: memoryVault(),
      workDir: join(dir, 'work'),
      schedulerIntervalMs: 10_000,
    });
    closers.push(async () => {
      await manager.shutdown();
      await runtime.stop().catch(() => undefined);
    });

    expect(registry.isPinned).toBe(true);
    expect(manager.list()).toHaveLength(1);
    expect(() => manager.create('Another')).toThrow(/--db/);
    // Nothing was written beside the operator's file.
    expect(existsSync(join(dir, 'workspaces'))).toBe(false);
  });
});
