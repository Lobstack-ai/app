import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { makeSyncItemRepo, makeSyncOutboxRepo, syncIso, syncOutboxBackoffMs } from './repos/sync.js';
import { applyPragmas, currentVersion, migrate, MIGRATIONS } from './schema.js';
import { openStore } from './store.js';
import type { SyncItemState } from './types.js';

/*
 * Account sync's local bookkeeping (migration 58, repos/sync.ts; phase 1
 * spec §5.1): the outbox, what each item was last seen as, and named values.
 */

const T0 = '2026-12-03T10:00:00.000Z';
const T1 = '2026-12-03T10:00:01.000Z';
const T2 = '2026-12-03T10:00:02.000Z';
const LATER = '2026-12-03T11:00:00.000Z';

function columns(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

const fresh = () => openStore({ file: ':memory:', workspaceName: 'T' });

describe('migration 58', () => {
  it('adds the three tables to a database at 57 and leaves its rows alone', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 57));
    expect(currentVersion(db)).toBe(57);
    const now = new Date().toISOString();
    db.prepare('INSERT INTO workspace (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run('ws_1', 'Before', now, now);

    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 58))).toEqual([58]);
    expect(columns(db, 'sync_outbox')).toEqual(['kind', 'local_id', 'dirty_at', 'rev', 'attempts', 'last_error', 'next_attempt_at']);
    expect(columns(db, 'sync_item')).toEqual(['kind', 'local_id', 'sid', 'version', 'epoch', 'hash', 'field_versions_json', 'deleted']);
    expect(columns(db, 'sync_meta')).toEqual(['key', 'value']);
    expect(db.prepare('SELECT name FROM workspace').get()).toEqual({ name: 'Before' });

    // Forward only, and applied once.
    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 58))).toEqual([]);
    db.close();
  });

  it('enforces one outbox row and one sync_item per item, and a unique sid', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db);
    db.prepare("INSERT INTO sync_outbox (kind, local_id, dirty_at, rev) VALUES ('thread', 'thr_1', ?, 1)").run(T0);
    expect(() => db.prepare("INSERT INTO sync_outbox (kind, local_id, dirty_at, rev) VALUES ('thread', 'thr_1', ?, 2)").run(T1)).toThrow(/UNIQUE/);
    db.prepare("INSERT INTO sync_item (kind, local_id, sid, version, epoch, hash) VALUES ('thread', 'thr_1', 'sidA', 1, 1, 'h')").run();
    expect(() => db.prepare("INSERT INTO sync_item (kind, local_id, sid, version, epoch, hash) VALUES ('thread', 'thr_1', 'sidB', 1, 1, 'h')").run()).toThrow(/UNIQUE/);
    expect(() => db.prepare("INSERT INTO sync_item (kind, local_id, sid, version, epoch, hash) VALUES ('thread', 'thr_2', 'sidA', 1, 1, 'h')").run()).toThrow(/UNIQUE/);
    db.close();
  });
});

describe('sync outbox', () => {
  it('marks idempotently: one row, its place kept, a new rev each time', () => {
    const store = fresh();
    store.syncOutbox.markDirty('thread', 'thr_1', T0);
    store.syncOutbox.markDirty('message', 'msg_1', T1);
    const first = store.syncOutbox.get('thread', 'thr_1')!.rev;
    store.syncOutbox.markDirty('thread', 'thr_1', T2);
    expect(store.syncOutbox.count()).toBe(2);
    expect(store.syncOutbox.get('thread', 'thr_1')).toMatchObject({ kind: 'thread', localId: 'thr_1', dirtyAt: T0, attempts: 0, lastError: null });
    expect(store.syncOutbox.get('thread', 'thr_1')!.rev).toBeGreaterThan(first);
    expect(store.syncOutbox.drain(10, { now: T2 }).map((e) => e.localId)).toEqual(['thr_1', 'msg_1']);
    store.close();
  });

  it('drains oldest first, in batches, without claiming anything', () => {
    const store = fresh();
    for (let i = 0; i < 5; i++) store.syncOutbox.markDirty('message', `msg_${i}`, `2026-12-03T10:00:0${5 - i}.000Z`);
    expect(store.syncOutbox.drain(2, { now: LATER }).map((e) => e.localId)).toEqual(['msg_4', 'msg_3']);
    expect(store.syncOutbox.drain(2, { now: LATER }).map((e) => e.localId)).toEqual(['msg_4', 'msg_3']);
    expect(store.syncOutbox.drain(0, { now: LATER })).toEqual([]);
    store.close();
  });

  it('clears an entry only for the rev that was pushed', () => {
    const store = fresh();
    store.syncOutbox.markDirty('agent', 'bot_1', T0);
    const [read] = store.syncOutbox.drain(1, { now: T0 });
    store.syncOutbox.markDirty('agent', 'bot_1', T1); // changed again while the push was in flight
    expect(store.syncOutbox.done('agent', 'bot_1', read!.rev)).toBe(false);
    const [again] = store.syncOutbox.drain(1, { now: T1 });
    expect(again!.rev).not.toBe(read!.rev);
    expect(store.syncOutbox.done('agent', 'bot_1', again!.rev)).toBe(true);
    expect(store.syncOutbox.count()).toBe(0);
    store.close();
  });

  it('never reuses a rev after a row is cleared, so an overlapping drain cannot clear a newer change', () => {
    const store = fresh();
    store.syncOutbox.markDirty('thread', 'thr_1', T0);
    const [a] = store.syncOutbox.drain(1, { now: T0 }); // drain A reads rev r
    expect(store.syncOutbox.done('thread', 'thr_1', a!.rev)).toBe(true); // drain B pushed and cleared r
    store.syncOutbox.markDirty('thread', 'thr_1', T1); // a newer change: the row is new
    expect(store.syncOutbox.get('thread', 'thr_1')!.rev).toBeGreaterThan(a!.rev);
    expect(store.syncOutbox.done('thread', 'thr_1', a!.rev)).toBe(false); // drain A finishes late
    expect(store.syncOutbox.count()).toBe(1);
    store.close();
  });

  it('counts failures, keeps a short reason, and holds the item back with backoff', () => {
    const store = fresh();
    store.syncOutbox.markDirty('run', 'run_1', T0);
    const rev = store.syncOutbox.get('run', 'run_1')!.rev;
    expect(store.syncOutbox.failed('run', 'run_1', rev, 'x'.repeat(5_000), T0)).toBe(true);
    const e = store.syncOutbox.get('run', 'run_1')!;
    expect(e).toMatchObject({ attempts: 1 });
    expect(e.lastError).toHaveLength(1_000);
    expect(e.nextAttemptAt).toBe(new Date(Date.parse(T0) + syncOutboxBackoffMs(1)).toISOString());
    expect(store.syncOutbox.drain(10, { now: T1 })).toEqual([]); // not due yet
    expect(store.syncOutbox.drain(10, { now: LATER }).map((x) => x.localId)).toEqual(['run_1']);
    expect([1, 2, 3, 4, 5, 9].map((n) => syncOutboxBackoffMs(n) / 60_000)).toEqual([1, 2, 4, 8, 15, 15]);
    store.close();
  });

  it('ignores a failure reported for a rev the item has moved past', () => {
    const store = fresh();
    store.syncOutbox.markDirty('run', 'run_1', T0);
    const old = store.syncOutbox.get('run', 'run_1')!.rev;
    store.syncOutbox.markDirty('run', 'run_1', T1);
    expect(store.syncOutbox.failed('run', 'run_1', old, 'stale', T1)).toBe(false);
    expect(store.syncOutbox.get('run', 'run_1')).toMatchObject({ attempts: 0, lastError: null, nextAttemptAt: null });
    store.close();
  });

  it('drains an item that hit maxAttempts again once it is edited', () => {
    const store = fresh();
    store.syncOutbox.markDirty('agent', 'bot_1', T0);
    for (let i = 0; i < 3; i++) {
      const rev = store.syncOutbox.get('agent', 'bot_1')!.rev;
      store.syncOutbox.failed('agent', 'bot_1', rev, 'invalid_body', T0);
    }
    expect(store.syncOutbox.drain(10, { maxAttempts: 3, now: LATER })).toEqual([]);
    store.syncOutbox.markDirty('agent', 'bot_1', T1);
    expect(store.syncOutbox.drain(10, { maxAttempts: 3, now: T1 })).toMatchObject([
      { localId: 'bot_1', attempts: 0, lastError: null, nextAttemptAt: null },
    ]);
    store.close();
  });

  it('does not let a batch of failing items starve newer ones', () => {
    const store = fresh();
    const limit = 3;
    for (let i = 0; i < limit; i++) store.syncOutbox.markDirty('message', `bad_${i}`, `2026-12-03T09:00:0${i}.000Z`);
    store.syncOutbox.markDirty('message', 'good', T0); // newest
    for (const e of store.syncOutbox.drain(limit, { now: T0 })) store.syncOutbox.failed(e.kind, e.localId, e.rev, 'quota_exceeded', T0);
    // Even once the failing ones are due again, the item that never failed goes first.
    expect(store.syncOutbox.drain(limit, { now: LATER })[0]!.localId).toBe('good');
    store.close();
  });

  it('cannot have its rev counter reset through syncMeta', () => {
    const store = fresh();
    store.syncOutbox.markDirty('thread', 'thr_1', T0);
    expect(() => store.syncMeta.delete('outbox.rev')).toThrow(/reserved/);
    expect(() => store.syncMeta.set('outbox.rev', '0')).toThrow(/reserved/);
    expect(store.syncMeta.get('outbox.rev')).toBe(String(store.syncOutbox.get('thread', 'thr_1')!.rev));
    store.close();
  });

  it('seeds a missing or lowered counter past every queued rev', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db);
    const outbox = makeSyncOutboxRepo(db);
    for (let i = 0; i < 5; i++) outbox.markDirty('message', `msg_${i}`, T0);
    const high = outbox.get('message', 'msg_4')!.rev;
    db.prepare("DELETE FROM sync_meta WHERE key = 'outbox.rev'").run(); // a future reset, or a hand edit
    outbox.markDirty('message', 'msg_new', T1);
    expect(outbox.get('message', 'msg_new')!.rev).toBe(high + 1);
    db.prepare("UPDATE sync_meta SET value = '1' WHERE key = 'outbox.rev'").run();
    outbox.markDirty('message', 'msg_0', T2);
    expect(outbox.get('message', 'msg_0')!.rev).toBe(high + 2);
    db.close();
  });

  it('stores and compares one timestamp format whatever the caller passes', () => {
    const store = fresh();
    expect(syncIso('2026-12-03T05:00:00-05:00')).toBe(T0);
    expect(syncIso('not a date')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    store.syncOutbox.markDirty('run', 'run_1', '2026-12-03T05:00:00-05:00'); // the same instant as T0
    const e = store.syncOutbox.get('run', 'run_1')!;
    expect(e.dirtyAt).toBe(T0);
    expect(() => store.syncOutbox.failed('run', 'run_1', e.rev, 'boom', 'yesterday-ish')).not.toThrow();
    expect(store.syncOutbox.get('run', 'run_1')!.nextAttemptAt).toMatch(/Z$/);
    store.syncOutbox.failed('run', 'run_1', e.rev, 'boom', '2026-12-03T05:00:00-05:00');
    const next = store.syncOutbox.get('run', 'run_1')!.nextAttemptAt!;
    expect(next).toBe(new Date(Date.parse(T0) + syncOutboxBackoffMs(2)).toISOString());
    // Due at exactly that instant, written in another zone: still due.
    const sameInstant = new Date(Date.parse(next)).toISOString().replace('Z', '+00:00');
    expect(store.syncOutbox.drain(1, { now: sameInstant }).map((x) => x.localId)).toEqual(['run_1']);
    expect(store.syncOutbox.drain(1, { now: new Date(Date.parse(next) - 1).toISOString().replace('Z', '+00:00') })).toEqual([]);
    store.close();
  });

  it('refuses a kind that is not an item kind', () => {
    const store = fresh();
    expect(() => store.syncOutbox.markDirty('connector' as never, 'con_1')).toThrow(/not a sync item kind/);
    store.close();
  });
});

describe('sync items', () => {
  const state = (over: Partial<SyncItemState> = {}): SyncItemState => ({
    sid: 'AAAAAAAAAAAAAAAAAAAAAA',
    kind: 'thread',
    localId: 'thr_1',
    version: 3,
    epoch: 1,
    hash: 'h3',
    fieldVersions: { title: [1_765_000_000_000, 'dev-a'] },
    deleted: false,
    ...over,
  });

  it('records what was applied and reads it back by item and by sid', () => {
    const store = fresh();
    expect(store.syncItems.recordApplied(state())).toBe(true);
    expect(store.syncItems.get('thread', 'thr_1')).toEqual(state());
    expect(store.syncItems.bySid('AAAAAAAAAAAAAAAAAAAAAA')).toEqual(state());
    expect(store.syncItems.get('thread', 'thr_2')).toBeUndefined();
    store.close();
  });

  it('never goes backwards: an older version is a rollback and changes nothing', () => {
    const store = fresh();
    store.syncItems.recordApplied(state());
    expect(store.syncItems.recordApplied(state({ version: 2, hash: 'h2' }))).toBe(false);
    expect(store.syncItems.get('thread', 'thr_1')!.hash).toBe('h3');
    expect(store.syncItems.recordApplied(state())).toBe(true); // the same version again is fine
    expect(store.syncItems.recordApplied(state({ version: 4, epoch: 2, hash: 'h4', fieldVersions: {} }))).toBe(true);
    expect(store.syncItems.get('thread', 'thr_1')).toMatchObject({ version: 4, epoch: 2, hash: 'h4', fieldVersions: {} });
    store.close();
  });

  it('keeps a deleted item at its tombstone version, so an older live version is still refused', () => {
    const store = fresh();
    store.syncItems.recordApplied(state());
    expect(store.syncItems.recordApplied(state({ version: 4, hash: 'tomb', deleted: true }))).toBe(true);
    expect(store.syncItems.get('thread', 'thr_1')).toMatchObject({ version: 4, deleted: true });
    expect(store.syncItems.recordApplied(state({ version: 3 }))).toBe(false); // the server replays the old live one
    expect(store.syncItems.get('thread', 'thr_1')).toMatchObject({ version: 4, deleted: true });
    expect(store.syncItems.recordApplied(state({ version: 5, hash: 'h5' }))).toBe(true); // a real later write revives it
    expect(store.syncItems.get('thread', 'thr_1')).toMatchObject({ version: 5, deleted: false });
    store.close();
  });

  it('refuses a sid that belongs to another item, and bad versions', () => {
    const store = fresh();
    store.syncItems.recordApplied(state());
    expect(() => store.syncItems.recordApplied(state({ localId: 'thr_2' }))).toThrow(/UNIQUE/);
    expect(() => store.syncItems.recordApplied(state({ version: 0 }))).toThrow(/version/);
    expect(() => store.syncItems.recordApplied(state({ epoch: 0 }))).toThrow(/epoch/);
    store.close();
  });

  it('reads a damaged field-version map as empty', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db);
    const items = makeSyncItemRepo(db);
    items.recordApplied(state());
    db.prepare("UPDATE sync_item SET field_versions_json = '{not json'").run();
    expect(items.get('thread', 'thr_1')!.fieldVersions).toEqual({});
    db.prepare(`UPDATE sync_item SET field_versions_json = '{"title":[1,"a"],"status":"x","bad":[1]}'`).run();
    expect(items.get('thread', 'thr_1')!.fieldVersions).toEqual({ title: [1, 'a'] });
    db.close();
  });
});

describe('sync meta', () => {
  it('gets, sets and deletes named values', () => {
    const store = fresh();
    expect(store.syncMeta.get('cursor')).toBeUndefined();
    store.syncMeta.set('cursor', '48213');
    store.syncMeta.set('cursor', '48250');
    expect(store.syncMeta.get('cursor')).toBe('48250');
    expect(store.syncMeta.delete('cursor')).toBe(true);
    expect(store.syncMeta.delete('cursor')).toBe(false);
    store.close();
  });
});
