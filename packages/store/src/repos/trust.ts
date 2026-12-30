import type { Database } from 'better-sqlite3';
import {
  actionClass,
  localDay,
  newId,
  nowIso,
  shapeLabel,
  shapeOf,
  trustRecord,
  isLiveGrant,
  type AutonomyGrant,
  type CallShape,
  type RevokeReason,
  type TrustObservation,
  type TrustRecord,
  type ApprovalKind,
  type Id,
} from '@harness/core';
import type { AutonomyGrantRepo, StoredTrustRecord, TrustRepo } from '../types.js';

/**
 * Earned autonomy's records (migration 45, core/src/autonomy.ts).
 *
 * `trust_record` is a cache, like `bot_score_day`: every number in it is
 * worked out again from `approval`, `feedback_event`, `run` and `tool_call`
 * whenever one of them changes, never incremented, so it cannot drift.
 */

interface ApprovalRow {
  id: string;
  run_id: string;
  kind: string;
  target: string;
  intention: string;
  detail_json: string | null;
  state: string;
  decided_by: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  created_at: string;
  initiator: string | null;
  outcome: string | null;
}

interface TrustRow {
  bot_id: string;
  fingerprint: string;
  kind: string;
  server: string | null;
  target: string;
  action_class: string;
  label: string;
  approved: number;
  approved_unedited: number;
  edited: number;
  denied: number;
  corrected: number;
  failed_after: number;
  days: number;
  streak: number;
  streak_days: number;
  streak_ids_json: string;
  last_at: string | null;
  last_problem_at: string | null;
  updated_at: string;
}

/** Runs started by outside content: an email or webhook (`event`), another bot (`handoff`, `dispatch`). */
const OUTSIDE_INITIATORS = new Set(['event', 'handoff', 'dispatch']);

const toRecord = (r: TrustRow): StoredTrustRecord => ({
  botId: r.bot_id,
  fingerprint: r.fingerprint,
  kind: r.kind as ApprovalKind,
  server: r.server,
  target: r.target,
  actionClass: r.action_class as StoredTrustRecord['actionClass'],
  label: r.label,
  approved: r.approved,
  approvedUnedited: r.approved_unedited,
  edited: r.edited,
  denied: r.denied,
  corrected: r.corrected,
  failedAfter: r.failed_after,
  days: r.days,
  streak: r.streak,
  streakDays: r.streak_days,
  streakIds: (() => {
    try {
      const v = JSON.parse(r.streak_ids_json) as unknown;
      return Array.isArray(v) ? v.map(String) : [];
    } catch {
      return [];
    }
  })(),
  lastAt: r.last_at,
  lastProblemAt: r.last_problem_at,
  updatedAt: r.updated_at,
});

export function makeTrustRepo(db: Database): TrustRepo {
  const decided = db.prepare(
    `SELECT a.id, a.run_id, a.kind, a.target, a.intention, a.detail_json, a.state, a.decided_by, a.decided_by_name,
            a.decided_at, a.created_at, r.initiator, r.outcome
       FROM approval a LEFT JOIN run r ON r.id = a.run_id
      WHERE a.bot_id = ? AND a.kind = ? AND a.target = ? AND a.state IN ('granted', 'denied') AND a.decided_at IS NOT NULL`,
  );
  /*
   * Did the run read outside content before it asked? A connector, the web or
   * a page -- not the app's own tools or the engine's built-in ones (files and
   * commands on this computer, whose output the exact-shape key already pins
   * the act against), and not the call being approved itself.
   */
  const outsideRead = db.prepare(
    `SELECT 1 FROM tool_call
      WHERE run_id = ? AND trust = 'external' AND server NOT IN ('harness', 'builtin')
        AND NOT (server = ? AND tool = ?) AND created_at <= ? LIMIT 1`,
  );
  const correctedAfter = db.prepare(
    `SELECT 1 FROM feedback_event WHERE run_id = ? AND kind IN ('correction', 'edit', 'reject') AND created_at >= ? LIMIT 1`,
  );
  const upsert = db.prepare(
    `INSERT INTO trust_record (bot_id, fingerprint, kind, server, target, action_class, label, approved, approved_unedited,
                               edited, denied, corrected, failed_after, days, streak, streak_days, streak_ids_json,
                               last_at, last_problem_at, updated_at)
     VALUES (@bot_id, @fingerprint, @kind, @server, @target, @action_class, @label, @approved, @approved_unedited,
             @edited, @denied, @corrected, @failed_after, @days, @streak, @streak_days, @streak_ids_json,
             @last_at, @last_problem_at, @updated_at)
     ON CONFLICT (bot_id, fingerprint) DO UPDATE SET
       kind = excluded.kind, server = excluded.server, target = excluded.target, action_class = excluded.action_class,
       label = excluded.label, approved = excluded.approved, approved_unedited = excluded.approved_unedited,
       edited = excluded.edited, denied = excluded.denied, corrected = excluded.corrected,
       failed_after = excluded.failed_after, days = excluded.days, streak = excluded.streak,
       streak_days = excluded.streak_days, streak_ids_json = excluded.streak_ids_json, last_at = excluded.last_at,
       last_problem_at = excluded.last_problem_at, updated_at = excluded.updated_at`,
  );
  const one = db.prepare('SELECT * FROM trust_record WHERE bot_id = ? AND fingerprint = ?');
  const byBot = db.prepare('SELECT * FROM trust_record WHERE bot_id = ? ORDER BY last_at DESC');
  const inRun = db.prepare(
    `SELECT a.id, a.run_id, a.kind, a.target, a.intention, a.detail_json, a.state, a.decided_by, a.decided_by_name,
            a.decided_at, a.created_at, NULL AS initiator, NULL AS outcome, a.bot_id
       FROM approval a WHERE a.run_id = ? AND a.decided_at IS NOT NULL`,
  );
  const everyShape = db.prepare(
    `SELECT DISTINCT bot_id, kind, target FROM approval WHERE state IN ('granted', 'denied') AND decided_at IS NOT NULL`,
  );
  const shapesOf = db.prepare(
    `SELECT kind, target, detail_json FROM approval WHERE bot_id = ? AND kind = ? AND target = ? AND decided_at IS NOT NULL`,
  );

  /** One decision on this shape, as evidence: or null when it is not one (a policy decision, an expiry). */
  function observe(a: ApprovalRow, shape: CallShape): TrustObservation | null {
    const by = a.decided_by === 'person' ? 'person' : a.decided_by === 'policy' && a.decided_by_name?.startsWith('grant:') ? 'grant' : null;
    if (!by || !a.decided_at) return null;
    const tainted =
      OUTSIDE_INITIATORS.has(a.initiator ?? '') ||
      Boolean(outsideRead.get(a.run_id, shape.server ?? '', shape.target.split(/[./]/).pop() ?? shape.target, a.created_at));
    return {
      approvalId: a.id,
      at: a.decided_at,
      day: localDay(a.decided_at),
      state: a.state === 'denied' ? 'denied' : 'granted',
      by,
      tainted,
      corrected: Boolean(correctedAfter.get(a.run_id, a.decided_at)),
      failed: a.outcome === 'failed',
    };
  }

  function rebuild(botId: Id, shape: CallShape): StoredTrustRecord {
    const rows = (decided.all(botId, shape.kind, shape.target) as ApprovalRow[]).filter(
      (a) => shapeOf({ kind: a.kind as ApprovalKind, target: a.target, detailJson: a.detail_json }).key === shape.key,
    );
    const obs = rows.map((a) => observe(a, shape)).filter((o): o is TrustObservation => o !== null);
    const rec: TrustRecord = trustRecord(obs);
    const latest = [...rows].sort((x, y) => (y.decided_at ?? '').localeCompare(x.decided_at ?? ''))[0];
    upsert.run({
      bot_id: botId,
      fingerprint: shape.key,
      kind: shape.kind,
      server: shape.server,
      target: shape.target,
      action_class: actionClass(shape),
      label: shapeLabel(shape, latest?.intention),
      approved: rec.approved,
      approved_unedited: rec.approvedUnedited,
      edited: rec.edited,
      denied: rec.denied,
      corrected: rec.corrected,
      failed_after: rec.failedAfter,
      days: rec.days,
      streak: rec.streak,
      streak_days: rec.streakDays,
      streak_ids_json: JSON.stringify(rec.streakIds.slice(0, 50)),
      last_at: rec.lastAt,
      last_problem_at: rec.lastProblemAt,
      updated_at: nowIso(),
    });
    return toRecord(one.get(botId, shape.key) as TrustRow);
  }

  return {
    rebuild: (botId, shape) => db.transaction(() => rebuild(botId, shape))(),
    get(botId, fingerprint) {
      const r = one.get(botId, fingerprint) as TrustRow | undefined;
      return r ? toRecord(r) : undefined;
    },
    listByBot: (botId) => (byBot.all(botId) as TrustRow[]).map(toRecord),
    shapesInRun(runId) {
      const out = new Map<string, { botId: Id; shape: CallShape; approvalIds: string[]; grantIds: string[] }>();
      for (const a of inRun.all(runId) as Array<ApprovalRow & { bot_id: string }>) {
        const shape = shapeOf({ kind: a.kind as ApprovalKind, target: a.target, detailJson: a.detail_json });
        const k = `${a.bot_id}\0${shape.key}`;
        const e = out.get(k) ?? { botId: a.bot_id, shape, approvalIds: [], grantIds: [] };
        e.approvalIds.push(a.id);
        if (a.decided_by_name?.startsWith('grant:')) e.grantIds.push(a.decided_by_name.slice('grant:'.length));
        out.set(k, e);
      }
      return [...out.values()];
    },
    rebuildAll() {
      let n = 0;
      db.transaction(() => {
        for (const g of everyShape.all() as Array<{ bot_id: string; kind: string; target: string }>) {
          const seen = new Set<string>();
          for (const r of shapesOf.all(g.bot_id, g.kind, g.target) as Array<{ kind: string; target: string; detail_json: string | null }>) {
            const shape = shapeOf({ kind: r.kind as ApprovalKind, target: r.target, detailJson: r.detail_json });
            if (seen.has(shape.key)) continue;
            seen.add(shape.key);
            rebuild(g.bot_id, shape);
            n++;
          }
        }
      })();
      return n;
    },
  };
}

/* ------------------------------------------------------------------ */
/* Grants                                                              */
/* ------------------------------------------------------------------ */

interface GrantRow {
  id: string;
  bot_id: string;
  fingerprint: string;
  action_class: string;
  label: string;
  attended_only: number;
  granted_at: string;
  granted_by: string | null;
  expires_at: string | null;
  improvement_id: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  uses: number;
}

const toGrant = (r: GrantRow): AutonomyGrant => ({
  id: r.id,
  botId: r.bot_id,
  fingerprint: r.fingerprint,
  actionClass: r.action_class as AutonomyGrant['actionClass'],
  label: r.label,
  attendedOnly: r.attended_only === 1,
  grantedAt: r.granted_at,
  grantedBy: r.granted_by,
  expiresAt: r.expires_at,
  improvementId: r.improvement_id,
  revokedAt: r.revoked_at,
  revokedReason: (r.revoked_reason as RevokeReason | null) ?? null,
  uses: Number(r.uses),
});

export function makeAutonomyGrantRepo(db: Database): AutonomyGrantRepo {
  const insert = db.prepare(
    `INSERT INTO autonomy_grant (id, bot_id, fingerprint, action_class, label, attended_only, granted_at, granted_by,
                                 expires_at, improvement_id, revoked_at, revoked_reason, uses)
     VALUES (@id, @bot_id, @fingerprint, @action_class, @label, @attended_only, @granted_at, @granted_by,
             @expires_at, @improvement_id, NULL, NULL, 0)`,
  );
  const one = db.prepare('SELECT * FROM autonomy_grant WHERE id = ?');
  const forShape = db.prepare(
    'SELECT * FROM autonomy_grant WHERE bot_id = ? AND fingerprint = ? AND revoked_at IS NULL ORDER BY granted_at DESC',
  );
  const byBot = db.prepare('SELECT * FROM autonomy_grant WHERE bot_id = ? ORDER BY granted_at DESC');
  const revokeStmt = db.prepare(
    'UPDATE autonomy_grant SET revoked_at = ?, revoked_reason = ? WHERE id = ? AND revoked_at IS NULL RETURNING *',
  );
  const useStmt = db.prepare('UPDATE autonomy_grant SET uses = uses + 1 WHERE id = ? RETURNING *');
  const unrevokeStmt = db.prepare(
    "UPDATE autonomy_grant SET revoked_at = NULL, revoked_reason = NULL WHERE id = ? AND revoked_reason = 'revoked' RETURNING *",
  );
  const dueStmt = db.prepare(
    'SELECT * FROM autonomy_grant WHERE revoked_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?',
  );

  return {
    create(input) {
      const id = newId('grt');
      insert.run({
        id,
        bot_id: input.botId,
        fingerprint: input.fingerprint,
        action_class: input.actionClass,
        label: input.label,
        attended_only: input.attendedOnly ? 1 : 0,
        granted_at: input.grantedAt ?? nowIso(),
        granted_by: input.grantedBy ?? null,
        expires_at: input.expiresAt ?? null,
        improvement_id: input.improvementId ?? null,
      });
      return toGrant(one.get(id) as GrantRow);
    },
    get(id) {
      const r = one.get(id) as GrantRow | undefined;
      return r ? toGrant(r) : undefined;
    },
    live(botId, fingerprint, now = Date.now()) {
      for (const r of forShape.all(botId, fingerprint) as GrantRow[]) {
        const g = toGrant(r);
        if (isLiveGrant(g, now)) return g;
      }
      return undefined;
    },
    listByBot: (botId) => (byBot.all(botId) as GrantRow[]).map(toGrant),
    revoke(id, reason, at = nowIso()) {
      const r = revokeStmt.get(at, reason, id) as GrantRow | undefined;
      return r ? toGrant(r) : undefined;
    },
    use(id) {
      const r = useStmt.get(id) as GrantRow | undefined;
      return r ? toGrant(r) : undefined;
    },
    unrevoke(id) {
      const r = unrevokeStmt.get(id) as GrantRow | undefined;
      return r ? toGrant(r) : undefined;
    },
    due(now = nowIso()) {
      return (dueStmt.all(now) as GrantRow[]).map(toGrant);
    },
  };
}
