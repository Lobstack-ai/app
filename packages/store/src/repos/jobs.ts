import type { Database } from 'better-sqlite3';
import {
  JOB_STATUSES,
  canMoveJob,
  jobIsFinal,
  newId,
  nowIso,
  type Id,
  type Job,
  type JobOrigin,
  type JobPlan,
  type JobStatus,
} from '@harness/core';
import type { JobRepo } from '../types.js';

interface JobRow {
  id: string;
  title: string;
  brief: string;
  owner_bot_id: string;
  thread_id: string | null;
  origin_thread_id: string | null;
  origin_message_id: string | null;
  origin: string;
  from_bot_id: string | null;
  status: string;
  plan_json: string | null;
  auto_approve_plan: number;
  plan_approved_at: string | null;
  result_summary: string | null;
  review_note: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

const ORIGINS: readonly JobOrigin[] = ['person', 'bot', 'routine', 'trigger'];

function parsePlan(raw: string | null): JobPlan | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as JobPlan;
    return Array.isArray(p?.steps) ? p : null;
  } catch {
    return null;
  }
}

function toJob(r: JobRow): Job {
  return {
    id: r.id,
    title: r.title,
    brief: r.brief,
    ownerBotId: r.owner_bot_id,
    threadId: r.thread_id ?? '',
    originThreadId: r.origin_thread_id,
    originMessageId: r.origin_message_id,
    origin: (ORIGINS as readonly string[]).includes(r.origin) ? (r.origin as JobOrigin) : 'person',
    fromBotId: r.from_bot_id,
    status: (JOB_STATUSES as readonly string[]).includes(r.status) ? (r.status as JobStatus) : 'failed',
    plan: parsePlan(r.plan_json),
    autoApprovePlan: r.auto_approve_plan === 1,
    planApprovedAt: r.plan_approved_at,
    resultSummary: r.result_summary,
    reviewNote: r.review_note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    finishedAt: r.finished_at,
  };
}

/** A move the job's rules do not allow. The message is for the person. */
export class JobMoveError extends Error {}

/**
 * Delegated jobs. Every status change goes through `move`, which refuses any
 * transition `canMoveJob` does not allow -- so a double click, a stale window
 * or a bot calling the wrong tool cannot skip the plan or the review.
 */
export function makeJobRepo(db: Database): JobRepo {
  const insert = db.prepare(
    `INSERT INTO job (id, title, brief, owner_bot_id, thread_id, origin_thread_id, origin_message_id, origin,
                      from_bot_id, status, plan_json, auto_approve_plan, created_at, updated_at)
     VALUES (@id, @title, @brief, @owner_bot_id, @thread_id, @origin_thread_id, @origin_message_id, @origin,
             @from_bot_id, @status, NULL, @auto_approve_plan, @created_at, @updated_at)`,
  );
  const selectOne = db.prepare('SELECT * FROM job WHERE id = ?');
  const selectByThread = db.prepare('SELECT * FROM job WHERE thread_id = ? ORDER BY created_at DESC LIMIT 1');

  function get(id: Id): Job | undefined {
    const r = selectOne.get(id) as JobRow | undefined;
    return r ? toJob(r) : undefined;
  }
  function req(id: Id): Job {
    const j = get(id);
    if (!j) throw new JobMoveError('That job no longer exists.');
    return j;
  }
  function write(id: Id, cols: Record<string, unknown>): Job {
    const keys = Object.keys(cols);
    db.prepare(`UPDATE job SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_at = @__now WHERE id = @__id`).run({
      ...cols,
      __now: nowIso(),
      __id: id,
    });
    return req(id);
  }

  return {
    get,
    forThread(threadId) {
      const r = selectByThread.get(threadId) as JobRow | undefined;
      return r ? toJob(r) : undefined;
    },
    list(filter = {}) {
      const where: string[] = [];
      const args: unknown[] = [];
      if (filter.originThreadId) { where.push('origin_thread_id = ?'); args.push(filter.originThreadId); }
      if (filter.botId) { where.push('owner_bot_id = ?'); args.push(filter.botId); }
      if (filter.open) where.push(`status NOT IN ('done','discarded','cancelled','failed')`);
      const sql = `SELECT * FROM job ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT ${Math.max(1, Math.min(500, filter.limit ?? 200))}`;
      return (db.prepare(sql).all(...args) as JobRow[]).map(toJob);
    },
    create(input) {
      const now = nowIso();
      const id = newId('job');
      insert.run({
        id,
        title: input.title,
        brief: input.brief,
        owner_bot_id: input.ownerBotId,
        thread_id: input.threadId,
        origin_thread_id: input.originThreadId ?? null,
        origin_message_id: null,
        origin: input.origin,
        from_bot_id: input.fromBotId ?? null,
        status: input.status ?? 'planning',
        auto_approve_plan: input.autoApprovePlan ? 1 : 0,
        created_at: now,
        updated_at: now,
      });
      return req(id);
    },
    setOriginMessage(id, messageId) {
      return write(id, { origin_message_id: messageId });
    },
    move(id, to, extra = {}) {
      return db.transaction((): Job => {
        const job = req(id);
        if (job.status === to && !extra.force) return job;
        if (!canMoveJob(job.status, to)) {
          throw new JobMoveError(`This job is ${job.status.replace('_', ' ')}, so it cannot be ${to.replace('_', ' ')} now.`);
        }
        const cols: Record<string, unknown> = { status: to };
        if (to === 'running' && job.status === 'awaiting_plan') cols.plan_approved_at = nowIso();
        if (to === 'running' && job.status === 'planning' && job.autoApprovePlan) cols.plan_approved_at = nowIso();
        if (jobIsFinal(to)) cols.finished_at = nowIso();
        if (extra.resultSummary !== undefined) cols.result_summary = extra.resultSummary;
        if (extra.reviewNote !== undefined) cols.review_note = extra.reviewNote;
        if (extra.plan !== undefined) cols.plan_json = extra.plan ? JSON.stringify(extra.plan) : null;
        return write(id, cols);
      })();
    },
    setPlan(id, plan) {
      return write(id, { plan_json: plan ? JSON.stringify(plan) : null });
    },
  };
}
