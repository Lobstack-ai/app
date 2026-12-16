/**
 * "Help make Lobstack cheaper" (core nexShare.ts has the row and its rules):
 * when the person turns it on in Settings › Memory, each finished run on the
 * Lobstack runtime becomes one row, kept on this computer, and sent once a
 * day, or when the app quits, to `POST /api/gateway/v1/runs-feedback`.
 *
 * WHAT COUNTS
 *
 * A run that ended here (not one synced from another computer), that is not a
 * Dry Run, whose agent runs on the workspace's runtime (not Claude Code,
 * Codex, Copilot or another agent program: `botRuntime` is null), and whose
 * reply came from the Lobstack Gateway (`run.route.engine === 'lobstack'`).
 * GitHub Copilot and your own key have engines of their own, so they never
 * count either. Only while the switch is on: a run that ended while it was
 * off is never kept, even if it is turned on later.
 *
 * WHAT IS KEPT, AND WHAT GOES
 *
 * The row is built from the store, by `encodeNexRow`, which refuses anything
 * not on its allow-list. The run's words, its tool names and its title are
 * read here to pick the kind of job (`classifyJob`) and go no further. The
 * run's id is kept on this computer only, beside the row's random id, so an
 * Undo afterwards can send the same row again as "undone"; it is never sent.
 *
 * Sent with the Lobstack key the app already holds, and nothing else: no
 * device headers, no cookie, no account or device id. The site keeps the rows
 * under the random install id alone, which changes every month.
 *
 * TURNING IT OFF
 *
 * Stops it at once: a send on its way is aborted, the rows still waiting are
 * thrown away, and nothing more is kept. What already went stays listed
 * under "See what was shared" until the person deletes it there ("Stop and
 * delete what was shared"), which asks the site to delete every row of every
 * install id this computer has sent under, then forgets the local copy.
 *
 * `<dataDir>/nex-share.json` holds all of it. A preference of this computer,
 * not a workspace's: never in a workspace's database, never synced.
 */

import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  NEX_MAX_BATCH,
  NEX_MAX_MODELS,
  NEX_ROW_VERSION,
  NexRowError,
  botRuntime,
  classifyJob,
  encodeNexBatch,
  encodeNexRow,
  isNexModelId,
  type Approval,
  type NexOutcome,
  type NexRunRow,
  type NexShareView,
  type NexSharedRow,
  type Run,
} from '@harness/core';
import type { Store as WorkspaceStore } from '@harness/store';
import type { EventBus } from './bus.js';
import { isFromSync } from './bus.js';
import { log } from './logger.js';

export const NEX_FEEDBACK_PATH = '/api/gateway/v1/runs-feedback';
/** Sent once a day. */
export const SEND_EVERY_MS = 24 * 60 * 60 * 1000;
/** How often the clock is looked at. */
const CHECK_EVERY_MS = 15 * 60 * 1000;
/** What waits, at most; the oldest goes first past it. */
const MAX_WAITING = 2000;
/** What "See what was shared" keeps, at most. */
const MAX_SHARED = 2000;
/** Runs remembered for an Undo. */
const MAX_BY_RUN = 1000;

interface State {
  on: boolean;
  /** This month's id, and the month it is for (`YYYY-MM`, UTC). */
  install: { id: string; month: string } | null;
  /** Every install id a row has gone under, so a delete reaches them all. */
  sentIds: string[];
  waiting: NexRunRow[];
  shared: NexSharedRow[];
  /** run id -> row id. On this computer only: the run id is never sent. */
  byRun: Array<[string, string]>;
  lastSentAt: string | null;
  /** The last time the site refused a send: the next try is a day after. */
  lastTriedAt: string | null;
  /** When it was turned on: the first day counts from here. */
  onSince: string | null;
}

const EMPTY: State = { on: false, install: null, sentIds: [], waiting: [], shared: [], byRun: [], lastSentAt: null, lastTriedAt: null, onSince: null };

export interface NexGateway {
  baseUrl: string;
  apiKey: string;
}

export interface NexShareOptions {
  /** `<dataDir>/nex-share.json`; null keeps everything in memory (tests). */
  file: string | null;
  /** The Lobstack sign-in, read at each send; null when signed out. */
  gateway: () => Promise<NexGateway | null>;
  fetch?: typeof fetch;
  now?: () => Date;
  /** For the tests: no timer. */
  checkEveryMs?: number | null;
  timeoutMs?: number;
}

function randomId(): string {
  return randomBytes(16).toString('hex');
}

function monthOf(d: Date): string {
  return d.toISOString().slice(0, 7);
}

function readState(file: string | null): State {
  if (!file) return structuredClone(EMPTY);
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<State>;
    const rows = (v: unknown): NexRunRow[] =>
      Array.isArray(v)
        ? v.flatMap((r) => {
            try {
              return [encodeNexRow(r)];
            } catch {
              return [];
            }
          })
        : [];
    return {
      on: raw.on === true,
      install: raw.install && typeof raw.install.id === 'string' && typeof raw.install.month === 'string' ? raw.install : null,
      sentIds: Array.isArray(raw.sentIds) ? raw.sentIds.filter((s): s is string => typeof s === 'string') : [],
      waiting: rows(raw.waiting),
      shared: Array.isArray(raw.shared)
        ? raw.shared.flatMap((s) => {
            try {
              return [{ row: encodeNexRow((s as NexSharedRow).row), sentAt: String((s as NexSharedRow).sentAt) }];
            } catch {
              return [];
            }
          })
        : [],
      byRun: Array.isArray(raw.byRun) ? raw.byRun.filter((p): p is [string, string] => Array.isArray(p) && p.length === 2) : [],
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
export function countsForNex(run: Run, store: Pick<WorkspaceStore, 'bots'>): boolean {
  if (!run.endedAt || run.dryRun) return false;
  if (run.route?.engine !== 'lobstack') return false;
  const bot = store.bots.get(run.botId);
  if (!bot || botRuntime(bot) !== null) return false;
  return true;
}

export class NexShareService {
  #s: State;
  #timer: ReturnType<typeof setInterval> | null = null;
  #sending: Promise<void> | null = null;
  #abort: AbortController | null = null;

  constructor(private readonly opts: NexShareOptions) {
    this.#s = readState(opts.file);
  }

  start(): void {
    const every = this.opts.checkEveryMs === undefined ? CHECK_EVERY_MS : this.opts.checkEveryMs;
    if (this.#timer || every === null) return;
    this.#timer = setInterval(() => void this.maybeSend(), every);
    this.#timer.unref?.();
  }

  /** On quit: whatever is waiting goes now, if it is on. */
  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    if (this.#s.on && this.#s.waiting.length) await this.send().catch(() => undefined);
  }

  #now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  async view(): Promise<NexShareView> {
    const g = await this.opts.gateway().catch(() => null);
    return this.#view(Boolean(g?.apiKey));
  }

  #view(signedIn: boolean): NexShareView {
    const s = this.#s;
    const next = s.on && s.waiting.length ? this.#nextSendAt() : null;
    return {
      on: s.on,
      signedIn,
      waiting: s.on ? s.waiting.length : 0,
      shared: [...s.shared].reverse(),
      lastSentAt: s.lastSentAt,
      nextSendAt: next ? new Date(next).toISOString() : null,
    };
  }

  #nextSendAt(): number {
    const at = (v: string | null): number => (v ? Date.parse(v) : Number.NaN);
    const from = Math.max(...[at(this.#s.lastSentAt), at(this.#s.lastTriedAt), at(this.#s.onSince)].filter(Number.isFinite));
    return (Number.isFinite(from) ? from : this.#now().getTime()) + SEND_EVERY_MS;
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
    this.#s.byRun = [];
    this.#abort?.abort();
  }

  /** "Stop and delete what was shared." */
  async deleteShared(): Promise<NexShareView & { deleted: boolean }> {
    this.#turnOff();
    this.#save();
    await this.#sending?.catch(() => undefined);
    const ids = [...new Set([...this.#s.sentIds, ...this.#s.shared.map((r) => r.row.installId)])];
    let deleted = true;
    if (ids.length) {
      const g = await this.opts.gateway().catch(() => null);
      if (!g?.apiKey) deleted = false;
      else {
        for (const id of ids) {
          if (!(await this.#deleteOne(g, id))) deleted = false;
        }
      }
    }
    if (deleted) {
      this.#s.shared = [];
      this.#s.sentIds = [];
      this.#s.lastSentAt = null;
      this.#s.lastTriedAt = null;
      // A fresh id from here: nothing new can be tied to what was deleted.
      this.#s.install = null;
      this.#save();
    }
    return { ...(await this.view()), deleted };
  }

  async #deleteOne(g: NexGateway, installId: string): Promise<boolean> {
    try {
      const res = await (this.opts.fetch ?? fetch)(`${base(g)}${NEX_FEEDBACK_PATH}?installId=${installId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${g.apiKey}` },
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

  /** Keep one row for this run, if it counts and is not kept already. */
  record(run: Run, store: WorkspaceStore): NexRunRow | null {
    if (!this.#s.on || this.#s.byRun.some(([r]) => r === run.id)) return null;
    try {
      if (!countsForNex(run, store)) return null;
      const row = this.#rowFor(run, store);
      if (!row) return null;
      this.#s.waiting.push(row);
      if (this.#s.waiting.length > MAX_WAITING) this.#s.waiting.splice(0, this.#s.waiting.length - MAX_WAITING);
      this.#s.byRun.push([run.id, row.rowId]);
      if (this.#s.byRun.length > MAX_BY_RUN) this.#s.byRun.splice(0, this.#s.byRun.length - MAX_BY_RUN);
      this.#save();
      return row;
    } catch (err) {
      // A row that does not pass the allow-list is not sent, and is not the person's problem.
      log().warn('nex-share', 'a run was not kept', { field: err instanceof NexRowError ? err.field : 'unknown' });
      return null;
    }
  }

  #installId(): string {
    const month = monthOf(this.#now());
    if (!this.#s.install || this.#s.install.month !== month) this.#s.install = { id: randomId(), month };
    return this.#s.install.id;
  }

  #rowFor(run: Run, store: WorkspaceStore): NexRunRow | null {
    const steps = store.steps.listByRun(run.id);
    const models: string[] = [];
    for (const s of steps) {
      const m = s.model?.trim();
      if (m && isNexModelId(m) && !models.includes(m) && models.length < NEX_MAX_MODELS) models.push(m);
    }
    if (!models.length) return null;
    const calls = store.toolCalls.listByRun(run.id);
    const jobType = classifyJob({
      title: store.threads.get(run.threadId)?.title ?? null,
      prompt: run.prompt,
      tools: calls.map((c) => `${c.server}/${c.tool}`),
      stepKinds: steps.map((s) => s.kind),
    });
    const ended = run.endedAt!;
    return encodeNexRow({
      v: NEX_ROW_VERSION,
      rowId: randomId(),
      installId: this.#installId(),
      day: new Date(ended).toISOString().slice(0, 10),
      jobType,
      models,
      tokensIn: whole(run.tokensIn),
      tokensOut: whole(run.tokensOut),
      tokensCached: whole(run.tokensCached),
      costMicroUsd: whole(run.costUsd * 1_000_000),
      outcome: nexOutcome(store.approvals.listByRun(run.id)),
      durationMs: whole(Date.parse(ended) - Date.parse(run.startedAt)),
      steps: steps.length,
    } satisfies NexRunRow);
  }

  /** The run's changes were undone: its row says so, and goes again if it went already. */
  undone(runId: string): void {
    if (!this.#s.on) return;
    const rowId = this.#s.byRun.find(([r]) => r === runId)?.[1];
    if (!rowId) return;
    const waiting = this.#s.waiting.find((r) => r.rowId === rowId);
    if (waiting) waiting.outcome = 'undone';
    else {
      const sent = this.#s.shared.find((r) => r.row.rowId === rowId);
      if (!sent || sent.row.outcome === 'undone') return;
      this.#s.waiting.push({ ...sent.row, outcome: 'undone' });
    }
    this.#save();
  }

  /** Send it if a day has gone by. Never throws. */
  maybeSend(): Promise<void> {
    if (!this.#s.on || !this.#s.waiting.length) return Promise.resolve();
    if (this.#now().getTime() < this.#nextSendAt()) return Promise.resolve();
    return this.send();
  }

  /** Send what is waiting, now. One at a time; never throws. */
  send(): Promise<void> {
    if (this.#sending) return this.#sending;
    this.#sending = this.#send().finally(() => {
      this.#sending = null;
    });
    return this.#sending;
  }

  async #send(): Promise<void> {
    while (this.#s.on && this.#s.waiting.length) {
      const g = await this.opts.gateway().catch(() => null);
      if (!g?.apiKey || !this.#s.on) return;
      const rows = this.#s.waiting.slice(0, NEX_MAX_BATCH);
      const body = encodeNexBatch(rows);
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
          // 404: a site without the route yet. Kept, and tried again tomorrow.
          log().info('nex-share', 'not taken', { status: res.status });
          this.#s.lastTriedAt = this.#now().toISOString();
          this.#save();
          return;
        }
      } catch (err) {
        log().info('nex-share', 'could not be sent', { err: err instanceof Error ? err.name : 'unknown' });
        return;
      } finally {
        if (this.#abort === abort) this.#abort = null;
      }
      // Turned off while it was on its way and it still arrived: it went, and the list says so.
      const at = this.#now().toISOString();
      const sent = new Set(rows.map((r) => r.rowId));
      this.#s.waiting = this.#s.waiting.filter((r) => !sent.has(r.rowId));
      for (const row of body.rows) {
        const i = this.#s.shared.findIndex((s) => s.row.rowId === row.rowId);
        if (i >= 0) this.#s.shared.splice(i, 1);
        this.#s.shared.push({ row, sentAt: at });
        if (!this.#s.sentIds.includes(row.installId)) this.#s.sentIds.push(row.installId);
      }
      if (this.#s.shared.length > MAX_SHARED) this.#s.shared.splice(0, this.#s.shared.length - MAX_SHARED);
      this.#s.lastSentAt = at;
      this.#save();
    }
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
