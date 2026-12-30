import type { Database } from 'better-sqlite3';
import { newId, nowIso, type ComputerAction } from '@harness/core';
import type { ComputerActionRepo } from '../types.js';

/* The desktop action audit (E8.3, migration 36): one row per action, never edited. */

interface Row {
  id: string;
  run_id: string | null;
  bot_id: string | null;
  tool: string;
  app: string;
  detail_json: string;
  outcome: string;
  error: string | null;
  approval_id: string | null;
  before_sha: string | null;
  after_sha: string | null;
  created_at: string;
}

const toAction = (r: Row): ComputerAction => {
  let detail: Record<string, unknown> = {};
  try {
    detail = JSON.parse(r.detail_json) as Record<string, unknown>;
  } catch {
    detail = {};
  }
  return {
    id: r.id,
    runId: r.run_id,
    botId: r.bot_id,
    tool: r.tool as ComputerAction['tool'],
    app: r.app,
    detail,
    outcome: (['done', 'refused', 'failed'].includes(r.outcome) ? r.outcome : 'failed') as ComputerAction['outcome'],
    error: r.error,
    approvalId: r.approval_id,
    beforeSha: r.before_sha,
    afterSha: r.after_sha,
    createdAt: r.created_at,
  };
};

export function makeComputerActionRepo(db: Database): ComputerActionRepo {
  const insert = db.prepare(
    `INSERT INTO computer_action (id, run_id, bot_id, tool, app, detail_json, outcome, error, approval_id, before_sha, after_sha, created_at)
     VALUES (@id, @run_id, @bot_id, @tool, @app, @detail_json, @outcome, @error, @approval_id, @before_sha, @after_sha, @created_at)`,
  );
  return {
    record(input) {
      const row: Row = {
        id: newId('cxa'),
        run_id: input.runId ?? null,
        bot_id: input.botId ?? null,
        tool: input.tool,
        app: input.app ?? '',
        detail_json: JSON.stringify(input.detail ?? {}),
        outcome: input.outcome,
        error: input.error ?? null,
        approval_id: input.approvalId ?? null,
        before_sha: input.beforeSha ?? null,
        after_sha: input.afterSha ?? null,
        created_at: nowIso(),
      };
      insert.run(row);
      return toAction(row);
    },
    countSince(sinceIso) {
      return (db.prepare("SELECT COUNT(*) AS n FROM computer_action WHERE created_at >= ? AND outcome = 'done'").get(sinceIso) as { n: number }).n;
    },
    list({ runId, limit = 200 } = {}) {
      const rows = runId
        ? db.prepare('SELECT * FROM computer_action WHERE run_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(runId, limit)
        : db.prepare('SELECT * FROM computer_action ORDER BY created_at DESC, rowid DESC LIMIT ?').all(limit);
      return (rows as Row[]).map(toAction);
    },
  };
}
