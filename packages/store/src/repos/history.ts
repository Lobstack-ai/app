import type { Database } from 'better-sqlite3';
import {
  CLEARED_BODY,
  HIT_CLOSE,
  HIT_OPEN,
  ftsQuery,
  nowIso,
  type AuthorKind,
  type HistoryHit,
  type Id,
  type Message,
} from '@harness/core';
import { toMessage, type MessageRow } from '../rows.js';
import type { HistoryRepo } from '../types.js';

/**
 * Past conversations: search, per-bot engine sessions, decisions, retention.
 * See core/src/history.ts and migration 30.
 */
export function makeHistoryRepo(db: Database): HistoryRepo {
  const sessionGet = db.prepare('SELECT runtime_session_id AS s FROM thread_session WHERE thread_id = ? AND bot_id = ?');
  /* A different session id is a different session: what the old one read is not in it (taint). */
  const sessionPut = db.prepare(
    `INSERT INTO thread_session (thread_id, bot_id, runtime_session_id, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (thread_id, bot_id) DO UPDATE SET
       taint = CASE WHEN thread_session.runtime_session_id = excluded.runtime_session_id THEN thread_session.taint ELSE NULL END,
       runtime_session_id = excluded.runtime_session_id, updated_at = excluded.updated_at`,
  );
  const taintGet = db.prepare('SELECT taint AS t FROM thread_session WHERE thread_id = ? AND bot_id = ? AND runtime_session_id = ?');
  const taintPut = db.prepare(
    `INSERT INTO thread_session (thread_id, bot_id, runtime_session_id, updated_at, taint) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (thread_id, bot_id) DO UPDATE SET taint = excluded.taint
       WHERE thread_session.runtime_session_id = excluded.runtime_session_id`,
  );
  const sessionDel = db.prepare('DELETE FROM thread_session WHERE thread_id = ? AND bot_id = ?');
  const decide = db.prepare('UPDATE message SET decided_at = ? WHERE id = ? RETURNING *');

  function filters(o: { botId?: Id; channelId?: Id; since?: string; until?: string }, at: string): { sql: string; args: unknown[] } {
    const sql: string[] = [];
    const args: unknown[] = [];
    if (o.channelId) { sql.push('t.channel_id = ?'); args.push(o.channelId); }
    if (o.since) { sql.push(`${at} >= ?`); args.push(o.since); }
    if (o.until) { sql.push(`${at} <= ?`); args.push(o.until); }
    return { sql: sql.length ? ` AND ${sql.join(' AND ')}` : '', args };
  }

  return {
    search(text, opts = {}) {
      const q = ftsQuery(text);
      if (!q) return [];
      const limit = Math.max(1, Math.min(100, opts.limit ?? 20));
      const hits: HistoryHit[] = [];
      try {
        const f = filters(opts, 'm.created_at');
        const bot = opts.botId ? ' AND (t.bot_id = ? OR m.author_id = ?)' : '';
        const rows = db
          .prepare(
            `SELECT m.id AS mid, m.thread_id, m.author_kind, m.author_id, m.created_at, m.decided_at,
                    t.title, t.channel_id, t.bot_id,
                    snippet(message_fts, 0, '${HIT_OPEN}', '${HIT_CLOSE}', '…', 14) AS snip,
                    bm25(message_fts) AS rank
               FROM message_fts
               JOIN message m ON m.rowid = message_fts.rowid
               JOIN thread t ON t.id = m.thread_id
              WHERE message_fts MATCH ? AND t.status <> 'archived' AND t.cleared_at IS NULL${bot}${f.sql}
              ORDER BY (m.decided_at IS NOT NULL) DESC, rank
              LIMIT ?`,
          )
          .all(q, ...(opts.botId ? [opts.botId, opts.botId] : []), ...f.args, limit) as Array<{
          mid: string; thread_id: string; author_kind: string; author_id: string; created_at: string; decided_at: string | null;
          title: string; channel_id: string; bot_id: string; snip: string; rank: number;
        }>;
        for (const r of rows) {
          hits.push({
            threadId: r.thread_id,
            threadTitle: r.title,
            channelId: r.channel_id,
            botId: r.bot_id,
            messageId: r.mid,
            authorKind: r.author_kind as AuthorKind,
            authorId: r.author_id,
            snippet: r.snip,
            at: r.created_at,
            decided: r.decided_at !== null,
            rank: r.rank,
          });
        }

        const ft = filters(opts, 't.last_active_at');
        const tbot = opts.botId ? ' AND t.bot_id = ?' : '';
        const titled = db
          .prepare(
            `SELECT t.id, t.title, t.channel_id, t.bot_id, t.last_active_at,
                    snippet(thread_fts, 0, '${HIT_OPEN}', '${HIT_CLOSE}', '…', 14) AS snip, bm25(thread_fts) AS rank
               FROM thread_fts JOIN thread t ON t.rowid = thread_fts.rowid
              WHERE thread_fts MATCH ? AND t.status <> 'archived' AND t.cleared_at IS NULL${tbot}${ft.sql}
              ORDER BY rank LIMIT ?`,
          )
          .all(q, ...(opts.botId ? [opts.botId] : []), ...ft.args, limit) as Array<{
          id: string; title: string; channel_id: string; bot_id: string; last_active_at: string; snip: string; rank: number;
        }>;
        const seen = new Set(hits.map((h) => h.threadId));
        for (const r of titled) {
          if (seen.has(r.id)) continue;
          hits.push({
            threadId: r.id, threadTitle: r.title, channelId: r.channel_id, botId: r.bot_id, messageId: null,
            authorKind: null, authorId: null, snippet: r.snip, at: r.last_active_at, decided: false, rank: r.rank,
          });
        }
      } catch {
        return [];
      }
      // Decisions first, then relevance; titles interleave by their own rank.
      return hits.sort((a, b) => Number(b.decided) - Number(a.decided) || a.rank - b.rank).slice(0, limit);
    },

    sessionFor(threadId, botId) {
      return ((sessionGet.get(threadId, botId) as { s: string } | undefined)?.s) ?? null;
    },

    setSession(threadId, botId, sessionId) {
      if (sessionId) sessionPut.run(threadId, botId, sessionId, nowIso());
      else sessionDel.run(threadId, botId);
    },

    taintFor(threadId, botId, sessionId) {
      return ((taintGet.get(threadId, botId, sessionId) as { t: string | null } | undefined)?.t) ?? null;
    },

    setTaint(threadId, botId, sessionId, taint) {
      taintPut.run(threadId, botId, sessionId, nowIso(), taint);
    },

    clearSessions() {
      return db.prepare('DELETE FROM thread_session').run().changes;
    },

    markDecision(messageId, decided) {
      const row = decide.get(decided ? nowIso() : null, messageId) as MessageRow | undefined;
      if (!row) throw new Error(`message not found: ${messageId}`);
      return toMessage(row) as Message;
    },

    clearOlderThan(days, now = new Date()) {
      const cutoff = new Date(now.getTime() - days * 86_400_000).toISOString();
      return db.transaction(() => {
        const ids = (db
          .prepare(
            `SELECT t.id FROM thread t
              WHERE t.cleared_at IS NULL AND t.last_active_at < ?
                AND NOT EXISTS (SELECT 1 FROM run r WHERE r.thread_id = t.id AND r.status IN ('queued','running','awaiting_approval'))`,
          )
          .all(cutoff) as Array<{ id: string }>).map((r) => r.id);
        const at = nowIso();
        for (const id of ids) {
          db.prepare("UPDATE message SET body_md = ? WHERE thread_id = ? AND body_md <> ''").run(CLEARED_BODY, id);
          db.prepare("UPDATE run SET prompt = '' WHERE thread_id = ?").run(id);
          db.prepare("UPDATE step SET summary = '' WHERE run_id IN (SELECT id FROM run WHERE thread_id = ?)").run(id);
          db.prepare("UPDATE tool_call SET args_json = '{}', result_json = NULL WHERE run_id IN (SELECT id FROM run WHERE thread_id = ?)").run(id);
          db.prepare("UPDATE approval SET detail = '', intention = '' WHERE thread_id = ?").run(id);
          db.prepare('DELETE FROM thread_session WHERE thread_id = ?').run(id);
          db.prepare('UPDATE thread SET cleared_at = ?, runtime_session_id = NULL WHERE id = ?').run(at, id);
        }
        return ids;
      })();
    },
  };
}
