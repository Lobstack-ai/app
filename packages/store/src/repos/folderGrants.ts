import type { Database } from 'better-sqlite3';
import { isInsideFolder, newId, nowIso, type FolderGrant, type Id } from '@harness/core';
import type { FolderGrantRepo } from '../types.js';

/**
 * The folders on the person's computer each agent may read without asking
 * (migration 53, core/src/localFiles.ts). One row is one "Allow this folder
 * for <agent>"; removing it is the agent asking again from its next read.
 */
export function makeFolderGrantRepo(db: Database): FolderGrantRepo {
  const insert = db.prepare(
    'INSERT INTO folder_grant (id, bot_id, path, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (bot_id, path) DO NOTHING',
  );
  const byBot = db.prepare('SELECT * FROM folder_grant WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC');
  const all = db.prepare('SELECT * FROM folder_grant ORDER BY created_at DESC, rowid DESC');
  const one = db.prepare('SELECT * FROM folder_grant WHERE id = ?');
  const remove = db.prepare('DELETE FROM folder_grant WHERE id = ?');
  const find = db.prepare('SELECT * FROM folder_grant WHERE bot_id = ? AND path = ?');
  const bump = db.prepare('UPDATE folder_grant SET uses = uses + 1 WHERE id = ? RETURNING *');
  const putBack = db.prepare(
    'INSERT INTO folder_grant (id, bot_id, path, created_at, uses) VALUES (?, ?, ?, ?, ?) ON CONFLICT (bot_id, path) DO NOTHING',
  );

  interface Row {
    id: string;
    bot_id: string;
    path: string;
    created_at: string;
    uses?: number | null;
  }
  const toGrant = (r: Row): FolderGrant => ({ id: r.id, botId: r.bot_id, path: r.path, createdAt: r.created_at, uses: Number(r.uses ?? 0) });

  return {
    list(botId) {
      return ((botId ? byBot.all(botId) : all.all()) as Row[]).map(toGrant);
    },
    allow(botId: Id, path: string) {
      insert.run(newId('fgr'), botId, path, nowIso());
      return toGrant(find.get(botId, path) as Row);
    },
    revoke(id) {
      const row = one.get(id) as Row | undefined;
      if (!row) return undefined;
      remove.run(id);
      return toGrant(row);
    },
    covers(botId, path) {
      return (byBot.all(botId) as Row[]).some((r) => isInsideFolder(path, r.path));
    },
    use(botId, path) {
      // The closest folder: the longest path that covers it is the yes that let it through.
      const covering = (byBot.all(botId) as Row[]).filter((r) => isInsideFolder(path, r.path)).sort((a, b) => b.path.length - a.path.length)[0];
      if (!covering) return undefined;
      return toGrant(bump.get(covering.id) as Row);
    },
    restore(grant) {
      putBack.run(grant.id, grant.botId, grant.path, grant.createdAt, grant.uses ?? 0);
      return toGrant(find.get(grant.botId, grant.path) as Row);
    },
  };
}
