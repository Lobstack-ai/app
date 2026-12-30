import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Approval, type Id } from '@harness/core';
import { fromApproval, toApproval, type ApprovalRow } from '../rows.js';
import type { ApprovalRepo } from '../types.js';

export function makeApprovalRepo(db: Database): ApprovalRepo {
  const selectOne = db.prepare('SELECT * FROM approval WHERE id = ?');
  const selectByRequestId = db.prepare('SELECT * FROM approval WHERE request_id = ?');
  const selectPending = db.prepare(
    "SELECT * FROM approval WHERE state = 'pending' ORDER BY created_at ASC",
  );
  const selectGrantedForBot = db.prepare(
    `SELECT * FROM approval
      WHERE bot_id = ? AND kind = ? AND state = 'granted'
      ORDER BY decided_at DESC, rowid DESC
      LIMIT ?`,
  );
  const selectDecided = db.prepare(
    `SELECT * FROM approval
      WHERE state <> 'pending'
      ORDER BY decided_at DESC, rowid DESC
      LIMIT ?`,
  );
  const stoppedStmt = db.prepare(
    `SELECT json_extract(detail_json, '$.workspaceRule') AS rule, COUNT(*) AS n
       FROM approval
      WHERE state = 'denied' AND decided_by = 'policy' AND created_at >= ?
        AND json_valid(detail_json) AND json_extract(detail_json, '$.workspaceRule') IS NOT NULL
      GROUP BY rule`,
  );
  const selectByRun = db.prepare(
    'SELECT * FROM approval WHERE run_id = ? ORDER BY created_at ASC',
  );
  const selectByThread = db.prepare(
    'SELECT * FROM approval WHERE thread_id = ? ORDER BY created_at ASC',
  );
  const insert = db.prepare(
    `INSERT INTO approval (id, run_id, thread_id, bot_id, request_id, kind, intention, target,
                           detail, detail_json, state, initiator, decided_by,
                           started_by, decided_by_name, decided_via, decided_via_label,
                           irreversible, remember_rule, decided_at, created_at)
     VALUES (@id, @run_id, @thread_id, @bot_id, @request_id, @kind, @intention, @target,
             @detail, @detail_json, @state, @initiator, @decided_by,
             @started_by, @decided_by_name, @decided_via, @decided_via_label,
             @irreversible, @remember_rule, @decided_at, @created_at)`,
  );
  const decideStmt = db.prepare(
    `UPDATE approval SET state = ?, decided_by = ?, decided_by_name = ?, decided_via = ?, decided_via_label = ?,
                         remember_rule = ?, decided_at = ?
      WHERE id = ? RETURNING *`,
  );
  const choiceStmt = db.prepare('UPDATE approval SET choice = ? WHERE id = ? RETURNING *');
  const detailStmt = db.prepare('UPDATE approval SET detail = ?, detail_json = ? WHERE id = ? RETURNING *');
  const rulesStmt = db.prepare(
    `SELECT DISTINCT remember_rule AS rule
       FROM approval
      WHERE bot_id = ? AND state = 'granted'
        AND remember_rule IS NOT NULL AND remember_rule <> ''`,
  );
  const pendingByBotStmt = db.prepare(
    `SELECT bot_id AS botId, COUNT(*) AS n
       FROM approval WHERE state = 'pending' GROUP BY bot_id`,
  );

  function get(id: Id): Approval | undefined {
    const row = selectOne.get(id) as ApprovalRow | undefined;
    return row ? toApproval(row) : undefined;
  }

  function require(id: Id): Approval {
    const approval = get(id);
    if (!approval) throw new Error(`approval not found: ${id}`);
    return approval;
  }

  return {
    get,
    require,
    findByRequestId(requestId) {
      const row = selectByRequestId.get(requestId) as ApprovalRow | undefined;
      return row ? toApproval(row) : undefined;
    },
    listPending() {
      return (selectPending.all() as ApprovalRow[]).map(toApproval);
    },
    /**
     * Every decided state counts: an expired request is as much a part of the
     * record as a granted one. The limit is clamped rather than trusted, so a
     * client cannot ask for the whole table.
     */
    listGrantedForBot(botId, kind, limit = 200) {
      return (selectGrantedForBot.all(botId, kind, Math.min(500, Math.max(1, limit))) as ApprovalRow[]).map(
        toApproval,
      );
    },
    stoppedByRule(sinceIso) {
      return Object.fromEntries((stoppedStmt.all(sinceIso) as { rule: string; n: number }[]).map((r) => [r.rule, r.n]));
    },
    listDecided(limit) {
      const requested = typeof limit === 'number' && Number.isFinite(limit) ? Math.floor(limit) : 50;
      const clamped = Math.min(500, Math.max(1, requested));
      return (selectDecided.all(clamped) as ApprovalRow[]).map(toApproval);
    },
    listByRun(runId) {
      return (selectByRun.all(runId) as ApprovalRow[]).map(toApproval);
    },
    listByThread(threadId) {
      return (selectByThread.all(threadId) as ApprovalRow[]).map(toApproval);
    },
    create(input) {
      const approval: Approval = {
        id: newId('apr'),
        runId: input.runId,
        threadId: input.threadId,
        botId: input.botId,
        requestId: input.requestId,
        kind: input.kind,
        intention: input.intention,
        target: input.target,
        detail: input.detail,
        // Structured detail is optional: `null` when there is nothing to say
        // beyond the pretty-printed string.
        detailJson: input.detailJson ?? null,
        initiator: input.initiator,
        state: 'pending',
        decidedBy: null,
        startedBy: input.startedBy ?? null,
        decidedByName: null,
        decidedVia: null,
        decidedViaLabel: null,
        rememberRule: null,
        // Unknown (null) unless the caller decided it; see `Approval.irreversible`.
        irreversible: typeof input.irreversible === 'boolean' ? input.irreversible : null,
        decidedAt: null,
        createdAt: nowIso(),
      };
      insert.run(fromApproval(approval));
      return approval;
    },
    decide(id, state, decidedBy, rememberRule, decidedByName, via) {
      const current = require(id);
      const rule = rememberRule === undefined ? current.rememberRule : rememberRule;
      const row = decideStmt.get(
        state,
        decidedBy,
        decidedByName ?? null,
        via ? via.kind : null,
        via ? via.label.slice(0, 64) : null,
        rule,
        nowIso(),
        id,
      ) as
        | ApprovalRow
        | undefined;
      if (!row) throw new Error(`approval not found: ${id}`);
      return toApproval(row);
    },
    setChoice(id, choice) {
      const row = choiceStmt.get(choice, id) as ApprovalRow | undefined;
      if (!row) throw new Error(`approval not found: ${id}`);
      return toApproval(row);
    },
    setDetail(id, detail, detailJson) {
      const row = detailStmt.get(detail, detailJson, id) as ApprovalRow | undefined;
      if (!row) throw new Error(`approval not found: ${id}`);
      return toApproval(row);
    },
    /**
     * Only rules the user actually granted count. A denied "always" is not a
     * rule, and a rule from another bot must not widen this one's permissions.
     */
    rememberedRules(botId) {
      const rows = rulesStmt.all(botId) as Array<{ rule: string | null }>;
      const out = new Set<string>();
      for (const r of rows) if (r.rule) out.add(r.rule);
      return out;
    },
    countPendingByBot() {
      const rows = pendingByBotStmt.all() as Array<{ botId: string; n: number }>;
      return new Map(rows.map((r) => [r.botId, r.n] as const));
    },
  };
}
