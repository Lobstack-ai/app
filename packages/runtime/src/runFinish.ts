/**
 * Run identity on the Lobstack Gateway.
 *
 * Every model call the Lobstack engine makes carries the id of the run it
 * belongs to, as `x-lobstack-run-id`, so the Gateway can group a run's calls
 * the way the app's own ledger already does. When the run ends, the engine
 * tells the Gateway once: `POST /api/gateway/v1/runs/{id}/finish` with
 * `{ status }`.
 *
 * WHAT GOES, AND WHAT DOES NOT
 *
 * The id and, at the end, one of three words. Nothing else about the run --
 * no prompt, no tool, no cost, no count -- and only on a request that was
 * already going to the Gateway, with the key it was already using. Another
 * engine (Copilot, a key of your own) never sees the id, because it never
 * reads `StartSessionSpec.runId`. This is bookkeeping on a call already going
 * to the Gateway, not telemetry: nothing is sent unless the person says yes.
 *
 * WHY THE FINISH CALL CAN NEVER HURT A RUN
 *
 * - It returns at once. The request runs on its own, with a short timeout.
 * - It is only made for a run whose calls went to the Gateway in this
 *   process (`noteUsed`), and only once per run.
 * - It is never retried. A failure is dropped.
 * - A 404 or 405 means the Gateway does not know this route yet, and a 503
 *   (`RUNS_NOT_MIGRATED`) that it knows the route but cannot keep runs yet.
 *   Either way the finisher stops calling for the rest of the session, so a
 *   server that cannot take it is asked once, not once per run.
 * - A 400 (`RUN_ID_INVALID`) is a bug in this app, not the server's mood:
 *   it is written to the log once per session and never retried.
 * - Anything else -- 200 (including `already_finished`), a network failure --
 *   is dropped. The route is idempotent on the server, so there is nothing to
 *   correct by asking again.
 *
 * THE CONTRACT (lobstack.ai PR #488): the id is 1-128 characters of
 * `[A-Za-z0-9._:-]`, starting with a letter or digit. `newId('run')` makes
 * `run_` and 20 hex digits, which fits; `cleanRunId` enforces the pattern so
 * an id that does not fit is never sent. The Gateway also accepts an optional
 * `x-lobstack-run-status` on a run's last call; this app does not use it,
 * because which call is a run's last is only known after it returns -- the
 * finish call says it once, afterwards.
 */

import type { RunFinishStatus } from '@harness/core';

export const RUN_ID_HEADER = 'x-lobstack-run-id';

/** lobstack.ai's own check (PR #488). */
export const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** How long a finish call may take before it is given up. */
export const FINISH_TIMEOUT_MS = 5_000;

/** Runs remembered as having used the Gateway; the oldest is forgotten past this. */
const MAX_REMEMBERED = 500;

/**
 * The id as it may travel in a header, by the Gateway's own rule: 1-128 of
 * `[A-Za-z0-9._:-]`, the first a letter or digit. Anything else is not sent at
 * all -- the Gateway answers it with a 400, and a call must never fail over
 * its own bookkeeping.
 */
export function cleanRunId(id: string | null | undefined): string | null {
  if (typeof id !== 'string') return null;
  const t = id.trim();
  return RUN_ID_PATTERN.test(t) ? t : null;
}

/** The header to add to one Gateway call, or nothing. */
export function runIdHeaders(id: string | null | undefined): Record<string, string> {
  const clean = cleanRunId(id);
  return clean ? { [RUN_ID_HEADER]: clean } : {};
}

export interface RunFinisherOptions {
  baseUrl: string;
  apiKey: string;
  /** Sends one request; the engine passes its redirect-safe fetch. */
  send: (url: string, init: RequestInit & { headers: Record<string, string> }) => Promise<Response>;
  /** `x-lobstack-client`. */
  client: string;
  timeoutMs?: number;
  /** Where a refusal that means a bug here is said, once. Defaults to stderr. */
  warn?: (message: string) => void;
}

export class RunFinisher {
  private readonly used = new Set<string>();
  private unsupported = false;
  private warned = false;

  constructor(private readonly opts: RunFinisherOptions) {}

  /** False once the Gateway said it has no finish route. */
  get supported(): boolean {
    return !this.unsupported;
  }

  /** A model call for this run went to the Gateway. */
  noteUsed(runId: string | null | undefined): void {
    const id = cleanRunId(runId);
    if (!id || this.used.has(id)) return;
    this.used.add(id);
    if (this.used.size > MAX_REMEMBERED) {
      const oldest = this.used.values().next().value;
      if (oldest !== undefined) this.used.delete(oldest);
    }
  }

  /** Tell the Gateway the run is over. Returns at once; never throws. */
  finish(runId: string, status: RunFinishStatus): void {
    const id = cleanRunId(runId);
    if (!id || this.unsupported || !this.used.has(id) || !this.opts.apiKey) return;
    this.used.delete(id);
    let signal: AbortSignal | undefined;
    try {
      signal = AbortSignal.timeout(this.opts.timeoutMs ?? FINISH_TIMEOUT_MS);
    } catch {
      signal = undefined;
    }
    let pending: Promise<Response>;
    try {
      pending = this.opts.send(`${this.opts.baseUrl}/api/gateway/v1/runs/${encodeURIComponent(id)}/finish`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.opts.apiKey}`,
          'Content-Type': 'application/json',
          'x-lobstack-client': this.opts.client,
        },
        body: JSON.stringify({ status }),
        ...(signal ? { signal } : {}),
      });
    } catch {
      return;
    }
    void Promise.resolve(pending)
      .then((res) => {
        // No route (404/405), or a route whose table is not there yet (503 RUNS_NOT_MIGRATED).
        if (res.status === 404 || res.status === 405 || res.status === 503) this.unsupported = true;
        else if (res.status === 400 && !this.warned) {
          this.warned = true;
          const say = this.opts.warn ?? ((m: string) => console.warn(m));
          say(`The Lobstack Gateway refused a run's finish call as invalid (400) for ${id} (${status}). This is a bug in the app; it is not retried.`);
        }
        // The body is not read; let the connection go.
        void res.body?.cancel().catch(() => undefined);
      })
      .catch(() => undefined);
  }
}
