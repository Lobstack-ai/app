import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Id, type WorkflowRun } from '@harness/core';
import { fromWorkflowRun, toWorkflowRun, type WorkflowRunRow } from '../rows.js';
import type { WorkflowRunRepo } from '../types.js';

/**
 * Workflow runs (migration 38). A row holds the steps as they were when the
 * run started and each step's state; the runner (server/src/workflows.ts)
 * writes it after every move, so a window that opens late, or a daemon that
 * restarts, reads the same story the live events told.
 */
export function makeWorkflowRunRepo(db: Database): WorkflowRunRepo {
  const insert = db.prepare(
    `INSERT INTO workflow_run (id, routine_id, thread_id, status, dry_run, steps_json, state_json, started_at, ended_at)
     VALUES (@id, @routine_id, @thread_id, @status, @dry_run, @steps_json, @state_json, @started_at, @ended_at)`,
  );
  const selectOne = db.prepare('SELECT * FROM workflow_run WHERE id = ?');
  const saveStmt = db.prepare(
    `UPDATE workflow_run
        SET status = @status, steps_json = @steps_json, state_json = @state_json, ended_at = @ended_at
      WHERE id = @id RETURNING *`,
  );
  const byRoutine = db.prepare(
    'SELECT * FROM workflow_run WHERE routine_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?',
  );
  const byStatus = db.prepare('SELECT * FROM workflow_run WHERE status = ? ORDER BY started_at ASC, rowid ASC');
  const byThread = db.prepare(
    'SELECT * FROM workflow_run WHERE thread_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1',
  );

  function get(id: Id): WorkflowRun | undefined {
    const row = selectOne.get(id) as WorkflowRunRow | undefined;
    return row ? toWorkflowRun(row) : undefined;
  }

  return {
    create(input) {
      const run: WorkflowRun = {
        id: newId('wfr'),
        routineId: input.routineId,
        threadId: input.threadId,
        status: 'running',
        dryRun: input.dryRun,
        steps: input.steps,
        state: input.state,
        startedAt: nowIso(),
        endedAt: null,
      };
      insert.run(fromWorkflowRun(run));
      return run;
    },
    get,
    require(id) {
      const run = get(id);
      if (!run) throw new Error(`workflow run not found: ${id}`);
      return run;
    },
    save(run) {
      const current = get(run.id);
      if (!current) throw new Error(`workflow run not found: ${run.id}`);
      const row = fromWorkflowRun({
        ...current,
        status: run.status ?? current.status,
        steps: run.steps ?? current.steps,
        state: run.state ?? current.state,
        endedAt: run.endedAt === undefined ? current.endedAt : run.endedAt,
      });
      return toWorkflowRun(saveStmt.get(row) as WorkflowRunRow);
    },
    listByRoutine(routineId, limit) {
      return (byRoutine.all(routineId, limit) as WorkflowRunRow[]).map(toWorkflowRun);
    },
    listByStatus(status) {
      return (byStatus.all(status) as WorkflowRunRow[]).map(toWorkflowRun);
    },
    forThread(threadId) {
      const row = byThread.get(threadId) as WorkflowRunRow | undefined;
      return row ? toWorkflowRun(row) : undefined;
    },
  };
}
