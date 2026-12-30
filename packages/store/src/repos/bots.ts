import type { Database } from 'better-sqlite3';
import { DEFAULT_MODEL_POLICY, newId, normalizeBotRuntime, nowIso, type Bot, type Id } from '@harness/core';
import { boolToInt, fromBot, toBot, toJsonText, type BotRow } from '../rows.js';
import type { BotRepo } from '../types.js';

export function makeBotRepo(db: Database, workspaceId: string): BotRepo {
  const selectAll = db.prepare(
    'SELECT * FROM bot WHERE workspace_id = ? ORDER BY created_at ASC',
  );
  const selectActive = db.prepare(
    'SELECT * FROM bot WHERE workspace_id = ? AND archived = 0 ORDER BY created_at ASC',
  );
  const selectOne = db.prepare('SELECT * FROM bot WHERE id = ?');
  const selectByName = db.prepare(
    'SELECT * FROM bot WHERE workspace_id = ? AND name = ? COLLATE NOCASE LIMIT 1',
  );
  const insert = db.prepare(
    `INSERT INTO bot (id, workspace_id, name, role, system_prompt, profile_md,
                      model_policy, connector_ids, skill_ids, approval_policy, budget_usd,
                      repo_id, avatar, bill_to, thinking_default, learning_enabled, learning_budget_usd,
                      autonomy_enabled, approval_rules, tools_off, access_json, paused, routing_json, runtime, archived, created_at, updated_at)
     VALUES (@id, @workspace_id, @name, @role, @system_prompt, @profile_md,
             @model_policy, @connector_ids, @skill_ids, @approval_policy, @budget_usd,
             @repo_id, @avatar, @bill_to, @thinking_default, @learning_enabled, @learning_budget_usd,
             @autonomy_enabled, @approval_rules, @tools_off, @access_json, @paused, @routing_json, @runtime, @archived, @created_at, @updated_at)`,
  );
  const updateAll = db.prepare(
    `UPDATE bot SET name = @name, role = @role, system_prompt = @system_prompt,
                    profile_md = @profile_md, model_policy = @model_policy,
                    connector_ids = @connector_ids, skill_ids = @skill_ids,
                    approval_policy = @approval_policy, budget_usd = @budget_usd,
                    repo_id = @repo_id, avatar = @avatar, bill_to = @bill_to,
                    thinking_default = @thinking_default, learning_enabled = @learning_enabled,
                    learning_budget_usd = @learning_budget_usd, autonomy_enabled = @autonomy_enabled,
                    approval_rules = @approval_rules, tools_off = @tools_off, access_json = @access_json, paused = @paused, routing_json = @routing_json, runtime = @runtime, archived = @archived,
                    updated_at = @updated_at
     WHERE id = @id RETURNING *`,
  );
  const archiveOne = db.prepare('UPDATE bot SET archived = 1, updated_at = ? WHERE id = ?');
  /**
   * Concatenation in SQL, not read-modify-write in JS: the `remember` tool can
   * fire several times inside one turn.
   */
  const appendProfileStmt = db.prepare(
    `UPDATE bot
        SET profile_md = CASE WHEN profile_md = '' THEN @line ELSE profile_md || char(10) || @line END,
            updated_at = @updated_at
      WHERE id = @id RETURNING *`,
  );

  function get(id: Id): Bot | undefined {
    const row = selectOne.get(id) as BotRow | undefined;
    return row ? toBot(row) : undefined;
  }

  function require(id: Id): Bot {
    const bot = get(id);
    if (!bot) throw new Error(`bot not found: ${id}`);
    return bot;
  }

  return {
    list(opts) {
      const stmt = opts?.includeArchived ? selectAll : selectActive;
      return (stmt.all(workspaceId) as BotRow[]).map(toBot);
    },
    get,
    require,
    findByName(name) {
      const row = selectByName.get(workspaceId, name) as BotRow | undefined;
      return row ? toBot(row) : undefined;
    },
    create(input) {
      const now = nowIso();
      const bot: Bot = normalizeBotRuntime({
        id: newId('bot'),
        workspaceId,
        name: input.name,
        role: input.role,
        systemPrompt: input.systemPrompt,
        profileMd: '',
        modelPolicy: input.modelPolicy ?? { ...DEFAULT_MODEL_POLICY },
        runtime: input.runtime ?? null,
        connectorIds: input.connectorIds ?? [],
        skillIds: input.skillIds ?? [],
        approvalPolicy: input.approvalPolicy ?? 'ask_on_write',
        budgetUsd: 0,
        repoId: null,
        avatar: input.avatar ?? null,
        billTo: null,
        thinkingDefault: null,
        approvalRules: [],
        toolsOff: [],
        archived: false,
        createdAt: now,
        updatedAt: now,
      } as Bot);
      insert.run(fromBot(bot));
      return bot;
    },
    update(id, patch) {
      const current = require(id);
      /*
       * A patch that sets the model policy without saying the runtime speaks
       * the old way (a pack, a tool, the API): its `primary` says the runtime
       * too -- an agent program there is the runtime, a model there means the
       * workspace's, exactly as before migration 60. A runtime in the patch wins.
       */
      const next: Bot = normalizeBotRuntime({
        ...current,
        ...patch,
        ...(patch.modelPolicy && patch.runtime === undefined ? { runtime: null } : {}),
        // Never let a patch rewrite identity or creation time.
        id: current.id,
        workspaceId: current.workspaceId,
        createdAt: current.createdAt,
        updatedAt: nowIso(),
      });
      const row = updateAll.get({
        ...fromBot(next),
        model_policy: toJsonText(next.modelPolicy),
        connector_ids: toJsonText(next.connectorIds, '[]'),
        skill_ids: toJsonText(next.skillIds, '[]'),
        archived: boolToInt(next.archived),
      }) as BotRow | undefined;
      if (!row) throw new Error(`bot not found: ${id}`);
      return toBot(row);
    },
    archive(id) {
      archiveOne.run(nowIso(), id);
    },
    lastReviewAt(id) {
      return (db.prepare('SELECT last_review_at AS t FROM bot WHERE id = ?').get(id) as { t: string | null } | undefined)?.t ?? null;
    },
    markReviewed(id, at) {
      db.prepare('UPDATE bot SET last_review_at = ? WHERE id = ?').run(at, id);
    },
    appendProfile(id, line) {
      const row = appendProfileStmt.get({ id, line, updated_at: nowIso() }) as BotRow | undefined;
      if (!row) throw new Error(`bot not found: ${id}`);
      return toBot(row);
    },
  };
}
