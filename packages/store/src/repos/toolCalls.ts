import type { Database } from 'better-sqlite3';
import { newId, nowIso, OWN_TOOL_SERVERS, toolTrust, type Id, type ToolCall } from '@harness/core';
import { fromToolCall, toJsonText, toToolCall, type ToolCallRow } from '../rows.js';
import type { ToolCallRepo } from '../types.js';

export function makeToolCallRepo(db: Database): ToolCallRepo {
  const selectByRun = db.prepare(
    'SELECT * FROM tool_call WHERE run_id = ? ORDER BY created_at ASC, rowid ASC',
  );
  const selectOne = db.prepare('SELECT * FROM tool_call WHERE id = ?');
  const selectByThread = db.prepare(
    `SELECT tc.* FROM tool_call tc
       JOIN run r ON r.id = tc.run_id
       JOIN step s ON s.id = tc.step_id
      WHERE r.thread_id = ?
      ORDER BY r.started_at ASC, r.rowid ASC, s.ordinal ASC, tc.created_at ASC, tc.rowid ASC`,
  );
  const selectByStep = db.prepare(
    'SELECT * FROM tool_call WHERE step_id = ? ORDER BY created_at ASC LIMIT 1',
  );
  const insert = db.prepare(
    `INSERT INTO tool_call (id, step_id, run_id, server, tool, args_json, result_json,
                            is_read_only, ok, injection_json, created_at, simulated, trust, arg_check)
     VALUES (@id, @step_id, @run_id, @server, @tool, @args_json, @result_json,
             @is_read_only, @ok, @injection_json, @created_at, @simulated, @trust, @arg_check)`,
  );
  const completeStmt = db.prepare(
    'UPDATE tool_call SET ok = ?, result_json = ?, injection_json = ?, simulated = ? WHERE id = ? RETURNING *',
  );
  const argsStmt = db.prepare('UPDATE tool_call SET args_json = ? WHERE id = ?');
  const toolNamesStmt = db.prepare(
    `SELECT DISTINCT tc.server || '/' || tc.tool AS name
       FROM tool_call tc
       JOIN run r ON r.id = tc.run_id
      WHERE r.thread_id = ?
      ORDER BY name ASC`,
  );

  function get(id: Id): ToolCall | undefined {
    const row = selectOne.get(id) as ToolCallRow | undefined;
    return row ? toToolCall(row) : undefined;
  }

  const outside = db.prepare(
    `SELECT r.bot_id, tc.run_id, tc.server, tc.tool, tc.args_json, tc.created_at
       FROM tool_call tc JOIN run r ON r.id = tc.run_id
      WHERE tc.created_at >= ? AND COALESCE(tc.simulated, 0) = 0
        AND tc.server NOT IN (${[...OWN_TOOL_SERVERS].map((s) => `'${s}'`).join(', ')})
      ORDER BY tc.created_at DESC, tc.rowid DESC`,
  );

  const made = db.prepare(
    `SELECT r.bot_id, tc.run_id, tc.server, tc.tool, tc.args_json, tc.created_at
       FROM tool_call tc JOIN run r ON r.id = tc.run_id
      WHERE tc.created_at >= ? AND COALESCE(tc.simulated, 0) = 0 AND tc.ok = 1
      ORDER BY tc.created_at DESC, tc.rowid DESC
      LIMIT ?`,
  );
  type Called = { bot_id: string; run_id: string; server: string; tool: string; args_json: string; created_at: string };
  const called = (rows: Called[]) => rows.map((r) => ({ botId: r.bot_id, runId: r.run_id, server: r.server, tool: r.tool, argsJson: r.args_json, at: r.created_at }));

  return {
    madeSince(sinceIso, limit) {
      return called(made.all(sinceIso, limit) as Called[]);
    },
    outsideSince(sinceIso) {
      return called(outside.all(sinceIso) as Called[]);
    },
    listByRun(runId) {
      return (selectByRun.all(runId) as ToolCallRow[]).map(toToolCall);
    },
    listByThread(threadId) {
      return (selectByThread.all(threadId) as ToolCallRow[]).map(toToolCall);
    },
    get,
    findByStep(stepId) {
      const row = selectByStep.get(stepId) as ToolCallRow | undefined;
      return row ? toToolCall(row) : undefined;
    },
    setArgs(id, args) {
      argsStmt.run(toJsonText(args), id);
    },
    create(input) {
      const call: ToolCall = {
        id: newId('tc'),
        stepId: input.stepId,
        runId: input.runId,
        server: input.server,
        tool: input.tool,
        argsJson: toJsonText(input.args),
        resultJson: null,
        isReadOnly: input.isReadOnly,
        ok: null,
        injection: null,
        createdAt: nowIso(),
        simulated: false,
        // Decided at capture, by where the result will come from (core/src/review.ts).
        trust: toolTrust(input.server, input.tool),
        ...(input.argCheck ? { argCheck: input.argCheck } : {}),
      };
      insert.run(fromToolCall(call));
      return call;
    },
    complete(id, input) {
      const row = completeStmt.get(
        input.ok ? 1 : 0,
        toJsonText(input.result, 'null'),
        input.injection?.length ? JSON.stringify(input.injection) : null,
        input.simulated ? 1 : 0,
        id,
      ) as ToolCallRow | undefined;
      if (!row) throw new Error(`tool call not found: ${id}`);
      return toToolCall(row);
    },
    toolNamesForThread(threadId) {
      const rows = toolNamesStmt.all(threadId) as Array<{ name: string }>;
      return rows.map((r) => r.name);
    },
  };
}
