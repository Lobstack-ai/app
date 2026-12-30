import type { Database } from 'better-sqlite3';
import { SYNC_BODY_KINDS, nowIso, type SyncBodyKind, type SyncFieldVersions } from '@harness/core';
import type { SyncItemRepo, SyncItemState, SyncMetaRepo, SyncOutboxEntry, SyncOutboxRepo } from '../types.js';

/*
 * Account sync's local bookkeeping (migration 58; phase 1 spec §5.1, §5.5).
 * Three small tables, no item content: what to push, what was seen, and a
 * few named values. The engine (A3) drives these; nothing here talks to the
 * network.
 */

function checkKind(kind: string): SyncBodyKind {
  if (!(SYNC_BODY_KINDS as readonly string[]).includes(kind)) throw new Error(`not a sync item kind: ${kind}`);
  return kind as SyncBodyKind;
}

/** Longest failure reason kept. The reason is for a person reading logs, not a stack trace store. */
const MAX_ERROR_CHARS = 1_000;

/** Backoff after the nth failure in a row: 1, 2, 4, 8, then 15 minutes, as the shared-sync engine (spec §5.2). */
const BACKOFF_MINUTES = [1, 2, 4, 8, 15] as const;
export function syncOutboxBackoffMs(attempts: number): number {
  const i = Math.min(Math.max(1, Math.floor(attempts)), BACKOFF_MINUTES.length) - 1;
  return BACKOFF_MINUTES[i]! * 60_000;
}

/** The sync_meta key of the outbox's rev counter. Never reset, so a rev is never reused. */
const REV_KEY = 'outbox.rev';

/** sync_meta keys this file owns. `syncMeta` refuses to write or delete them. */
export const SYNC_META_RESERVED_KEYS: readonly string[] = [REV_KEY];

/**
 * Every timestamp this file stores or compares goes through here, so the
 * string comparison `next_attempt_at <= now` always compares one format
 * (`toISOString`, UTC, milliseconds). Anything unparseable is now.
 */
export function syncIso(at?: string): string {
  const ms = at === undefined ? Number.NaN : Date.parse(at);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : nowIso();
}

type OutboxRow = {
  kind: string;
  local_id: string;
  dirty_at: string;
  rev: number;
  attempts: number;
  last_error: string | null;
  next_attempt_at: string | null;
};

const toEntry = (r: OutboxRow): SyncOutboxEntry => ({
  kind: r.kind as SyncBodyKind,
  localId: r.local_id,
  dirtyAt: r.dirty_at,
  rev: r.rev,
  attempts: r.attempts,
  lastError: r.last_error,
  nextAttemptAt: r.next_attempt_at,
});

/**
 * One worker drains this per workspace database (A3's engine). `drain` claims
 * nothing; `done` and `failed` act only on the rev that worker read, so a
 * change made while a push is in flight is never cleared or penalised.
 */
export function makeSyncOutboxRepo(db: Database): SyncOutboxRepo {
  const cols = 'kind, local_id, dirty_at, rev, attempts, last_error, next_attempt_at';
  /*
   * The next rev is one past both the counter and every rev still queued, so
   * a counter that went missing (or was set back by hand) never hands out a
   * rev a pending row already has.
   */
  const bumpRev = db.prepare(
    `INSERT INTO sync_meta (key, value)
       SELECT '${REV_KEY}', CAST(MAX(COALESCE((SELECT CAST(value AS INTEGER) FROM sync_meta WHERE key = '${REV_KEY}'), 0),
                                     COALESCE((SELECT MAX(rev) FROM sync_outbox), 0)) + 1 AS TEXT)
        WHERE true
     ON CONFLICT(key) DO UPDATE SET value = excluded.value
     RETURNING CAST(value AS INTEGER) AS rev`,
  );
  /* A new change keeps dirty_at (the item's place in the queue) and starts its failures over. */
  const mark = db.prepare(
    `INSERT INTO sync_outbox (kind, local_id, dirty_at, rev) VALUES (?, ?, ?, ?)
     ON CONFLICT(kind, local_id) DO UPDATE SET
       rev = excluded.rev, attempts = 0, last_error = NULL, next_attempt_at = NULL`,
  );
  const drain = db.prepare(
    `SELECT ${cols} FROM sync_outbox
      WHERE attempts < ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
      ORDER BY attempts ASC, dirty_at ASC, rowid ASC LIMIT ?`,
  );
  const done = db.prepare('DELETE FROM sync_outbox WHERE kind = ? AND local_id = ? AND rev = ?');
  const failed = db.prepare(
    `UPDATE sync_outbox SET attempts = attempts + 1, last_error = ?, next_attempt_at = ?
      WHERE kind = ? AND local_id = ? AND rev = ?`,
  );
  const one = db.prepare(`SELECT ${cols} FROM sync_outbox WHERE kind = ? AND local_id = ?`);
  const count = db.prepare('SELECT COUNT(*) AS n FROM sync_outbox');
  const markTx = db.transaction((kind: SyncBodyKind, localId: string, at: string) => {
    const { rev } = bumpRev.get() as { rev: number };
    mark.run(kind, localId, at, rev);
  });

  return {
    markDirty(kind, localId, at) {
      markTx(checkKind(kind), localId, syncIso(at));
    },
    drain(limit, opts = {}) {
      const max = opts.maxAttempts ?? Number.MAX_SAFE_INTEGER;
      return (drain.all(max, syncIso(opts.now), Math.max(0, Math.floor(limit))) as OutboxRow[]).map(toEntry);
    },
    done(kind, localId, rev) {
      return done.run(kind, localId, rev).changes === 1;
    },
    failed(kind, localId, rev, error, at) {
      const current = one.get(kind, localId) as OutboxRow | undefined;
      if (!current || current.rev !== rev) return false;
      const next = new Date(Date.parse(syncIso(at)) + syncOutboxBackoffMs(current.attempts + 1)).toISOString();
      return failed.run(error.slice(0, MAX_ERROR_CHARS), next, kind, localId, rev).changes === 1;
    },
    get(kind, localId) {
      const row = one.get(kind, localId) as OutboxRow | undefined;
      return row ? toEntry(row) : undefined;
    },
    count() {
      return (count.get() as { n: number }).n;
    },
  };
}

type ItemRow = {
  sid: string;
  kind: string;
  local_id: string;
  version: number;
  epoch: number;
  hash: string;
  field_versions_json: string;
  deleted: number;
  writer: string | null;
};

function parseFieldVersions(text: string): SyncFieldVersions {
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: SyncFieldVersions = {};
    for (const [k, x] of Object.entries(v)) {
      if (Array.isArray(x) && x.length === 2 && Number.isInteger(x[0]) && typeof x[1] === 'string') out[k] = [x[0], x[1]];
    }
    return out;
  } catch {
    /* A damaged map loses its field versions, which only makes the next merge prefer the other side. */
    return {};
  }
}

const toState = (r: ItemRow): SyncItemState => ({
  sid: r.sid,
  kind: r.kind as SyncBodyKind,
  localId: r.local_id,
  version: r.version,
  epoch: r.epoch,
  hash: r.hash,
  fieldVersions: parseFieldVersions(r.field_versions_json),
  deleted: r.deleted === 1,
  ...(r.writer !== null ? { writer: r.writer } : {}),
});

export function makeSyncItemRepo(db: Database): SyncItemRepo {
  const cols = 'sid, kind, local_id, version, epoch, hash, field_versions_json, deleted, writer';
  const one = db.prepare(`SELECT ${cols} FROM sync_item WHERE kind = ? AND local_id = ?`);
  const bySid = db.prepare(`SELECT ${cols} FROM sync_item WHERE sid = ?`);
  /* The WHERE on the update is the rollback check: an older version changes nothing, tombstone or not. */
  const upsert = db.prepare(
    `INSERT INTO sync_item (${cols}) VALUES (@sid, @kind, @local_id, @version, @epoch, @hash, @field_versions_json, @deleted, @writer)
     ON CONFLICT(kind, local_id) DO UPDATE SET
       sid = excluded.sid, version = excluded.version, epoch = excluded.epoch,
       hash = excluded.hash, field_versions_json = excluded.field_versions_json, deleted = excluded.deleted,
       writer = COALESCE(sync_item.writer, excluded.writer)
     WHERE excluded.version >= sync_item.version`,
  );

  return {
    get(kind, localId) {
      const row = one.get(kind, localId) as ItemRow | undefined;
      return row ? toState(row) : undefined;
    },
    bySid(sid) {
      const row = bySid.get(sid) as ItemRow | undefined;
      return row ? toState(row) : undefined;
    },
    recordApplied(s) {
      if (!Number.isInteger(s.version) || s.version < 1) throw new Error(`not an item version: ${s.version}`);
      if (!Number.isInteger(s.epoch) || s.epoch < 1) throw new Error(`not an epoch: ${s.epoch}`);
      return (
        upsert.run({
          sid: s.sid,
          kind: checkKind(s.kind),
          local_id: s.localId,
          version: s.version,
          epoch: s.epoch,
          hash: s.hash,
          field_versions_json: JSON.stringify(s.fieldVersions),
          deleted: s.deleted ? 1 : 0,
          writer: s.writer ?? null,
        }).changes === 1
      );
    },
  };
}

function checkWritable(key: string): void {
  if (SYNC_META_RESERVED_KEYS.includes(key)) throw new Error(`sync_meta key is reserved: ${key}`);
}

export function makeSyncMetaRepo(db: Database): SyncMetaRepo {
  const get = db.prepare('SELECT value FROM sync_meta WHERE key = ?');
  const set = db.prepare('INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const del = db.prepare('DELETE FROM sync_meta WHERE key = ?');
  return {
    get(key) {
      return (get.get(key) as { value: string } | undefined)?.value;
    },
    set(key, value) {
      checkWritable(key);
      set.run(key, value);
    },
    delete(key) {
      checkWritable(key);
      return del.run(key).changes === 1;
    },
  };
}
