import type { Database } from 'better-sqlite3';
import { cleanConstraints, nowIso, type Workspace } from '@harness/core';
import { routingJson, toWorkspace, type WorkspaceRow } from '../rows.js';
import type { WorkspaceRepo } from '../types.js';

/**
 * There is exactly one workspace row per database file. Multi-workspace is a
 * multi-file problem, not a multi-row one.
 */
export function makeWorkspaceRepo(db: Database, workspaceId: string): WorkspaceRepo {
  const selectOne = db.prepare('SELECT * FROM workspace WHERE id = ?');
  const update = db.prepare(
    `UPDATE workspace SET name = ?, knowledge_md = ?, memory_budget_chars = ?, logo = ?, bill_to = ?,
                          history_retention_days = ?, astac_runs_days = ?, route_with_model = ?, labs_desktop = ?, desktop_apps_json = ?, labs_payments = ?, labs_learning = ?,
                          labs_learning_improvements = ?, labs_learning_autonomy = ?, routing_json = ?, updated_at = ?
     WHERE id = ? RETURNING *`,
  );

  function get(): Workspace {
    const row = selectOne.get(workspaceId) as WorkspaceRow | undefined;
    if (!row) throw new Error(`workspace not found: ${workspaceId}`);
    return toWorkspace(row);
  }

  return {
    get,
    update(patch) {
      const current = get();
      const row = update.get(
        patch.name ?? current.name,
        patch.knowledgeMd ?? current.knowledgeMd,
        patch.memoryBudgetChars ?? current.memoryBudgetChars,
        // `undefined` keeps it; `null` is "remove the logo" and must reach SQL.
        patch.logo === undefined ? current.logo : patch.logo,
        // Same rule: `null` is "no client" and must reach SQL.
        patch.billTo === undefined ? current.billTo : patch.billTo,
        // `null` is "keep forever" and must reach SQL too.
        patch.historyRetentionDays === undefined ? (current.historyRetentionDays ?? null) : patch.historyRetentionDays,
        (patch.astacRunsDays === undefined ? current.astacRunsDays : patch.astacRunsDays) ?? -1,
        (patch.routeWithModel ?? current.routeWithModel) ? 1 : 0,
        (patch.labsDesktop ?? current.labsDesktop) ? 1 : 0,
        JSON.stringify(patch.desktopApps ?? current.desktopApps ?? []),
        (patch.labsPayments ?? current.labsPayments) ? 1 : 0,
        (patch.labsLearning ?? current.labsLearning ?? true) ? 1 : 0,
        (patch.labsLearningImprovements ?? current.labsLearningImprovements ?? true) ? 1 : 0,
        (patch.labsLearningAutonomy ?? current.labsLearningAutonomy ?? true) ? 1 : 0,
        // `null` is "no limits" and must reach SQL; `undefined` keeps them.
        routingJson(cleanConstraints(patch.modelRouting === undefined ? (current.modelRouting ?? null) : patch.modelRouting)),
        nowIso(),
        workspaceId,
      ) as WorkspaceRow | undefined;
      if (!row) throw new Error(`workspace not found: ${workspaceId}`);
      return toWorkspace(row);
    },
  };
}
