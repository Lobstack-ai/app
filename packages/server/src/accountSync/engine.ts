/**
 * Account sync, the engine (phase 1 spec §5; A3). End-to-end encrypted:
 * everything that leaves this computer is sealed under the account's epoch
 * key, and the server sees only blinded ids, sizes and times.
 *
 *   OUTBOX   bus events mark items in each workspace's `sync_outbox`
 *            (outbox.ts). Marks survive restarts, so an edit made offline
 *            goes up when the network is back.
 *   PUSH     drain the outbox: read the row, encode it (`encodeSyncItem`,
 *            which refuses forbidden keys), stamp field versions, seal it
 *            under the current epoch key with a blinded sid and group, and
 *            PUT it (or `items:batch`, 100 at a time). A 409 is settled by
 *            the kind's rule (§5.3): LWW kinds merge field by field and write
 *            again on top of theirs; append-only and single-writer kinds
 *            write again on top of theirs only from their one writer.
 *   PULL     long-poll `/changes`. Each item is opened with its epoch's key,
 *            checked against the version last seen (an older one is a
 *            rollback and is refused), validated (`decodeSyncItem`), guarded
 *            (a loosening from another computer is held back), and written
 *            through the store in one transaction with its version, so it
 *            lands whole or not at all. Its events fire on the bus, quietly:
 *            the outbox does not send it back. An item that cannot be opened
 *            or validated is skipped and counted, never partly applied. A
 *            row with a change of its own waiting here is left alone; the
 *            push meets the newer version as a 409 and merges.
 *   KEYRING  followed version by version (keyring.ts). A fork stops sync.
 *   BACKFILL when sync is first switched on, every item is marked, newest
 *            first, and pushed 100 at a time. Resumable from the outbox.
 *
 * Everything here is behind the `accountSync` flag, off by default. With it
 * off, `start` does nothing at all.
 */
import {
  SyncBodyError,
  assertNoForbiddenKeys,
  blindGroup,
  blindId,
  decodeSyncItem,
  encodeSyncItem,
  keyringEpoch,
  nowIso,
  openItem,
  parseSyncBody,
  sealItem,
  type SyncBodyKind,
  type SyncFieldVersions,
  type SyncItemKind,
  type SyncKeyringChange,
  type SyncSources,
} from '@harness/core';
import type { SyncAppliedKind, SyncItemState, SyncMetaRepo, SyncOutboxEntry } from '@harness/store';
import { log } from '../logger.js';
import { BACKOFF_MS } from '../sync/engine.js';
import type { AccountSyncKeys, AccountSyncTrust } from './keys.js';
import { KeyringAlarm, KeyringLocked, followKeyring, inspectSeenKeyring, requireTrust } from './keyring.js';
import {
  APPEND_ONLY_KINDS,
  SINGLE_WRITER_KINDS,
  contentHash,
  guardIncoming,
  isLwwKind,
  mergeLww,
  sameValue,
  stampLocal,
  type Body,
  type LastSynced,
} from './merge.js';
import { Outbox } from './outbox.js';
import {
  ENGINE_KINDS,
  META_WORKSPACE_SYNC_ID,
  applyRows,
  isEngineKind,
  localIdOf,
  readSource,
  removeRows,
  rowsFor,
  syncWorkspaceId,
  workspaceOptedOut,
  type AccountSyncWorkspace,
} from './sources.js';
import { SYNC_BATCH_MAX, SyncTransportError, type SyncEnvelope, type SyncPut, type SyncPutResult, type SyncTransport } from './transport.js';

/* ------------------------------------------------------------------ */
/* What the engine needs from the daemon                               */
/* ------------------------------------------------------------------ */

export interface AccountSyncHost {
  ids(): string[];
  get(id: string): AccountSyncWorkspace | undefined;
  /** Make a new local workspace for one that arrived from another device (`WorkspaceManager.create`). Returns its id. */
  create(name: string): string;
  /** Account-wide values (the feed cursor, parked items). One store's sync_meta, chosen by the daemon. */
  meta: SyncMetaRepo;
}

export interface AccountSyncOptions {
  /** The `accountSync` flag. Off: `start` does nothing. */
  enabled: boolean;
  host: AccountSyncHost;
  transport: SyncTransport;
  keys: AccountSyncKeys;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Long-poll hold, in seconds (spec: 25). */
  waitSeconds?: number;
  /** A keyring changed: "MacBook revoked iPhone" (A7 shows these). */
  onKeyringChange?: (change: SyncKeyringChange) => void;
  /** Sync stopped because the server showed something that cannot be true. */
  onAlarm?: (alarm: AccountSyncAlarm) => void;
}

export interface AccountSyncAlarm {
  reason: 'fork' | 'bad_chain';
  message: string;
  at: string;
}

/** What `sync.status` (A7) will read. Counters only: never ids, kinds per thread, or text (spec §8). */
export interface AccountSyncStatus {
  state: 'off' | 'idle' | 'syncing' | 'offline' | 'stopped';
  /** Why it stopped: an alarm, revoked, not enrolled. */
  stopped: { reason: string; message: string } | null;
  alarm: AccountSyncAlarm | null;
  cursor: string;
  epoch: number | null;
  keyringVersion: number | null;
  pushed: number;
  applied: number;
  merged: number;
  /** Loosenings from another computer held back here (shown as suggestions by A7). */
  suggestions: number;
  /** Items skipped, by reason (`tampered`, `rollback`, `invalid`, ...). Never partly applied. */
  skipped: Record<string, number>;
  /** Items waiting for something they refer to (a thread before its channel). */
  parked: number;
  backfill: { total: number; remaining: number } | null;
  failures: number;
  lastError: string | null;
}

/** sync_meta keys, account-wide (host.meta). */
const META_CURSOR = 'account.cursor';
const META_PARKED = 'account.parked';
/** sync_meta keys, per workspace. */
const lastKey = (kind: string, id: string): string => `account.last:${kind}:${id}`;
const runnerKey = (id: string): string => `account.runner:${id}`;
const backfillKey = (kind: string): string => `account.backfill:${kind}`;

const MAX_PARKED = 2_000;
const MAX_CONFLICT_ROUNDS = 3;

/** A put prepared from one outbox entry. */
interface Prepared {
  ws: AccountSyncWorkspace;
  entry: SyncOutboxEntry;
  kind: SyncAppliedKind;
  put: SyncPut;
  /** Null for a tombstone. */
  body: Body | null;
  hash: string;
  held?: Record<string, unknown>;
}

export class AccountSync {
  private readonly outboxes = new Map<string, Outbox>();
  private readonly quietKeys = new Set<string>();
  private running = false;
  private loopTimer: unknown = null;
  private pushTimer: unknown = null;
  private poll: AbortController | null = null;
  private lock: Promise<unknown> = Promise.resolve();
  private readonly stat: AccountSyncStatus = {
    state: 'off',
    stopped: null,
    alarm: null,
    cursor: '0',
    epoch: null,
    keyringVersion: null,
    pushed: 0,
    applied: 0,
    merged: 0,
    suggestions: 0,
    skipped: {},
    parked: 0,
    backfill: null,
    failures: 0,
    lastError: null,
  };

  constructor(private readonly opts: AccountSyncOptions) {
    this.stat.cursor = opts.host.meta.get(META_CURSOR) ?? '0';
  }

  /* ---------------- lifecycle ---------------- */

  /** Watch every workspace and keep pulling. Does nothing while the flag is off. */
  start(): void {
    if (!this.opts.enabled || this.running) return;
    this.running = true;
    this.stat.state = 'idle';
    for (const id of this.opts.host.ids()) {
      const ws = this.opts.host.get(id);
      if (ws) this.attach(ws);
    }
    this.scheduleLoop(0);
  }

  stop(): void {
    this.running = false;
    if (this.stat.state !== 'stopped') this.stat.state = this.opts.enabled ? 'idle' : 'off';
    this.poll?.abort();
    if (this.loopTimer) this.clearTimer(this.loopTimer);
    if (this.pushTimer) this.clearTimer(this.pushTimer);
    this.loopTimer = null;
    this.pushTimer = null;
    for (const o of this.outboxes.values()) o.detach();
    this.outboxes.clear();
  }

  /** Start marking a workspace's changes. Returns the detach. Usable without `start` (tests drive passes by hand). */
  attach(ws: AccountSyncWorkspace): () => void {
    let o = this.outboxes.get(ws.id);
    if (!o) {
      o = new Outbox(ws, {
        now: () => this.now(),
        setTimer: (fn, ms) => this.setTimer(fn, ms),
        clearTimer: (h) => this.clearTimer(h),
        quiet: (wsId, kind, id) => this.quietKeys.has(`${wsId}|${kind}|${id}`),
        onMark: () => this.schedulePush(),
      });
      this.outboxes.set(ws.id, o);
    }
    o.attach();
    return () => {
      o?.detach();
      this.outboxes.delete(ws.id);
    };
  }

  status(): AccountSyncStatus {
    const trust = this.opts.keys.loadTrust();
    let remaining = 0;
    for (const ws of this.workspaces()) remaining += ws.store.syncOutbox.count();
    return {
      ...this.stat,
      skipped: { ...this.stat.skipped },
      epoch: trust ? keyringEpoch(trust.keyring) : null,
      keyringVersion: trust?.version ?? null,
      parked: this.parked().length,
      backfill: this.stat.backfill ? { total: this.stat.backfill.total, remaining } : null,
    };
  }

  /** Wait for whatever is running to finish. */
  async idle(): Promise<void> {
    for (;;) {
      const l = this.lock;
      await l.catch(() => undefined);
      if (l === this.lock) return;
    }
  }

  /* ---------------- the loop ---------------- */

  private scheduleLoop(ms: number): void {
    if (!this.running) return;
    if (this.loopTimer) this.clearTimer(this.loopTimer);
    this.loopTimer = this.setTimer(() => {
      this.loopTimer = null;
      void this.cycle(this.opts.waitSeconds ?? 25).then((ok) => {
        if (!this.running || this.stat.stopped) return;
        this.scheduleLoop(ok ? 0 : BACKOFF_MS[Math.min(this.stat.failures, BACKOFF_MS.length) - 1] ?? BACKOFF_MS[0]!);
      });
    }, ms);
  }

  private schedulePush(): void {
    if (!this.running || this.pushTimer || this.stat.stopped) return;
    this.pushTimer = this.setTimer(() => {
      this.pushTimer = null;
      void this.push().catch(() => undefined);
    }, 50);
  }

  /** One pass: push what is waiting, then pull (holding the request open `wait` seconds). True on success. */
  async cycle(wait = 0): Promise<boolean> {
    try {
      await this.push();
      await this.pull(wait);
      this.stat.failures = 0;
      this.stat.lastError = null;
      if (!this.stat.stopped) this.stat.state = 'idle';
      return true;
    } catch (e) {
      if (this.stat.stopped) return false;
      this.stat.failures += 1;
      this.stat.lastError = e instanceof Error ? e.message : String(e);
      this.stat.state = e instanceof SyncTransportError && e.status === 0 ? 'offline' : 'idle';
      return false;
    }
  }

  /** Run `fn` alone: pushes and the apply half of pulls never interleave. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.catch(() => undefined).then(fn);
    this.lock = run;
    return run;
  }

  /** Stop for good (until the person acts): an alarm, a revocation, no keys. */
  private halt(e: unknown): never {
    if (e instanceof KeyringAlarm) {
      const alarm: AccountSyncAlarm = { reason: e.reason, message: e.message, at: nowIso() };
      this.stat.alarm = alarm;
      this.stat.stopped = { reason: e.reason, message: e.message };
      log().error('accountSync', 'keyring alarm: sync stopped', { reason: e.reason });
      this.opts.onAlarm?.(alarm);
    } else if (e instanceof KeyringLocked) {
      this.stat.stopped = { reason: e.reason, message: e.message };
    } else if (e instanceof SyncTransportError && e.status === 401) {
      this.stat.stopped = { reason: 'revoked', message: 'This device was signed out of sync (key revoked).' };
    }
    this.stat.state = 'stopped';
    this.running = false;
    this.poll?.abort();
    throw e;
  }

  private guardStop(e: unknown): never {
    if (e instanceof KeyringAlarm || e instanceof KeyringLocked || (e instanceof SyncTransportError && e.status === 401)) this.halt(e);
    throw e;
  }

  private checkRunnable(): void {
    if (this.stat.stopped) throw new KeyringLocked('not_enrolled', `Sync is stopped: ${this.stat.stopped.message}`);
  }

  /* ---------------- keyring ---------------- */

  private async refreshKeyring(): Promise<AccountSyncTrust> {
    try {
      return await followKeyring(this.opts.transport, this.opts.keys, (c) => this.opts.onKeyringChange?.(c));
    } catch (e) {
      this.guardStop(e);
    }
  }

  private trust(): AccountSyncTrust {
    try {
      return requireTrust(this.opts.keys);
    } catch (e) {
      this.guardStop(e);
    }
  }

  /* ---------------- pull ---------------- */

  /** Read the feed from the cursor and apply what arrived. `wait` seconds of long-poll when nothing is new. */
  async pull(wait = 0): Promise<void> {
    this.checkRunnable();
    for (let page = 0; page < 1000; page += 1) {
      this.stat.state = 'syncing';
      this.poll = new AbortController();
      let res;
      try {
        res = await this.opts.transport.changes({ since: this.stat.cursor, limit: 500, wait: page === 0 ? wait : 0 }, this.poll.signal);
      } catch (e) {
        this.guardStop(e);
      } finally {
        this.poll = null;
      }
      const more = await this.exclusive(async () => {
        if (res.revokedDevices.includes(this.opts.keys.deviceId)) this.halt(new KeyringLocked('revoked', 'This device was revoked.'));
        let trust = this.trust();
        const keyrings = res.items.filter((i) => i.kind === 'keyring').sort((a, b) => a.version - b.version);
        if (res.epoch > keyringEpoch(trust.keyring) || keyrings.some((k) => k.version > trust.version)) trust = await this.refreshKeyring();
        for (const k of keyrings) {
          try {
            if ((await inspectSeenKeyring(this.opts.keys, k)) === 'behind') {
              trust = await this.refreshKeyring();
              await inspectSeenKeyring(this.opts.keys, k);
            }
          } catch (e) {
            this.guardStop(e);
          }
        }
        for (const env of res.items) if (env.kind !== 'keyring') await this.receive(env, trust);
        await this.retryParked(trust);
        this.stat.cursor = res.cursor;
        this.opts.host.meta.set(META_CURSOR, res.cursor);
        return res.more;
      });
      if (!more) return;
    }
  }

  private count(reason: string): void {
    this.stat.skipped[reason] = (this.stat.skipped[reason] ?? 0) + 1;
  }

  private workspaces(): AccountSyncWorkspace[] {
    return this.opts.host
      .ids()
      .map((id) => this.opts.host.get(id))
      .filter((w): w is AccountSyncWorkspace => !!w);
  }

  private workspaceFor(syncId: string): AccountSyncWorkspace | undefined {
    return this.workspaces().find((w) => syncWorkspaceId(w) === syncId);
  }

  /** Find the item a tombstone (which names no id) is for, by its blinded id. */
  private stateBySid(sid: string): { ws: AccountSyncWorkspace; state: SyncItemState } | undefined {
    for (const ws of this.workspaces()) {
      const state = ws.store.syncItems.bySid(sid);
      if (state) return { ws, state };
    }
    return undefined;
  }

  /**
   * One item from the feed. Returns what happened, for the counters: an
   * item that does not open, does not validate or is older than what is
   * here is skipped, and nothing of it is written.
   */
  private async receive(env: SyncEnvelope, trust: AccountSyncTrust, retry = false): Promise<'applied' | 'parked' | 'skipped'> {
    const kind = env.kind;
    if (!isEngineKind(kind)) {
      // approval and decision (A6), lease and inbox_message (A8) are read by their own PRs.
      this.count('not_yet');
      return 'skipped';
    }
    if (env.keyClass !== 'e2e') {
      this.count('cloud');
      return 'skipped';
    }
    const ek = trust.keyring.epochs[String(env.epoch)];
    if (!ek) {
      this.count('no_key');
      return 'skipped';
    }
    let body: unknown;
    try {
      const opened = await openItem(ek, env.ct, {
        accountId: this.opts.keys.accountId,
        keyClass: env.keyClass,
        kind,
        sid: env.sid,
        version: env.version,
        epoch: env.epoch,
      });
      if (opened.size !== env.size) throw new Error('the size does not match');
      body = opened.body;
    } catch {
      this.count('tampered');
      return 'skipped';
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      this.count('invalid');
      return 'skipped';
    }
    const b = body as Body;
    if (env.deleted) return this.receiveTombstone(env, b);
    if (b.deleted !== undefined) {
      this.count('invalid');
      return 'skipped';
    }

    const localId = localIdOf(kind, b);
    if (!localId || (await blindId(trust.keyring.ik, kind, localId).catch(() => null)) !== env.sid) {
      // A body that does not blind to its sid was written under another item's name.
      this.count('wrong_sid');
      return 'skipped';
    }
    const syncWs = typeof b.workspaceId === 'string' ? b.workspaceId : null;
    if (!syncWs) {
      this.count('invalid');
      return 'skipped';
    }
    let ws = this.workspaceFor(syncWs);
    if (!ws) {
      if (kind !== 'workspace') return this.park(env);
      ws = this.createWorkspace(syncWs, typeof b.name === 'string' && b.name ? b.name : 'Synced workspace');
      if (!ws) {
        this.count('apply_error');
        return 'skipped';
      }
    }
    if (workspaceOptedOut(ws)) {
      this.count('kept_here');
      return 'skipped';
    }
    const state = ws.store.syncItems.get(kind, localId);
    if (state && env.version <= state.version) {
      // A parked item that a merge has since overtaken is simply done.
      if (!retry) this.count(env.version < state.version ? 'rollback' : 'seen');
      return 'skipped';
    }
    if (ws.store.syncOutbox.get(kind, localId)) {
      // A change here is waiting: the push meets this version as a 409 and merges (spec §5.5). Kept
      // until then, in case the waiting change turns out to be no change and is never sent.
      if (!retry) this.count('waiting_here');
      return this.park(env);
    }
    if (SINGLE_WRITER_KINDS.has(kind)) {
      const runner = b.runnerDeviceId;
      if (runner !== env.writtenBy || runner === this.opts.keys.deviceId) {
        this.count('not_the_runner');
        return 'skipped';
      }
    }

    let decoded: SyncSources[SyncAppliedKind];
    try {
      decoded = decodeSyncItem(kind, b);
    } catch {
      this.count('invalid');
      return 'skipped';
    }
    const last = this.getLast(ws, kind, localId);
    let toApply = decoded;
    let held: Record<string, unknown> = {};
    if (kind === 'agent' || kind === 'routine' || kind === 'trigger') {
      const local = this.localBody(ws, kind, localId, last);
      const g = guardIncoming(kind, local, b, last);
      held = g.held;
      this.stat.suggestions += g.suggestions;
      if (g.apply !== b && !sameValue(g.apply, b)) toApply = decodeSyncItem(kind, g.apply);
    }
    const record: SyncItemState = {
      sid: env.sid,
      kind,
      localId,
      version: env.version,
      epoch: env.epoch,
      hash: contentHash(b),
      fieldVersions: (b.fv as SyncFieldVersions | undefined) ?? {},
      deleted: false,
    };
    let result: 'applied' | 'rollback';
    try {
      result = this.quietly(ws, kind, localId, () => applyRows(ws, kind, rowsFor(ws, kind, toApply), record));
    } catch (e) {
      if (isMissingReference(e)) return this.park(env);
      log().warn('accountSync', 'a received item would not apply', { kind, err: e });
      this.count('apply_error');
      return 'skipped';
    }
    if (result === 'rollback') {
      this.count('rollback');
      return 'skipped';
    }
    this.afterSynced(ws, kind, localId, b, held);
    if (SINGLE_WRITER_KINDS.has(kind)) ws.store.syncMeta.set(runnerKey(localId), String(b.runnerDeviceId));
    this.stat.applied += 1;
    return 'applied';
  }

  private async receiveTombstone(env: SyncEnvelope, body: Body): Promise<'applied' | 'skipped'> {
    if (Object.keys(body).length !== 1 || body.deleted !== true) {
      this.count('invalid');
      return 'skipped';
    }
    const found = this.stateBySid(env.sid);
    if (!found) {
      this.count('unknown_item');
      return 'skipped';
    }
    const { ws, state } = found;
    if (env.version <= state.version) {
      this.count(env.version < state.version ? 'rollback' : 'seen');
      return 'skipped';
    }
    const record: SyncItemState = { ...state, version: env.version, epoch: env.epoch, hash: '', fieldVersions: {}, deleted: true };
    const result = this.quietly(ws, state.kind as SyncAppliedKind, state.localId, () => removeRows(ws, state.kind as SyncAppliedKind, record));
    if (result === 'rollback') {
      this.count('rollback');
      return 'skipped';
    }
    ws.store.syncMeta.delete(lastKey(state.kind, state.localId));
    this.stat.applied += 1;
    return 'applied';
  }

  private quietly<T>(ws: AccountSyncWorkspace, kind: SyncAppliedKind, localId: string, fn: () => T): T {
    const key = `${ws.id}|${kind}|${localId}`;
    this.quietKeys.add(key);
    try {
      return fn();
    } finally {
      this.quietKeys.delete(key);
    }
  }

  private createWorkspace(syncId: string, name: string): AccountSyncWorkspace | undefined {
    try {
      const id = this.opts.host.create(name);
      const ws = this.opts.host.get(id);
      if (!ws) return undefined;
      ws.store.syncMeta.set(META_WORKSPACE_SYNC_ID, syncId);
      // Everything in a workspace that came from another device is already there: no backfill of it.
      for (const k of ENGINE_KINDS) ws.store.syncMeta.set(backfillKey(k), 'done');
      this.attach(ws);
      return ws;
    } catch (e) {
      log().warn('accountSync', 'could not make a workspace for a synced one', { err: e });
      return undefined;
    }
  }

  /* ---------------- parking ---------------- */

  private parked(): SyncEnvelope[] {
    try {
      const v = JSON.parse(this.opts.host.meta.get(META_PARKED) ?? '[]') as unknown;
      return Array.isArray(v) ? (v as SyncEnvelope[]) : [];
    } catch {
      return [];
    }
  }

  private park(env: SyncEnvelope): 'parked' {
    const list = this.parked().filter((p) => p.sid !== env.sid || p.version > env.version);
    if (!list.some((p) => p.sid === env.sid)) list.push(env);
    while (list.length > MAX_PARKED) {
      list.shift();
      this.count('parked_dropped');
    }
    this.opts.host.meta.set(META_PARKED, JSON.stringify(list));
    return 'parked';
  }

  /** Items that arrived before what they refer to: try again, oldest first, until a pass makes no progress. */
  private async retryParked(trust: AccountSyncTrust): Promise<void> {
    for (let round = 0; round < 10; round += 1) {
      const list = this.parked();
      if (list.length === 0) return;
      this.opts.host.meta.set(META_PARKED, '[]');
      let progress = false;
      for (const env of list) {
        if ((await this.receive(env, trust, true)) !== 'parked') progress = true;
      }
      if (!progress) return;
    }
  }

  /* ---------------- push ---------------- */

  /** Drain every workspace's outbox. */
  async push(): Promise<void> {
    this.checkRunnable();
    await this.exclusive(async () => {
      for (const ws of this.workspaces()) {
        if (workspaceOptedOut(ws)) continue;
        for (let round = 0; round < 10_000; round += 1) {
          const entries = ws.store.syncOutbox.drain(SYNC_BATCH_MAX, { now: new Date(this.now()).toISOString() });
          if (entries.length === 0) break;
          const progressed = await this.pushBatch(ws, entries);
          if (!progressed) break;
        }
      }
    });
  }

  /** One batch. True when at least one entry left the outbox, so another round is worth it. */
  private async pushBatch(ws: AccountSyncWorkspace, entries: SyncOutboxEntry[]): Promise<boolean> {
    const trust = this.trust();
    const before = ws.store.syncOutbox.count();
    const prepared: Prepared[] = [];
    for (const entry of entries) {
      try {
        const p = await this.prepare(ws, entry, trust);
        if (p) prepared.push(p);
      } catch (e) {
        ws.store.syncOutbox.failed(entry.kind, entry.localId, entry.rev, e instanceof Error ? e.message : String(e), new Date(this.now()).toISOString());
      }
    }
    if (prepared.length > 0) {
      let results: SyncPutResult[];
      try {
        results = prepared.length === 1
          ? [await this.opts.transport.put(prepared[0]!.put)]
          : await this.opts.transport.batch(prepared.map((p) => p.put));
      } catch (e) {
        const at = new Date(this.now()).toISOString();
        const why = e instanceof Error ? e.message : String(e);
        for (const p of prepared) ws.store.syncOutbox.failed(p.entry.kind, p.entry.localId, p.entry.rev, why, at);
        this.guardStop(e);
      }
      for (let i = 0; i < prepared.length; i += 1) await this.settle(prepared[i]!, results[i]!, 0);
    }
    return ws.store.syncOutbox.count() < before;
  }

  private getLast(ws: AccountSyncWorkspace, kind: SyncBodyKind, localId: string): LastSynced | undefined {
    if (!isLwwKind(kind)) return undefined;
    const raw = ws.store.syncMeta.get(lastKey(kind, localId));
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as LastSynced;
    } catch {
      return undefined;
    }
  }

  /** Remember what was synced (LWW kinds), and when memory last synced (the rescan reads it). */
  private afterSynced(ws: AccountSyncWorkspace, kind: SyncAppliedKind, localId: string, body: Body, held: Record<string, unknown>): void {
    if (isLwwKind(kind)) {
      const last: LastSynced = Object.keys(held).length > 0 ? { body, held } : { body };
      ws.store.syncMeta.set(lastKey(kind, localId), JSON.stringify(last));
    }
    if (kind === 'memory') {
      const m = ws.store.memory.get(localId);
      if (m) ws.store.syncMeta.set(`memory.at:${localId}`, m.updatedAt);
    }
  }

  /** The item as this device would send it now, without stamps: what the guard compares an incoming body with. */
  private localBody(ws: AccountSyncWorkspace, kind: SyncAppliedKind, localId: string, last: LastSynced | undefined): Body | undefined {
    const source = readSource(ws, kind, localId, { me: this.opts.keys.deviceId, last });
    if (!source) return undefined;
    try {
      return encodeSyncItem(kind, source as never) as Body;
    } catch {
      return undefined;
    }
  }

  /** The thread an item belongs to, or its agent for definitions; null for workspace-wide items. */
  private groupOf(kind: SyncAppliedKind, body: Body): string | null {
    switch (kind) {
      case 'thread':
        return body.id as string;
      case 'message':
      case 'run':
        return body.threadId as string;
      case 'artifact':
        return null;
      case 'agent':
        return body.id as string;
      case 'routine':
      case 'trigger':
        return body.botId as string;
      case 'memory':
        return body.scope === 'agent' ? (body.scopeId as string) : null;
      default:
        return null;
    }
  }

  /** Read, encode, stamp and seal one outbox entry. Null when there is nothing to send (the entry is done). */
  private async prepare(ws: AccountSyncWorkspace, entry: SyncOutboxEntry, trust: AccountSyncTrust): Promise<Prepared | null> {
    const { kind: rawKind, localId } = entry;
    if (!isEngineKind(rawKind)) {
      ws.store.syncOutbox.done(rawKind, localId, entry.rev);
      return null;
    }
    const kind = rawKind;
    const me = this.opts.keys.deviceId;
    const state = ws.store.syncItems.get(kind, localId);
    const last = this.getLast(ws, kind, localId);
    if (SINGLE_WRITER_KINDS.has(kind)) {
      const runner = ws.store.syncMeta.get(runnerKey(localId));
      if (runner && runner !== me) {
        ws.store.syncOutbox.done(kind, localId, entry.rev);
        return null;
      }
    }
    const source = readSource(ws, kind, localId, { me, last });
    const epoch = keyringEpoch(trust.keyring);
    const ek = trust.keyring.epochs[String(epoch)] as string;
    const sid = state?.sid ?? (await blindId(trust.keyring.ik, kind, localId));
    const version = (state?.version ?? 0) + 1;
    const address = { accountId: this.opts.keys.accountId, keyClass: 'e2e' as const, kind, sid, version, epoch };

    if (!source) {
      if (!state || state.deleted) {
        ws.store.syncOutbox.done(kind, localId, entry.rev);
        return null;
      }
      const sealed = await sealItem(ek, address, { deleted: true });
      return {
        ws, entry, kind, body: null, hash: '',
        put: { sid, baseVersion: state.version, kind, keyClass: 'e2e', grp: null, epoch, ...sealed, deleted: true, toDevice: null },
      };
    }

    let body: Body;
    try {
      body = encodeSyncItem(kind, source as never) as Body;
      if (isLwwKind(kind)) body = parseSyncBody(kind, stampLocal(kind, body, last, me, this.now())) as Body;
    } catch (e) {
      if (e instanceof SyncBodyError && e.code === 'refused') {
        // Something that stays here by design (a thread memory, a cloud agent): never sent.
        ws.store.syncOutbox.done(kind, localId, entry.rev);
        return null;
      }
      throw e;
    }
    assertNoForbiddenKeys(body);
    const hash = contentHash(body);
    if (state && !state.deleted && state.hash === hash) {
      ws.store.syncOutbox.done(kind, localId, entry.rev);
      return null;
    }
    const group = this.groupOf(kind, body);
    const grp = group ? await blindGroup(trust.keyring.ik, group) : null;
    const sealed = await sealItem(ek, address, body);
    const held = last?.held
      ? Object.fromEntries(Object.entries(last.held).filter(([f]) => sameValue(body[f], last.body[f])))
      : undefined;
    return {
      ws, entry, kind, body, hash, held,
      put: { sid, baseVersion: state?.version ?? null, kind, keyClass: 'e2e', grp, epoch, ...sealed, deleted: false, toDevice: null },
    };
  }

  /** What to do with one put's answer. */
  private async settle(p: Prepared, res: SyncPutResult, round: number): Promise<void> {
    const { ws, entry, kind } = p;
    const outbox = ws.store.syncOutbox;
    if (res.ok) {
      const record: SyncItemState = {
        sid: p.put.sid,
        kind,
        localId: entry.localId,
        version: res.item.version,
        epoch: res.item.epoch,
        hash: p.hash,
        fieldVersions: (p.body?.fv as SyncFieldVersions | undefined) ?? {},
        deleted: p.body === null,
      };
      ws.store.syncItems.recordApplied(record);
      if (p.body) this.afterSynced(ws, kind, entry.localId, p.body, p.held ?? {});
      else ws.store.syncMeta.delete(lastKey(kind, entry.localId));
      outbox.done(kind, entry.localId, entry.rev);
      this.stat.pushed += 1;
      return;
    }
    const at = new Date(this.now()).toISOString();
    if ('error' in res) {
      if (res.error === 'stale_epoch') {
        // Another device rotated: follow the keyring; the entry stays and goes again under the new epoch.
        await this.refreshKeyring();
        return;
      }
      outbox.failed(kind, entry.localId, entry.rev, `quota_exceeded ${res.used}/${res.limit}`, at);
      return;
    }
    if (round >= MAX_CONFLICT_ROUNDS) {
      outbox.failed(kind, entry.localId, entry.rev, 'kept losing the write to newer versions', at);
      return;
    }
    await this.resolveConflict(p, res.theirs, round);
  }

  /** A 409: settle by the kind's rule (spec §5.3) and write again on top of theirs, or stop. */
  private async resolveConflict(p: Prepared, theirs: SyncEnvelope, round: number): Promise<void> {
    const { ws, entry, kind } = p;
    const outbox = ws.store.syncOutbox;
    const at = new Date(this.now()).toISOString();
    const trust = this.trust();
    const ek = trust.keyring.epochs[String(theirs.epoch)];
    let theirsBody: Body | null = null;
    if (ek) {
      try {
        const opened = await openItem(ek, theirs.ct, {
          accountId: this.opts.keys.accountId, keyClass: theirs.keyClass, kind, sid: theirs.sid, version: theirs.version, epoch: theirs.epoch,
        });
        theirsBody = opened.body as Body;
      } catch {
        theirsBody = null;
      }
    }
    if (!theirsBody || typeof theirsBody !== 'object') {
      this.count('tampered');
      outbox.failed(kind, entry.localId, entry.rev, 'the newer version on the server could not be opened', at);
      return;
    }
    if (theirs.deleted) {
      // Deleted elsewhere: the delete wins over an edit here.
      const prior = ws.store.syncItems.get(kind, entry.localId);
      const record: SyncItemState = {
        sid: theirs.sid, kind, localId: entry.localId, version: theirs.version, epoch: theirs.epoch, hash: '', fieldVersions: {}, deleted: true,
      };
      if (!prior || prior.version < theirs.version) this.quietly(ws, kind, entry.localId, () => removeRows(ws, kind, record));
      outbox.done(kind, entry.localId, entry.rev);
      return;
    }

    let next: Body | null;
    let applyMerged = false;
    if (p.body === null) {
      // Our delete met an edit: the delete still goes, on top of theirs.
      next = null;
    } else if (isLwwKind(kind)) {
      try {
        next = parseSyncBody(kind, mergeLww(kind, p.body, parseSyncBody(kind, theirsBody) as Body)) as Body;
      } catch {
        this.count('invalid');
        outbox.failed(kind, entry.localId, entry.rev, 'the newer version on the server is not valid', at);
        return;
      }
      applyMerged = !sameValue(next, p.body);
      this.stat.merged += 1;
    } else if (APPEND_ONLY_KINDS.has(kind) || (SINGLE_WRITER_KINDS.has(kind) && p.body.runnerDeviceId === this.opts.keys.deviceId)) {
      // The one writer of this item: write ours on top of what is there (a lost reply, a restart mid-push).
      next = p.body;
    } else {
      outbox.done(kind, entry.localId, entry.rev);
      return;
    }

    const epoch = keyringEpoch(trust.keyring);
    const address = { accountId: this.opts.keys.accountId, keyClass: 'e2e' as const, kind, sid: theirs.sid, version: theirs.version + 1, epoch };
    const sealed = await sealItem(trust.keyring.epochs[String(epoch)] as string, address, next ?? { deleted: true });
    const put: SyncPut = { ...p.put, sid: theirs.sid, baseVersion: theirs.version, epoch, ...sealed, deleted: next === null };
    const hash = next ? contentHash(next) : '';
    const res = await this.opts.transport.put(put).catch((e: unknown) => {
      outbox.failed(kind, entry.localId, entry.rev, e instanceof Error ? e.message : String(e), at);
      this.guardStop(e);
    });
    if (res.ok && next && applyMerged) {
      // Fields that lost to theirs change here too, through the guard and quietly.
      const local = this.localBody(ws, kind, entry.localId, this.getLast(ws, kind, entry.localId));
      const g = kind === 'agent' || kind === 'routine' || kind === 'trigger' ? guardIncoming(kind, local, next, this.getLast(ws, kind, entry.localId)) : { apply: next, held: {}, suggestions: 0 };
      this.stat.suggestions += g.suggestions;
      const record: SyncItemState = {
        sid: theirs.sid, kind, localId: entry.localId, version: res.item.version, epoch, hash, fieldVersions: (next.fv as SyncFieldVersions) ?? {}, deleted: false,
      };
      try {
        this.quietly(ws, kind, entry.localId, () => applyRows(ws, kind, rowsFor(ws, kind, decodeSyncItem(kind, g.apply) as never), record));
      } catch (e) {
        log().warn('accountSync', 'a merged item would not apply here', { kind, err: e });
      }
      this.afterSynced(ws, kind, entry.localId, next, g.held);
      // The rows changed under the outbox's feet; the entry still names our rev.
      outbox.done(kind, entry.localId, entry.rev);
      this.stat.pushed += 1;
      return;
    }
    await this.settle({ ...p, put, body: next, hash }, res, round + 1);
  }

  /* ---------------- backfill ---------------- */

  /**
   * When sync is first switched on: mark every item, newest first
   * (definitions, then threads by last activity, then messages, runs and
   * artifacts), and let the pusher send them 100 at a time. Each kind is
   * marked once (a meta flag per workspace); the outbox carries the rest
   * across restarts, so a backfill that was stopped carries on.
   */
  async backfill(): Promise<{ total: number; remaining: number }> {
    this.checkRunnable();
    let total = this.stat.backfill?.total ?? 0;
    const base = this.now();
    let n = 0;
    for (const ws of this.workspaces()) {
      if (workspaceOptedOut(ws)) continue;
      const outbox = this.outboxes.get(ws.id);
      for (const kind of ENGINE_KINDS) {
        if (ws.store.syncMeta.get(backfillKey(kind)) === 'done') continue;
        const ids = kind === 'workspace' ? [syncWorkspaceId(ws)] : [];
        if (kind !== 'workspace') {
          for (let offset = 0; ; offset += 500) {
            const page = ws.store.syncRows.listIds(kind, { limit: 500, offset });
            ids.push(...page);
            if (page.length < 500) break;
          }
        }
        for (const id of ids) {
          if (ws.store.syncItems.get(kind, id)) continue;
          // The queue drains oldest dirty_at first: newer items get earlier stamps.
          const at = new Date(base + n).toISOString();
          n += 1;
          if (outbox) outbox.mark(kind, id, at);
          else ws.store.syncOutbox.markDirty(kind, id, at);
          total += 1;
        }
        ws.store.syncMeta.set(backfillKey(kind), 'done');
      }
    }
    let remaining = 0;
    for (const ws of this.workspaces()) remaining += ws.store.syncOutbox.count();
    this.stat.backfill = { total, remaining };
    return { total, remaining };
  }

  /* ---------------- time ---------------- */

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  private setTimer(fn: () => void, ms: number): unknown {
    return this.opts.setTimer ? this.opts.setTimer(fn, ms) : setTimeout(fn, ms);
  }

  private clearTimer(h: unknown): void {
    if (this.opts.clearTimer) this.opts.clearTimer(h);
    else clearTimeout(h as ReturnType<typeof setTimeout>);
  }
}

/** A row that refers to one not here yet (SQLite's foreign key check). */
function isMissingReference(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as { code?: string }).code === 'SQLITE_CONSTRAINT_FOREIGNKEY';
}

export type { SyncItemKind };
