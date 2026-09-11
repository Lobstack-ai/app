import type { Database } from 'better-sqlite3';
import { nowIso } from '@harness/core';
import type { SettingRepo } from '../types.js';

/**
 * Workspace settings: keys and strings, nothing more.
 *
 * Deliberately not a home for secrets -- those go to the vault, encrypted under
 * a key the daemon never writes to disk. What lives here is the handful of
 * choices a *user* makes that the operator's command line cannot know: which
 * engine this workspace runs on, and which gateway it points at.
 */
export function makeSettingRepo(db: Database): SettingRepo {
  const selectOne = db.prepare('SELECT value FROM setting WHERE key = ?');
  const upsert = db.prepare(
    `INSERT INTO setting (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  const remove = db.prepare('DELETE FROM setting WHERE key = ?');

  return {
    get(key) {
      const row = selectOne.get(key) as { value: string } | undefined;
      return row ? row.value : null;
    },
    set(key, value) {
      // An empty value is a request to go back to the default, not a setting of
      // "". Storing the empty string would pin the workspace to nothing.
      if (value === null || value.trim() === '') {
        remove.run(key);
        return;
      }
      upsert.run(key, value.trim(), nowIso());
    },
  };
}
