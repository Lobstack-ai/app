import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Id, type Routine } from '@harness/core';
import { fromRoutine, toRoutine, type RoutineRow } from '../rows.js';
import type { RoutineRepo } from '../types.js';

export function makeRoutineRepo(db: Database): RoutineRepo {
  const selectAll = db.prepare('SELECT * FROM routine ORDER BY created_at ASC');
  const selectOne = db.prepare('SELECT * FROM routine WHERE id = ?');
  const selectScheduled = db.prepare(
    `SELECT * FROM routine
      WHERE enabled = 1 AND schedule_cron IS NOT NULL AND schedule_cron <> ''
      ORDER BY next_run_at ASC`,
  );
  const insert = db.prepare(
    `INSERT INTO routine (id, bot_id, name, instruction_md, tool_allowlist, source_thread_id,
                          schedule_cron, enabled, last_run_at, next_run_at, created_at,
                          timezone, post_channel_id, catch_up, steps_json)
     VALUES (@id, @bot_id, @name, @instruction_md, @tool_allowlist, @source_thread_id,
             @schedule_cron, @enabled, @last_run_at, @next_run_at, @created_at,
             @timezone, @post_channel_id, @catch_up, @steps_json)`,
  );
  const updateAll = db.prepare(
    // Every column the patch type admits is written, `bot_id` included --
    // a hand-listed subset is how a caller gets silently ignored.
    `UPDATE routine
        SET bot_id = @bot_id, name = @name, instruction_md = @instruction_md,
            tool_allowlist = @tool_allowlist, source_thread_id = @source_thread_id,
            schedule_cron = @schedule_cron, enabled = @enabled, last_run_at = @last_run_at,
            next_run_at = @next_run_at, timezone = @timezone, post_channel_id = @post_channel_id,
            catch_up = @catch_up, steps_json = @steps_json
      WHERE id = @id RETURNING *`,
  );
  const removeStmt = db.prepare('DELETE FROM routine WHERE id = ?');
  const selectByBot = db.prepare('SELECT * FROM routine WHERE bot_id = ? ORDER BY created_at ASC');

  function get(id: Id): Routine | undefined {
    const row = selectOne.get(id) as RoutineRow | undefined;
    return row ? toRoutine(row) : undefined;
  }

  function require(id: Id): Routine {
    const routine = get(id);
    if (!routine) throw new Error(`routine not found: ${id}`);
    return routine;
  }

  return {
    list() {
      return (selectAll.all() as RoutineRow[]).map(toRoutine);
    },
    get,
    require,
    create(input) {
      const routine: Routine = {
        id: newId('rtn'),
        botId: input.botId,
        name: input.name,
        instructionMd: input.instructionMd,
        toolAllowlist: input.toolAllowlist,
        sourceThreadId: input.sourceThreadId ?? null,
        scheduleCron: input.scheduleCron ?? null,
        enabled: true,
        lastRunAt: null,
        nextRunAt: null,
        createdAt: nowIso(),
        timezone: input.timezone ?? null,
        postChannelId: input.postChannelId ?? null,
        catchUp: input.catchUp ?? 'ask',
        steps: input.steps && input.steps.length > 0 ? input.steps : null,
      };
      insert.run(fromRoutine(routine));
      return routine;
    },
    update(id, patch) {
      const current = require(id);
      // Moving a routine to another bot is a supported edit, so `botId` flows
      // through to the UPDATE like any other field. `id` and `createdAt` do
      // not: the patch type forbids them and the statement never writes them.
      const next: Routine = { ...current, ...patch, id: current.id };
      const row = updateAll.get(fromRoutine(next)) as RoutineRow | undefined;
      if (!row) throw new Error(`routine not found: ${id}`);
      return toRoutine(row);
    },
    remove(id) {
      removeStmt.run(id);
    },
    scheduled() {
      return (selectScheduled.all() as RoutineRow[]).map(toRoutine);
    },
    listByBot(botId) {
      return (selectByBot.all(botId) as RoutineRow[]).map(toRoutine);
    },
  };
}
