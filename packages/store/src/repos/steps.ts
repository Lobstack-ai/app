import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Id, type Step } from '@harness/core';
import { toStep, type StepRow } from '../rows.js';
import type { StepRepo } from '../types.js';

export function makeStepRepo(db: Database): StepRepo {
  const selectByRun = db.prepare('SELECT * FROM step WHERE run_id = ? ORDER BY ordinal ASC');
  const selectOne = db.prepare('SELECT * FROM step WHERE id = ?');
  const selectByThread = db.prepare(
    `SELECT s.* FROM step s
       JOIN run r ON r.id = s.run_id
      WHERE r.thread_id = ?
      ORDER BY r.started_at ASC, r.rowid ASC, s.ordinal ASC`,
  );
  /**
   * The ordinal is picked inside the INSERT so two steps appended in the same
   * tick cannot collide on it.
   */
  const insert = db.prepare(
    `INSERT INTO step (id, run_id, ordinal, kind, summary, model,
                       tokens_in, tokens_out, tokens_cached, cost_usd, latency_ms, created_at)
     VALUES (@id, @run_id,
             (SELECT COALESCE(MAX(ordinal) + 1, 0) FROM step WHERE run_id = @run_id),
             @kind, @summary, @model, 0, 0, 0, 0, 0, @created_at)
     RETURNING *`,
  );
  const completeStmt = db.prepare(
    `UPDATE step
        SET summary = COALESCE(@summary, summary),
            tokens_in = tokens_in + @tokens_in,
            tokens_out = tokens_out + @tokens_out,
            tokens_cached = tokens_cached + @tokens_cached,
            cost_usd = cost_usd + @cost_usd,
            latency_ms = @latency_ms
      WHERE id = @id RETURNING *`,
  );
  const spendByModelStmt = db.prepare(
    `SELECT model AS model,
            SUM(cost_usd) AS usd,
            SUM(tokens_in) AS tokensIn,
            SUM(tokens_out) AS tokensOut
       FROM step
      WHERE created_at >= ? AND model IS NOT NULL AND model <> ''
      GROUP BY model ORDER BY usd DESC`,
  );

  function get(id: Id): Step | undefined {
    const row = selectOne.get(id) as StepRow | undefined;
    return row ? toStep(row) : undefined;
  }

  return {
    listByRun(runId) {
      return (selectByRun.all(runId) as StepRow[]).map(toStep);
    },
    listByThread(threadId) {
      return (selectByThread.all(threadId) as StepRow[]).map(toStep);
    },
    get,
    create(input) {
      const row = insert.get({
        id: newId('stp'),
        run_id: input.runId,
        kind: input.kind,
        summary: input.summary,
        model: input.model ?? null,
        created_at: nowIso(),
      }) as StepRow | undefined;
      if (!row) throw new Error(`step insert failed for run: ${input.runId}`);
      return toStep(row);
    },
    complete(id, u) {
      const current = get(id);
      if (!current) throw new Error(`step not found: ${id}`);
      const row = completeStmt.get({
        id,
        summary: u.summary ?? null,
        tokens_in: u.tokensIn ?? 0,
        tokens_out: u.tokensOut ?? 0,
        tokens_cached: u.tokensCached ?? 0,
        cost_usd: u.costUsd ?? 0,
        latency_ms: u.latencyMs ?? current.latencyMs,
      }) as StepRow | undefined;
      if (!row) throw new Error(`step not found: ${id}`);
      return toStep(row);
    },
    spendByModel(sinceIso) {
      const rows = spendByModelStmt.all(sinceIso) as Array<{
        model: string;
        usd: number | null;
        tokensIn: number | null;
        tokensOut: number | null;
      }>;
      return rows.map((r) => ({
        model: r.model,
        usd: r.usd ?? 0,
        tokensIn: r.tokensIn ?? 0,
        tokensOut: r.tokensOut ?? 0,
      }));
    },
  };
}
