import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type {
  ApprovalPolicy,
  Bootstrap,
  Bot,
  Id,
  Message,
  MethodParams,
  Routine,
  Workspace,
} from '@harness/core';
import { Connection } from '../client/connection.js';
import { FixtureTransport, fixturesRequested } from '../client/fixtures.js';
import type { EventName, EventPayloads } from '@harness/core';
import type { Transport } from '../client/transport.js';
import { readableOn } from '../lib/format.js';
import { Store, dmChannelFor, type AppState, type Drawer, type View } from './store.js';

const EVENTS: EventName[] = [
  'message.created',
  'message.delta',
  'message.updated',
  'run.updated',
  'step.created',
  'step.updated',
  'approval.requested',
  'approval.resolved',
  'presence.updated',
  'connector.updated',
  'routine.updated',
  'bot.updated',
  'thread.updated',
  'artifact.created',
  'notice',
];

const THEME_KEY = 'harness.theme';
export type ThemeChoice = 'system' | 'light' | 'dark';

export function readTheme(): ThemeChoice {
  try {
    const v = globalThis.localStorage?.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    /* private mode; system it is */
  }
  return 'system';
}

export function applyTheme(choice: ThemeChoice): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
  try {
    globalThis.localStorage?.setItem(THEME_KEY, choice);
  } catch {
    /* nothing to do */
  }
}

/**
 * The one place the product's identity reaches the stylesheet.
 *
 * `accentColor` comes from the bootstrap payload, which the daemon reads from
 * product.config.json. No component ever names a colour for the brand.
 */
export function applyProduct(product: Bootstrap['product']): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  root.style.setProperty('--accent', product.accentColor);
  root.style.setProperty('--accent-fg', readableOn(product.accentColor));
  if (globalThis.document) globalThis.document.title = product.displayName;
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

/**
 * Everything the UI can ask the daemon to do, in one object.
 *
 * Components never touch the transport. That keeps the "the client may not
 * reach past the protocol" rule enforceable by reading one file.
 */
export class Actions {
  constructor(
    readonly store: Store,
    readonly transport: Transport,
  ) {}

  #fail(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    this.store.toast('error', message);
  }

  async boot(): Promise<void> {
    try {
      const b = await this.transport.request('system.bootstrap', {});
      applyProduct(b.product);
      this.store.applyBootstrap(b);
      await Promise.all([this.refreshApprovals(), this.refreshSpend()]);

      const state = this.store.getSnapshot();
      if (state.bots.length === 0) {
        this.store.setView({ kind: 'first_bot' });
        return;
      }
      if (state.view.kind === 'thread' && state.thread) {
        // Reconnect: keep the user where they were, but re-read the thread.
        await this.openThread(state.thread.id);
        return;
      }
      if (state.view.kind !== 'first_bot') return;
      const needy =
        state.bots.find((bot) => (state.presence[bot.id]?.pendingApprovals ?? 0) > 0) ??
        state.bots[0];
      if (needy) await this.openBot(needy.id);
    } catch (err) {
      this.#fail(err);
    }
  }

  async refreshApprovals(): Promise<void> {
    try {
      this.store.setPendingApprovals(await this.transport.request('approval.list', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  async refreshSpend(): Promise<void> {
    try {
      this.store.setSpend(await this.transport.request('spend.summary', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  async refreshConnectors(): Promise<void> {
    try {
      this.store.setConnectors(await this.transport.request('connector.list', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  setView(view: View): void {
    this.store.setView(view);
    if (view.kind === 'spend') void this.refreshSpend();
    if (view.kind === 'approvals') void this.refreshApprovals();
    if (view.kind === 'connectors') void this.refreshConnectors();
  }

  setDrawer(drawer: Drawer): void {
    this.store.setDrawer(drawer);
  }

  /**
   * One round trip renders a whole thread.
   *
   * `thread.get` carries the steps and tool calls for every run, so there is no
   * `run.get` fan-out here and no window in which a `step.created` arrives with
   * nowhere to land.
   */
  async openThread(threadId: Id): Promise<void> {
    this.store.set({ threadLoading: true });
    try {
      this.store.openThreadView(await this.transport.request('thread.get', { threadId }));
    } catch (err) {
      this.store.set({ threadLoading: false });
      this.#fail(err);
    }
  }

  /** Open a bot's DM: its most recent thread, or a fresh one. */
  async openBot(botId: Id): Promise<void> {
    const state = this.store.getSnapshot();
    const channel = dmChannelFor(state, botId);
    if (!channel) return;
    await this.openChannel(channel.id, botId);
  }

  async openChannel(channelId: Id, botId?: Id): Promise<void> {
    try {
      const threads = await this.transport.request('thread.list', { channelId });
      const newest = [...threads].sort(
        (a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt),
      )[0];
      if (newest) {
        await this.openThread(newest.id);
        return;
      }
      const state = this.store.getSnapshot();
      const channel = state.channels.find((c) => c.id === channelId);
      const fallbackBot = botId ?? channel?.memberBotIds[0] ?? state.bots[0]?.id;
      if (!fallbackBot) return;
      const thread = await this.transport.request('thread.create', {
        channelId,
        botId: fallbackBot,
      });
      await this.openThread(thread.id);
    } catch (err) {
      this.#fail(err);
    }
  }

  async send(body: string, botId?: Id): Promise<void> {
    const state = this.store.getSnapshot();
    const thread = state.thread;
    if (!thread || !body.trim()) return;
    const params: MethodParams['message.send'] = { threadId: thread.id, body };
    if (botId) params.botId = botId;
    try {
      const { message, botMessage } = await this.transport.request('message.send', params);
      // Both bubbles come back in the response, so the pending bot bubble is on
      // screen without waiting for `message.created` to race it. The store
      // makes the id idempotent, so the event that follows is a no-op.
      this.store.handle('message.created', { message });
      this.store.handle('message.created', { message: botMessage });
    } catch (err) {
      this.#fail(err);
    }
  }

  async #loadRun(runId: Id): Promise<void> {
    try {
      this.store.putRunDetail(await this.transport.request('run.get', { runId }));
    } catch {
      // A trace that will not load is not worth a toast; the card says so.
    }
  }

  /**
   * Traces arrive with the thread, so opening a card normally costs nothing.
   * `run.get` is only a repair: a finished run whose trace is empty means this
   * client missed the steps, and re-reading is the cheapest way to be sure.
   */
  async toggleRun(runId: Id): Promise<void> {
    const wasOpen = this.store.getSnapshot().expandedRuns[runId] === true;
    this.store.toggleRun(runId);
    if (wasOpen) return;
    const state = this.store.getSnapshot();
    const detail = state.runDetails[runId];
    const run = detail?.run ?? state.runs.find((r) => r.id === runId);
    const settled = run ? run.status !== 'queued' && run.status !== 'running' : false;
    if (detail && (detail.steps.length > 0 || !settled)) return;
    await this.#loadRun(runId);
  }

  async resumeFromStep(runId: Id, stepId: Id, correction?: string): Promise<void> {
    try {
      const params: MethodParams['run.resumeFromStep'] = { runId, stepId };
      if (correction) params.correction = correction;
      await this.transport.request('run.resumeFromStep', params);
    } catch (err) {
      this.#fail(err);
    }
  }

  async interrupt(runId: Id): Promise<void> {
    try {
      await this.transport.request('run.interrupt', { runId });
    } catch (err) {
      this.#fail(err);
    }
  }

  async decide(
    approvalId: Id,
    decision: 'approve_once' | 'approve_for_session' | 'deny',
    feedback?: string,
  ): Promise<void> {
    try {
      const params: MethodParams['approval.decide'] = { approvalId, decision };
      if (feedback) params.feedback = feedback;
      await this.transport.request('approval.decide', params);
      await this.refreshApprovals();
    } catch (err) {
      this.#fail(err);
    }
  }

  async updateBot(botId: Id, patch: MethodParams['bot.update']['patch']): Promise<void> {
    try {
      const bot = await this.transport.request('bot.update', { botId, patch });
      this.store.handle('bot.updated', { bot });
    } catch (err) {
      this.#fail(err);
    }
  }

  async createBot(spec: {
    name: string;
    avatar: string;
    role: string;
    systemPrompt: string;
    approvalPolicy?: ApprovalPolicy;
  }): Promise<Bot | null> {
    try {
      const bot = await this.transport.request('bot.create', spec);
      const b = await this.transport.request('system.bootstrap', {});
      this.store.applyBootstrap(b);
      await this.openBot(bot.id);
      return bot;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async saveRoutineFromThread(threadId: Id, name: string): Promise<void> {
    try {
      const routine = await this.transport.request('routine.saveFromThread', { threadId, name });
      this.store.handle('routine.updated', { routine });
      this.store.setView({ kind: 'routines' });
      this.store.setDrawer({ kind: 'routine', routineId: routine.id });
      this.store.toast(
        'info',
        routine.scheduleCron
          ? `Saved "${routine.name}".`
          : `Saved "${routine.name}". It has no schedule yet, so it runs only when you run it.`,
      );
    } catch (err) {
      this.#fail(err);
    }
  }

  async updateRoutine(routineId: Id, patch: Partial<Omit<Routine, 'id' | 'botId'>>): Promise<void> {
    try {
      const routine = await this.transport.request('routine.update', { routineId, patch });
      this.store.handle('routine.updated', { routine });
    } catch (err) {
      this.#fail(err);
    }
  }

  async runRoutine(routineId: Id): Promise<void> {
    try {
      await this.transport.request('routine.run', { routineId });
    } catch (err) {
      this.#fail(err);
    }
  }

  async removeRoutine(routineId: Id): Promise<void> {
    try {
      await this.transport.request('routine.remove', { routineId });
      const routines = await this.transport.request('routine.list', {});
      this.store.setRoutines(routines);
      this.store.setDrawer(null);
    } catch (err) {
      this.#fail(err);
    }
  }

  async addConnector(
    kind: string,
    config: Record<string, unknown>,
    secrets: Record<string, string>,
    label?: string,
  ): Promise<void> {
    try {
      const params: MethodParams['connector.add'] = { kind, config, secrets };
      if (label) params.label = label;
      const connector = await this.transport.request('connector.add', params);
      this.store.handle('connector.updated', { connector });
      this.store.toast('info', `${connector.label} added.`);
    } catch (err) {
      this.#fail(err);
    }
  }

  async removeConnector(connectorId: Id): Promise<void> {
    try {
      await this.transport.request('connector.remove', { connectorId });
      await this.refreshConnectors();
      this.store.setDrawer(null);
    } catch (err) {
      this.#fail(err);
    }
  }

  async testConnector(connectorId: Id): Promise<void> {
    try {
      const res = await this.transport.request('connector.test', { connectorId });
      this.store.toast(res.ok ? 'info' : 'error', res.message);
    } catch (err) {
      this.#fail(err);
    }
  }

  async updateWorkspace(patch: Partial<Pick<Workspace, 'name' | 'knowledgeMd'>>): Promise<void> {
    try {
      const workspace = await this.transport.request('workspace.update', { patch });
      this.store.set({ workspace });
      this.store.toast('info', 'Saved.');
    } catch (err) {
      this.#fail(err);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */

export interface AppRuntime {
  store: Store;
  actions: Actions;
  transport: Transport;
}

export interface CreateRuntimeOptions {
  /**
   * Override the daemon address. The desktop shell supplies this so a packaged
   * app does not have to assume localhost; a browser leaves it unset and the
   * connection resolves the URL itself.
   */
  url?: string;
}

export function createRuntime(opts: CreateRuntimeOptions = {}): AppRuntime {
  const store = new Store();
  const transport: Transport = fixturesRequested()
    ? new FixtureTransport()
    : new Connection(opts.url ? { url: opts.url } : {});
  const actions = new Actions(store, transport);

  transport.onStatus((status) => store.setStatus(status));
  store.setStatus(transport.status());

  for (const event of EVENTS) {
    transport.on(event, (data) => store.handle(event, data as EventPayloads[EventName]));
  }

  // One path fills the app with data, and it runs again on every reconnect.
  transport.onOpen(() => {
    void actions.boot();
  });

  return { store, actions, transport };
}

const RuntimeContext = createContext<AppRuntime | null>(null);

export function RuntimeProvider({
  runtime,
  children,
}: {
  runtime: AppRuntime;
  children: ReactNode;
}): JSX.Element {
  return <RuntimeContext.Provider value={runtime}>{children}</RuntimeContext.Provider>;
}

function useRuntime(): AppRuntime {
  const rt = useContext(RuntimeContext);
  if (!rt) throw new Error('RuntimeProvider is missing.');
  return rt;
}

export function useAppState(): AppState {
  const { store } = useRuntime();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function useActions(): Actions {
  return useRuntime().actions;
}

/**
 * Subscribe to one message.
 *
 * This is what keeps streaming cheap: a `message.delta` notifies only the
 * subscribers for that id, so a thread of forty messages re-renders one row.
 */
export function useMessage(id: Id): Message | undefined {
  const { store } = useRuntime();
  const { subscribe, snapshot } = useMemo(
    () => ({
      subscribe: (listener: () => void) => store.subscribeMessage(id, listener),
      snapshot: () => store.getMessage(id),
    }),
    [store, id],
  );
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
