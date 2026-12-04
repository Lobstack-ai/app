import type { Database } from 'better-sqlite3';

/** The most reasoning one step keeps, in characters (about 64 KB). */
export const REASONING_CAP = 65_536;
const REASONING_CUT = '\n\n_(Reasoning cut here: it ran past 64 KB.)_';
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
  /*
   * Tokens and cost accumulate; the baseline is set, not summed.
   *
   * They are different kinds of fact. A step's cost is a running total a caller
   * may add to twice. A baseline is one statement about one model call -- which
   * model the comparison used and whether the caller named it -- and adding two
   * of those together produces a figure attributed to neither. COALESCE also
   * keeps NULL meaning "no engine said", which is not the same as zero.
   */
  /*
   * Append, unless the cap is already reached; the chunk that crosses it is
   * cut and the marker written once. Concatenation in SQL: a reasoning stream
   * is hundreds of small deltas, and read-modify-write in JS per delta would
   * re-send the whole text each time.
   */
  const appendReasoningStmt = db.prepare(
    `UPDATE step SET reasoning = CASE
        WHEN length(COALESCE(reasoning, '')) >= @cap THEN reasoning
        WHEN length(COALESCE(reasoning, '')) + length(@chunk) > @cap
          THEN substr(COALESCE(reasoning, '') || @chunk, 1, @cap) || @marker
        ELSE COALESCE(reasoning, '') || @chunk
      END
      WHERE id = @id RETURNING *`,
  );
  const completeStmt = db.prepare(
    `UPDATE step
        SET summary = COALESCE(@summary, summary),
            tokens_in = tokens_in + @tokens_in,
            tokens_out = tokens_out + @tokens_out,
            tokens_cached = tokens_cached + @tokens_cached,
            tokens_cache_write = tokens_cache_write + @tokens_cache_write,
            cost_usd = cost_usd + @cost_usd,
            savings_usd = COALESCE(@savings_usd, savings_usd),
            baseline_model = COALESCE(@baseline_model, baseline_model),
            baseline_reason = COALESCE(@baseline_reason, baseline_reason),
            baseline_cost_usd = COALESCE(@baseline_cost_usd, baseline_cost_usd),
            cost_basis = COALESCE(@cost_basis, cost_basis),
            latency_ms = @latency_ms
      WHERE id = @id RETURNING *`,
  );
  /*
   * Savings for the month, grouped by what each was measured against.
   *
   * Grouped rather than summed because the two reasons are not addable: a
   * like-for-like routing saving and a comparison against a plan ceiling would
   * become one number the Spend view could never take apart again. NULL reasons
   * group together and are read as unnamed downstream.
   */
  const savingsByBaselineStmt = db.prepare(
    `SELECT baseline_reason AS reason,
            baseline_model AS model,
            SUM(savings_usd) AS usd
       FROM step
      WHERE created_at >= ? AND savings_usd IS NOT NULL AND savings_usd > 0
      GROUP BY baseline_reason, baseline_model
      ORDER BY usd DESC`,
  );
  const spendByModelStmt = db.prepare(
    `SELECT model AS model,
            SUM(cost_usd) AS usd,
            SUM(tokens_in) AS tokensIn,
            SUM(tokens_out) AS tokensOut
       FROM step
      WHERE created_at >= ? AND model IS NOT NULL AND model <> ''
        -- Steps of a run that ran on another computer (account sync) are that computer's spend.
        AND run_id NOT IN (SELECT id FROM run WHERE synced_from IS NOT NULL)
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
    setScreenshot(id, sha) {
      const row = db.prepare('UPDATE step SET screenshot_sha = ? WHERE id = ? RETURNING *').get(sha, id) as StepRow | undefined;
      if (!row) throw new Error(`step not found: ${id}`);
      return toStep(row);
    },
    appendReasoning(id, chunk) {
      const row = appendReasoningStmt.get({ id, chunk, cap: REASONING_CAP, marker: REASONING_CUT }) as StepRow | undefined;
      if (!row) throw new Error(`step not found: ${id}`);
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
        tokens_cache_write: u.tokensCacheWrite ?? 0,
        cost_usd: u.costUsd ?? 0,
        savings_usd: u.savingsUsd ?? null,
        baseline_model: u.baselineModel ?? null,
        baseline_reason: u.baselineReason ?? null,
        baseline_cost_usd: u.baselineCostUsd ?? null,
        cost_basis: u.costBasis ?? null,
        latency_ms: u.latencyMs ?? current.latencyMs,
      }) as StepRow | undefined;
      if (!row) throw new Error(`step not found: ${id}`);
      return toStep(row);
    },
    savingsByBaseline(sinceIso) {
      const rows = savingsByBaselineStmt.all(sinceIso) as Array<{
        reason: string | null;
        model: string | null;
        usd: number | null;
      }>;
      return rows.map((r) => ({
        baselineReason: r.reason === 'named' || r.reason === 'plan_ceiling' ? r.reason : null,
        baselineModel: r.model,
        savingsUsd: r.usd ?? 0,
      }));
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
