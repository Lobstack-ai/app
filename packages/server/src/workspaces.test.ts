import { PaymentService } from './payments/service.js';
import { afterEach, describe, expect, it } from 'vitest';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
import { onScreen, pinned } from './pinned.js';
import { WorkspaceRegistry, census, workspaceSlug } from './workspaces/registry.js';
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
    daemonVersion: '0.0.0-test',
    // The shell tool is never reached in these tests; a repo manager that is
    // never called is the honest stand-in for one.
    repos: {} as unknown as RpcDeps['repos'],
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
    get workspaceDir() {
      return manager.active().dir;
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

/* Going to another workspace while something is still being answered used to write the answer there (#211). */
describe('a call that takes a while', () => {
  it('stays in the workspace it was made in', async () => {
    const h = await rig();
    const first = h.manager.active();
    const second = h.manager.create('Desktop work');
    const bot = first.store.bots.list()[0]!;
    const thread = first.store.threads.create({ channelId: first.store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: '' });
    const sending = h.call<{ message: { id: string } }>('message.send', { threadId: thread.id, body: 'good morning' });
    const went = await h.call<{ bootstrap: { workspace: { id: string } } }>('workspace.switch', { workspaceId: second.id });
    const { message } = await sending;
    expect(first.store.messages.get(message.id)?.bodyMd).toBe('good morning');
    expect(h.manager.get(second.id)!.store.messages.get(message.id)).toBeUndefined();
    /* And the one that did the switching answers with where you are now. */
    expect(went.bootstrap.workspace.id).toBe(h.manager.active().store.workspace.get().id);
  });

  it('holds everything the workspace owns, and lets go of it for what every window hears', async () => {
    const h = await rig();
    const first = h.manager.active();
    const here = pinned(h.deps);
    h.manager.switchTo(h.manager.create('Desktop work').id);
    expect(here.store).toBe(first.store);
    expect(here.workspaceDir).toBe(first.dir);
    expect(here.connectors).toBe(first.connectors);
    expect(onScreen(here).bus).toBe(h.manager.active().bus);
    expect(onScreen(h.deps)).toBe(h.deps);
  });
});

describe('a new workspace', () => {
  it('the computer kill switch halts every workspace, not just the one on screen', async () => {
    const h = await rig();
    const first = h.manager.active();
    const second = h.manager.get(h.manager.create('Desktop work').id)!;
    h.deps.desktop = first.desktop;
    expect(await h.call('computer.stop')).toEqual({ stopped: 0 });
    expect(first.desktop.isHalted).toBe(true);
    expect(second.desktop.isHalted).toBe(true);
    await h.call('computer.resume');
    expect(first.desktop.isHalted).toBe(false);
    expect(second.desktop.isHalted).toBe(true);
  });

  it('is its own seeded, isolated store', async () => {
    const h = await rig();

    const first = h.manager.active();
    const firstBots = first.store.bots.list();
    expect(firstBots.length).toBeGreaterThan(0);

    const second = h.manager.create('Dan Inc');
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
    ).rejects.toThrow(/already an agent/i);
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

    const second = h.manager.create('Dan Inc');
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
    await h.deps.vault.put('cred-1', { token: 'shhh' });
    expect(await h.deps.vault.has('cred-1')).toBe(true);
    expect(connector.id).toBeTruthy();

    await h.call('workspace.create', { name: 'Marketing' });
    const dir = h.manager.registry.dir(first);
    expect(existsSync(dir)).toBe(true);

    await h.call('workspace.remove', { workspaceId: first, confirmName: 'Lobstack' });

    expect(existsSync(dir)).toBe(false);
    expect(await h.deps.vault.has('cred-1')).toBe(false);
    expect(h.manager.get(first)).toBeUndefined();
    expect(h.manager.active().store.workspace.get().name).toBe('Marketing');
  });
});

describe('deleting a computer takes what its agents kept outside its folder', () => {
  it('counts it first, then its wallet key and trigger secret go, and the other computer keeps its own', async () => {
    const h = await rig();
    const first = h.manager.activeId;
    const store = h.manager.active().store;
    const bot = store.bots.list()[0] ?? store.bots.create({ name: 'Ana', role: '', systemPrompt: '' });
    const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id });
    store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: 'hello' });
    const ref = new PaymentService(store, h.deps.vault).vaultRef(bot.id);
    await h.deps.vault.put(ref, { key: 'x' });

    expect(await h.call('workspace.holds', { workspaceId: first })).toMatchObject({ conversations: 1, stuck: expect.stringContaining('only one') });
    await h.call('workspace.create', { name: 'Marketing' });
    const other = h.manager.active().store.bots.list()[0];
    const kept = other ? new PaymentService(h.manager.active().store, h.deps.vault).vaultRef(other.id) : null;
    if (kept) await h.deps.vault.put(kept, { key: 'y' });
    expect(await h.call('workspace.holds', { workspaceId: first })).toMatchObject({ conversations: 1, stuck: null });

    await h.call('workspace.remove', { workspaceId: first, confirmName: 'Lobstack' });
    expect(await h.deps.vault.has(ref)).toBe(false);
    if (kept) expect(await h.deps.vault.has(kept)).toBe(true);
    await expect(h.call('workspace.holds', { workspaceId: first })).rejects.toThrow(/no longer exists/);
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

/* ------------------------------------------------------------------ */
/* Windows                                                             */
/* ------------------------------------------------------------------ */

/**
 * Everything below is about a platform this suite does not run on.
 *
 * The daemon failed to start for a user on Windows 11 after the workspaces
 * change and the whole of what the window could say about it was "can't reach
 * the daemon" -- because the registry runs before the HTTP server binds, so
 * anything it threw exited the process and left nothing listening. These tests
 * cannot reproduce a Windows filesystem error on Linux. What they can do is
 * pin the two things that make such an error survivable: the rules that
 * platform enforces and this one does not, and the behaviour of the boot path
 * when a step of it throws anyway.
 */
describe('names a directory can hold on every platform', () => {
  /*
   * `workspaceSlug` is the function that decided the reported install's
   * database would live at `workspaces/workspace/harness.db`. Windows adds
   * rules no other platform has, and a slug that breaks one of them is a
   * workspace that cannot be created on the machine it ships to.
   */
  const cases: Array<[string, string]> = [
    ['Lobstack LLC', 'lobstack-llc'],
    // The reported install. An empty workspace name -- which Settings used to
    // accept, saving on blur -- slugs to nothing and falls back to this.
    ['', 'workspace'],
    ['   ', 'workspace'],
    ['!!!', 'workspace'],
    // Device names. `mkdir con` fails on Windows in every directory there is.
    ['CON', 'con-ws'],
    ['con', 'con-ws'],
    ['Aux', 'aux-ws'],
    ['nul', 'nul-ws'],
    ['PRN', 'prn-ws'],
    ['com1', 'com1-ws'],
    ['LPT9', 'lpt9-ws'],
    // ...but only when the whole name is one.
    ['Console', 'console'],
    ['com10', 'com10'],
    // Windows strips a trailing dot or space and then cannot find the
    // directory it just made. The character class cannot produce either.
    ['Marketing.', 'marketing'],
    ['Marketing ', 'marketing'],
    ['..', 'workspace'],
    ['.', 'workspace'],
  ];

  for (const [name, expected] of cases) {
    it(`turns ${JSON.stringify(name)} into ${expected}`, () => {
      expect(workspaceSlug(name)).toBe(expected);
    });
  }

  it('never returns something a directory cannot be called', () => {
    const awkward = [
      '',
      ' ',
      '...',
      'CON',
      'nul.txt',
      '🦞🦞🦞',
      'a'.repeat(400),
      `${'x'.repeat(47)} y`,
      '---',
      'com4',
    ];
    for (const name of awkward) {
      const slug = workspaceSlug(name);
      expect(slug).not.toBe('');
      expect(slug).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      expect(slug.endsWith('.')).toBe(false);
      expect(slug.endsWith(' ')).toBe(false);
      expect(slug.endsWith('-')).toBe(false);
      expect(slug.length).toBeLessThanOrEqual(51);
    }
  });
});

describe('adoption, when the disk is not cooperating', () => {
  /** A pre-workspaces install with rows in it, closed cleanly. */
  function legacy(dir: string): Record<string, number> {
    const file = join(dir, 'harness.db');
    const store = openStore({ file, workspaceName: 'Lobstack' });
    seedIfEmpty(store, new EventBus());
    store.workspace.update({ knowledgeMd: '# history worth not losing' });
    store.close();
    return census(file);
  }

  /**
   * Make the next adoption throw, without mocking anything.
   *
   * A claim ticket pointing at the user's database, and a DIRECTORY where the
   * copy is supposed to land. Adoption resumes into the claimed directory,
   * sees something already at `harness.db`, skips the copy, and throws trying
   * to read it -- which is a faithful stand-in for the Windows failures this
   * cannot stage: a rename refused because a file is open, a temp file that
   * will not delete, a device name that cannot be a directory.
   */
  function blockAdoption(dir: string): string {
    const claimed = join(dir, 'workspaces', 'lobstack');
    mkdirSync(join(claimed, 'harness.db'), { recursive: true });
    writeFileSync(
      join(claimed, 'adopted-from.json'),
      JSON.stringify({ source: join(dir, 'harness.db'), startedAt: new Date().toISOString() }),
    );
    return join(claimed, 'harness.db');
  }

  /*
   * `VACUUM INTO` will not write to a destination that already exists -- it
   * refuses rather than overwriting, which is the right call and makes any
   * leftover fatal. On Linux the leftover is deleted and nobody notices. On
   * Windows a file something still holds open cannot be deleted at all, so a
   * daemon killed mid-copy leaves one that every later boot trips over.
   *
   * A directory at that path is the one way to make `rmSync` fail here on
   * Linux, and it stands in for the case we cannot stage.
   */
  it('copies past a leftover scratch file it cannot delete', async () => {
    const dir = tempDir();
    const rows = legacy(dir);

    const root = join(dir, 'workspaces');
    const target = join(root, 'lobstack');
    mkdirSync(target, { recursive: true });
    writeFileSync(
      join(target, 'adopted-from.json'),
      JSON.stringify({ source: join(dir, 'harness.db'), startedAt: new Date().toISOString() }),
    );
    // Undeletable, as far as `rmSync(file)` is concerned.
    mkdirSync(join(target, 'harness.db.copying'), { recursive: true });

    const h = await rig(dir);

    expect(h.manager.list()).toHaveLength(1);
    expect(census(h.manager.active().dbFile)).toEqual(rows);
    expect(existsSync(join(dir, 'harness.db'))).toBe(false);
  });

  /*
   * The state a killed daemon leaves: a database with a hot write-ahead log
   * and no shared-memory index beside it. SQLite has to build that index
   * before it can read the log, and building it is a write -- so the file
   * cannot be opened read-only at all, and `census` and `nameInside` both
   * asked for read-only. On Windows "killed rather than shut down" is the
   * ordinary end of a session: the machine reboots for an update.
   */
  it('reads a database left with a hot write-ahead log', async () => {
    const dir = tempDir();

    // Build one somewhere else, then copy it mid-transaction so the -wal is
    // still full. Dropping the -shm is what a fresh boot looks like.
    const source = tempDir();
    const built = join(source, 'harness.db');
    const store = openStore({ file: built, workspaceName: 'Lobstack' });
    seedIfEmpty(store, new EventBus());
    const rows = census(built);
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(`${built}${suffix}`)) {
        copyFileSync(`${built}${suffix}`, join(dir, `harness.db${suffix}`));
      }
    }
    store.close();
    rmSync(join(dir, 'harness.db-shm'), { force: true });
    expect(existsSync(join(dir, 'harness.db-wal'))).toBe(true);

    const h = await rig(dir);

    // Adopted, named from inside the file, with every row the -wal held.
    expect(h.manager.list()).toHaveLength(1);
    expect(h.manager.active().store.workspace.get().name).toBe('Lobstack');
    expect(census(h.manager.active().dbFile)).toEqual(rows);
  });

  /*
   * The one that matters. Adoption throws -- for any reason, and on Windows
   * there are several we cannot stage here -- and the daemon has to come up
   * anyway. Blocking the destination directory with a FILE of the same name
   * makes `mkdirSync` throw deterministically, which is as good a stand-in as
   * a rename EPERM and needs no mocking.
   */
  it('comes up and reports it when adoption throws, instead of exiting', async () => {
    const dir = tempDir();
    const rows = legacy(dir);
    blockAdoption(dir);

    const registry = WorkspaceRegistry.open({
      dataDir: dir,
      legacyDbFile: join(dir, 'harness.db'),
      defaultName: 'Lob Bot',
    });

    // Up, usable, and honest.
    expect(registry.problems).toHaveLength(1);
    expect(registry.problems[0]!.scope).toBe('adopt');
    expect(registry.problems[0]!.message).toContain(join(dir, 'harness.db'));
    expect(registry.list().length).toBeGreaterThan(0);

    // And the thing it was copying is exactly where it was. Adoption copies
    // and verifies before it archives anything, so a throw can never be a
    // throw that lost data -- which is why carrying on is safe.
    expect(census(join(dir, 'harness.db'))).toEqual(rows);

    // The daemon serves, and says so where the paths already are.
    const h = await rig(dir);
    const boot = await h.call<{ storage: { problems: string[] } }>('system.bootstrap');
    expect(boot.storage.problems.join('\n')).toContain('could not be moved');
  });

  it('tries again on the next launch rather than giving up forever', async () => {
    const dir = tempDir();
    const rows = legacy(dir);
    const blocker = blockAdoption(dir);

    const first = await rig(dir);
    expect(first.manager.problems).toHaveLength(1);
    // The daemon is serving from a workspace of its own in the meantime.
    expect(first.manager.active().store.bots.list().length).toBeGreaterThan(0);
    for (const close of closers.splice(0)) await close();

    // Whatever was holding the path lets go -- an antivirus scan finishes, a
    // stray file is cleaned up -- and the next boot picks the job back up.
    // The index written by the failed boot used to mean this branch was never
    // taken again, stranding the user's history at a path nothing reads.
    rmSync(blocker, { recursive: true, force: true });

    const second = await rig(dir);
    expect(second.manager.problems).toHaveLength(0);
    const adopted = second.manager.list().find((w) => w.name === 'Lobstack');
    expect(adopted).toBeTruthy();
    expect(census(second.manager.registry.dbFile(adopted!.id))).toEqual(rows);
    expect(existsSync(join(dir, 'harness.db'))).toBe(false);
  });
});

describe('the index’s cached names', () => {
  /*
   * v24 renames the default workspace "Lob Bot" to "Lobstack" inside the
   * database. The index keeps its own copy of the name, and on an install
   * from before 0.8.0 that copy still says "Lob Bot" -- so opening has to
   * bring it into line, or a workspace that later fails to open is listed
   * under the old name.
   */
  it('follow the database after a migration renamed it, and nothing else changes', async () => {
    const dir = tempDir();
    const first = await rig(dir);
    const main = first.manager.activeId;
    const other = first.manager.create('Marketing');
    for (const close of closers.splice(0)) await close();

    const indexFile = join(dir, 'workspaces', 'index.json');
    const index = JSON.parse(readFileSync(indexFile, 'utf8')) as {
      workspaces: Array<{ id: string; name: string }>;
    };
    for (const w of index.workspaces) if (w.id === main) w.name = 'Lob Bot';
    writeFileSync(indexFile, JSON.stringify(index, null, 2));

    const again = await rig(dir);
    const cached = (id: string) => again.manager.registry.get(id)?.name;
    expect(cached(main)).toBe('Lobstack');
    expect(cached(other.id)).toBe('Marketing');
    const onDisk = JSON.parse(readFileSync(indexFile, 'utf8')) as typeof index;
    expect(onDisk.workspaces.map((w) => w.name).sort()).toEqual(['Lobstack', 'Marketing']);
    // The id is the directory and never moves with the name.
    expect(onDisk.workspaces.some((w) => w.id === main)).toBe(true);
  });
});

describe('one workspace that will not open', () => {
  /*
   * The constructor used to be an unguarded loop over every workspace, and it
   * runs before the socket exists. So one bad database was not one bad
   * workspace, it was no daemon -- and no daemon is the failure that can only
   * be reported as "can't reach the daemon".
   */
  it('does not take the daemon, or the other workspaces, down with it', async () => {
    const dir = tempDir();
    const first = await rig(dir);
    const good = first.manager.activeId;
    const broken = first.manager.create('Marketing');
    const brokenFile = first.manager.registry.dbFile(broken.id);
    for (const close of closers.splice(0)) await close();

    // Something that is not a database, where one is meant to be.
    writeFileSync(brokenFile, 'not a database at all');
    rmSync(`${brokenFile}-wal`, { force: true });
    rmSync(`${brokenFile}-shm`, { force: true });

    const again = await rig(dir);

    // Up. The healthy workspace works.
    expect(again.manager.get(good)).toBeTruthy();
    expect(again.manager.active().store.bots.list().length).toBeGreaterThan(0);

    // The broken one is listed, and says why rather than failing on click.
    const summary = again.manager.list().find((w) => w.id === broken.id);
    expect(summary).toBeTruthy();
    expect(summary!.problem).toBeTruthy();
    expect(again.manager.problems.some((p) => p.id === broken.id)).toBe(true);

    // And the daemon is honest about it on the wire.
    const boot = await again.call<{ storage: { problems: string[] } }>('system.bootstrap');
    expect(boot.storage.problems).toHaveLength(1);
  });

  it('is still serving when the active workspace is the broken one', async () => {
    const dir = tempDir();
    const first = await rig(dir);
    const only = first.manager.activeId;
    const file = first.manager.registry.dbFile(only);
    for (const close of closers.splice(0)) await close();

    writeFileSync(file, 'not a database at all');
    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });

    const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
    await runtime.start();
    const registry = WorkspaceRegistry.open({
      dataDir: dir,
      legacyDbFile: join(dir, 'harness.db'),
      defaultName: 'Lobstack',
    });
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

    // Constructing it did not throw, which is the whole point: `main.ts` gets
    // as far as `http.listen` and the window has something to talk to.
    expect(manager.problems).toHaveLength(1);
    // And what it says when asked is the reason, not the symptom.
    expect(() => manager.active()).toThrow(/could not be opened/i);
  });
});

describe('a workspace name', () => {
  /*
   * The name is not decoration any more. Since workspaces it is what the
   * DIRECTORY is derived from, so an empty one slugged to nothing, fell back
   * to the literal "workspace", and put the user's database at
   * `workspaces/workspace/harness.db` with a blank label in the switcher and
   * no explanation anywhere. Settings saves this field on blur, so clearing it
   * and tabbing away was all it took. `create` and `rename` already refused a
   * blank name; this was the hole in the set.
   */
  it('cannot be set to nothing', async () => {
    const h = await rig();
    await expect(h.call('workspace.update', { patch: { name: '   ' } })).rejects.toThrow(
      /needs a name/i,
    );
    await expect(h.call('workspace.update', { patch: { name: '' } })).rejects.toThrow(
      /needs a name/i,
    );
    expect(h.manager.active().store.workspace.get().name).toBe('Lobstack');
  });

  it('is trimmed, and still updates the switcher', async () => {
    const h = await rig();
    await h.call('workspace.update', { patch: { name: '  Dan Inc  ' } });
    expect(h.manager.active().store.workspace.get().name).toBe('Dan Inc');
    expect(h.manager.list()[0]!.name).toBe('Dan Inc');
  });

  it('leaves other fields alone', async () => {
    const h = await rig();
    await h.call('workspace.update', { patch: { knowledgeMd: '# lobsters' } });
    expect(h.manager.active().store.workspace.get().knowledgeMd).toBe('# lobsters');
    expect(h.manager.active().store.workspace.get().name).toBe('Lobstack');
  });
});
