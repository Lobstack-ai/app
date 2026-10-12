import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Id, type Thread } from '@harness/core';
import { fromThread, toThread, type ThreadRow } from '../rows.js';
import type { ThreadRepo } from '../types.js';

export function makeThreadRepo(db: Database): ThreadRepo {
  const selectByChannel = db.prepare(
    'SELECT * FROM thread WHERE channel_id = ? ORDER BY last_active_at DESC',
  );
  const selectOne = db.prepare('SELECT * FROM thread WHERE id = ?');
  const selectLive = db.prepare(
    `SELECT * FROM thread
      WHERE runtime_session_id IS NOT NULL AND status = 'open'
      ORDER BY last_active_at DESC`,
  );
  const insert = db.prepare(
    `INSERT INTO thread (id, channel_id, title, runtime_session_id, bot_id, status,
                         created_at, last_active_at, skill_hint_dismissed_at)
     VALUES (@id, @channel_id, @title, @runtime_session_id, @bot_id, @status,
             @created_at, @last_active_at, @skill_hint_dismissed_at)`,
  );
  const setSession = db.prepare(
    'UPDATE thread SET runtime_session_id = ?, last_active_at = ? WHERE id = ? RETURNING *',
  );
  const setTitleStmt = db.prepare('UPDATE thread SET title = ? WHERE id = ? RETURNING *');
  const touchStmt = db.prepare('UPDATE thread SET last_active_at = ? WHERE id = ? RETURNING *');
  const archiveStmt = db.prepare("UPDATE thread SET status = 'archived' WHERE id = ?");
  const removeStmt = db.prepare('DELETE FROM thread WHERE id = ?');
  const dismissStmt = db.prepare(
    'UPDATE thread SET skill_hint_dismissed_at = ? WHERE id = ? RETURNING *',
  );

  function get(id: Id): Thread | undefined {
    const row = selectOne.get(id) as ThreadRow | undefined;
    return row ? toThread(row) : undefined;
  }

  function require(id: Id): Thread {
    const thread = get(id);
    if (!thread) throw new Error(`thread not found: ${id}`);
    return thread;
  }

  function updated(row: ThreadRow | undefined, id: Id): Thread {
    if (!row) throw new Error(`thread not found: ${id}`);
    return toThread(row);
  }

  return {
    listByChannel(channelId) {
      return (selectByChannel.all(channelId) as ThreadRow[]).map(toThread);
    },
    get,
    require,
    create(input) {
      const now = nowIso();
      const thread: Thread = {
        id: newId('th'),
        channelId: input.channelId,
        title: input.title ?? '',
        runtimeSessionId: null,
        botId: input.botId,
        status: 'open',
        createdAt: now,
        lastActiveAt: now,
        skillHintDismissedAt: null,
      };
      insert.run(fromThread(thread));
      return thread;
    },
    setRuntimeSession(id, runtimeSessionId) {
      return updated(
        setSession.get(runtimeSessionId, nowIso(), id) as ThreadRow | undefined,
        id,
      );
    },
    setTitle(id, title) {
      return updated(setTitleStmt.get(title, id) as ThreadRow | undefined, id);
    },
    touch(id) {
      return updated(touchStmt.get(nowIso(), id) as ThreadRow | undefined, id);
    },
    archive(id) {
      archiveStmt.run(id);
    },
    remove(id) {
      removeStmt.run(id);
    },
    dismissSkillHint(id) {
      return updated(dismissStmt.get(nowIso(), id) as ThreadRow | undefined, id);
    },
    withRuntimeSessions() {
      return (selectLive.all() as ThreadRow[]).map(toThread);
    },
  };
}
