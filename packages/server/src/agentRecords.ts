/**
 * "Show agent activity in your Console" (core agentRecords.ts has what one
 * record is): when the OWNER of this computer turns it on in Settings ›
 * Devices, each action an agent takes, or asks to take, is reported to the
 * person's own Lobstack account with `POST /api/gateway/v1/records`.
 *
 * One listener on the approval events, because every action passes through an
 * approval row: asked, answered, allowed by the settings or blocked by them.
 * A dry run writes none, so it reports nothing. An approval that arrived by
 * sync belongs to the computer it happened on, which reports it itself.
 *
 * On a server several people use, only the owner's own runs are reported: the
 * owner chose this, and nobody else did.
 *
 * An agent never waits for this and never fails because of it. Records wait in
 * `<dataDir>/agent-records.json` until they are taken, so what happens offline
 * arrives later. Each carries the approval's id, so sending one twice counts
 * it once, and an answer settles the ask already in the Console.
 *
 * Turning it off stops it at once: a send on its way is aborted and what was
 * waiting is thrown away. So does logging out: what was waiting was for that
 * account and must not reach the next one.
 */

import { randomBytes, scryptSync } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { MAX_RECORDS_PER_CALL, agentRecordOf, type AgentRecord, type AgentRecordsView, type Approval } from '@harness/core';
import type { Store as WorkspaceStore } from '@harness/store';
import { isFromSync, type EventBus } from './bus.js';
import { catalogEntry } from './connectors/catalog.js';
import { log } from './logger.js';
import { PLAN_ID_RE } from './payments/service.js';

export const RECORDS_PATH = '/api/gateway/v1/records';
/** A short wait, so a busy run goes as one call and not fifty. */
const SEND_AFTER_MS = 5_000;
/** After a send that did not go. */
export const RETRY_AFTER_MS = 60_000;
/** Waiting records, at most; the oldest goes first past it. */
export const MAX_WAITING = 5_000;
/** The site refuses anything older than 90 days, and with it the whole batch. */
const TOO_OLD_MS = 89 * 86_400_000;

interface State {
  on: boolean;
  waiting: AgentRecord[];
  /** Which sign-in the waiting ones are for: `salt:hash` of its key, never the key. */
  account: string | null;
  lastSentAt: string | null;
}

export interface AgentRecordsOptions {
  /** `<dataDir>/agent-records.json`; null keeps everything in memory (tests). */
  file: string | null;
  /** The Lobstack sign-in, read at each send; null when logged out. */
  gateway: () => Promise<{ baseUrl: string; apiKey: string } | null>;
  /** `x-lobstack-client`, so the Console says which app it came from. */
  client: string;
  owner?: () => { name: string; shared: boolean };
  fetch?: typeof fetch;
  now?: () => number;
  /** For the tests: null sends only when told to. */
  sendAfterMs?: number | null;
  timeoutMs?: number;
}

/** Slow on purpose, and a new salt each time, so the file on disk is no help in guessing the key. */
const accountMark = (apiKey: string, salt = randomBytes(16).toString('hex')): string => `${salt}:${scryptSync(apiKey, salt, 32).toString('hex')}`;

function readState(file: string | null): State {
  const empty: State = { on: false, waiting: [], account: null, lastSentAt: null };
  if (!file) return empty;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<State>;
    return {
      on: raw.on === true,
      waiting: raw.on === true && Array.isArray(raw.waiting) ? raw.waiting.filter((r) => typeof r?.id === 'string' && typeof r.at === 'string') : [],
      account: typeof raw.account === 'string' ? raw.account : null,
      lastSentAt: typeof raw.lastSentAt === 'string' ? raw.lastSentAt : null,
    };
  } catch {
    return empty;
  }
}

export class AgentRecordsService {
  #s: State;
  #problem: AgentRecordsView['problem'] = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #sending: Promise<void> | null = null;
  #abort: AbortController | null = null;
  #stopped = false;
  /** The key `#s.account` was last checked against, so the slow hash runs once a sign-in and not once a send. */
  #checkedKey: string | null = null;

  constructor(private readonly opts: AgentRecordsOptions) {
    this.#s = readState(opts.file);
  }

  /** What was still waiting when the app last closed. */
  start(): void {
    if (this.#s.waiting.length) this.#later(SEND_AFTER_MS);
  }

  /** On quit: one last try. What does not go is on disk for the next start. */
  async stop(): Promise<void> {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    await this.send();
  }

  async view(): Promise<AgentRecordsView> {
    const g = await this.opts.gateway().catch(() => null);
    return {
      on: this.#s.on,
      signedIn: Boolean(g?.apiKey),
      waiting: this.#s.waiting.length,
      lastSentAt: this.#s.lastSentAt,
      problem: this.#s.on ? this.#problem : null,
    };
  }

  async setOn(on: boolean): Promise<AgentRecordsView> {
    this.#s.on = on;
    this.#problem = null;
    if (!on) {
      this.#s.waiting = [];
      this.#s.account = null;
      this.#checkedKey = null;
      this.#abort?.abort();
      if (this.#timer) clearTimeout(this.#timer);
      this.#timer = null;
    }
    this.#save();
    return this.view();
  }

  /** Every workspace's approvals. */
  attach(bus: EventBus, store: WorkspaceStore): () => void {
    return bus.onAny((event, data) => {
      if (!this.#s.on || (event !== 'approval.requested' && event !== 'approval.resolved') || isFromSync(data)) return;
      const approval = (data as { approval?: Approval }).approval;
      if (approval) this.record(approval, store);
    });
  }

  record(approval: Approval, store: Pick<WorkspaceStore, 'bots' | 'payments'>): AgentRecord | null {
    if (!this.#s.on) return null;
    try {
      const owner = this.opts.owner?.();
      if (owner?.shared && (approval.startedBy ?? null) !== owner.name) return null;
      const planId = approval.kind === 'payment' ? PLAN_ID_RE.exec(`${approval.target} ${approval.detail}`)?.[1] : undefined;
      const record = agentRecordOf(approval, {
        agentName: store.bots.get(approval.botId)?.name ?? null,
        shippedConnector: (server) => catalogEntry(server) !== undefined,
        payment: planId ? (store.payments.get(planId) ?? null) : null,
      });
      if (!record) return null;
      /* Answered before the ask went: only the answer needs to. */
      const at = this.#s.waiting.findIndex((r) => r.id === record.id);
      if (at >= 0) this.#s.waiting.splice(at, 1);
      this.#s.waiting.push(record);
      if (this.#s.waiting.length > MAX_WAITING) this.#s.waiting.splice(0, this.#s.waiting.length - MAX_WAITING);
      this.#save();
      if (!this.#timer) this.#later(SEND_AFTER_MS);
      return record;
    } catch (err) {
      log().warn('agent-records', 'an action was not recorded', { err: err instanceof Error ? err.name : 'unknown' });
      return null;
    }
  }

  #later(ms: number): void {
    if (this.opts.sendAfterMs === null || this.#stopped) return;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.send();
    }, ms === SEND_AFTER_MS ? (this.opts.sendAfterMs ?? ms) : ms);
    this.#timer.unref?.();
  }

  /** Send what is waiting. One at a time; never throws. */
  send(): Promise<void> {
    this.#sending ??= this.#send()
      .catch((err: unknown) => log().warn('agent-records', 'send failed', { err: err instanceof Error ? err.name : 'unknown' }))
      .finally(() => {
        this.#sending = null;
        if (this.#s.on && this.#s.waiting.length && !this.#timer) this.#later(this.#problem ? RETRY_AFTER_MS : SEND_AFTER_MS);
      });
    return this.#sending;
  }

  async #send(): Promise<void> {
    if (!this.#s.on || !this.#s.waiting.length) return;
    const g = await this.opts.gateway();
    if (!this.#s.on) return;
    if (!g?.apiKey || !this.#sameAccount(g.apiKey)) {
      this.#s.waiting = [];
      this.#s.account = null;
      this.#checkedKey = null;
      this.#problem = null;
      this.#save();
      return;
    }
    const oldest = (this.opts.now?.() ?? Date.now()) - TOO_OLD_MS;
    this.#s.waiting = this.#s.waiting.filter((r) => Date.parse(r.at) > oldest);

    while (this.#s.on && this.#s.waiting.length) {
      const batch = this.#s.waiting.slice(0, MAX_RECORDS_PER_CALL);
      const abort = new AbortController();
      this.#abort = abort;
      let res: Response;
      try {
        res = await (this.opts.fetch ?? fetch)(`${g.baseUrl.replace(/\/+$/, '')}${RECORDS_PATH}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${g.apiKey}`, 'content-type': 'application/json', 'x-lobstack-client': this.opts.client },
          body: JSON.stringify({ records: batch }),
          redirect: 'error',
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(this.opts.timeoutMs ?? 10_000)]),
        });
      } catch (err) {
        if (this.#s.on) this.#problem = 'offline';
        log().info('agent-records', 'could not be sent', { err: err instanceof Error ? err.name : 'unknown' });
        break;
      } finally {
        if (this.#abort === abort) this.#abort = null;
      }
      if (!this.#s.on) return;
      if (res.ok) {
        this.#drop(batch);
        this.#problem = null;
        this.#s.lastSentAt = new Date(this.opts.now?.() ?? Date.now()).toISOString();
        this.#save();
        continue;
      }
      log().info('agent-records', 'not taken', { status: res.status });
      if (res.status !== 400) {
        this.#problem = 'refused';
        break;
      }
      /*
       * One bad record refuses its whole batch and always would, so it goes,
       * and the rest are tried again. If the site does not say which, all do.
       */
      const said = await res.text().catch(() => '');
      const bad = batch[Number(/records\[(\d+)\]/.exec(said)?.[1] ?? Number.NaN)];
      this.#drop(bad ? [bad] : batch);
      this.#save();
    }
    this.#save();
  }

  /** Whether the waiting records are for this sign-in. The first send after turning it on, or after a log out, decides whose they are. */
  #sameAccount(apiKey: string): boolean {
    if (this.#s.account !== null && this.#checkedKey === apiKey) return true;
    if (this.#s.account === null) this.#s.account = accountMark(apiKey);
    else if (accountMark(apiKey, this.#s.account.split(':')[0]) !== this.#s.account) return false;
    this.#checkedKey = apiKey;
    return true;
  }

  /** By identity: an answer that came while its ask was on the way is a new record, and stays. */
  #drop(sent: readonly AgentRecord[]): void {
    const gone = new Set(sent);
    this.#s.waiting = this.#s.waiting.filter((r) => !gone.has(r));
  }

  #save(): void {
    if (!this.opts.file) return;
    try {
      const tmp = `${this.opts.file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(this.#s)}\n`, { mode: 0o600 });
      renameSync(tmp, this.opts.file);
    } catch (err) {
      log().warn('agent-records', 'could not save', { err });
    }
  }
}
