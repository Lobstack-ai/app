import type { Database } from 'better-sqlite3';
import type { DataHolds, Id } from '@harness/core';
import type { EraseRepo, Erased, EraseTarget } from '../types.js';

/**
 * Deleting an agent or a team, with everything it holds (Brandon, 2026-12-28:
 * "it needs to actually delete the data too"). Archiving hides a row; this is
 * the other thing.
 *
 * An agent: its own conversations, its work and receipts everywhere, what it
 * said in teams, what it remembers, its schedules, wallet row, grants and
 * scores. A team: its conversations and everything in them; the agents stay.
 * A workspace: the conversations started in it; its agents and its folder stay.
 *
 * WHAT STAYS, and the screen says so: payments that were made and what models
 * cost. Those are the person's books. They hold amounts and addresses, never
 * words from a conversation.
 *
 * A TEAM'S CONVERSATION IS NOT ITS FIRST AGENT'S. `thread.bot_id` cascades, so
 * a conversation in a team that this agent happened to start would go with it.
 * It is handed to another member first.
 *
 * The rows go in one transaction. Files on disk are the caller's, from what is
 * returned: a blob is named only when no row anywhere still points at it.
 */
const PACK_MAX = 400_000_000;

export function makeEraseRepo(db: Database, workspaceId: string): EraseRepo {
  const ids = (sql: string, ...args: unknown[]): string[] => (db.prepare(sql).all(...args) as Array<{ id: string }>).map((r) => r.id);
  const one = (sql: string, ...args: unknown[]): number => (db.prepare(sql).get(...args) as { n: number }).n;
  const JSON_IN = '(SELECT value FROM json_each(?))';

  /** The conversations that go, and the ones in a team that need another agent to belong to. */
  function reach(t: EraseTarget): { channels: string[]; threads: string[]; handed: Array<{ thread: string; to: string }>; elsewhere: string[] } {
    if ('channelId' in t) return { channels: [t.channelId], threads: ids('SELECT id FROM thread WHERE channel_id = ?', t.channelId), handed: [], elsewhere: [] };
    if ('spaceId' in t) return { channels: [], threads: ids('SELECT thread_id AS id FROM space_thread WHERE space_id = ?', t.spaceId), handed: [], elsewhere: [] };
    const own = ids("SELECT c.id FROM channel c WHERE c.kind <> 'channel' AND json_array_length(c.member_bot_ids) = 1 AND EXISTS (SELECT 1 FROM json_each(c.member_bot_ids) WHERE value = ?)", t.botId);
    const threads = new Set(ids(`SELECT id FROM thread WHERE channel_id IN ${JSON_IN}`, JSON.stringify(own)));
    const handed: Array<{ thread: string; to: string }> = [];
    const inTeams = db.prepare("SELECT t.id, c.lead_bot_id AS lead, c.member_bot_ids AS members FROM thread t JOIN channel c ON c.id = t.channel_id WHERE t.bot_id = ? AND c.kind = 'channel'").all(t.botId) as Array<{ id: string; lead: string | null; members: string }>;
    for (const r of inTeams) {
      const others = (JSON.parse(r.members) as string[]).filter((b) => b !== t.botId && one('SELECT COUNT(*) AS n FROM bot WHERE id = ?', b) > 0);
      const to = r.lead && others.includes(r.lead) ? r.lead : others[0];
      if (to) handed.push({ thread: r.id, to });
      else threads.add(r.id);
    }
    for (const id of ids("SELECT t.id FROM thread t JOIN channel c ON c.id = t.channel_id WHERE t.bot_id = ? AND c.kind <> 'channel'", t.botId)) threads.add(id);
    const elsewhere = ids("SELECT DISTINCT thread_id AS id FROM message WHERE author_kind = 'bot' AND author_id = ? UNION SELECT DISTINCT thread_id FROM run WHERE bot_id = ?", t.botId, t.botId).filter((id) => !threads.has(id));
    return { channels: own, threads: [...threads], handed, elsewhere };
  }
  const RUNS = `SELECT id FROM run WHERE thread_id IN ${JSON_IN} OR bot_id = ?`;
  const MESSAGES = `SELECT id FROM message WHERE thread_id IN ${JSON_IN} OR (author_kind = 'bot' AND author_id = ?)`;

  return {
    holds(t): Omit<DataHolds, 'money'> {
      const r = reach(t);
      const bot = 'botId' in t ? t.botId : '';
      const at = JSON.stringify(r.threads);
      return {
        conversations: one(`SELECT COUNT(*) AS n FROM thread t WHERE id IN ${JSON_IN} AND EXISTS (SELECT 1 FROM message m WHERE m.thread_id = t.id)`, at),
        messages: one(`SELECT COUNT(*) AS n FROM (${MESSAGES})`, at, bot),
        receipts: one(`SELECT COUNT(*) AS n FROM (${RUNS})`, at, bot),
        files: one(`SELECT COUNT(*) AS n FROM artifact WHERE run_id IN (${RUNS})`, at, bot) + one(`SELECT COUNT(*) AS n FROM attachment WHERE message_id IN (${MESSAGES})`, at, bot),
        notes: one(`SELECT COUNT(*) AS n FROM memory_item WHERE (scope = 'bot' AND scope_id = ?) OR (scope = 'thread' AND scope_id IN ${JSON_IN})`, bot, at),
        automations: bot ? one('SELECT (SELECT COUNT(*) FROM routine WHERE bot_id = ?) + (SELECT COUNT(*) FROM trigger WHERE bot_id = ?) AS n', bot, bot) : 0,
        teams: bot ? (db.prepare("SELECT name FROM channel WHERE kind = 'channel' AND archived = 0 AND EXISTS (SELECT 1 FROM json_each(member_bot_ids) WHERE value = ?) ORDER BY name").all(bot) as Array<{ name: string }>).map((x) => x.name) : [],
        running: one(`SELECT COUNT(*) AS n FROM run WHERE status IN ('queued','running','awaiting_approval') AND id IN (${RUNS})`, at, bot),
      };
    },

    everything: () => ({
      agents: one('SELECT COUNT(*) AS n FROM bot WHERE archived = 0'),
      conversations: one('SELECT COUNT(*) AS n FROM thread t WHERE EXISTS (SELECT 1 FROM message m WHERE m.thread_id = t.id)'),
      receipts: one('SELECT COUNT(*) AS n FROM run'),
      files: one('SELECT (SELECT COUNT(*) FROM artifact) + (SELECT COUNT(*) FROM attachment) AS n'),
      running: one("SELECT COUNT(*) AS n FROM run WHERE status IN ('queued','running','awaiting_approval')"),
    }),

    leftovers() {
      const named = (sql: string): Array<{ id: Id; name: string }> => db.prepare(sql).all(workspaceId) as Array<{ id: Id; name: string }>;
      return {
        agents: named('SELECT id, name FROM bot WHERE workspace_id = ? AND archived = 1 ORDER BY name'),
        teams: named("SELECT id, name FROM channel WHERE workspace_id = ? AND archived = 1 AND kind = 'channel' ORDER BY name"),
      };
    },

    erase(t): Erased {
      try {
        return db.transaction((): Erased => {
          const r = reach(t);
          const bot = 'botId' in t ? t.botId : '';
          const at = JSON.stringify(r.threads);
          const runs = ids(RUNS, at, bot);
          const messages = ids(MESSAGES, at, bot);
          const [R, M] = [JSON.stringify(runs), JSON.stringify(messages)];
          const shas = new Set(
            ids(
              `SELECT sha256 AS id FROM artifact WHERE run_id IN ${JSON_IN} OR message_id IN ${JSON_IN}
               UNION SELECT sha256 FROM attachment WHERE message_id IN ${JSON_IN}
               UNION SELECT screenshot_sha FROM step WHERE screenshot_sha IS NOT NULL AND run_id IN ${JSON_IN}
               UNION SELECT before_sha FROM computer_action WHERE before_sha IS NOT NULL AND (bot_id = ? OR run_id IN ${JSON_IN})
               UNION SELECT after_sha FROM computer_action WHERE after_sha IS NOT NULL AND (bot_id = ? OR run_id IN ${JSON_IN})`,
              R, M, M, R, bot, R, bot, R,
            ).filter(Boolean),
          );
          /* The person's other computers hear of each thing that is gone (account sync's tombstones). */
          const synced: Array<{ kind: string; id: string }> = [
            ...runs.map((id) => ({ kind: 'run', id })),
            ...messages.map((id) => ({ kind: 'message', id })),
            ...ids(`SELECT id FROM artifact WHERE run_id IN ${JSON_IN}`, R).map((id) => ({ kind: 'artifact', id })),
            ...ids(`SELECT id FROM memory_item WHERE (scope = 'bot' AND scope_id = ?) OR (scope = 'thread' AND scope_id IN ${JSON_IN})`, bot, at).map((id) => ({ kind: 'memory', id })),
            ...ids('SELECT id FROM routine WHERE bot_id = ?', bot).map((id) => ({ kind: 'routine', id })),
            ...ids('SELECT id FROM trigger WHERE bot_id = ?', bot).map((id) => ({ kind: 'trigger', id })),
            ...r.threads.map((id) => ({ kind: 'thread', id })),
            ...r.channels.map((id) => ({ kind: 'channel', id })),
            ...(bot ? [{ kind: 'agent', id: bot }] : []),
          ];

          const sessions = ids(`SELECT runtime_session_id AS id FROM thread_session WHERE (bot_id = ? OR thread_id IN ${JSON_IN}) UNION SELECT runtime_session_id FROM thread WHERE runtime_session_id IS NOT NULL AND id IN ${JSON_IN}`, bot, at, at);

          for (const h of r.handed) db.prepare('UPDATE thread SET bot_id = ? WHERE id = ?').run(h.to, h.thread);
          db.prepare(`DELETE FROM memory_item WHERE (scope = 'bot' AND scope_id = ?) OR (scope = 'thread' AND scope_id IN ${JSON_IN})`).run(bot, at);
          for (const table of ['computer_action', 'feedback_event']) db.prepare(`DELETE FROM ${table} WHERE bot_id = ? OR run_id IN ${JSON_IN}`).run(bot, R);
          db.prepare(`DELETE FROM job_decision WHERE bot_id = ? OR job_id IN (SELECT id FROM job WHERE thread_id IN ${JSON_IN} OR origin_thread_id IN ${JSON_IN})`).run(bot, at, at);
          db.prepare(`DELETE FROM job WHERE owner_bot_id = ? OR thread_id IN ${JSON_IN} OR origin_thread_id IN ${JSON_IN}`).run(bot, at, at);
          db.prepare(`DELETE FROM run WHERE id IN ${JSON_IN}`).run(R);
          db.prepare(`DELETE FROM message WHERE id IN ${JSON_IN}`).run(M);
          db.prepare(`DELETE FROM thread WHERE id IN ${JSON_IN}`).run(at);
          db.prepare(`DELETE FROM channel WHERE id IN ${JSON_IN}`).run(JSON.stringify(r.channels));
          if ('spaceId' in t) {
            db.prepare('DELETE FROM space_thread WHERE space_id = ?').run(t.spaceId);
            db.prepare('DELETE FROM space WHERE id = ?').run(t.spaceId);
          }
          if (bot) {
            for (const table of ['autonomy_grant', 'bot_score_day', 'improvement', 'replay_report', 'trust_record']) db.prepare(`DELETE FROM ${table} WHERE bot_id = ?`).run(bot);
            for (const [table, col] of [['channel', 'member_bot_ids'], ['space', 'bot_ids']] as const)
              db.prepare(`UPDATE ${table} SET ${col} = (SELECT json_group_array(value) FROM json_each(${table}.${col}) WHERE value <> ?) WHERE EXISTS (SELECT 1 FROM json_each(${table}.${col}) WHERE value = ?)`).run(bot, bot);
            db.prepare('DELETE FROM bot WHERE id = ?').run(bot);
          }
          /* The search index keeps a deleted row's words until it is packed again. */
          for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%USING fts5%'").all() as Array<{ name: string }>) db.prepare(`INSERT INTO ${name}(${name}) VALUES ('optimize')`).run();
          const still = (sha: string): boolean =>
            one(
              `SELECT (SELECT COUNT(*) FROM artifact WHERE sha256 = ?) + (SELECT COUNT(*) FROM attachment WHERE sha256 = ?)
                    + (SELECT COUNT(*) FROM step WHERE screenshot_sha = ?) + (SELECT COUNT(*) FROM computer_action WHERE before_sha = ? OR after_sha = ?) AS n`,
              sha, sha, sha, sha, sha,
            ) > 0;
          return { runs, threads: r.threads, touched: r.elsewhere, blobs: [...shas].filter((x) => !still(x)), synced, sessions };
        })();
      } finally {
        /* What was deleted before this version is still in the file's free pages, and so are drafts of what goes now. Packing
           the file leaves them behind. A very large one is left as it is, because the app waits for this. */
        try {
          const size = Number(db.pragma('page_count', { simple: true })) * Number(db.pragma('page_size', { simple: true }));
          if (size < PACK_MAX) db.exec('VACUUM');
        } catch {
          // Somebody is reading: what was deleted just now is written over all the same (`secure_delete`, schema.ts).
        }
        /* And out of the write-ahead log, which held the old pages too. */
        try {
          db.pragma('wal_checkpoint(TRUNCATE)');
        } catch {
          // Somebody is reading: the next checkpoint does it.
        }
      }
    },
  };
}
