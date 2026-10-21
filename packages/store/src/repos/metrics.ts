import type { Database } from 'better-sqlite3';
import {
  newId,
  nowIso,
  type BudgetRefusal,
  type Id,
  type JobDecision,
  type JobDecisionAction,
  type JobDecisionStage,
  type MetricApproval,
  type MetricEdit,
  type MetricRun,
  type MetricsInput,
  type RunStatus,
} from '@harness/core';
import type { MetricsRepo } from '../types.js';

/*
 * The rows Performance is worked out from (core/src/metrics.ts), fetched for
 * a window. Read-only over tables other features own, plus `job_decision`
 * (migration 47), which only this repo writes.
 *
 * Dry runs are tests: their runs and their approvals are left out here, so
 * nothing downstream has to remember to.
 */

/** Rows per kind, at most: eight weeks of a very busy workspace. */
const CAP = 20_000;

export function makeMetricsRepo(db: Database): MetricsRepo {
  const runsStmt = db.prepare(
    `SELECT r.id, r.bot_id, r.status, r.started_at, r.ended_at, r.cost_usd, r.tokens_in, r.tokens_out, r.prompt,
            (SELECT COUNT(*) FROM step s WHERE s.run_id = r.id) AS steps,
            (SELECT COUNT(*) FROM approval a
              WHERE a.run_id = r.id AND a.decided_by = 'person' AND a.state IN ('granted', 'denied')) AS asks,
            (SELECT COUNT(*) FROM tool_call c
              WHERE c.run_id = r.id AND (c.tool = 'ask_human' OR c.tool LIKE '%ask_human')) AS questions,
            -- browser/src/challenge.ts humanCheckSkipped: the words a skipped human check leaves in the result.
            (SELECT COUNT(*) FROM tool_call c
              WHERE c.run_id = r.id AND c.result_json LIKE '%requires a human check; skipped%') AS human_checks
       FROM run r
      WHERE r.dry_run = 0 AND r.ended_at IS NOT NULL AND r.ended_at >= @from
        AND (@bot_id IS NULL OR r.bot_id = @bot_id)
      ORDER BY r.ended_at DESC
      LIMIT ${CAP}`,
  );
  const approvalsStmt = db.prepare(
    `SELECT a.bot_id, a.state, a.decided_by, a.remember_rule, a.decided_at
       FROM approval a LEFT JOIN run r ON r.id = a.run_id
      WHERE a.state IN ('granted', 'denied') AND a.decided_at IS NOT NULL AND a.decided_at >= @from
        AND COALESCE(r.dry_run, 0) = 0
        AND (@bot_id IS NULL OR a.bot_id = @bot_id)
      ORDER BY a.decided_at DESC
      LIMIT ${CAP}`,
  );
  const editsStmt = db.prepare(
    `SELECT bot_id, created_at FROM feedback_event
      WHERE kind = 'edit' AND bot_id IS NOT NULL AND created_at >= @from
        AND (@bot_id IS NULL OR bot_id = @bot_id)
      ORDER BY created_at DESC
      LIMIT ${CAP}`,
  );
  const decisionsStmt = db.prepare(
    `SELECT id, job_id, bot_id, stage, action, created_at FROM job_decision
      WHERE created_at >= @from AND (@bot_id IS NULL OR bot_id = @bot_id)
      ORDER BY created_at DESC
      LIMIT ${CAP}`,
  );
  const refusalsStmt = db.prepare(
    `SELECT t.bot_id, e.received_at FROM trigger_event e JOIN trigger t ON t.id = e.trigger_id
      WHERE e.outcome = 'paused' AND e.test = 0 AND e.received_at >= @from AND (@bot_id IS NULL OR t.bot_id = @bot_id)
      ORDER BY e.received_at DESC
      LIMIT ${CAP}`,
  );
  const insertDecision = db.prepare(
    `INSERT INTO job_decision (id, job_id, bot_id, stage, action, created_at)
     VALUES (@id, @job_id, @bot_id, @stage, @action, @created_at)`,
  );

  return {
    input(fromIso: string, botId: Id | null): MetricsInput {
      const q = { from: fromIso, bot_id: botId };
      const runs = (runsStmt.all(q) as Array<Record<string, unknown>>).map(
        (r): MetricRun => ({
          runId: String(r.id),
          botId: String(r.bot_id),
          status: String(r.status) as RunStatus,
          startedAt: String(r.started_at),
          endedAt: r.ended_at === null ? null : String(r.ended_at),
          costUsd: Number(r.cost_usd ?? 0),
          tokensIn: Number(r.tokens_in ?? 0),
          tokensOut: Number(r.tokens_out ?? 0),
          steps: Number(r.steps ?? 0),
          prompt: (String(r.prompt ?? '').split('\n')[0] ?? '').slice(0, 200),
          asks: Number(r.asks ?? 0),
          questions: Number(r.questions ?? 0),
          humanChecksSkipped: Number(r.human_checks ?? 0),
        }),
      );
      const approvals = (approvalsStmt.all(q) as Array<Record<string, unknown>>).map(
        (a): MetricApproval => ({
          botId: String(a.bot_id),
          state: a.state === 'granted' ? 'granted' : 'denied',
          decidedBy: a.decided_by === 'person' ? 'person' : 'policy',
          remembered: a.remember_rule !== null && a.remember_rule !== undefined && a.remember_rule !== '',
          decidedAt: String(a.decided_at),
        }),
      );
      const edits = (editsStmt.all(q) as Array<Record<string, unknown>>).map(
        (e): MetricEdit => ({ botId: String(e.bot_id), at: String(e.created_at) }),
      );
      const decisions = (decisionsStmt.all(q) as Array<Record<string, unknown>>).map(
        (d): JobDecision => ({
          id: String(d.id),
          jobId: String(d.job_id),
          botId: String(d.bot_id),
          stage: String(d.stage) as JobDecisionStage,
          action: String(d.action) as JobDecisionAction,
          at: String(d.created_at),
        }),
      );
      const budgetRefusals = (refusalsStmt.all(q) as Array<Record<string, unknown>>).map(
        (r): BudgetRefusal => ({ botId: String(r.bot_id), at: String(r.received_at) }),
      );
      return { runs, approvals, edits, decisions, budgetRefusals };
    },

    recordJobDecision(input) {
      const row: JobDecision = {
        id: newId('jdc'),
        jobId: input.jobId,
        botId: input.botId,
        stage: input.stage,
        action: input.action,
        at: input.at ?? nowIso(),
      };
      insertDecision.run({
        id: row.id,
        job_id: row.jobId,
        bot_id: row.botId,
        stage: row.stage,
        action: row.action,
        created_at: row.at,
      });
      return row;
    },
  };
}
