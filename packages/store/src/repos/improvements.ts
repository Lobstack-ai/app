import type { Database } from 'better-sqlite3';
import {
  EVIDENCE_TYPES,
  IMPROVEMENT_KINDS,
  IMPROVEMENT_STATUSES,
  MEMORY_SCOPES,
  newId,
  nowIso,
  type EvidenceRef,
  type Id,
  type Improvement,
  type ImprovementKind,
  type ImprovementStatus,
  type MemoryScope,
  type ReplaySummary,
} from '@harness/core';
import type { ImprovementRepo, NewImprovement } from '../types.js';

/*
 * Improvements (bots that learn, step 2; migration 43): proposals with
 * evidence, and what became of each. A row is written once as `proposed` and
 * moves once to a decision -- kept, edited (kept with the person's words),
 * rejected or expired -- and a kept one may later be `undone`. Nothing here
 * applies anything: server/src/improvements.ts does, through the memory repo.
 *
 * Times are ISO text in the table, like every other table, and milliseconds in
 * the contract (core/src/improvements.ts), which step 3 also reads.
 */

interface Row {
  id: string;
  bot_id: string | null;
  scope: string;
  scope_id: string | null;
  kind: string;
  target_id: string | null;
  before_text: string | null;
  after_text: string;
  rationale: string;
  evidence_json: string;
  confidence: number;
  source: string;
  status: string;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
  applied_ref: string | null;
  replay_json: string | null;
}

const ms = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

export function parseEvidence(json: string | null | undefined): EvidenceRef[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    if (!Array.isArray(v)) return [];
    return v.flatMap((x): EvidenceRef[] => {
      const o = (x ?? {}) as { type?: unknown; id?: unknown };
      // Taste's own evidence, before migration 43, was bare feedback ids.
      if (typeof x === 'string') return [{ type: 'feedback', id: x }];
      const type = String(o.type) as EvidenceRef['type'];
      return EVIDENCE_TYPES.includes(type) && o.id ? [{ type, id: String(o.id) }] : [];
    });
  } catch {
    return [];
  }
}

function parseReplay(json: string | null): ReplaySummary | null {
  if (!json) return null;
  try {
    const o = JSON.parse(json) as Partial<ReplaySummary>;
    if (typeof o.better !== 'number' || typeof o.of !== 'number') return null;
    return { better: o.better, of: o.of, costUsd: Number(o.costUsd) || 0, reportId: String(o.reportId ?? '') };
  } catch {
    return null;
  }
}

function toImprovement(r: Row): Improvement {
  return {
    id: r.id,
    // A taste for the person, across bots, has no bot: '' keeps the contract's string.
    botId: r.bot_id ?? '',
    scope: (MEMORY_SCOPES as readonly string[]).includes(r.scope) ? (r.scope as MemoryScope) : 'bot',
    scopeId: r.scope_id,
    kind: (IMPROVEMENT_KINDS as readonly string[]).includes(r.kind) ? (r.kind as ImprovementKind) : 'memory_add',
    targetId: r.target_id,
    beforeText: r.before_text,
    afterText: r.after_text,
    rationale: r.rationale,
    evidence: parseEvidence(r.evidence_json),
    confidence: Math.min(1, Math.max(0, Number(r.confidence) || 0)),
    source: r.source === 'review' ? 'review' : 'detector',
    status: (IMPROVEMENT_STATUSES as readonly string[]).includes(r.status) ? (r.status as ImprovementStatus) : 'proposed',
    createdAt: ms(r.created_at) ?? 0,
    decidedAt: ms(r.decided_at),
    decidedBy: r.decided_by,
    appliedRef: r.applied_ref,
    replay: parseReplay(r.replay_json),
  };
}

/** Confidence for a detector's proposal: how much evidence it found, out of five. */
export const detectorConfidence = (evidence: number): number => Math.min(1, Math.max(0.2, evidence / 5));

/**
 * Migration 43: every taste proposal becomes an improvement of kind `taste`.
 * The detector that found it moves to `rationale` (taste shows it as "by the
 * light model" when it was `model`), its feedback ids become typed evidence,
 * and `dismissed` becomes `rejected`. Runs inside the migration.
 */
export function moveTasteToImprovements(db: Database): void {
  const rows = db.prepare('SELECT * FROM taste_proposal').all() as Array<{
    id: string;
    scope: string;
    bot_id: string | null;
    text: string;
    evidence_json: string;
    source: string;
    status: string;
    memory_id: string | null;
    created_at: string;
    decided_at: string | null;
  }>;
  const insert = db.prepare(
    `INSERT INTO improvement (id, bot_id, scope, scope_id, kind, target_id, before_text, after_text, rationale,
                              evidence_json, confidence, source, status, created_at, decided_at, decided_by, applied_ref)
     VALUES (@id, @bot_id, @scope, @scope_id, 'taste', NULL, NULL, @after_text, @rationale,
             @evidence_json, @confidence, 'detector', @status, @created_at, @decided_at, @decided_by, @applied_ref)`,
  );
  for (const r of rows) {
    const evidence = parseEvidence(r.evidence_json);
    const status = r.status === 'dismissed' ? 'rejected' : r.status === 'kept' ? 'kept' : 'proposed';
    insert.run({
      id: r.id,
      bot_id: r.bot_id,
      scope: r.scope === 'user' ? 'user' : 'bot',
      scope_id: r.scope === 'user' ? 'me' : r.bot_id,
      after_text: r.text,
      rationale: r.source,
      evidence_json: JSON.stringify(evidence),
      confidence: detectorConfidence(evidence.length),
      status,
      created_at: r.created_at,
      decided_at: r.decided_at,
      decided_by: r.decided_at ? 'owner' : null,
      applied_ref: r.memory_id,
    });
  }
}

export function makeImprovementRepo(db: Database): ImprovementRepo {
  const insert = db.prepare(
    `INSERT INTO improvement (id, bot_id, scope, scope_id, kind, target_id, before_text, after_text, rationale,
                              evidence_json, confidence, source, status, created_at)
     VALUES (@id, @bot_id, @scope, @scope_id, @kind, @target_id, @before_text, @after_text, @rationale,
             @evidence_json, @confidence, @source, 'proposed', @created_at)`,
  );
  const selectOne = db.prepare('SELECT * FROM improvement WHERE id = ?');
  const decideStmt = db.prepare(
    `UPDATE improvement SET status = @status, after_text = @after_text, decided_at = @decided_at,
                            decided_by = @decided_by, applied_ref = @applied_ref
      WHERE id = @id AND status = 'proposed' RETURNING *`,
  );
  const undoStmt = db.prepare(
    `UPDATE improvement SET status = 'undone' WHERE id = ? AND status IN ('kept', 'edited') RETURNING *`,
  );
  const expireStmt = db.prepare(
    `UPDATE improvement SET status = 'expired', decided_at = @now, decided_by = 'system'
      WHERE status = 'proposed' AND created_at < @before RETURNING *`,
  );

  const get = (id: Id): Improvement | undefined => {
    const r = selectOne.get(id) as Row | undefined;
    return r ? toImprovement(r) : undefined;
  };

  /* What a replay test found (step 3, the join). Any status: a kept card keeps its result. */
  const setReplayStmt = db.prepare('UPDATE improvement SET replay_json = ? WHERE id = ? RETURNING *');

  return {
    get,
    propose(p: NewImprovement) {
      const id = newId(p.kind === 'taste' ? 'tst' : 'imp');
      insert.run({
        id,
        bot_id: p.botId,
        scope: p.scope,
        scope_id: p.scopeId,
        kind: p.kind,
        target_id: p.targetId ?? null,
        before_text: p.beforeText ?? null,
        after_text: p.afterText,
        rationale: p.rationale ?? '',
        evidence_json: JSON.stringify(p.evidence),
        confidence: Math.min(1, Math.max(0, p.confidence)),
        source: p.source,
        created_at: p.createdAt ?? nowIso(),
      });
      return get(id)!;
    },
    list({ botId, statuses, kinds, scope, limit = 200 } = {}) {
      const where: string[] = [];
      const args: unknown[] = [];
      if (botId !== undefined) {
        where.push(botId === null ? 'bot_id IS NULL' : 'bot_id = ?');
        if (botId !== null) args.push(botId);
      }
      if (statuses) {
        if (statuses.length === 0) return [];
        where.push(`status IN (${statuses.map(() => '?').join(',')})`);
        args.push(...statuses);
      }
      if (kinds) {
        if (kinds.length === 0) return [];
        where.push(`kind IN (${kinds.map(() => '?').join(',')})`);
        args.push(...kinds);
      }
      if (scope) {
        where.push('scope = ?');
        args.push(scope);
      }
      const sql = `SELECT * FROM improvement ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                    ORDER BY COALESCE(decided_at, created_at) DESC, rowid DESC LIMIT ?`;
      return (db.prepare(sql).all(...args, limit) as Row[]).map(toImprovement);
    },
    countProposed({ excludeKinds = [] } = {}) {
      const rows = db
        .prepare(
          `SELECT bot_id, COUNT(*) AS n FROM improvement
            WHERE status = 'proposed' AND bot_id IS NOT NULL
              ${excludeKinds.length ? `AND kind NOT IN (${excludeKinds.map(() => '?').join(',')})` : ''}
            GROUP BY bot_id`,
        )
        .all(...excludeKinds) as Array<{ bot_id: string; n: number }>;
      return Object.fromEntries(rows.map((r) => [r.bot_id, r.n]));
    },
    decide(id, status, opts) {
      const current = selectOne.get(id) as Row | undefined;
      if (!current) return undefined;
      const r = decideStmt.get({
        id,
        status,
        after_text: opts.afterText ?? current.after_text,
        decided_at: nowIso(),
        decided_by: opts.decidedBy,
        applied_ref: opts.appliedRef ?? null,
      }) as Row | undefined;
      return r ? toImprovement(r) : undefined;
    },
    markUndone(id) {
      const r = undoStmt.get(id) as Row | undefined;
      return r ? toImprovement(r) : undefined;
    },
    setReplay(id, summary) {
      const r = setReplayStmt.get(JSON.stringify(summary), id) as Row | undefined;
      return r ? toImprovement(r) : undefined;
    },
    expire(beforeIso) {
      return (expireStmt.all({ before: beforeIso, now: nowIso() }) as Row[]).map(toImprovement);
    },
  };
}
