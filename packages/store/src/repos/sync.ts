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

type OutboxRow = { kind: string; local_id: string; dirty_at: string; rev: number; attempts: number; last_error: string | null };

const toEntry = (r: OutboxRow): SyncOutboxEntry => ({
  kind: r.kind as SyncBodyKind,
  localId: r.local_id,
  dirtyAt: r.dirty_at,
  rev: r.rev,
  attempts: r.attempts,
  lastError: r.last_error,
});

export function makeSyncOutboxRepo(db: Database): SyncOutboxRepo {
  /* A second mark keeps dirty_at (the item's place in the queue) and moves rev on. */
  const mark = db.prepare(
    `INSERT INTO sync_outbox (kind, local_id, dirty_at) VALUES (?, ?, ?)
     ON CONFLICT(kind, local_id) DO UPDATE SET rev = rev + 1`,
  );
  const drain = db.prepare(
    `SELECT kind, local_id, dirty_at, rev, attempts, last_error FROM sync_outbox
      WHERE attempts < ? ORDER BY dirty_at ASC, rowid ASC LIMIT ?`,
  );
  const done = db.prepare('DELETE FROM sync_outbox WHERE kind = ? AND local_id = ? AND rev = ?');
  const failed = db.prepare('UPDATE sync_outbox SET attempts = attempts + 1, last_error = ? WHERE kind = ? AND local_id = ?');
  const one = db.prepare('SELECT kind, local_id, dirty_at, rev, attempts, last_error FROM sync_outbox WHERE kind = ? AND local_id = ?');
  const count = db.prepare('SELECT COUNT(*) AS n FROM sync_outbox');

  return {
    markDirty(kind, localId, at = nowIso()) {
      mark.run(checkKind(kind), localId, at);
    },
    drain(limit, opts = {}) {
      const max = opts.maxAttempts ?? Number.MAX_SAFE_INTEGER;
      return (drain.all(max, Math.max(0, Math.floor(limit))) as OutboxRow[]).map(toEntry);
    },
    done(kind, localId, rev) {
      return done.run(kind, localId, rev).changes === 1;
    },
    failed(kind, localId, error) {
      failed.run(error.slice(0, MAX_ERROR_CHARS), kind, localId);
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
});

export function makeSyncItemRepo(db: Database): SyncItemRepo {
  const cols = 'sid, kind, local_id, version, epoch, hash, field_versions_json';
  const one = db.prepare(`SELECT ${cols} FROM sync_item WHERE kind = ? AND local_id = ?`);
  const bySid = db.prepare(`SELECT ${cols} FROM sync_item WHERE sid = ?`);
  /* The WHERE on the update is the rollback check: an older version changes nothing. */
  const upsert = db.prepare(
    `INSERT INTO sync_item (${cols}) VALUES (@sid, @kind, @local_id, @version, @epoch, @hash, @field_versions_json)
     ON CONFLICT(kind, local_id) DO UPDATE SET
       sid = excluded.sid, version = excluded.version, epoch = excluded.epoch,
       hash = excluded.hash, field_versions_json = excluded.field_versions_json
     WHERE excluded.version >= sync_item.version`,
  );
  const remove = db.prepare('DELETE FROM sync_item WHERE kind = ? AND local_id = ?');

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
        }).changes === 1
      );
    },
    remove(kind, localId) {
      return remove.run(kind, localId).changes === 1;
    },
  };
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
      set.run(key, value);
    },
    delete(key) {
      return del.run(key).changes === 1;
    },
  };
}
