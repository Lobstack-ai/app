/**
 * "Help make Lobstack cheaper" (core nexShare.ts has the row, the buckets and
 * the weekly totals): when the computer's OWNER turns it on in Settings ›
 * Memory, each finished run on the Lobstack runtime is counted here, and once
 * a week the totals of every week that has ended go to
 * `POST /api/gateway/v1/runs-feedback`, under a new random install id.
 *
 * WHAT COUNTS
 *
 * A run that ended here (not one synced from another computer), that is not a
 * Dry Run, whose agent runs on the workspace's runtime (never Claude Code,
 * Codex or another agent program: `botRuntime` is null), and whose reply came
 * from the Lobstack Gateway (`route.engine === 'lobstack'`, so never Copilot or
 * your own key). On a server several people use, only the owner's own runs:
 * the owner chose to share, and nobody else did. Only while the switch is on.
 *
 * WHAT IS KEPT, AND WHAT GOES
 *
 * Per run, on this computer only: the week, the kind of job (`classifyJob`,
 * worked out here from the run's own words, which go no further), the model
 * the Gateway said served it, the outcome, its cost, tokens and time, and the
 * run's id for an Undo. None of that is sent. When a week has ended and a week
 * has passed since the last send, its runs become rows (`aggregateNexWeek`):
 * models outside the Gateway's catalogue become `other`, and every number is
 * a 1-2-5 bucket. Each batch has a new random install id, written down here
 * BEFORE it is sent, so "Stop and delete" can always name it.
 *
 * Sent with the Lobstack key the app already holds, and nothing else: no
 * device headers, no account or device id. The site checks the key and keeps
 * nothing about it (lobstack.ai src/lib/gateway/runsFeedback.ts).
 *
 * TURNING IT OFF
 *
 * Stops it at once: a send on its way is aborted and the runs still waiting
 * are thrown away. There is no standing install id to reset: each batch makes
 * its own. What went stays listed under "See what was shared" until the
 * person deletes it there, which asks the site to delete the rows of every
 * install id this computer has sent under, then forgets the local copy.
 *
 * `<dataDir>/nex-share.json` holds all of it. A preference of this computer,
 * not a workspace's: never in a workspace's database, never synced.
 */

import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  NEX_JOB_TYPES,
  NEX_MAX_BATCH,
  NEX_OUTCOMES,
  NexRowError,
  aggregateNexWeek,
  botRuntime,
  classifyJob,
  encodeNexBatch,
  encodeNexRow,
  isoWeek,
  type Approval,
  type NexOutcome,
  type NexRunSample,
  type NexShareView,
  type NexSharedRow,
  type NexWeekRow,
  type Run,
} from '@harness/core';
import type { Store as WorkspaceStore } from '@harness/store';
import type { EventBus } from './bus.js';
import { isFromSync } from './bus.js';
import { log } from './logger.js';

export const NEX_FEEDBACK_PATH = '/api/gateway/v1/runs-feedback';
/** Sent at most once a week. */
export const SEND_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
/** How often the clock is looked at. */
const CHECK_EVERY_MS = 60 * 60 * 1000;
/** Between two weeks of a backlog: one tick, so no two weeks are sent back to back. */
export const CATCH_UP_GAP_MS = CHECK_EVERY_MS;
/** Runs waiting, at most; the oldest goes first past it. */
const MAX_WAITING = 5000;
/** What "See what was shared" keeps, at most. */
const MAX_SHARED = 2000;
/** Install ids asked for in one delete. */
const DELETE_CHUNK = 100;
/** How long the Gateway's model list is kept. */
const CATALOGUE_TTL_MS = 24 * 60 * 60 * 1000;

interface State {
  on: boolean;
  /** Every install id a batch has gone (or set out) under, so a delete reaches them all. */
  sentIds: string[];
  /** Runs counted and not yet sent. On this computer only. */
  waiting: NexRunSample[];
  shared: NexSharedRow[];
  lastSentAt: string | null;
  /** The last time the site refused a send: the next try is a week after. */
  lastTriedAt: string | null;
  /** When it was turned on. */
  onSince: string | null;
}

const EMPTY: State = { on: false, sentIds: [], waiting: [], shared: [], lastSentAt: null, lastTriedAt: null, onSince: null };

export interface NexGateway {
  baseUrl: string;
  apiKey: string;
}

export interface NexShareOptions {
  /** `<dataDir>/nex-share.json`; null keeps everything in memory (tests). */
  file: string | null;
  /** The Lobstack sign-in, read at each send; null when signed out. */
  gateway: () => Promise<NexGateway | null>;
  /**
   * For the tests: the model catalogue. Otherwise it is the Lobstack Gateway's
   * own `/api/gateway/v1/models`, kept for a day. A model not in it is sent as `other`.
   */
  catalogue?: () => Promise<readonly string[]>;
  /**
   * Who owns this computer, and whether others use it. On a shared server
   * only the owner's own runs count. Absent: one person, every run theirs.
   */
  owner?: () => { name: string; shared: boolean };
  fetch?: typeof fetch;
  now?: () => Date;
  /** For the tests: no timer. */
  checkEveryMs?: number | null;
  timeoutMs?: number;
}

const randomId = (): string => randomBytes(16).toString('hex');

function isSample(v: unknown): v is NexRunSample {
  const s = v as NexRunSample;
  return (
    !!s &&
    typeof s.runId === 'string' &&
    typeof s.week === 'string' &&
    (NEX_JOB_TYPES as readonly string[]).includes(s.jobType) &&
    typeof s.model === 'string' &&
    (NEX_OUTCOMES as readonly string[]).includes(s.outcome) &&
    [s.costMicroUsd, s.tokens, s.durationMs].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  );
}

function readState(file: string | null): State {
  if (!file) return structuredClone(EMPTY);
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<State>;
    return {
      on: raw.on === true,
      sentIds: Array.isArray(raw.sentIds) ? raw.sentIds.filter((s): s is string => typeof s === 'string') : [],
      waiting: Array.isArray(raw.waiting) ? raw.waiting.filter(isSample) : [],
      shared: Array.isArray(raw.shared)
        ? raw.shared.flatMap((s) => {
            try {
              return [{ row: encodeNexRow((s as NexSharedRow).row), sentAt: String((s as NexSharedRow).sentAt) }];
            } catch {
              return []; // a row from before weekly totals, or not a row
            }
          })
        : [],
      lastSentAt: typeof raw.lastSentAt === 'string' ? raw.lastSentAt : null,
      lastTriedAt: typeof raw.lastTriedAt === 'string' ? raw.lastTriedAt : null,
      onSince: typeof raw.onSince === 'string' ? raw.onSince : null,
    };
  } catch {
    return structuredClone(EMPTY);
  }
}

/**
 * How a run ended, for Nex. Undone is said later, by `undone`. A no from the
 * person or from the agent's own settings is turned down; a yes from the
 * person is approved; anything its settings allowed without asking, or no
 * approval at all, needed none.
 */
export function nexOutcome(approvals: readonly Pick<Approval, 'state' | 'decidedBy'>[]): NexOutcome {
  if (approvals.some((a) => a.state === 'denied')) return 'turned_down';
  if (approvals.some((a) => a.state === 'granted' && a.decidedBy === 'person')) return 'approved';
  return 'no_approval_needed';
}

/** Whether this run is one that counts (see WHAT COUNTS above). */
export function countsForNex(run: Run, store: Pick<WorkspaceStore, 'bots'>, owner?: { name: string; shared: boolean }): boolean {
  if (!run.endedAt || run.dryRun) return false;
  if (run.route?.engine !== 'lobstack') return false;
  const bot = store.bots.get(run.botId);
  if (!bot || botRuntime(bot) !== null) return false;
  if (owner?.shared && (run.startedBy ?? null) !== owner.name) return false;
  return true;
}

export class NexShareService {
  #s: State;
  #timer: ReturnType<typeof setInterval> | null = null;
  #sending: Promise<void> | null = null;
  #abort: AbortController | null = null;
  #models: { ids: Set<string>; at: number } | null = null;

  constructor(private readonly opts: NexShareOptions) {
    this.#s = readState(opts.file);
  }

  start(): void {
    const every = this.opts.checkEveryMs === undefined ? CHECK_EVERY_MS : this.opts.checkEveryMs;
    if (this.#timer || every === null) return;
    this.#timer = setInterval(() => void this.maybeSend(), every);
    this.#timer.unref?.();
  }

  /** On quit: the weekly send, if it is due. Never more than once a week. */
  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.maybeSend().catch(() => undefined);
  }

  #now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  async view(): Promise<NexShareView> {
    const g = await this.opts.gateway().catch(() => null);
    const s = this.#s;
    const next = s.on && s.waiting.length ? this.#nextSendAt() : null;
    return {
      on: s.on,
      signedIn: Boolean(g?.apiKey),
      waiting: s.on ? s.waiting.length : 0,
      shared: [...s.shared].reverse(),
      lastSentAt: s.lastSentAt,
      nextSendAt: next ? new Date(next).toISOString() : null,
    };
  }

  /** A week after the last send or refusal, and never before the oldest waiting week has ended. */
  #nextSendAt(): number {
    const at = (v: string | null): number => (v ? Date.parse(v) : Number.NaN);
    const last = Math.max(...[at(this.#s.lastSentAt), at(this.#s.lastTriedAt)].filter(Number.isFinite));
    /*
     * Catching up: a week waiting had already ended when the last batch got
     * through, so it was held back only to keep weeks apart. It goes a tick
     * later, never in the same breath as the one before (round-3 review, L-b).
     * Otherwise the next send is a week after the last.
     */
    const sentAt = at(this.#s.lastSentAt);
    const refusedSince = at(this.#s.lastTriedAt) > sentAt;
    const behind = !refusedSince && this.#s.waiting.some((s) => this.#weekEnds(s.week) <= sentAt);
    const caughtUp = !behind;
    const byClock = Number.isFinite(last) ? last + (caughtUp ? SEND_EVERY_MS : CATCH_UP_GAP_MS) : 0;
    return Math.max(byClock, this.#weekEnds(this.#s.waiting[0]?.week ?? isoWeek(this.#now())));
  }

  /** When an ISO week ends (the next Monday, 00:00 UTC). */
  #weekEnds(week: string): number {
    const [y, w] = week.split('-W').map(Number) as [number, number];
    const jan4 = Date.UTC(y, 0, 4);
    const mondayW1 = jan4 - (((new Date(jan4).getUTCDay() || 7) - 1) * 86_400_000);
    return mondayW1 + w * 7 * 86_400_000;
  }

  async setOn(on: boolean): Promise<NexShareView> {
    if (on && !this.#s.on) {
      this.#s.on = true;
      this.#s.onSince = this.#now().toISOString();
    } else if (!on) {
      this.#turnOff();
    }
    this.#save();
    return this.view();
  }

  /** Off, now: the send on its way is aborted and what was waiting is dropped. */
  #turnOff(): void {
    this.#s.on = false;
    this.#s.onSince = null;
    this.#s.waiting = [];
    this.#abort?.abort();
  }

  /** "Stop and delete what was shared." */
  async deleteShared(): Promise<NexShareView & { deleted: boolean }> {
    this.#turnOff();
    this.#save();
    await this.#sending?.catch(() => undefined);
    const ids = [...new Set(this.#s.sentIds)];
    let deleted = true;
    if (ids.length) {
      const g = await this.opts.gateway().catch(() => null);
      if (!g?.apiKey) deleted = false;
      else {
        for (let i = 0; i < ids.length; i += DELETE_CHUNK) {
          if (!(await this.#deleteSome(g, ids.slice(i, i + DELETE_CHUNK)))) deleted = false;
        }
      }
    }
    if (deleted) {
      this.#s.shared = [];
      this.#s.sentIds = [];
      this.#s.lastSentAt = null;
      this.#s.lastTriedAt = null;
      this.#save();
    }
    return { ...(await this.view()), deleted };
  }

  async #deleteSome(g: NexGateway, installIds: string[]): Promise<boolean> {
    try {
      // In the body, not the address: an address ends up in logs.
      const res = await (this.opts.fetch ?? fetch)(`${base(g)}${NEX_FEEDBACK_PATH}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${g.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ installIds }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
      if (res.ok) return true;
      log().info('nex-share', 'delete not taken', { status: res.status });
      return false;
    } catch (err) {
      log().info('nex-share', 'could not delete', { err: err instanceof Error ? err.name : 'unknown' });
      return false;
    }
  }

  /** Every workspace's finished runs. */
  attach(bus: EventBus, store: WorkspaceStore): () => void {
    return bus.onAny((event, data) => {
      if (event !== 'run.updated' || isFromSync(data)) return;
      const run = (data as { run?: Run }).run;
      if (!run?.endedAt || !this.#s.on) return;
      this.record(run, store);
    });
  }

  /** Count this run, if it counts and is not counted already. Returns what was kept, for the tests. */
  record(run: Run, store: WorkspaceStore): NexRunSample | null {
    if (!this.#s.on || this.#s.waiting.some((s) => s.runId === run.id)) return null;
    try {
      if (!countsForNex(run, store, this.opts.owner?.())) return null;
      const steps = store.steps.listByRun(run.id);
      const model = run.route?.model ?? [...steps].reverse().find((s) => s.model)?.model ?? '';
      if (!model) return null;
      const sample: NexRunSample = {
        runId: run.id,
        week: isoWeek(run.endedAt!),
        jobType: classifyJob({
          title: store.threads.get(run.threadId)?.title ?? null,
          prompt: run.prompt,
          tools: store.toolCalls.listByRun(run.id).map((c) => `${c.server}/${c.tool}`),
          stepKinds: steps.map((s) => s.kind),
        }),
        model,
        outcome: nexOutcome(store.approvals.listByRun(run.id)),
        costMicroUsd: whole(run.costUsd * 1_000_000),
        tokens: whole(run.tokensIn + run.tokensOut),
        durationMs: whole(Date.parse(run.endedAt!) - Date.parse(run.startedAt)),
      };
      this.#s.waiting.push(sample);
      if (this.#s.waiting.length > MAX_WAITING) this.#s.waiting.splice(0, this.#s.waiting.length - MAX_WAITING);
      this.#save();
      return sample;
    } catch (err) {
      log().warn('nex-share', 'a run was not counted', { field: err instanceof NexRowError ? err.field : 'unknown' });
      return null;
    }
  }

  /** The run's changes were undone before its week went: it counts as undone. After, its week's totals stand. */
  undone(runId: string): void {
    const s = this.#s.waiting.find((w) => w.runId === runId);
    if (!s || !this.#s.on) return;
    s.outcome = 'undone';
    this.#save();
  }

  /** Send the ended weeks, if a week has passed. Never throws. */
  maybeSend(): Promise<void> {
    if (!this.#s.on || !this.#s.waiting.length) return Promise.resolve();
    if (this.#now().getTime() < this.#nextSendAt()) return Promise.resolve();
    return this.send();
  }

  /** Send the ended weeks now, whatever the clock says (tests, and `maybeSend`). One at a time; never throws. */
  send(): Promise<void> {
    if (this.#sending) return this.#sending;
    this.#sending = this.#send().finally(() => {
      this.#sending = null;
    });
    return this.#sending;
  }

  /**
   * The Lobstack Gateway's own model list (`GET /api/gateway/v1/models`, a
   * public catalogue: asked with no key), whichever engine is active, kept for
   * a day (review N3). Null when it cannot be had and nothing is kept.
   */
  async #catalogue(g: NexGateway): Promise<Set<string> | null> {
    if (this.opts.catalogue) return new Set(await this.opts.catalogue());
    const now = this.#now().getTime();
    if (this.#models && now - this.#models.at < CATALOGUE_TTL_MS) return this.#models.ids;
    try {
      const res = await (this.opts.fetch ?? fetch)(`${base(g)}/api/gateway/v1/models`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
      });
      if (!res.ok) return this.#models?.ids ?? null;
      const body = (await res.json()) as { data?: Array<{ id?: unknown }> };
      const ids = new Set((body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string'));
      if (!ids.size) return this.#models?.ids ?? null;
      this.#models = { ids, at: now };
      return ids;
    } catch {
      return this.#models?.ids ?? null;
    }
  }

  async #send(): Promise<void> {
    if (!this.#s.on) return;
    const thisWeek = isoWeek(this.#now());
    const weeks = [...new Set(this.#s.waiting.filter((s) => s.week < thisWeek).map((s) => s.week))].sort();
    if (!weeks.length) return;
    const g = await this.opts.gateway().catch(() => null);
    if (!g?.apiKey || !this.#s.on) return;
    const catalogue = await this.#catalogue(g).catch(() => null);
    if (!catalogue) return; // without the catalogue every model would read as other: wait for it

    // One batch per ISO week, each with its own install id (review N1), and only
    // the oldest week per send: the next waits for the next tick (round-3 review, L-b).
    for (const week of weeks.slice(0, 1)) {
      if (!this.#s.on) break;
      const samples = this.#s.waiting.filter((s) => s.week === week);
      const rows = aggregateNexWeek(samples, catalogue, randomId).slice(0, NEX_MAX_BATCH);
      if (rows.length) {
        const installId = randomId();
        const body = encodeNexBatch({ installId, rows });
        // Written down before it leaves (review M1), so Stop and delete always names it.
        this.#s.sentIds.push(installId);
        this.#save();
        const abort = new AbortController();
        this.#abort = abort;
        try {
          const res = await (this.opts.fetch ?? fetch)(`${base(g)}${NEX_FEEDBACK_PATH}`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${g.apiKey}`, 'content-type': 'application/json' },
            body: JSON.stringify(body),
            redirect: 'error',
            signal: AbortSignal.any([abort.signal, AbortSignal.timeout(this.opts.timeoutMs ?? 10_000)]),
          });
          if (!res.ok) {
            log().info('nex-share', 'not taken', { status: res.status });
            this.#s.lastTriedAt = this.#now().toISOString();
            break;
          }
        } catch (err) {
          log().info('nex-share', 'could not be sent', { err: err instanceof Error ? err.name : 'unknown' });
          break;
        } finally {
          if (this.#abort === abort) this.#abort = null;
        }
        // Turned off while it was on its way and it still arrived: it went, and the list says so.
        const at = this.#now().toISOString();
        for (const row of body.rows) this.#s.shared.push({ row, sentAt: at });
        if (this.#s.shared.length > MAX_SHARED) this.#s.shared.splice(0, this.#s.shared.length - MAX_SHARED);
        this.#s.lastSentAt = at;
      }
      // The week is done: what went, went; groups too small to send are dropped, never carried over.
      this.#s.waiting = this.#s.waiting.filter((s) => s.week !== week);
    }
    this.#save();
  }

  #save(): void {
    if (!this.opts.file) return;
    try {
      const tmp = `${this.opts.file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(this.#s)}\n`, { mode: 0o600 });
      renameSync(tmp, this.opts.file);
    } catch (err) {
      log().warn('nex-share', 'could not save', { err });
    }
  }
}

function base(g: NexGateway): string {
  return g.baseUrl.replace(/\/+$/, '');
}

function whole(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
