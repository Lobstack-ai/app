/**
 * The engine, behind one reference that can be replaced while the daemon runs.
 *
 * WHY
 *
 * `main.ts` built one runtime and handed it to the Orchestrator, which closed
 * over it for the life of the process. That was fine while the engine was a
 * startup flag. It is not fine now that a user can choose one in Settings: the
 * only way to act on the choice would be to restart the daemon, and the daemon
 * is a child process of the window — restarting it means the window drops its
 * socket, every open thread loses its live session, and the user watches a
 * reconnect spinner because they picked a different provider.
 *
 * So the Orchestrator holds this instead. It is an `AgentRuntime` that forwards
 * every call to whichever runtime is current, which means nothing above it
 * changed: the seam the interface was written for turns out to be exactly the
 * seam a hot swap needs.
 *
 * WHAT A SWAP MUST DO, AND WHY EACH PART
 *
 *   1. Refuse while work is in flight. A run mid-turn has an open HTTP stream
 *      and a half-written message; swapping under it would strand both. The
 *      caller checks and returns a CONFLICT the UI can render as a sentence.
 *
 *   2. Close every live session. A session belongs to the engine that opened
 *      it — it holds that engine's session id, its event subscription, and a
 *      spawned process per MCP server. Leaving them attached to a stopped
 *      runtime leaks the processes and the next send goes nowhere.
 *
 *   3. Forget every persisted `runtime_session_id`. This is the one that bites.
 *      Sessions resume by id, and an id minted by Copilot means nothing to the
 *      Gateway. Left in place, the first message in any older thread after a
 *      swap would call `resumeSession` with a foreign id — which either throws
 *      or, worse on an engine that is relaxed about unknown ids, silently opens
 *      an empty session and the bot answers with no memory of the conversation
 *      it is visibly part of. Clearing them means those threads open a fresh
 *      session and keep their visible history, which is the honest outcome:
 *      the transcript is ours and survives, the engine's hidden state does not
 *      and cannot.
 *
 *   4. Start the new one without letting a failure take the daemon with it.
 *      Same reasoning as `main.ts`'s boot: an engine that will not start is a
 *      thing to report, not a thing to die of. A swap to an engine with a bad
 *      key must leave the user on a working window that says the key is bad.
 */

import type {
  AgentRuntime,
  AuthStatus,
  Id,
  ModelDescriptor,
  RuntimeCapabilities,
  RuntimeEngine,
  RunFinishStatus,
  RuntimeSession,
  RuntimeSetupAction,
  RuntimeSetupContext,
  RuntimeSetupOutcome,
  StartSessionSpec,
} from '@harness/core';

import { carefulNames, isCarefulApp } from '@harness/core';
import { MultiplexRuntime, type EngineRoute, type Pause, type Wait } from '@harness/runtime';

import { carefulRefusal, mayReadCareful } from './careful.js';
import { log } from './logger.js';
import type { ModelsService } from './models/service.js';

/*
 * ONE ENGINE PER AGENT, NOT ONE PER DAEMON
 *
 * What is swapped here is the DEFAULT engine: the one every agent on an
 * ordinary model answers through. Beside it sit the routes (outside agents,
 * `acp:...`), which a person picks per agent in its model picker. Sessions,
 * models and capabilities go through a `MultiplexRuntime` that reads the
 * current default engine on every call, so a swap moves every default-engine
 * agent and leaves the outside agents where they are. See runtime/multiplex.ts.
 */
export class RuntimeHost implements AgentRuntime {
  private current: AgentRuntime;
  private readonly router: MultiplexRuntime;

  /**
   * The Gateway search the built-in `web_search` tool may use, or null.
   *
   * Beside the engine because it changes with it: a swap to the Gateway with
   * a key turns it on, a swap to Copilot turns it off. Set by whoever builds
   * the runtime (main.ts, and `swapEngine` in rpc.ts); read per run.
   */
  webSearch: { url: string; apiKey: string } | null = null;

  /**
   * The person's plans (models/service.ts), once the daemon has them. A run
   * asks them which way to go before it starts (orchestrator.ts); a side job
   * or an Astac program that names an agent's stored model is resolved here.
   */
  plans: ModelsService | null = null;

  constructor(initial: AgentRuntime, routes: readonly EngineRoute[] = [], hereOnly?: () => boolean, wait?: Wait, pause?: Pause) {
    this.current = initial;
    this.router = new MultiplexRuntime(() => this.current, routes, hereOnly, wait, pause);
  }

  /** The engine actually in force right now. Read per call, never cached. */
  get engine(): RuntimeEngine {
    return this.current.engine;
  }

  /**
   * What the engine in force can be handed. Read per call, like `engine`.
   *
   * Never cached, for the reason this whole class exists: the engine can be
   * swapped while the daemon runs, and a cached capability would let a turn
   * hand images to an adapter that has since been replaced by one that cannot
   * take them.
   */
  get capabilities(): RuntimeCapabilities {
    return this.current.capabilities;
  }

  /** The live runtime, for the rare caller that needs the object itself. */
  get inner(): AgentRuntime {
    return this.current;
  }

  /** What a session for this model can be handed: an outside agent's engine, or the default one's. */
  capabilitiesFor(model: string): RuntimeCapabilities {
    return this.router.capabilitiesFor(model);
  }

  /** The default engine, and the outside-agent engines in the background (they never hold up a start). */
  start(): Promise<void> {
    return this.router.start();
  }

  /** Every engine, outside agents included: no agent process outlives the daemon's engine. */
  stop(): Promise<void> {
    return this.router.stop();
  }

  auth(): Promise<AuthStatus> {
    return this.current.auth();
  }

  /** The default engine's models, then the outside agents that can run here. */
  models(): Promise<ModelDescriptor[]> {
    return this.router.models();
  }

  /** Settings › Runtime: install, sign in or look again for an agent program (runtime acp.ts `setupAgent`). */
  setupAgent(model: string, action: RuntimeSetupAction, ctx?: RuntimeSetupContext): Promise<RuntimeSetupOutcome> {
    return this.router.setupAgent(model, action, ctx);
  }

  async startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
    return this.router.startSession(await this.placed(spec));
  }

  async resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
    return this.router.resumeSession(sessionId, await this.placed(spec));
  }

  /** Each open workspace: the apps a conversation of its own has read. */
  private readonly readers = new Set<(threadId: Id) => readonly string[]>();

  /** A workspace opens; the answer lets go of it when it closes. */
  watchCareful(apps: (threadId: Id) => readonly string[]): () => void {
    this.readers.add(apps);
    return () => void this.readers.delete(apps);
  }

  /**
   * The model a session really runs on. Words from Gmail and the like go only
   * to an AI that may read them (careful.ts), whoever asked for the session.
   */
  private async placed(spec: StartSessionSpec): Promise<StartSessionSpec> {
    const from = [spec.threadId, ...(spec.alsoFrom ?? [])].flatMap((t) => [...this.readers].flatMap((r) => r(t)));
    const apps = [...new Set([...from, ...spec.mcpServers.map((s) => s.name)])].filter(isCarefulApp);
    const at = this.plans ? await this.plans.sessionModel(spec, apps.length > 0) : spec;
    if (apps.length && !mayReadCareful(at.model, this.engine)) throw new Error(carefulRefusal(carefulNames(apps)));
    return at;
  }

  /** To the engine in force; a no-op for one that has nothing to tell (only the Gateway does). */
  finishRun(runId: string, status: RunFinishStatus): void {
    try {
      this.router.finishRun(runId, status);
    } catch (err) {
      log().warn('runtime', 'telling the engine a run ended did not work', { err });
    }
  }

  /**
   * Replace the engine.
   *
   * `beforeSwap` is where the caller closes live sessions and clears persisted
   * session ids, and it runs FIRST — before the outgoing engine is stopped.
   *
   * IT USED TO RUN SECOND, AND THAT IS WHAT BROKE SWITCHING TO THE GATEWAY.
   *
   * The original order stopped the old engine and then closed its sessions,
   * justified by wanting a window in which neither engine could mint a session
   * id. The window was real; the price was that every `session.close()` in
   * `beforeSwap` was then talking to an engine that had already been torn down.
   * For Copilot that is not an abstraction — `stop()` kills the CLI child
   * process, so each close went out over a dead pipe. A rejection there is
   * caught and shrugged off, but an EventEmitter that errors asynchronously
   * after its process is gone is not a rejection: it is an `uncaughtException`,
   * and this daemon's handler for that calls `shutdown()`. The user clicked
   * "Lobstack Gateway", the daemon exited, the window's socket dropped to
   * "Reconnecting…", and the request behind the button was never answered — so
   * the button said "Switching…" until the window was closed.
   *
   * Releasing first costs nothing. `provider.set` has already refused the swap
   * if any run was in flight, and `this.current` still points at the outgoing
   * engine, so there is nothing running that could ask it for a new session
   * between the release and the stop. The ids are cleared in the same callback,
   * so the thing the old order was protecting — no thread left holding an id
   * the next engine cannot honour — still holds.
   *
   * Returns the new engine's `AuthStatus` so the caller can answer the RPC with
   * the truth rather than with optimism: a swap that succeeded mechanically and
   * produced an unauthenticated engine is a swap the user needs told about.
   */
  async swap(next: AgentRuntime, beforeSwap?: () => Promise<void>): Promise<AuthStatus> {
    const previous = this.current;

    /*
     * Let go of the sessions while the engine that owns them is still alive.
     *
     * A throw here must not strand the user on the old engine either: the
     * sessions are being abandoned whichever way this goes, and the caller has
     * already established that nothing is running. Log it and carry on to the
     * stop, which is what actually reclaims the resources.
     */
    if (beforeSwap) {
      await beforeSwap().catch((err) => {
        log().warn('runtime', 'releasing the previous engine\'s sessions did not finish cleanly', {
          engine: previous.engine,
          err,
        });
      });
    }

    // A stop that throws must not prevent the swap. The old engine is being
    // discarded either way, and refusing to move because a dying runtime
    // complained on the way out would strand the user on it.
    await previous.stop().catch((err) => {
      log().warn('runtime', 'the previous engine did not stop cleanly', {
        engine: previous.engine,
        err,
      });
    });

    this.current = next;

    try {
      await next.start();
    } catch (err) {
      log().error('runtime', 'the new engine did not start; it is selected and will report itself', {
        engine: next.engine,
        err,
      });
    }

    // Deliberately after start(), and deliberately not conditional on it: every
    // adapter's auth() is written to describe a failed start rather than throw,
    // and that description is exactly what the sign-in screen renders.
    try {
      return await next.auth();
    } catch (err) {
      return {
        authenticated: false,
        method: 'none',
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
