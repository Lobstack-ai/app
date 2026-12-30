import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Id, type Message } from '@harness/core';
import { fromMessage, toMessage, type MessageRow } from '../rows.js';
import type { MessageRepo } from '../types.js';

export function makeMessageRepo(db: Database): MessageRepo {
  const selectByThread = db.prepare(
    'SELECT * FROM message WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC',
  );
  const selectOne = db.prepare('SELECT * FROM message WHERE id = ?');
  const selectTail = db.prepare(
    'SELECT * FROM message WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
  );
  const insert = db.prepare(
    `INSERT INTO message (id, thread_id, author_kind, author_id, body_md, handoff_from_bot_id,
                          asked_bot_id, refusal_reason, refusal_bot_id,
                          parent_id, trigger_depth, created_at, job_id, part_of)
     VALUES (@id, @thread_id, @author_kind, @author_id, @body_md, @handoff_from_bot_id,
             @asked_bot_id, @refusal_reason, @refusal_bot_id,
             @parent_id, @trigger_depth, @created_at, @job_id, @part_of)`,
  );
  const setBodyStmt = db.prepare('UPDATE message SET body_md = ? WHERE id = ? RETURNING *');
  const setRouteStmt = db.prepare('UPDATE message SET route_json = ? WHERE id = ? RETURNING *');
  const setRelayStmt = db.prepare('UPDATE message SET relay_json = ? WHERE id = ? RETURNING *');
  const setAskStmt = db.prepare('UPDATE message SET ask_json = ? WHERE id = ? RETURNING *');
  /* LIKE on the stored JSON: relays are rare, and this runs once, at boot. */
  const selectOpenRelays = db.prepare(
    `SELECT * FROM message
      WHERE relay_json IS NOT NULL
        AND (relay_json LIKE '%"state":"running"%' OR relay_json LIKE '%"state":"held"%')
      ORDER BY created_at ASC, rowid ASC`,
  );
  const selectRelays = db.prepare(
    `SELECT * FROM message
      WHERE relay_json IS NOT NULL
        AND (created_at >= ? OR relay_json LIKE '%"state":"running"%' OR relay_json LIKE '%"state":"held"%')
      ORDER BY created_at DESC, rowid DESC LIMIT 50`,
  );
  /**
   * One statement, concatenating inside SQLite. Streaming deltas arrive faster
   * than a read-modify-write round trip can keep up with, and two overlapping
   * appends in JS would silently drop one.
   */
  const appendBodyStmt = db.prepare(
    'UPDATE message SET body_md = body_md || ? WHERE id = ? RETURNING *',
  );

  function get(id: Id): Message | undefined {
    const row = selectOne.get(id) as MessageRow | undefined;
    return row ? toMessage(row) : undefined;
  }

  return {
    listByThread(threadId) {
      return (selectByThread.all(threadId) as MessageRow[]).map(toMessage);
    },
    tailByThread(threadId, limit) {
      const n = Math.min(200, Math.max(1, Math.floor(limit)));
      return (selectTail.all(threadId, n) as MessageRow[]).map(toMessage).reverse();
    },
    get,
    create(input) {
      const message: Message = {
        id: newId('msg'),
        threadId: input.threadId,
        authorKind: input.authorKind,
        authorId: input.authorId,
        bodyMd: input.bodyMd,
        handoffFromBotId: input.handoffFromBotId ?? null,
        askedBotId: input.askedBotId ?? null,
        refusal: input.refusal ?? null,
        parentId: input.parentId ?? null,
        // Defaults to 0, which is a human's depth. A caller that is creating a
        // message on a bot's behalf must say so, or the brake never engages.
        triggerDepth: input.triggerDepth ?? 0,
        createdAt: nowIso(),
        jobId: input.jobId ?? null,
        partOf: input.partOf ?? null,
      };
      insert.run(fromMessage(message));
      return message;
    },
    setRelay(id, relay) {
      const row = setRelayStmt.get(relay ? JSON.stringify(relay) : null, id) as MessageRow | undefined;
      if (!row) throw new Error(`message not found: ${id}`);
      return toMessage(row);
    },
    setAsk(id, ask) {
      const row = setAskStmt.get(ask ? JSON.stringify(ask) : null, id) as MessageRow | undefined;
      if (!row) throw new Error(`message not found: ${id}`);
      return toMessage(row);
    },
    listOpenRelays() {
      return (selectOpenRelays.all() as MessageRow[]).map(toMessage);
    },
    listRelays(since) {
      return (selectRelays.all(since) as MessageRow[]).map(toMessage);
    },
    setRoute(id, route) {
      const row = setRouteStmt.get(route ? JSON.stringify(route) : null, id) as MessageRow | undefined;
      if (!row) throw new Error(`message not found: ${id}`);
      return toMessage(row);
    },
    setBody(id, bodyMd) {
      const row = setBodyStmt.get(bodyMd, id) as MessageRow | undefined;
      if (!row) throw new Error(`message not found: ${id}`);
      return toMessage(row);
    },
    appendBody(id, chunk) {
      const row = appendBodyStmt.get(chunk, id) as MessageRow | undefined;
      if (!row) throw new Error(`message not found: ${id}`);
      return toMessage(row);
    },
  };
}
