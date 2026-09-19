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
  ModelDescriptor,
  RuntimeEngine,
  RuntimeSession,
  StartSessionSpec,
} from '@harness/core';

import { log } from './logger.js';

export class RuntimeHost implements AgentRuntime {
  private current: AgentRuntime;

  constructor(initial: AgentRuntime) {
    this.current = initial;
  }

  /** The engine actually in force right now. Read per call, never cached. */
  get engine(): RuntimeEngine {
    return this.current.engine;
  }

  /** The live runtime, for the rare caller that needs the object itself. */
  get inner(): AgentRuntime {
    return this.current;
  }

  start(): Promise<void> {
    return this.current.start();
  }

  stop(): Promise<void> {
    return this.current.stop();
  }

  auth(): Promise<AuthStatus> {
    return this.current.auth();
  }

  models(): Promise<ModelDescriptor[]> {
    return this.current.models();
  }

  startSession(spec: StartSessionSpec): Promise<RuntimeSession> {
    return this.current.startSession(spec);
  }

  resumeSession(sessionId: string, spec: StartSessionSpec): Promise<RuntimeSession> {
    return this.current.resumeSession(sessionId, spec);
  }

  /**
   * Replace the engine.
   *
   * `beforeSwap` is where the caller closes live sessions and clears persisted
   * session ids — it runs after the old engine has been told to stop and before
   * the new one is started, which is the only window in which neither can hand
   * out a session id that will shortly be meaningless.
   *
   * Returns the new engine's `AuthStatus` so the caller can answer the RPC with
   * the truth rather than with optimism: a swap that succeeded mechanically and
   * produced an unauthenticated engine is a swap the user needs told about.
   */
  async swap(next: AgentRuntime, beforeSwap?: () => Promise<void>): Promise<AuthStatus> {
    const previous = this.current;

    // A stop that throws must not prevent the swap. The old engine is being
    // discarded either way, and refusing to move because a dying runtime
    // complained on the way out would strand the user on it.
    await previous.stop().catch((err) => {
      log().warn('runtime', 'the previous engine did not stop cleanly', {
        engine: previous.engine,
        err,
      });
    });

    if (beforeSwap) await beforeSwap();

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
