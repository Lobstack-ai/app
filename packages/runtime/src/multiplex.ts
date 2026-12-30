/**
 * One engine per agent: the router in front of every engine the daemon runs.
 *
 * WHY
 *
 * The daemon ran one engine for everything -- the Gateway, your own key, or
 * Copilot -- so every agent in a workspace answered through the same thing.
 * An outside agent (Claude Code, Codex, Hermes, ...; see core outsideAgent.ts)
 * is a different engine, and a person picks it for ONE agent, in that agent's
 * model picker, while the rest of the team stays on the Gateway. So something
 * has to decide, per session, which engine serves it. That is this.
 *
 * HOW IT DECIDES
 *
 *   - By the session's model id. `acp:<agent>` goes to the route whose prefix
 *     it starts with; anything else goes to the default engine, which is
 *     whatever the daemon runs (and can still be swapped in Settings).
 *   - A resumed session by its id. A route's session ids are handed out with
 *     the route's prefix in front, so an id says which engine minted it, and
 *     it is only ever given back to that engine. The default engine's ids are
 *     untouched, so every id already saved in a database keeps working.
 *   - A resume whose id and model disagree (the agent was moved from the
 *     Gateway to Claude Code since) is refused, which the orchestrator already
 *     answers by opening a fresh session. Handing a Gateway id to an outside
 *     agent, or the reverse, would either fail or open an empty session that
 *     looks like the old one.
 *
 * WHAT IT DOES NOT DO
 *
 *   It owns no sessions and no processes. Each engine owns its own; this only
 *   forwards, and stops every engine when it is stopped.
 */

import type {
  RuntimeSetupAction,
  RuntimeSetupContext,
  RuntimeSetupOutcome,
  AgentRuntime,
  AuthStatus,
  ModelDescriptor,
  PermissionDecision,
  RunFinishStatus,
  RuntimeCapabilities,
  RuntimeEngine,
  RuntimeEventHandler,
  RuntimeImage,
  RuntimeSession,
  StartSessionSpec,
  TurnOptions,
} from '@harness/core';

export const MODELS_STAY_HERE = 'Agents only use models on this computer right now, and this one is somewhere else. Pick a model on this computer, or turn that off in Settings › Privacy and Security.';

/** An engine that serves the model ids starting with `prefix`. */
export interface EngineRoute {
  /** E.g. `acp:`. Must not be empty: an empty prefix would take every model. */
  prefix: string;
  runtime: AgentRuntime;
  /** It runs here and asks any model it needs through this router again, so it is checked there. */
  here?: boolean;
}

/** Holds a turn back until it may begin (a low battery). Rejects when the turn is stopped first. */
export type Wait = (stopped: AbortSignal) => Promise<void>;

/** Every agent paused by the person: `on` now, and `over` when they may go on. Rejects like `Wait`. */
export interface Pause {
  readonly on: boolean;
  over: Wait;
}
const NEVER_PAUSED: Pause = { on: false, over: () => Promise.resolve() };

/** What can stop the turn in progress, or one a restart left waiting. */
class Turn {
  private now = new AbortController();
  constructor(private readonly pause: Pause) {}
  get paused(): boolean {
    return this.pause.on;
  }
  next(): AbortSignal {
    this.now = new AbortController();
    return this.now.signal;
  }
  stop(): void {
    this.now.abort(new Error('Stopped before it began.'));
  }
  readonly hold = async (): Promise<void> => {
    if (this.pause.on) await this.pause.over(this.now.signal);
  };
  /** A yes given while everything is paused reaches the engine when it is over. A no goes at once. */
  decide(inner: RuntimeSession, requestId: string, decision: PermissionDecision): void {
    if (!this.pause.on || decision.decision === 'deny' || decision.decision === 'no_user') return inner.decide(requestId, decision);
    void this.hold().then(
      () => inner.decide(requestId, decision),
      () => undefined,
    );
  }
  /** The same session, whose every step waits while agents are paused. */
  spec(spec: StartSessionSpec): StartSessionSpec {
    return {
      ...spec,
      hold: this.hold,
      localTools: spec.localTools.map((t) => ({
        ...t,
        handler: async (...args: Parameters<typeof t.handler>) => {
          await this.hold();
          return t.handler(...args);
        },
      })),
    };
  }
}

/** A session id that belongs to a route carries its prefix; the default engine's do not. */
export function routedSessionId(prefix: string, inner: string): string {
  return `${prefix}${inner}`;
}

/**
 * A route's session, under the id the daemon stores. Everything else is the
 * route's own session, unchanged.
 */
class RoutedSession implements RuntimeSession {
  readonly sessionId: string;

  constructor(
    private readonly inner: RuntimeSession,
    prefix: string,
    private readonly check: () => void,
    private readonly wait: Wait,
    private readonly turn: Turn,
  ) {
    this.sessionId = routedSessionId(prefix, inner.sessionId);
  }

  async send(prompt: string, images?: readonly RuntimeImage[], opts?: TurnOptions): Promise<void> {
    this.check();
    const stopped = this.turn.next();
    if (this.turn.paused) await this.turn.hold();
    await this.wait(stopped);
    return this.inner.send(prompt, images, opts);
  }
  decide(requestId: string, decision: PermissionDecision): void {
    this.turn.decide(this.inner, requestId, decision);
  }
  interrupt(): Promise<void> {
    this.turn.stop();
    return this.inner.interrupt();
  }
  close(): Promise<void> {
    return this.inner.close();
  }
  on(handler: RuntimeEventHandler): () => void {
    return this.inner.on(handler);
  }
}

/**
 * A default-engine session, with one guard: a turn is never handed a model
 * another engine serves. The thinking dial picks a turn's model from the
 * agent's Fast/Main/Thorough, and a person may have put an outside agent in
 * one of those -- sent to the Gateway as a model name it would fail the turn,
 * so the turn runs on the session's own model instead.
 */
class DefaultSession implements RuntimeSession {
  constructor(
    private readonly inner: RuntimeSession,
    private readonly foreign: (model: string) => boolean,
    private readonly check: () => void,
    private readonly wait: Wait,
    private readonly turn: Turn,
  ) {}

  get sessionId(): string {
    return this.inner.sessionId;
  }
  async send(prompt: string, images?: readonly RuntimeImage[], opts?: TurnOptions): Promise<void> {
    this.check();
    const stopped = this.turn.next();
    if (this.turn.paused) await this.turn.hold();
    await this.wait(stopped);
    if (opts?.model && this.foreign(opts.model)) {
      const { model: _dropped, ...rest } = opts;
      return this.inner.send(prompt, images, rest);
    }
    return this.inner.send(prompt, images, opts);
  }
  decide(requestId: string, decision: PermissionDecision): void {
    this.turn.decide(this.inner, requestId, decision);
  }
  interrupt(): Promise<void> {
    this.turn.stop();
    return this.inner.interrupt();
  }
  close(): Promise<void> {
    return this.inner.close();
  }
  on(handler: RuntimeEventHandler): () => void {
    return this.inner.on(handler);
  }
}

export class MultiplexRuntime implements AgentRuntime {
  private readonly routes: readonly EngineRoute[];

  /**
   * `base` is read on every call, never cached: the daemon's engine can be
   * swapped while it runs (RuntimeHost), and the router must follow it.
   */
  constructor(
    private readonly base: () => AgentRuntime,
    routes: readonly EngineRoute[] = [],
    /** The person's switch: agents only think with models on this computer. Read on every session and every turn. */
    private readonly hereOnly: () => boolean = () => false,
    private readonly wait: Wait = () => Promise.resolve(),
    private readonly pause: Pause = NEVER_PAUSED,
  ) {
    for (const r of routes) {
      if (!r.prefix) throw new Error('An engine route needs a prefix.');
    }
    this.routes = routes;
  }

  /** The default engine's name: what Settings shows and what the daemon was asked to run. */
  get engine(): RuntimeEngine {
    return this.base().engine;
  }

  /** The default engine's. A session for an outside agent is asked about through `capabilitiesFor`. */
  get capabilities(): RuntimeCapabilities {
    return this.base().capabilities;
  }

  capabilitiesFor(model: string): RuntimeCapabilities {
    const route = this.routeForModel(model);
    if (route) return route.runtime.capabilitiesFor?.(model) ?? route.runtime.capabilities;
    const base = this.base();
    return base.capabilitiesFor?.(model) ?? base.capabilities;
  }

  /** The route serving this model, or null for the default engine. */
  routeForModel(model: string | null | undefined): EngineRoute | null {
    if (typeof model !== 'string') return null;
    return this.routes.find((r) => model.startsWith(r.prefix)) ?? null;
  }

  /** The route that minted this session id, or null for the default engine. */
  routeForSession(sessionId: string): EngineRoute | null {
    return this.routes.find((r) => sessionId.startsWith(r.prefix)) ?? null;
  }

  async start(): Promise<void> {
    /*
     * The default engine is started as before and its failure is the caller's
     * to report. A route must never hold the daemon up or take it down: it is
     * started in the background, and one that will not start simply lists no
     * models, so nobody can pick it.
     */
    for (const r of this.routes) void r.runtime.start().catch(() => undefined);
    await this.base().start();
  }

  async stop(): Promise<void> {
    const results = await Promise.allSettled([this.base().stop(), ...this.routes.map((r) => r.runtime.stop())]);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /** The default engine's: the sign-in gate is about it. An outside agent uses the person's own login. */
  auth(): Promise<AuthStatus> {
    return this.base().auth();
  }

  /**
   * The default engine's models, then each route's. A route may only add ids
   * under its own prefix -- anything else it lists is dropped -- so it can
   * never shadow, rename or reprice a model the default engine serves. A
   * route that fails lists nothing; the default engine's failure is the
   * caller's, as it was.
   */
  async models(): Promise<ModelDescriptor[]> {
    const [base, ...routed] = await Promise.all([
      this.base().models(),
      ...this.routes.map((r) =>
        r.runtime
          .models()
          .then((list) => list.filter((m) => m.id.startsWith(r.prefix)))
          .catch(() => [] as ModelDescriptor[]),
      ),
    ]);
    const seen = new Set(base.map((m) => m.id));
    const out = [...base];
    for (const list of routed) {
      for (const m of list) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        out.push(m);
      }
    }
    return out;
  }

  /** Refuses words for a model somewhere else while the switch is on. Every turn, so a session opened before it was on is refused too. */
  private keepHere(engine: RuntimeEngine): void {
    if (engine !== 'local' && this.hereOnly()) throw new Error(MODELS_STAY_HERE);
  }

  async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
    const route = this.routeForModel(spec.model);
    const engine = route ? route.runtime : this.base();
    const check = (): void => (route?.here ? undefined : this.keepHere(engine.engine));
    check();
    const turn = new Turn(this.pause);
    const held = turn.spec(spec);
    if (route) return new RoutedSession(await route.runtime.startSession(held), route.prefix, check, this.wait, turn);
    return new DefaultSession(await engine.startSession(held), (m) => this.routeForModel(m) !== null, check, this.wait, turn);
  }

  async resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
    const owner = this.routeForSession(sessionId);
    const wanted = this.routeForModel(spec.model);
    if (owner !== wanted) {
      throw new Error(
        'This conversation was with a different engine, so its session cannot be picked up here; a new one starts and the visible history stays.',
      );
    }
    const engine = owner ? owner.runtime : this.base();
    const check = (): void => (owner?.here ? undefined : this.keepHere(engine.engine));
    check();
    const turn = new Turn(this.pause);
    const held = turn.spec(spec);
    if (owner) {
      const inner = sessionId.slice(owner.prefix.length);
      return new RoutedSession(await owner.runtime.resumeSession(inner, held), owner.prefix, check, this.wait, turn);
    }
    return new DefaultSession(await engine.resumeSession(sessionId, held), (m) => this.routeForModel(m) !== null, check, this.wait, turn);
  }

  /** Settings' setup for an agent program: the route that serves it, or a plain no. */
  async setupAgent(model: string, action: RuntimeSetupAction, ctx?: RuntimeSetupContext): Promise<RuntimeSetupOutcome> {
    const route = this.routeForModel(model);
    const setup = route?.runtime.setupAgent;
    if (!route || !setup) return { ok: false, state: 'error', message: 'That runtime has nothing to set up here.' };
    return setup.call(route.runtime, model, action, ctx);
  }

  /** Told to every engine with something to do about it (the Gateway, as the default engine or paid for beside it). */
  finishRun(runId: string, status: RunFinishStatus): void {
    this.base().finishRun?.(runId, status);
    for (const r of this.routes) r.runtime.finishRun?.(runId, status);
  }
}
