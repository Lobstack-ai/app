import type { Database } from 'better-sqlite3';
import {
  EDIT_TEXT_CAP,
  newId,
  nowIso,
  tasteKey,
  type FeedbackEvent,
  type FeedbackKind,
  type Id,
  type ProposedTaste,
  type TasteProposal,
  type TasteStatus,
} from '@harness/core';
import type { FeedbackRepo } from '../types.js';

/*
 * Feedback events and the taste proposed from them (E7, migration 35).
 * Plain rows: an event is a record of something the person did, never
 * rewritten; a proposal moves once, from proposed to kept or dismissed.
 */

interface EventRow {
  id: string;
  kind: string;
  bot_id: string | null;
  message_id: string | null;
  artifact_id: string | null;
  job_id: string | null;
  /** Migration 42. */
  run_id?: string | null;
  text: string;
  before_text: string | null;
  after_text: string | null;
  created_at: string;
  read_at: string | null;
}

interface ProposalRow {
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
}

const toEvent = (r: EventRow): FeedbackEvent => ({
  id: r.id,
  kind: r.kind as FeedbackKind,
  botId: r.bot_id,
  messageId: r.message_id,
  artifactId: r.artifact_id,
  jobId: r.job_id,
  runId: r.run_id ?? null,
  text: r.text,
  ...(r.before_text !== null ? { before: r.before_text } : {}),
  ...(r.after_text !== null ? { after: r.after_text } : {}),
  createdAt: r.created_at,
  readAt: r.read_at,
});

const toProposal = (r: ProposalRow): TasteProposal => {
  let evidence: string[] = [];
  try {
    const v = JSON.parse(r.evidence_json) as unknown;
    if (Array.isArray(v)) evidence = v.map(String);
  } catch {
    evidence = [];
  }
  return {
    id: r.id,
    scope: r.scope === 'user' ? 'user' : 'bot',
    botId: r.bot_id,
    text: r.text,
    evidence,
    source: r.source,
    status: (['proposed', 'kept', 'dismissed'].includes(r.status) ? r.status : 'proposed') as TasteStatus,
    memoryId: r.memory_id,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
  };
};

/**
 * The run a piece of feedback is about (migration 42), from what it points at:
 *
 *   a file          the run that made it
 *   a bot's reply   the run that wrote it
 *   a person's message (a correction)   the bot's latest run in that thread
 *                   that started before the message -- the one being answered
 *   a job           the owner's latest run in the job's thread
 *
 * Null when it points at none of these. Worked out once, when the event is
 * recorded (and by the backfill), so a later run cannot steal it.
 */
export function resolveFeedbackRun(
  db: Database,
  e: { botId?: Id | null; messageId?: Id | null; artifactId?: Id | null; jobId?: Id | null; at: string },
): Id | null {
  if (e.artifactId) {
    const a = db.prepare('SELECT run_id FROM artifact WHERE id = ?').get(e.artifactId) as { run_id: string | null } | undefined;
    if (a?.run_id) return a.run_id;
  }
  if (e.messageId) {
    const own = db.prepare('SELECT id FROM run WHERE message_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1').get(e.messageId) as { id: string } | undefined;
    if (own) return own.id;
    const m = db.prepare('SELECT thread_id, created_at FROM message WHERE id = ?').get(e.messageId) as { thread_id: string; created_at: string } | undefined;
    if (m) {
      const prior = db
        .prepare(
          `SELECT id FROM run WHERE thread_id = ? AND (? IS NULL OR bot_id = ?) AND started_at < ?
            ORDER BY started_at DESC, rowid DESC LIMIT 1`,
        )
        .get(m.thread_id, e.botId ?? null, e.botId ?? null, m.created_at) as { id: string } | undefined;
      if (prior) return prior.id;
    }
  }
  if (e.jobId) {
    const r = db
      .prepare(
        `SELECT r.id FROM job j JOIN run r ON r.thread_id = j.thread_id AND r.bot_id = j.owner_bot_id
          WHERE j.id = ? AND r.started_at <= ? ORDER BY r.started_at DESC, r.rowid DESC LIMIT 1`,
      )
      .get(e.jobId, e.at) as { id: string } | undefined;
    if (r) return r.id;
  }
  return null;
}

export function makeFeedbackRepo(db: Database): FeedbackRepo {
  const insertEvent = db.prepare(
    `INSERT INTO feedback_event (id, kind, bot_id, message_id, artifact_id, job_id, run_id, text, before_text, after_text, created_at)
     VALUES (@id, @kind, @bot_id, @message_id, @artifact_id, @job_id, @run_id, @text, @before_text, @after_text, @created_at)`,
  );
  const selectEvent = db.prepare('SELECT * FROM feedback_event WHERE id = ?');
  const insertProposal = db.prepare(
    `INSERT INTO taste_proposal (id, scope, bot_id, text, evidence_json, source, status, created_at)
     VALUES (@id, @scope, @bot_id, @text, @evidence_json, @source, 'proposed', @created_at)`,
  );
  const selectProposal = db.prepare('SELECT * FROM taste_proposal WHERE id = ?');
  const decideStmt = db.prepare(
    `UPDATE taste_proposal SET status = ?, text = ?, memory_id = ?, decided_at = ? WHERE id = ? AND status = 'proposed' RETURNING *`,
  );
  const cap = (s: string | undefined): string | null => (s === undefined ? null : s.slice(0, EDIT_TEXT_CAP));

  return {
    record(input) {
      const createdAt = nowIso();
      const row: EventRow = {
        id: newId('fbk'),
        kind: input.kind,
        bot_id: input.botId ?? null,
        message_id: input.messageId ?? null,
        artifact_id: input.artifactId ?? null,
        job_id: input.jobId ?? null,
        run_id: input.runId !== undefined ? input.runId : resolveFeedbackRun(db, { ...input, at: createdAt }),
        text: (input.text ?? '').slice(0, 4000),
        before_text: cap(input.before),
        after_text: cap(input.after),
        created_at: createdAt,
        read_at: null,
      };
      insertEvent.run(row);
      return toEvent(row);
    },
    get(id) {
      const r = selectEvent.get(id) as EventRow | undefined;
      return r ? toEvent(r) : undefined;
    },
    list({ botId, unread, limit = 200, ids, kinds } = {}) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (kinds) {
        if (kinds.length === 0) return [];
        where.push(`kind IN (${kinds.map(() => '?').join(',')})`);
        params.push(...kinds);
      }
      if (botId !== undefined) {
        where.push(botId === null ? 'bot_id IS NULL' : 'bot_id = ?');
        if (botId !== null) params.push(botId);
      }
      if (unread) where.push('read_at IS NULL');
      if (ids) {
        if (ids.length === 0) return [];
        where.push(`id IN (${ids.map(() => '?').join(',')})`);
        params.push(...ids);
      }
      const sql = `SELECT * FROM feedback_event ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC LIMIT ?`;
      return (db.prepare(sql).all(...params, limit) as EventRow[]).map(toEvent).reverse();
    },
    markRead(ids) {
      if (ids.length === 0) return;
      const now = nowIso();
      const stmt = db.prepare('UPDATE feedback_event SET read_at = ? WHERE id = ? AND read_at IS NULL');
      db.transaction(() => ids.forEach((id) => stmt.run(now, id)))();
    },
    propose(p: ProposedTaste) {
      const row = {
        id: newId('tst'),
        scope: p.scope,
        bot_id: p.botId,
        text: p.text,
        evidence_json: JSON.stringify(p.evidence),
        source: p.source,
        created_at: nowIso(),
      };
      insertProposal.run(row);
      return toProposal(selectProposal.get(row.id) as ProposalRow);
    },
    proposal(id) {
      const r = selectProposal.get(id) as ProposalRow | undefined;
      return r ? toProposal(r) : undefined;
    },
    proposals({ botId, scope, status } = {}) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (botId) {
        where.push('bot_id = ?');
        params.push(botId);
      }
      if (scope) {
        where.push('scope = ?');
        params.push(scope);
      }
      if (status) {
        where.push('status = ?');
        params.push(status);
      }
      const sql = `SELECT * FROM taste_proposal ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC`;
      return (db.prepare(sql).all(...params) as ProposalRow[]).map(toProposal);
    },
    decide(id, status, opts = {}) {
      const current = selectProposal.get(id) as ProposalRow | undefined;
      if (!current) return undefined;
      const r = decideStmt.get(status, opts.text ?? current.text, opts.memoryId ?? null, nowIso(), id) as ProposalRow | undefined;
      return r ? toProposal(r) : undefined;
    },
    keys() {
      return new Set((db.prepare('SELECT scope, bot_id, text FROM taste_proposal').all() as ProposalRow[]).map((r) => tasteKey(r.scope === 'user' ? 'user' : 'bot', r.bot_id, r.text)));
    },
  };
}
