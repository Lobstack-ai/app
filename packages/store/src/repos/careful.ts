import type { Database } from 'better-sqlite3';
import { nowIso, type Id } from '@harness/core';
import type { CarefulRepo } from '../types.js';

/** What has words in it from Gmail, Google Calendar, Google Drive or QuickBooks (migration 69, server careful.ts). */
export function makeCarefulRepo(db: Database): CarefulRepo {
  const apps = db.prepare('SELECT app FROM careful_mark WHERE of_id = ? ORDER BY app');
  const mark = db.prepare('INSERT OR IGNORE INTO careful_mark (of_id, app, at) VALUES (?, ?, ?)');
  const erase = ['DELETE FROM memory_event WHERE item_id = ?', 'DELETE FROM memory_item WHERE id = ?', 'DELETE FROM careful_mark WHERE of_id = ?'].map((sql) => db.prepare(sql));
  return {
    apps: (id: Id) => (apps.all(id) as { app: string }[]).map((r) => r.app),
    mark: (id: Id, app: string) => void mark.run(id, app, nowIso()),
    eraseNote: (id: Id) => db.transaction(() => erase.forEach((s) => s.run(id)))(),
  };
}
