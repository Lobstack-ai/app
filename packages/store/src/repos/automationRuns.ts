import type { Database } from 'better-sqlite3';
import { firstLineOf, TRIGGER_OUTCOME_WORDS, type AutomationRun, type RunStatus } from '@harness/core';
import { intToBool, toRun, type RunRow } from '../rows.js';
import type { AutomationRunRepo } from '../types.js';

/**
 * Run history for the canvas (A2): what a routine or a trigger did, newest
 * first, in the shape the history list draws.
 *
 * `dryRun` is read from the row when the column is there and is false when it
 * is not. `run.dry_run` is a later migration (39) than this file's, and a
 * history that refused to load on a database without it would be a worse
 * answer than "not a dry run", which is what every run before it was.
 */
type RunWithBody = RunRow & { body: string | null; dry_run?: unknown };

function dryRunOf(row: { dry_run?: unknown } | undefined): boolean {
  return row !== undefined && 'dry_run' in row ? intToBool(row.dry_run) : false;
}

export function makeAutomationRunRepo(db: Database): AutomationRunRepo {
  const routineRuns = db.prepare(
    `SELECT r.*, m.body_md AS body
       FROM run r LEFT JOIN message m ON m.id = r.message_id
      WHERE r.routine_id = ?
      ORDER BY r.started_at DESC, r.rowid DESC
      LIMIT ?`,
  );
  const triggerEvents = db.prepare(
    `SELECT * FROM trigger_event WHERE trigger_id = ? ORDER BY received_at DESC, rowid DESC LIMIT ?`,
  );
  const oneRun = db.prepare(
    `SELECT r.*, m.body_md AS body FROM run r LEFT JOIN message m ON m.id = r.message_id WHERE r.id = ?`,
  );

  return {
    forRoutine(routineId, limit) {
      return (routineRuns.all(routineId, limit) as RunWithBody[]).map((row): AutomationRun => {
        const run = toRun(row);
        return {
          runId: run.id,
          threadId: run.threadId,
          status: run.status,
          outcome: null,
          startedAt: run.startedAt,
          endedAt: run.endedAt,
          costUsd: run.costUsd,
          summary: firstLineOf(row.body) || firstLineOf(run.error) || null,
          dryRun: dryRunOf(row),
          workflowRunId: run.workflowRunId ?? null,
          test: false,
        };
      });
    },

    forTrigger(triggerId, limit) {
      const events = triggerEvents.all(triggerId, limit) as Array<Record<string, unknown>>;
      return events.map((e): AutomationRun => {
        const outcome = String(e.outcome);
        const receivedAt = String(e.received_at);
        const what = typeof e.summary === 'string' && e.summary ? e.summary : null;
        const row = typeof e.run_id === 'string' ? (oneRun.get(e.run_id) as RunWithBody | undefined) : undefined;
        if (row) {
          const run = toRun(row);
          return {
            runId: run.id,
            threadId: run.threadId,
            status: run.status as RunStatus,
            outcome,
            startedAt: run.startedAt,
            endedAt: run.endedAt,
            costUsd: run.costUsd,
            summary: firstLineOf(row.body) || what || firstLineOf(run.error) || null,
            dryRun: dryRunOf(row),
            workflowRunId: null,
            test: e.test === 1,
          };
        }
        /* Refused before any run started, or its run has since been deleted. */
        const words = TRIGGER_OUTCOME_WORDS[outcome] ?? 'Did not run';
        const detail = typeof e.detail === 'string' && e.detail ? e.detail : null;
        return {
          runId: null,
          threadId: typeof e.thread_id === 'string' ? e.thread_id : null,
          status: null,
          outcome,
          startedAt: receivedAt,
          // A refusal is over the moment it is made.
          endedAt: outcome === 'ran' ? null : receivedAt,
          costUsd: 0,
          summary: detail ?? (what ? `${words}: ${what}` : words),
          dryRun: false,
          workflowRunId: null,
          test: e.test === 1,
        };
      });
    },
  };
}
