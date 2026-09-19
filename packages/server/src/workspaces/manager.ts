/**
 * Several workspaces, at once.
 *
 * The store layer made the decision: one SQLite file per workspace, not a
 * `workspace_id` column. That buys isolation a query cannot violate and makes
 * deleting a workspace an `rm`. The bill comes here -- the daemon now holds a
 * `Store` per workspace and has to route every call to the right one.
 *
 * ## All of them run. Only one of them is watched.
 *
 * The alternative was to keep one workspace live and tear it down on a switch.
 * It is less code and it is wrong: a routine is a promise that something
 * happens at 6am whether or not you are looking at it, and a scheduler that
 * only runs for the workspace whose tab is open turns that promise into "your
 * scheduled work silently did not run". Nobody would find that in the UI; they
 * would find it in a missing report a week later.
 *
 * The feared cost of running them all does not survive inspection. A workspace
 * that nobody is talking to holds a SQLite handle and a one-minute timer. It
 * holds no engine session and spawns no MCP process, because those are created
 * per (thread, bot) when a run starts -- so six idle workspaces cost six file
 * handles, and six workspaces whose routines are firing cost exactly what the
 * user asked for when they wrote six routines.
 *
 * What does not fan out is the socket. Each workspace has its own `EventBus`,
 * and the client is subscribed to the active one only, so a run in Marketing
 * cannot deliver a `message.created` into a window looking at Engineering.
 * Sharing one bus across workspaces would have made the cross-workspace leak
 * expressible again through the back door.
 *
 * What the user is not allowed to be surprised by is surfaced instead: the
 * manager watches every workspace's bus for things that need a person, and
 * emits `workspace.updated` on the ACTIVE bus so the switcher can say "2
 * waiting on you" beside a workspace nobody is looking at.
 */

import type { EventName, EventPayloads, WorkspaceSummary } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { EventBus } from '../bus.js';
import { ConnectorManager } from '../connectors/manager.js';
import { Dispatcher } from '../dispatch.js';
import { log } from '../logger.js';
import { Orchestrator } from '../orchestrator.js';
import { Scheduler } from '../routines.js';
import { seedIfEmpty } from '../seed.js';
import type { SecretVault } from '../vault.js';
import type { AgentRuntime } from '@harness/core';
import { WorkspaceRegistry } from './registry.js';

/** One live workspace and everything that belongs to it. */
export interface WorkspaceHandle {
  readonly id: string;
  readonly name: string;
  readonly dbFile: string;
  readonly dir: string;
  readonly store: Store;
  readonly bus: EventBus;
  readonly connectors: ConnectorManager;
  readonly orchestrator: Orchestrator;
  readonly dispatcher: Dispatcher;
  readonly scheduler: Scheduler;
}

export interface WorkspaceManagerOptions {
  registry: WorkspaceRegistry;
  runtime: AgentRuntime;
  vault: SecretVault;
  workDir: string;
  /**
   * Run for every workspace as it opens, and the returned function runs when
   * it closes. This is how the notifier is attached per workspace: a webhook
   * for an approval must fire whether or not that workspace is the one on
   * screen -- it is the only way a person finds out at all.
   */
  onOpen?: (handle: WorkspaceHandle) => (() => void) | void;
  /** Scheduler tick, exposed so a test can drive time rather than wait for it. */
  schedulerIntervalMs?: number;
}

type AnyHandler = (event: EventName, data: unknown) => void;

export class WorkspaceManager {
  private readonly handles = new Map<string, WorkspaceHandle>();
  private readonly detachers = new Map<string, Array<() => void>>();
  private readonly listeners = new Set<AnyHandler>();
  private detachActive: (() => void) | null = null;
  private activeIdValue: string;
  /** True once the daemon is serving, so workspaces opened later start too. */
  private schedulersRunning = false;

  constructor(private readonly opts: WorkspaceManagerOptions) {
    const registry = opts.registry;
    for (const entry of registry.list()) this.openOne(entry.id, entry.name);
    this.activeIdValue = registry.activeId;
    this.attachActive();
  }

  get registry(): WorkspaceRegistry {
    return this.opts.registry;
  }

  get activeId(): string {
    return this.activeIdValue;
  }

  active(): WorkspaceHandle {
    const handle = this.handles.get(this.activeIdValue);
    if (!handle) throw new Error(`the active workspace is not open: ${this.activeIdValue}`);
    return handle;
  }

  get(id: string): WorkspaceHandle | undefined {
    return this.handles.get(id);
  }

  /**
   * Every workspace, with the two numbers that decide whether someone should
   * look at it. Read straight from each store, because the question "does
   * Marketing need me" has to be answerable about a workspace this client has
   * never had open.
   */
  list(): WorkspaceSummary[] {
    return this.opts.registry.list().map((entry) => {
      const handle = this.handles.get(entry.id);
      if (!handle) {
        return {
          id: entry.id,
          name: entry.name,
          active: entry.id === this.activeIdValue,
          bots: 0,
          pendingApprovals: 0,
          activeRuns: 0,
          createdAt: entry.createdAt,
        };
      }
      return {
        id: entry.id,
        // The database is the authority on its own name; the index is a cache
        // of it so that listing workspaces does not mean opening every file.
        name: handle.store.workspace.get().name,
        active: entry.id === this.activeIdValue,
        bots: handle.store.bots.list().length,
        pendingApprovals: handle.store.approvals.listPending().length,
        activeRuns: handle.store.runs.active().length,
        createdAt: entry.createdAt,
      };
    });
  }

  /**
   * Subscribe to the active workspace's events.
   *
   * The subscription follows the switch: the socket layer registers once and
   * from then on receives whatever the workspace on screen is doing, and
   * nothing from the others.
   */
  onAny(handler: AnyHandler): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  create(name: string): WorkspaceSummary {
    const entry = this.opts.registry.create(name);
    this.openOne(entry.id, entry.name);
    const summary = this.list().find((w) => w.id === entry.id);
    /* c8 ignore next */
    if (!summary) throw new Error('the workspace was created but is not listed');
    return summary;
  }

  rename(id: string, name: string): WorkspaceSummary {
    const handle = this.handles.get(id);
    if (!handle) throw new Error(`no such workspace: ${id}`);
    handle.store.workspace.update({ name });
    this.opts.registry.rename(id, name);
    const summary = this.list().find((w) => w.id === id);
    /* c8 ignore next */
    if (!summary) throw new Error('the workspace was renamed but is not listed');
    this.announce();
    return summary;
  }

  /**
   * What is in flight in a workspace, as a sentence, or null when nothing is.
   *
   * Switching does not stop work -- every workspace keeps running -- so this
   * is not a veto. It is what the UI says out loud before the switch, because
   * "where did my bot go" is the question a silent switch creates.
   */
  busyDescription(id: string): string | null {
    const handle = this.handles.get(id);
    if (!handle) return null;
    const runs = handle.store.runs.active().length;
    if (runs === 0) return null;
    return runs === 1 ? '1 run is still going' : `${runs} runs are still going`;
  }

  switchTo(id: string): WorkspaceHandle {
    const handle = this.handles.get(id);
    if (!handle) throw new Error(`no such workspace: ${id}`);
    if (id === this.activeIdValue) return handle;

    this.detachActive?.();
    this.detachActive = null;
    this.activeIdValue = id;
    this.opts.registry.setActive(id);
    this.attachActive();

    log().info('workspaces', 'switched', { to: id, name: handle.name });
    this.announce();
    return handle;
  }

  /**
   * Close a workspace and delete its directory.
   *
   * The vault is swept first. Connector secrets live per install (see
   * `main.ts` for why), keyed by connector id, so removing the directory alone
   * would leave this workspace's credentials behind in a file nothing points
   * at any more -- which is the one way "deleting a workspace is an rm" would
   * have been a lie.
   */
  async remove(id: string): Promise<void> {
    const handle = this.handles.get(id);
    if (!handle) throw new Error(`no such workspace: ${id}`);
    if (this.handles.size <= 1) {
      throw new Error('a workspace cannot be deleted when it is the only one');
    }

    for (const connector of handle.store.connectors.list()) {
      if (connector.credentialRef) this.opts.vault.remove(connector.credentialRef);
    }

    const wasActive = id === this.activeIdValue;
    if (wasActive) {
      this.detachActive?.();
      this.detachActive = null;
    }
    await this.closeOne(id);
    this.opts.registry.remove(id);
    this.handles.delete(id);

    if (wasActive) {
      this.activeIdValue = this.opts.registry.activeId;
      this.attachActive();
    }
    log().info('workspaces', 'deleted', { id });
    this.announce();
  }

  /**
   * Start every workspace's scheduler. Called once the daemon is serving.
   *
   * The latch matters: a workspace created later must have its scheduler
   * started too, or a routine written in a brand-new workspace would sit there
   * doing nothing until the next restart -- which is the exact failure this
   * whole "every workspace runs" decision exists to avoid, arrived at from the
   * other direction.
   */
  startSchedulers(): void {
    this.schedulersRunning = true;
    for (const handle of this.handles.values()) handle.scheduler.start();
  }

  /**
   * Runs in flight anywhere on this install.
   *
   * Asked before the engine is swapped. The engine is per install -- one
   * `provider.json`, one credential, one `RuntimeHost` shared by every
   * workspace -- so a swap that only looked at the active workspace would
   * strand a run mid-turn in another one. Both sources are counted for the
   * same reason the single-workspace version counted both: the store knows
   * about runs that outlived a restart, and the orchestrator knows about the
   * `queued` moment the store's query deliberately does not.
   */
  busyRuns(): number {
    let busy = 0;
    for (const handle of this.handles.values()) {
      busy += Math.max(handle.store.runs.active().length, handle.orchestrator.inFlight);
    }
    return busy;
  }

  /**
   * Let go of every engine session everywhere, and forget the ids.
   *
   * A session id belongs to the engine that minted it, and the engine belongs
   * to the install rather than to a workspace -- so when it is replaced, every
   * workspace's stored ids are stale, not just the one on screen.
   */
  async releaseEngineSessions(): Promise<void> {
    for (const handle of this.handles.values()) {
      await handle.orchestrator.closeAllSessions();
      for (const thread of handle.store.threads.withRuntimeSessions()) {
        handle.store.threads.setRuntimeSession(thread.id, null);
      }
    }
  }

  async shutdown(): Promise<void> {
    for (const id of [...this.handles.keys()]) await this.closeOne(id);
    this.handles.clear();
    this.listeners.clear();
    this.detachActive?.();
    this.detachActive = null;
  }

  /* ---------------------------------------------------------------- */

  private openOne(id: string, name: string): WorkspaceHandle {
    const registry = this.opts.registry;
    const dbFile = registry.dbFile(id);
    const store = openStore({ file: dbFile, workspaceName: name });
    const bus = new EventBus();
    const connectors = new ConnectorManager(store, this.opts.vault);
    const orchestrator = new Orchestrator(store, this.opts.runtime, bus, connectors, {
      workDir: this.opts.workDir,
    });
    orchestrator.reconcileOnBoot();
    const dispatcher = new Dispatcher(store, bus, orchestrator);
    orchestrator.attachDispatcher(dispatcher);
    const scheduler = new Scheduler(store, orchestrator, bus, {
      ...(this.opts.schedulerIntervalMs !== undefined
        ? { intervalMs: this.opts.schedulerIntervalMs }
        : {}),
    });

    /*
     * `seedIfEmpty` guards on any bot existing. With one database per
     * workspace that guard is now per workspace, which is exactly what a new
     * workspace needs: it is empty, so it gets the starter bots, and an
     * existing one is left alone.
     */
    seedIfEmpty(store, bus);

    const handle: WorkspaceHandle = {
      id,
      name,
      dbFile,
      dir: registry.dir(id),
      store,
      bus,
      connectors,
      orchestrator,
      dispatcher,
      scheduler,
    };
    this.handles.set(id, handle);

    if (this.schedulersRunning) scheduler.start();

    const detachers: Array<() => void> = [];
    const fromHook = this.opts.onOpen?.(handle);
    if (fromHook) detachers.push(fromHook);
    detachers.push(bus.onAny((event) => this.noticeBackgroundWork(id, event)));
    this.detachers.set(id, detachers);

    return handle;
  }

  private async closeOne(id: string): Promise<void> {
    const handle = this.handles.get(id);
    if (!handle) return;
    for (const detach of this.detachers.get(id) ?? []) detach();
    this.detachers.delete(id);
    handle.scheduler.stop();
    await handle.orchestrator.shutdown();
    handle.store.close();
    this.handles.delete(id);
  }

  private attachActive(): void {
    const handle = this.handles.get(this.activeIdValue);
    /* c8 ignore next */
    if (!handle) return;
    this.detachActive = handle.bus.onAny((event, data) => {
      for (const listener of this.listeners) listener(event, data);
    });
  }

  /**
   * Something happened somewhere nobody is looking. Say so on the active bus.
   *
   * Only the events that change whether a workspace needs a person. A
   * `message.delta` from a background run is none of the foreground's
   * business, and forwarding it would be the leak this design exists to
   * prevent.
   */
  private noticeBackgroundWork(id: string, event: EventName): void {
    if (id === this.activeIdValue) return;
    if (
      event !== 'approval.requested' &&
      event !== 'approval.resolved' &&
      event !== 'run.updated'
    ) {
      return;
    }
    this.announce();
  }

  /** Publish the workspace list on the active bus. */
  private announce(): void {
    const handle = this.handles.get(this.activeIdValue);
    if (!handle) return;
    const payload: EventPayloads['workspace.updated'] = {
      workspaces: this.list(),
      activeId: this.activeIdValue,
    };
    handle.bus.emit('workspace.updated', payload);
  }
}
