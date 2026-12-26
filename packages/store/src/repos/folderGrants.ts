import type { Database } from 'better-sqlite3';
import { accessAt, isInsideFolder, newId, nowIso, type AccessLevel, type FolderGrant, type Id } from '@harness/core';
import type { FolderGrantRepo } from '../types.js';

/**
 * The folders on the person's computer each agent may read without asking
 * (migration 53, core/src/localFiles.ts). One row is one "Allow this folder
 * for <agent>"; removing it is the agent asking again from its next read.
 */
export function makeFolderGrantRepo(db: Database): FolderGrantRepo {
  /* "Allow this folder" on a card never takes a save back down to a read. */
  const insert = db.prepare(
    "INSERT INTO folder_grant (id, bot_id, path, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (bot_id, path) DO UPDATE SET level = 'read' WHERE level = 'none'",
  );
  const put = db.prepare(
    'INSERT INTO folder_grant (id, bot_id, path, created_at, level) VALUES (?, ?, ?, ?, ?) ON CONFLICT (bot_id, path) DO UPDATE SET level = excluded.level',
  );
  const byBot = db.prepare('SELECT * FROM folder_grant WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC');
  const all = db.prepare('SELECT * FROM folder_grant ORDER BY created_at DESC, rowid DESC');
  const one = db.prepare('SELECT * FROM folder_grant WHERE id = ?');
  const remove = db.prepare('DELETE FROM folder_grant WHERE id = ?');
  const find = db.prepare('SELECT * FROM folder_grant WHERE bot_id = ? AND path = ?');
  const bump = db.prepare('UPDATE folder_grant SET uses = uses + 1 WHERE id = ? RETURNING *');
  const putBack = db.prepare(
    'INSERT INTO folder_grant (id, bot_id, path, created_at, uses, level) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (bot_id, path) DO NOTHING',
  );

  interface Row {
    id: string;
    bot_id: string;
    path: string;
    created_at: string;
    uses?: number | null;
    level?: AccessLevel | null;
  }
  const toGrant = (r: Row): FolderGrant => ({ id: r.id, botId: r.bot_id, path: r.path, createdAt: r.created_at, uses: Number(r.uses ?? 0), ...(r.level && r.level !== 'read' ? { level: r.level } : {}) });
  const mine = (botId: Id): FolderGrant[] => (byBot.all(botId) as Row[]).map(toGrant);

  return {
    list(botId, blocks = false) {
      return ((botId ? byBot.all(botId) : all.all()) as Row[]).map(toGrant).filter((g) => blocks || g.level !== 'none');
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
    set(botId, path, level) {
      db.transaction(() => {
        /* A folder's answer is for everything in it, so what was said about things inside goes. */
        for (const g of mine(botId)) if (isInsideFolder(g.path, path)) remove.run(g.id);
        if (accessAt(mine(botId), path).level !== level) put.run(newId('fgr'), botId, path, nowIso(), level);
      })();
      return mine(botId);
    },
    moved(from, to) {
      const bots = new Set<Id>();
      db.transaction(() => {
        for (const g of (all.all() as Row[]).map(toGrant)) {
          if (!isInsideFolder(g.path, from)) continue;
          remove.run(g.id);
          put.run(g.id, g.botId, to + g.path.slice(from.length), g.createdAt, g.level ?? 'read');
          bots.add(g.botId);
        }
      })();
      return [...bots];
    },
    forget(path) {
      const bots = new Set<Id>();
      for (const g of (all.all() as Row[]).map(toGrant)) {
        if (!isInsideFolder(g.path, path)) continue;
        remove.run(g.id);
        bots.add(g.botId);
      }
      return [...bots];
    },
    level(botId, path) {
      return accessAt(mine(botId), path).level;
    },
    covers(botId, path) {
      return accessAt(mine(botId), path).level !== 'none';
    },
    use(botId, path) {
      // The closest folder: the longest path that covers it is the yes that let it through.
      const covering = accessAt(mine(botId), path);
      if (!covering.from || covering.level === 'none') return undefined;
      return toGrant(bump.get(covering.from.id) as Row);
    },
    restore(grant) {
      putBack.run(grant.id, grant.botId, grant.path, grant.createdAt, grant.uses ?? 0, grant.level ?? 'read');
      return toGrant(find.get(grant.botId, grant.path) as Row);
    },
  };
}
