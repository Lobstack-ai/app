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

import type { OwnApps } from '../ownAppTools.js';
import type { LiveBrowserHub } from '../liveBrowser.js';
import type { LoginVault } from '../logins.js';
import type { CredentialVault } from '../credentials.js';
import type { TerminalHub } from '../terminal.js';
import type { Renderer } from '@harness/browser/render';
import type { EventName, EventPayloads, WorkspaceSummary } from '@harness/core';
import { openStore, type MemoryRepo, type Store } from '@harness/store';
import { JobService } from '../jobs.js';
import { LearningService } from '../learning.js';
import { TasteService } from '../taste.js';
import { ImprovementService } from '../improvements.js';
import { AutonomyService } from '../autonomy.js';
import { ReviewService } from '../review.js';
import { DesktopService } from '../desktop/service.js';
import type { DesktopDriver } from '../desktop/driver.js';
import { dirname, join, resolve } from 'node:path';
import { OLD_NAME } from '../dataFolder.js';
import { EventBus } from '../bus.js';
import { ConnectorManager } from '../connectors/manager.js';
import { Dispatcher } from '../dispatch.js';
import { log } from '../logger.js';
import { RepoManager } from '../git.js';
import { Checkpoints } from '../checkpoints.js';
import { Orchestrator } from '../orchestrator.js';
import { replayServiceFor } from '../replay.js';
import { Scheduler } from '../routines.js';
import { Alarms } from '../alarms.js';
import type { ThisComputer } from '../basicTools.js';
import { followUp } from '../followUp.js';
import type { TriggerToolHost } from '../triggers/tools.js';
import { dropStarterKnowledge, seedIfEmpty } from '../seed.js';
import type { SecretVault } from '../vault.js';
import type { MaybePromise } from '../serial.js';
import { PaymentService, type Payees } from '../payments/service.js';
import type { AgentRuntime } from '@harness/core';
import { WorkspaceRegistry, type WorkspaceProblem } from './registry.js';
import { WorkspaceLifetime } from './lifetime.js';
import { versionsIn } from '../fileVersions.js';
import { closeBrowserSignIns } from '../connectors/signIn.js';

/** One live workspace and everything that belongs to it. */
export interface WorkspaceHandle {
  readonly id: string;
  readonly name: string;
  readonly dbFile: string;
  readonly dir: string;
  readonly store: Store;
  readonly bus: EventBus;
  readonly connectors: ConnectorManager;
  readonly repos: RepoManager;
  readonly orchestrator: Orchestrator;
  readonly dispatcher: Dispatcher;
  readonly scheduler: Scheduler;
  readonly alarms: Alarms;
  /** Delegated jobs (jobs.ts). */
  readonly jobs: JobService;
  /** Feedback and taste (taste.ts). */
  readonly taste: TasteService;
  /** Bots that learn, step 2: keeping and undoing improvements (improvements.ts). */
  readonly improvements: ImprovementService;
  /** Bots that learn, step 4: earned permissions (autonomy.ts). */
  readonly autonomy: AutonomyService;
  /** Bots that learn, step 2: when bots look back, and episodes (review.ts). */
  readonly review: ReviewService;
  /** Desktop control, Labs (desktop/service.ts). */
  readonly desktop: DesktopService;
  /** Its side work, waited for before its database closes (lifetime.ts). */
  readonly life: WorkspaceLifetime;
}

export interface WorkspaceManagerOptions {
  registry: WorkspaceRegistry;
  runtime: AgentRuntime;
  vault: SecretVault;
  workDir: string;
  /** The app's own data folder: never read by an agent's read_local_file (localFiles.ts). */
  dataDir?: string;
  /**
   * Run for every workspace as it opens, and the returned function runs when
   * it closes. This is how the notifier is attached per workspace: a webhook
   * for an approval must fire whether or not that workspace is the one on
   * screen -- it is the only way a person finds out at all.
   */
  onOpen?: (handle: WorkspaceHandle) => (() => void) | void;
  /** Scheduler tick, exposed so a test can drive time rather than wait for it. */
  schedulerIntervalMs?: number;
  /** Every agent paused by the person (pause.ts). */
  paused?: () => boolean;
  /**
   * Whether an empty workspace is given the three starter agents and
   * #general. The daemon passes false: a new person starts from "What do you
   * want help with?" (the job-first first run and simple mode only appear on a
   * workspace with no agents), so seeded agents hid both. Tests keep the old
   * default.
   */
  seedStarterAgents?: boolean;
  /** Where each workspace's bots make triggers (`create_trigger`). */
  triggerTools?: (ws: { id: string; store: Store; bus: EventBus }) => TriggerToolHost | null;
  /** The Gateway search for the built-in web tools, read at each run. See Orchestrator. */
  webSearch?: () => MaybePromise<{ url: string; apiKey: string } | null>;
  /** The browser server's search keys and human-check socket, read at each run (main.ts). */
  browserEnv?: () => MaybePromise<Record<string, string>>;
  /** The PDF and PNG renderer, one for the whole daemon. See Orchestrator. */
  renderer?: Renderer | null;
  /** The person's own memory, one for the whole install. See Orchestrator. */
  userMemory?: MemoryRepo | null;
  /** The live browser view, one for the whole daemon. See liveBrowser.ts. */
  liveBrowser?: LiveBrowserHub | null;
  /** Saved logins, one list for the whole install. See logins.ts. */
  logins?: LoginVault | null;
  /** Saved keys, cards and bank accounts, one list for the whole install. See credentials.ts. */
  credentials?: CredentialVault | null;
  /** The owner's own Mail and Calendar (ownAppTools.ts). */
  printing?: import('../printAgents.js').Printing;
  ownApps?: (OwnApps & { mine: (startedBy: string | null) => boolean }) | null;
  /** This computer, for the agents on it (basicTools.ts). */
  computer?: ThisComputer;
  /** The integrated terminal, one for the whole daemon; bots' commands stream into it. See terminal.ts. */
  terminal?: TerminalHub | null;
  /** This computer's desktop driver (E8.2), shared by every workspace. Null where there is none. */
  /** The person's switch over every agent's payments. */
  paymentsFrozen?: () => boolean;
  /** Who the person said yes to paying (payments/mine.ts). */
  payees?: Payees;
  /** Why an amount would pass the day's limit for every agent together. */
  paymentsOverDay?: (amountUsd: number, exceptId?: string) => string | null;
  desktopDriver?: DesktopDriver | null;
  /**
   * What else the switcher should say about a workspace: whether it is shared
   * with a Lobstack team (`sync/engine.ts`). Read at each `list()`, from memory.
   */
  describe?: (id: string) => Pick<WorkspaceSummary, 'shared'> | undefined;
}

type AnyHandler = (event: EventName, data: unknown) => void;

export class WorkspaceManager {
  private readonly handles = new Map<string, WorkspaceHandle>();
  private readonly detachers = new Map<string, Array<() => void>>();
  /** Workspaces being closed, so a delete and a daemon stop that overlap close each one once. */
  private readonly closing = new Map<string, Promise<void>>();
  private readonly listeners = new Set<AnyHandler>();
  private detachActive: (() => void) | null = null;
  private activeIdValue: string;
  /** True once the daemon is serving, so workspaces opened later start too. */
  private schedulersRunning = false;
  /** Workspaces that would not open, and why. Never a reason to exit. */
  private readonly failures: WorkspaceProblem[] = [];

  /**
   * Open every workspace, and let none of them stop the others.
   *
   * This loop used to be `for (...) this.openOne(...)` with nothing around it,
   * and it runs before the daemon binds its port. So one unreadable database
   * -- a disk that filled mid-write, a file a backup agent still has open, a
   * migration that will not apply -- did not cost that workspace, it cost the
   * whole daemon: the process exited and the window could only report that
   * nothing was listening. A workspace that will not open is now a workspace
   * that is listed with its error beside it, in an app that otherwise works.
   */
  constructor(private readonly opts: WorkspaceManagerOptions) {
    const registry = opts.registry;
    for (const entry of registry.list()) {
      try {
        const handle = this.openOne(entry.id, entry.name);
        /*
         * The index caches each database's name, and the database is the
         * authority. A migration can rename a workspace underneath the cache
         * -- v24 did, when the app's default "Lob Bot" became "Lobstack" -- so
         * the cache is brought back into line here, where every store has
         * just been opened and migrated, rather than left for a workspace that
         * later fails to open to be listed under a name it no longer has.
         */
        const current = handle.store.workspace.get().name;
        if (current !== entry.name) registry.rename(entry.id, current);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.failures.push({ id: entry.id, scope: 'open', message });
        log().error('workspaces', 'a workspace would not open; the others are unaffected', {
          id: entry.id,
          file: registry.dbFile(entry.id),
          err,
        });
      }
    }
    // Land somewhere real. Being pointed at a workspace that did not open is
    // the one state in which every handler throws.
    this.activeIdValue = this.handles.has(registry.activeId)
      ? registry.activeId
      : ([...this.handles.keys()][0] ?? registry.activeId);
    this.attachActive();
  }

  /** Everything wrong with this install's workspaces, registry and manager. */
  get problems(): WorkspaceProblem[] {
    return [...this.opts.registry.problems, ...this.failures];
  }

  get registry(): WorkspaceRegistry {
    return this.opts.registry;
  }

  get activeId(): string {
    return this.activeIdValue;
  }

  /**
   * The workspace this socket is looking at.
   *
   * Throwing here reaches the client as an error frame, which is why the
   * message is the recorded reason rather than the symptom. "The active
   * workspace is not open" tells the user nothing they had not worked out; the
   * sentence from the failure that caused it is the whole point of surviving
   * that failure in the first place.
   */
  active(): WorkspaceHandle {
    const handle = this.handles.get(this.activeIdValue);
    if (handle) return handle;
    const problems = this.problems;
    const mine = problems.find((p) => p.id === this.activeIdValue) ?? problems[0];
    throw new Error(
      mine
        ? `This workspace could not be opened. ${mine.message}`
        : `the active workspace is not open: ${this.activeIdValue}`,
    );
  }

  get(id: string): WorkspaceHandle | undefined {
    return this.handles.get(id);
  }

  /** The open workspace this agent lives in, whichever is on screen (the outside-app door, outsideMcp.ts). */
  findBot(botId: string): WorkspaceHandle | undefined {
    for (const h of this.handles.values()) if (h.store.bots.get(botId)) return h;
    return undefined;
  }

  /** Every open workspace. */
  opened(): WorkspaceHandle[] {
    return [...this.handles.values()];
  }

  /** Every open workspace's store: install-wide figures (firstAnswer.ts). */
  stores(): Store[] {
    return [...this.handles.values()].map((h) => h.store);
  }

  async stopComputer(): Promise<{ stopped: number }> {
    const results = await Promise.all([...this.handles.values()].map((handle) => handle.desktop.stop()));
    return { stopped: results.reduce((total, result) => total + result.stopped, 0) };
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
        const problem = this.failures.find((p) => p.id === entry.id);
        return {
          id: entry.id,
          name: entry.name,
          active: entry.id === this.activeIdValue,
          bots: 0,
          pendingApprovals: 0,
          activeRuns: 0,
          createdAt: entry.createdAt,
          // A workspace in the list that cannot be entered has to say so here.
          // Without it the switcher offers a row that fails on click, which is
          // the one behaviour worse than not offering it at all.
          ...(problem ? { problem: problem.message } : {}),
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
        ...(this.opts.describe?.(entry.id) ?? {}),
      };
    });
  }

  /** Something the list shows changed (a workspace was shared or stopped being). Tell the window. */
  refresh(): void {
    this.announce();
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

  /**
   * Make a workspace, or leave nothing behind.
   *
   * The directory is written before the database is opened, so a create that
   * fails halfway used to leave an entry in the index whose store had never
   * been constructed -- a row in the switcher that threw on click, and one the
   * next boot would faithfully try to open again. Undoing it means the failure
   * is a message in the form and nothing else.
   */
  create(name: string): WorkspaceSummary {
    const entry = this.opts.registry.create(name);
    try {
      this.openOne(entry.id, entry.name);
    } catch (err) {
      log().error('workspaces', 'a new workspace could not be opened; undoing it', {
        id: entry.id,
        err,
      });
      this.opts.registry.discard(entry.id);
      this.handles.delete(entry.id);
      throw err;
    }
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
   * The vault is swept too, once nothing in the workspace is running that
   * could still be using a credential. Connector secrets live per install (see
   * `main.ts` for why), keyed by connector id, so removing the directory alone
   * would leave this workspace's credentials behind in a file nothing points
   * at any more -- which is the one way "deleting a workspace is an rm" would
   * have been a lie.
   */
  async remove(id: string): Promise<void> {
    const handle = this.handles.get(id);
    if (!handle) throw new Error(`no such workspace: ${id}`);
    // Closing takes a moment now (runs are stopped and waited for), so a
    // second delete can land while the first is still going.
    if (this.closing.has(id)) throw new Error('that workspace is already being deleted');
    if (this.handles.size - this.closing.size <= 1) {
      throw new Error('a workspace cannot be deleted when it is the only one');
    }

    // Read while the database is open; swept once it is closed.
    const credentialRefs = handle.store.connectors
      .list()
      .map((connector) => connector.credentialRef)
      .filter((ref): ref is string => Boolean(ref));

    const wasActive = id === this.activeIdValue;
    if (wasActive) {
      this.detachActive?.();
      this.detachActive = null;
    }
    await this.closeOne(id);
    for (const ref of credentialRefs) await this.opts.vault.remove(ref);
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
    for (const handle of this.handles.values()) this.startSchedule(handle);
  }

  /** Its schedules, and the Astac runs that closing the app cut short. */
  private startSchedule(handle: WorkspaceHandle): void {
    handle.scheduler.start();
    handle.alarms.start();
    void handle.orchestrator.carryOn().catch((err: unknown) => log().warn('workspaces', 'could not carry on the runs the last closing cut short', { err }));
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
      handle.store.history.clearSessions();
    }
  }

  async shutdown(): Promise<void> {
    // Side by side: each waits for its own runs, and none of them for another's.
    await Promise.all([...this.handles.keys()].map((id) => this.closeOne(id)));
    this.handles.clear();
    this.listeners.clear();
    this.detachActive?.();
    this.detachActive = null;
  }

  /* ---------------------------------------------------------------- */

  private openOne(id: string, name: string): WorkspaceHandle {
    const registry = this.opts.registry;
    const dbFile = registry.dbFile(id);
    // <data folder>/workspaces/<id>/harness.db
    const home = resolve(dirname(dbFile), '..', '..');
    const before = join(dirname(home), OLD_NAME);
    const store = openStore({ file: dbFile, workspaceName: name, ...(before === home ? {} : { moved: { from: before, to: home } }) });
    try {
      return this.buildOne(id, name, dbFile, store);
    } catch (err) {
      /*
       * A handle nobody holds is a file nobody can delete.
       *
       * Everything below `openStore` can throw -- a migration, the seed, the
       * orchestrator's boot reconciliation -- and on Windows an open SQLite
       * handle is why the directory the failed workspace lives in then cannot
       * be removed. Close it on the way out so the failure costs one message
       * and not a locked directory that survives until the app is quit.
       */
      store.close();
      throw err;
    }
  }

  private buildOne(id: string, name: string, dbFile: string, store: Store): WorkspaceHandle {
    const registry = this.opts.registry;
    const bus = new EventBus();
    const life = new WorkspaceLifetime();
    const connectors = new ConnectorManager(store, this.opts.vault);
    /*
     * Repositories live beside this workspace's database, not under a shared
     * folder, so switching workspace switches checkouts too. A clone from one
     * workspace appearing in another's file tree would be the same class of
     * mistake the one-file-per-workspace design exists to prevent.
     */
    const repos = new RepoManager(store, join(registry.dir(id), 'repos'), async (key) => {
      const secrets = await this.opts.vault.get(key);
      return secrets.token ?? null;
    });
    /* Made after the orchestrator, which it needs; a bot's run_routine reaches it through this. */
    let scheduler: Scheduler | null = null;
    /* Undo for files (checkpoints.ts): beside this workspace's database, like its repositories. */
    const checkpoints = new Checkpoints(join(registry.dir(id), 'checkpoints'));
    void checkpoints.prune();
    const orchestrator = new Orchestrator(store, this.opts.runtime, bus, connectors, {
      checkpoints,
      runRoutine: (routineId, startedBy) => {
        if (!scheduler) return Promise.reject(new Error('Schedules are not running yet.'));
        return scheduler.run(routineId, { unattended: false, startedBy });
      },
      workDir: this.opts.workDir,
      ...(this.opts.dataDir ? { protectedDirs: [this.opts.dataDir], fileVersions: versionsIn(this.opts.dataDir) } : {}),
      repos,
      vault: this.opts.vault,
      // Beside this workspace's database, so a switch takes the attachments
      // with it rather than reading the previous workspace's folder.
      attachmentDir: registry.dir(id),
      ...(this.opts.webSearch ? { webSearch: this.opts.webSearch } : {}),
      ...(this.opts.browserEnv ? { browserEnv: this.opts.browserEnv } : {}),
      ...(this.opts.renderer ? { renderer: this.opts.renderer } : {}),
      ...(this.opts.userMemory ? { userMemory: this.opts.userMemory } : {}),
      ...(this.opts.liveBrowser ? { liveBrowser: this.opts.liveBrowser } : {}),
      ...(this.opts.logins ? { logins: this.opts.logins } : {}),
      ...(this.opts.credentials ? { credentials: this.opts.credentials } : {}),
      ...(this.opts.printing ? { printing: this.opts.printing } : {}),
      ...(this.opts.ownApps ? { ownApps: this.opts.ownApps } : {}),
      ...(this.opts.computer ? { computer: this.opts.computer } : {}),
      ...(this.opts.terminal ? { terminal: this.opts.terminal } : {}),
      ...(this.opts.triggerTools
        ? { triggerTools: () => this.opts.triggerTools!({ id, store, bus }) }
        : {}),
    });
    orchestrator.reconcileOnBoot();
    const dispatcher = new Dispatcher(store, bus, orchestrator);
    orchestrator.attachDispatcher(dispatcher);
    // After reconcileOnBoot, which is what marks a relay step's dead run failed.
    dispatcher.reconcileRelaysOnBoot();
    const jobs = new JobService(store, bus, orchestrator);
    orchestrator.attachJobs(jobs);
    // After reconcileOnBoot too: nothing is running now, so no job is still planning or working.
    jobs.reconcileOnBoot();
    const taste = new TasteService(store, bus, { runtime: this.opts.runtime, userMemory: this.opts.userMemory ?? null, life });
    jobs.attachTaste(taste);
    orchestrator.attachFeedback(taste);
    /* Outcomes and scorecards (bots that learn): measured as things happen, on this computer. */
    const learning = new LearningService(store, bus);
    learning.start();
    /* Step 2: a bot looks back after work and proposes; nothing is applied until a person keeps it. */
    /* Step 4: track records, offers to stop asking, and taking permissions back. */
    const autonomy = new AutonomyService(store, bus);
    autonomy.start();
    const improvements = new ImprovementService(store, bus, { taste, userMemory: this.opts.userMemory ?? null, autonomy });
    improvements.start();
    /* The join with step 3: a suggested skill edit is tested by replay as soon as it is stored. */
    const runtime = this.opts.runtime;
    const review = new ReviewService(store, bus, {
      runtime,
      taste,
      replay: (input) => replayServiceFor({ store, orchestrator, runtime }).run(input),
      life,
    });
    review.start();
    const desktop = new DesktopService(store, bus, {
      driver: this.opts.desktopDriver ?? null,
      attachmentDir: registry.dir(id),
      interrupt: (runId) => orchestrator.interrupt(runId),
    });
    orchestrator.attachDesktop(desktop);
    orchestrator.attachPayments(new PaymentService(store, this.opts.vault, {}, undefined, this.opts.paymentsFrozen, this.opts.paymentsOverDay, this.opts.payees ?? null));
    scheduler = new Scheduler(store, orchestrator, bus, {
      ...(this.opts.schedulerIntervalMs !== undefined
        ? { intervalMs: this.opts.schedulerIntervalMs }
        : {}),
      ...(this.opts.paused ? { paused: this.opts.paused } : {}),
    });

    /* Alarms, and the follow-ups that start their agent again in the conversation they were set in. */
    const alarms = new Alarms(store, bus, (alarm, late) => followUp({ store, bus, orchestrator }, alarm, late));
    orchestrator.attachAlarms(alarms);

    /*
     * `seedIfEmpty` guards on any bot existing. With one database per
     * workspace that guard is now per workspace, which is exactly what a new
     * workspace needs: it is empty, so it gets the starter bots, and an
     * existing one is left alone. The daemon asks for skills and the
     * knowledge note only; see `seedStarterAgents`.
     */
    seedIfEmpty(store, bus, { agents: this.opts.seedStarterAgents !== false });
    // The old starter guidance in the knowledge, if it is still there: every agent paid for it on every request.
    dropStarterKnowledge(store);

    const handle: WorkspaceHandle = {
      id,
      name,
      dbFile,
      dir: registry.dir(id),
      store,
      bus,
      connectors,
      repos,
      orchestrator,
      dispatcher,
      scheduler,
      alarms,
      jobs,
      taste,
      improvements,
      autonomy,
      review,
      desktop,
      life,
    };
    this.handles.set(id, handle);

    if (this.schedulersRunning) this.startSchedule(handle);

    const detachers: Array<() => void> = [() => learning.stop(), () => improvements.stop(), () => review.stop(), () => autonomy.stop()];
    const fromHook = this.opts.onOpen?.(handle);
    if (fromHook) detachers.push(fromHook);
    detachers.push(bus.onAny((event) => this.noticeBackgroundWork(id, event)));
    this.detachers.set(id, detachers);

    return handle;
  }

  /**
   * Close one workspace, in the order its database survives. Once per
   * workspace: a delete and a daemon stop that overlap share the one close.
   */
  private closeOne(id: string): Promise<void> {
    const handle = this.handles.get(id);
    if (!handle) return this.closing.get(id) ?? Promise.resolve();
    let closing = this.closing.get(id);
    if (!closing) {
      closing = this.closeNow(handle).finally(() => this.closing.delete(id));
      this.closing.set(id, closing);
    }
    return closing;
  }

  /**
   * Everything a workspace has going, stopped before its database closes.
   *
   * Deleting a workspace used to close the store while its work went on: runs
   * kept executing, a look-back after a run was half way through a
   * light-model call, and their next write threw "The database connection is
   * not open" from a timer. Each step below exists because something reached
   * the store after it was closed:
   *
   *   1. Nothing new: side work is refused and told to stop (lifetime.ts),
   *      listeners come off the bus, and every timer is cleared. Its agents'
   *      sign-in windows are closed.
   *   2. Runs: stopped and settled, every engine session closed -- which is
   *      what stops an outside agent's process and each agent's browser
   *      helper -- and the code running them unwound (orchestrator.ts
   *      `shutdown`).
   *   3. What is still finishing: a scheduler tick, a look-back.
   *   4. The database, last and once.
   */
  private async closeNow(handle: WorkspaceHandle): Promise<void> {
    const id = handle.id;
    handle.life.close();
    // Its agents' sign-in windows: a browser helper nothing else would ever stop (signIn.ts).
    const botIds = handle.store.bots.list({ includeArchived: true }).map((b) => b.id);
    closeBrowserSignIns((profile) => botIds.some((botId) => profile.includes(botId)));
    for (const detach of this.detachers.get(id) ?? []) detach();
    this.detachers.delete(id);
    handle.scheduler.stop();
    handle.alarms.stop();
    handle.jobs.stop();
    await handle.orchestrator.shutdown();
    await handle.scheduler.settled();
    const left = await handle.life.drain();
    if (left > 0) log().warn('workspaces', 'side work was still running when the workspace closed', { id, left });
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
