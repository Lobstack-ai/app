import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Id, type ModelSpend, type Step } from '@harness/core';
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
   *
   * `cost_usd` starts NULL, not 0. A step that never reports usage has no
   * price rather than a price of zero, and `complete` fills it in when a
   * number actually arrives.
   */
  const insert = db.prepare(
    `INSERT INTO step (id, run_id, ordinal, kind, summary, model,
                       tokens_in, tokens_out, tokens_cached, cost_usd, latency_ms, created_at)
     VALUES (@id, @run_id,
             (SELECT COALESCE(MAX(ordinal) + 1, 0) FROM step WHERE run_id = @run_id),
             @kind, @summary, @model, 0, 0, 0, NULL, 0, @created_at)
     RETURNING *`,
  );
  /**
   * Cost accumulates, and null is contagious in the honest direction.
   *
   * `COALESCE(cost_usd, 0) + @cost_usd` when a price arrives, so a step that
   * reports usage twice adds up. But when the incoming price is NULL the
   * column is left exactly as it was -- an unpriced call must not be recorded
   * as adding zero, because zero reads as free.
   */
  const completeStmt = db.prepare(
    `UPDATE step
        SET summary = COALESCE(@summary, summary),
            tokens_in = tokens_in + @tokens_in,
            tokens_out = tokens_out + @tokens_out,
            tokens_cached = tokens_cached + @tokens_cached,
            cost_usd = CASE WHEN @cost_usd IS NULL THEN cost_usd
                            ELSE COALESCE(cost_usd, 0) + @cost_usd END,
            latency_ms = @latency_ms,
            served_model = COALESCE(@served_model, served_model),
            requested_model = COALESCE(@requested_model, requested_model),
            savings_usd = CASE WHEN @savings_usd IS NULL THEN savings_usd
                               ELSE COALESCE(savings_usd, 0) + @savings_usd END,
            baseline_reason = COALESCE(@baseline_reason, baseline_reason),
            baseline_model = COALESCE(@baseline_model, baseline_model),
            priced = COALESCE(@priced, priced),
            request_id = COALESCE(@request_id, request_id)
      WHERE id = @id RETURNING *`,
  );
  /**
   * Spend on one axis, chosen by the caller.
   *
   * Two axes exist because routing makes them different questions: the served
   * model is where the money went, the requested model is what the policy
   * asked for, and a single chart keyed on one of them cannot answer the other.
   * `COALESCE(served_model, model)` is how rows written before the receipt
   * existed still land on the served axis -- back then the two were the same
   * thing by definition.
   *
   * SUM ignores NULLs, so an unpriced call contributes nothing to `usd` and is
   * counted separately instead of being averaged into silence.
   */
  const spendByAxis = (column: string) =>
    db.prepare(
      `SELECT ${column} AS model,
              SUM(cost_usd) AS usd,
              SUM(tokens_in) AS tokensIn,
              SUM(tokens_out) AS tokensOut,
              SUM(CASE WHEN cost_usd IS NULL AND (tokens_in > 0 OR tokens_out > 0) THEN 1 ELSE 0 END) AS unpriced
         FROM step
        WHERE created_at >= ? AND ${column} IS NOT NULL AND ${column} <> ''
        GROUP BY ${column} ORDER BY usd DESC`,
    );
  const spendByServedStmt = spendByAxis('COALESCE(served_model, model)');
  const spendByRequestedStmt = spendByAxis("COALESCE(requested_model, model)");
  /**
   * How much of the period's spend is a receipt rather than an estimate, and
   * how much of it nobody could price at all. The one sentence of small print
   * under a spend figure depends on both.
   */
  const receiptTotalsStmt = db.prepare(
    `SELECT SUM(CASE WHEN priced = 1 THEN cost_usd ELSE 0 END) AS meteredUsd,
            SUM(CASE WHEN cost_usd IS NULL AND (tokens_in > 0 OR tokens_out > 0) THEN 1 ELSE 0 END) AS unpricedCalls,
            SUM(COALESCE(savings_usd, 0)) AS savingsUsd,
            SUM(CASE WHEN baseline_reason = 'plan_ceiling' THEN 1 ELSE 0 END) AS ceilingRows
       FROM step
      WHERE created_at >= ?`,
  );

  function get(id: Id): Step | undefined {
    const row = selectOne.get(id) as StepRow | undefined;
    return row ? toStep(row) : undefined;
  }

  function axis(stmt: ReturnType<Database['prepare']>, sinceIso: string): ModelSpend[] {
    const rows = stmt.all(sinceIso) as Array<{
      model: string;
      usd: number | null;
      tokensIn: number | null;
      tokensOut: number | null;
      unpriced: number | null;
    }>;
    return rows.map((r) => ({
      model: r.model,
      usd: r.usd ?? 0,
      tokensIn: r.tokensIn ?? 0,
      tokensOut: r.tokensOut ?? 0,
      unpriced: r.unpriced ?? 0,
    }));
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
        // `?? null`, never `?? 0`: an absent price is not a price of zero.
        cost_usd: u.costUsd ?? null,
        latency_ms: u.latencyMs ?? current.latencyMs,
        served_model: u.servedModel ?? null,
        requested_model: u.requestedModel ?? null,
        savings_usd: u.savingsUsd ?? null,
        baseline_reason: u.baselineReason ?? null,
        baseline_model: u.baselineModel ?? null,
        priced: u.priced === undefined || u.priced === null ? null : u.priced ? 1 : 0,
        request_id: u.requestId ?? null,
      }) as StepRow | undefined;
      if (!row) throw new Error(`step not found: ${id}`);
      return toStep(row);
    },
    spendByModel(sinceIso) {
      return axis(spendByServedStmt, sinceIso);
    },
    spendByRequestedModel(sinceIso) {
      return axis(spendByRequestedStmt, sinceIso);
    },
    receiptTotals(sinceIso) {
      const row = receiptTotalsStmt.get(sinceIso) as
        | {
            meteredUsd: number | null;
            unpricedCalls: number | null;
            savingsUsd: number | null;
            ceilingRows: number | null;
          }
        | undefined;
      return {
        meteredUsd: row?.meteredUsd ?? 0,
        unpricedCalls: row?.unpricedCalls ?? 0,
        savingsUsd: row?.savingsUsd ?? 0,
        hasCeilingBaseline: (row?.ceilingRows ?? 0) > 0,
      };
    },
  };
}
