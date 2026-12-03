import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyPragmas, currentVersion, migrate, MIGRATIONS } from './schema.js';
import { makeSyncItemRepo } from './repos/sync.js';
import { openStore } from './store.js';

/*
 * Account sync's local bookkeeping (migration 58, repos/sync.ts; phase 1
 * spec §5.1): the outbox, what each item was last seen as, and named values.
 */

const T0 = '2026-12-03T10:00:00.000Z';
const T1 = '2026-12-03T10:00:01.000Z';
const T2 = '2026-12-03T10:00:02.000Z';

function columns(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

describe('migration 58', () => {
  it('adds the three tables to a database at 57 and leaves its rows alone', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 57));
    expect(currentVersion(db)).toBe(57);
    const now = new Date().toISOString();
    db.prepare('INSERT INTO workspace (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run('ws_1', 'Before', now, now);

    expect(migrate(db)).toEqual([58]);
    expect(columns(db, 'sync_outbox')).toEqual(['kind', 'local_id', 'dirty_at', 'rev', 'attempts', 'last_error']);
    expect(columns(db, 'sync_item')).toEqual(['kind', 'local_id', 'sid', 'version', 'epoch', 'hash', 'field_versions_json']);
    expect(columns(db, 'sync_meta')).toEqual(['key', 'value']);
    expect(db.prepare('SELECT name FROM workspace').get()).toEqual({ name: 'Before' });

    // Forward only, and applied once.
    expect(migrate(db)).toEqual([]);
    db.close();
  });

  it('enforces one outbox row and one sync_item per item, and a unique sid', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db);
    db.prepare("INSERT INTO sync_outbox (kind, local_id, dirty_at) VALUES ('thread', 'thr_1', ?)").run(T0);
    expect(() => db.prepare("INSERT INTO sync_outbox (kind, local_id, dirty_at) VALUES ('thread', 'thr_1', ?)").run(T1)).toThrow(/UNIQUE/);
    db.prepare("INSERT INTO sync_item (kind, local_id, sid, version, epoch, hash) VALUES ('thread', 'thr_1', 'sidA', 1, 1, 'h')").run();
    expect(() => db.prepare("INSERT INTO sync_item (kind, local_id, sid, version, epoch, hash) VALUES ('thread', 'thr_1', 'sidB', 1, 1, 'h')").run()).toThrow(/UNIQUE/);
    expect(() => db.prepare("INSERT INTO sync_item (kind, local_id, sid, version, epoch, hash) VALUES ('thread', 'thr_2', 'sidA', 1, 1, 'h')").run()).toThrow(/UNIQUE/);
    db.close();
  });
});

describe('sync outbox', () => {
  it('marks idempotently: one row, its place kept, rev moving on', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    store.syncOutbox.markDirty('thread', 'thr_1', T0);
    store.syncOutbox.markDirty('message', 'msg_1', T1);
    store.syncOutbox.markDirty('thread', 'thr_1', T2);
    expect(store.syncOutbox.count()).toBe(2);
    expect(store.syncOutbox.get('thread', 'thr_1')).toEqual({
      kind: 'thread', localId: 'thr_1', dirtyAt: T0, rev: 2, attempts: 0, lastError: null,
    });
    expect(store.syncOutbox.drain(10).map((e) => e.localId)).toEqual(['thr_1', 'msg_1']);
    store.close();
  });

  it('drains oldest first, in batches, without claiming anything', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    for (let i = 0; i < 5; i++) store.syncOutbox.markDirty('message', `msg_${i}`, `2026-12-03T10:00:0${5 - i}.000Z`);
    expect(store.syncOutbox.drain(2).map((e) => e.localId)).toEqual(['msg_4', 'msg_3']);
    expect(store.syncOutbox.drain(2).map((e) => e.localId)).toEqual(['msg_4', 'msg_3']);
    expect(store.syncOutbox.drain(0)).toEqual([]);
    store.close();
  });

  it('clears an entry only for the rev that was pushed', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    store.syncOutbox.markDirty('agent', 'bot_1', T0);
    const [read] = store.syncOutbox.drain(1);
    store.syncOutbox.markDirty('agent', 'bot_1', T1); // changed again while the push was in flight
    expect(store.syncOutbox.done('agent', 'bot_1', read!.rev)).toBe(false);
    const [again] = store.syncOutbox.drain(1);
    expect(again!.rev).toBe(2);
    expect(store.syncOutbox.done('agent', 'bot_1', again!.rev)).toBe(true);
    expect(store.syncOutbox.count()).toBe(0);
    store.close();
  });

  it('counts failures, keeps a short reason, and can skip items that keep failing', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    store.syncOutbox.markDirty('run', 'run_1', T0);
    store.syncOutbox.markDirty('run', 'run_2', T1);
    store.syncOutbox.failed('run', 'run_1', 'x'.repeat(5_000));
    store.syncOutbox.failed('run', 'run_1', 'quota_exceeded');
    expect(store.syncOutbox.get('run', 'run_1')).toMatchObject({ attempts: 2, lastError: 'quota_exceeded' });
    expect(store.syncOutbox.drain(10, { maxAttempts: 2 }).map((e) => e.localId)).toEqual(['run_2']);
    store.syncOutbox.failed('run', 'run_2', 'y'.repeat(5_000));
    expect(store.syncOutbox.get('run', 'run_2')!.lastError).toHaveLength(1_000);
    store.close();
  });

  it('refuses a kind that is not an item kind', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    expect(() => store.syncOutbox.markDirty('connector' as never, 'con_1')).toThrow(/not a sync item kind/);
    store.close();
  });
});

describe('sync items', () => {
  const state = (over = {}) => ({
    sid: 'AAAAAAAAAAAAAAAAAAAAAA',
    kind: 'thread' as const,
    localId: 'thr_1',
    version: 3,
    epoch: 1,
    hash: 'h3',
    fieldVersions: { title: [1_765_000_000_000, 'dev-a'] as [number, string] },
    ...over,
  });

  it('records what was applied and reads it back by item and by sid', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    expect(store.syncItems.recordApplied(state())).toBe(true);
    expect(store.syncItems.get('thread', 'thr_1')).toEqual(state());
    expect(store.syncItems.bySid('AAAAAAAAAAAAAAAAAAAAAA')).toEqual(state());
    expect(store.syncItems.get('thread', 'thr_2')).toBeUndefined();
    store.close();
  });

  it('never goes backwards: an older version is a rollback and changes nothing', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    store.syncItems.recordApplied(state());
    expect(store.syncItems.recordApplied(state({ version: 2, hash: 'h2' }))).toBe(false);
    expect(store.syncItems.get('thread', 'thr_1')!.hash).toBe('h3');
    expect(store.syncItems.recordApplied(state())).toBe(true); // the same version again is fine
    expect(store.syncItems.recordApplied(state({ version: 4, epoch: 2, hash: 'h4', fieldVersions: {} }))).toBe(true);
    expect(store.syncItems.get('thread', 'thr_1')).toMatchObject({ version: 4, epoch: 2, hash: 'h4', fieldVersions: {} });
    store.close();
  });

  it('refuses a sid that belongs to another item, and bad versions', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    store.syncItems.recordApplied(state());
    expect(() => store.syncItems.recordApplied(state({ localId: 'thr_2' }))).toThrow(/UNIQUE/);
    expect(() => store.syncItems.recordApplied(state({ version: 0 }))).toThrow(/version/);
    expect(() => store.syncItems.recordApplied(state({ epoch: 0 }))).toThrow(/epoch/);
    expect(store.syncItems.remove('thread', 'thr_1')).toBe(true);
    expect(store.syncItems.remove('thread', 'thr_1')).toBe(false);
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
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    expect(store.syncMeta.get('cursor')).toBeUndefined();
    store.syncMeta.set('cursor', '48213');
    store.syncMeta.set('cursor', '48250');
    expect(store.syncMeta.get('cursor')).toBe('48250');
    expect(store.syncMeta.delete('cursor')).toBe(true);
    expect(store.syncMeta.delete('cursor')).toBe(false);
    store.close();
  });
});
