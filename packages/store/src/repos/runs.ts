import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Id, type Run, type RunStatus } from '@harness/core';
import { fromRun, toRun, type RunRow } from '../rows.js';
import type { RunRepo } from '../types.js';

export function makeRunRepo(db: Database): RunRepo {
  const selectOne = db.prepare('SELECT * FROM run WHERE id = ?');
  const selectByThread = db.prepare(
    // Ties on the timestamp are common (runs are cheap to start), and the id is
    // a random uuid, so insertion order is the only meaningful tie-break.
    'SELECT * FROM run WHERE thread_id = ? ORDER BY started_at ASC, rowid ASC',
  );
  const selectActive = db.prepare(
    `SELECT * FROM run WHERE status IN ('running', 'awaiting_approval') ORDER BY started_at ASC`,
  );
  const insert = db.prepare(
    `INSERT INTO run (id, message_id, thread_id, bot_id, status, prompt, error,
                      tokens_in, tokens_out, tokens_cached, cost_usd, started_at, ended_at,
                      routine_id, initiator, started_by)
     VALUES (@id, @message_id, @thread_id, @bot_id, @status, @prompt, @error,
             @tokens_in, @tokens_out, @tokens_cached, @cost_usd, @started_at, @ended_at,
             @routine_id, @initiator, @started_by)`,
  );
  const setStatusStmt = db.prepare(
    'UPDATE run SET status = ?, error = ? WHERE id = ? RETURNING *',
  );
  const finishStmt = db.prepare(
    'UPDATE run SET status = ?, error = ?, ended_at = ? WHERE id = ? RETURNING *',
  );
  /** Incremented in SQL so concurrent step completions cannot lose an update. */
  const addUsageStmt = db.prepare(
    `UPDATE run
        SET tokens_in = tokens_in + @tokens_in,
            tokens_out = tokens_out + @tokens_out,
            tokens_cached = tokens_cached + @tokens_cached,
            cost_usd = cost_usd + @cost_usd
      WHERE id = @id RETURNING *`,
  );
  const spendByBotStmt = db.prepare(
    `SELECT bot_id AS botId, SUM(cost_usd) AS usd, COUNT(*) AS runs
       FROM run WHERE started_at >= ?
      GROUP BY bot_id ORDER BY usd DESC`,
  );

  const spendSinceStmt = db.prepare(
    'SELECT COALESCE(SUM(cost_usd), 0) AS usd FROM run WHERE started_at >= ?',
  );
  const finishedSinceStmt = db.prepare(
    `SELECT * FROM run
      WHERE ended_at IS NOT NULL AND ended_at >= ? AND status IN ('done', 'failed', 'cancelled', 'blocked')
      ORDER BY ended_at DESC, rowid DESC LIMIT ?`,
  );
  const realTaskStmt = db.prepare(
    `SELECT COUNT(*) AS n FROM run r
      WHERE r.status = 'done' AND r.initiator = 'person'
        AND (EXISTS (SELECT 1 FROM tool_call c WHERE c.run_id = r.id)
          OR EXISTS (SELECT 1 FROM artifact a WHERE a.run_id = r.id))`,
  );

  function get(id: Id): Run | undefined {
    const row = selectOne.get(id) as RunRow | undefined;
    return row ? toRun(row) : undefined;
  }

  function require(id: Id): Run {
    const run = get(id);
    if (!run) throw new Error(`run not found: ${id}`);
    return run;
  }

  function updated(row: RunRow | undefined, id: Id): Run {
    if (!row) throw new Error(`run not found: ${id}`);
    return toRun(row);
  }

  return {
    get,
    require,
    listByThread(threadId) {
      return (selectByThread.all(threadId) as RunRow[]).map(toRun);
    },
    create(input) {
      const run: Run = {
        id: newId('run'),
        messageId: input.messageId,
        threadId: input.threadId,
        botId: input.botId,
        status: 'queued',
        prompt: input.prompt,
        error: null,
        tokensIn: 0,
        tokensOut: 0,
        tokensCached: 0,
        costUsd: 0,
        startedAt: nowIso(),
        endedAt: null,
        routineId: input.routineId ?? null,
        initiator: input.initiator,
        startedBy: input.startedBy ?? null,
      };
      insert.run(fromRun(run));
      return run;
    },
    setStatus(id, status, error) {
      const current = require(id);
      return updated(
        setStatusStmt.get(status, error === undefined ? current.error : error, id) as
          | RunRow
          | undefined,
        id,
      );
    },
    addUsage(id, u) {
      return updated(
        addUsageStmt.get({
          id,
          tokens_in: u.tokensIn,
          tokens_out: u.tokensOut,
          tokens_cached: u.tokensCached,
          cost_usd: u.costUsd,
        }) as RunRow | undefined,
        id,
      );
    },
    finish(id, status: Extract<RunStatus, 'done' | 'failed' | 'cancelled'>, error) {
      const current = require(id);
      return updated(
        finishStmt.get(status, error === undefined ? current.error : error, nowIso(), id) as
          | RunRow
          | undefined,
        id,
      );
    },
    active() {
      return (selectActive.all() as RunRow[]).map(toRun);
    },
    spendSince(sinceIso) {
      return (spendSinceStmt.get(sinceIso) as { usd: number }).usd ?? 0;
    },
    finishedSince(sinceIso, limit) {
      return (finishedSinceStmt.all(sinceIso, limit) as RunRow[]).map(toRun);
    },
    realTaskCount() {
      return (realTaskStmt.get() as { n: number }).n;
    },
    spendByBot(sinceIso) {
      const rows = spendByBotStmt.all(sinceIso) as Array<{
        botId: string;
        usd: number | null;
        runs: number;
      }>;
      return rows.map((r) => ({ botId: r.botId, usd: r.usd ?? 0, runs: r.runs }));
    },
  };
}
