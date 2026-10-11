import type { Database } from 'better-sqlite3';
import {
  CHANGE_KINDS,
  classifyOutcome,
  dayRange,
  localDay,
  nowIso,
  type ApprovalState,
  type BotScoreDay,
  type DayKey,
  type FeedbackKind,
  type Id,
  type RunOutcome,
  type RunStatus,
  type ScoredRun,
} from '@harness/core';
import { resolveFeedbackRun } from './feedback.js';
import type { ScoreRepo } from '../types.js';

/*
 * Run outcomes and the per-bot daily scorecard (bots that learn, phase 1;
 * migration 42). The rules are core/src/outcomes.ts; this gathers the rows
 * they read and keeps `bot_score_day` equal to what those rows say.
 *
 * A DAY IS RECOMPUTED, NEVER INCREMENTED. When anything about a bot's day
 * changes -- a run ends, an edit turns "finished" into "finished with
 * changes", an approval is decided -- the whole row for that bot and day is
 * worked out again from the source rows. "+1" counters drift the first time an
 * outcome changes after it was counted; a recount cannot, and one bot's day is
 * a handful of rows.
 */

interface RunFacts {
  id: string;
  bot_id: string;
  thread_id: string;
  status: string;
  error: string | null;
  ended_at: string | null;
  outcome: string | null;
}

interface DayRow {
  bot_id: string;
  day: string;
  runs: number;
  finished: number;
  finished_with_changes: number;
  denied: number;
  failed: number;
  stopped: number;
  abandoned: number;
  approvals: number;
  approved_unedited: number;
  corrections: number;
  thumbs_up: number;
  thumbs_down: number;
  cost_usd: number;
  active_minutes: number;
}

const toDay = (r: DayRow): BotScoreDay => ({
  botId: r.bot_id,
  day: r.day,
  runs: r.runs,
  finished: r.finished,
  finishedWithChanges: r.finished_with_changes,
  denied: r.denied,
  failed: r.failed,
  stopped: r.stopped,
  abandoned: r.abandoned,
  approvals: r.approvals,
  approvedUnedited: r.approved_unedited,
  corrections: r.corrections,
  thumbsUp: r.thumbs_up,
  thumbsDown: r.thumbs_down,
  costUsd: r.cost_usd,
  activeMinutes: r.active_minutes,
});

const OUTCOME_COLUMN: Record<RunOutcome, keyof DayRow> = {
  finished: 'finished',
  finished_with_changes: 'finished_with_changes',
  denied: 'denied',
  failed: 'failed',
  stopped: 'stopped',
  abandoned: 'abandoned',
};

export function makeScoreRepo(db: Database): ScoreRepo {
  const runFacts = db.prepare('SELECT id, bot_id, thread_id, status, error, ended_at, outcome FROM run WHERE id = ?');
  const toolCalls = db.prepare('SELECT tool, ok FROM tool_call WHERE run_id = ? ORDER BY created_at ASC, rowid ASC');
  const approvals = db.prepare('SELECT state FROM approval WHERE run_id = ?');
  const feedback = db.prepare('SELECT kind FROM feedback_event WHERE run_id = ?');
  const replied = db.prepare(
    `SELECT MIN(created_at) AS at FROM message WHERE thread_id = ? AND author_kind = 'human' AND created_at > ?`,
  );
  const setOutcome = db.prepare('UPDATE run SET outcome = ? WHERE id = ?');
  const pending = db.prepare(
    `SELECT id FROM run WHERE outcome IS NULL AND ended_at IS NOT NULL AND (? IS NULL OR thread_id = ?)`,
  );

  const dayRuns = db.prepare(
    `SELECT outcome, COUNT(*) AS n, COALESCE(SUM(cost_usd), 0) AS usd,
            COALESCE(SUM((julianday(ended_at) - julianday(started_at)) * 1440), 0) AS minutes
       FROM run
      WHERE bot_id = ? AND ended_at >= ? AND ended_at < ? AND dry_run = 0 AND outcome IS NOT NULL
      GROUP BY outcome`,
  );
  const dayApprovals = db.prepare(
    `SELECT COUNT(*) AS n FROM approval
      WHERE bot_id = ? AND decided_by = 'person' AND state IN ('granted', 'denied')
        AND decided_at >= ? AND decided_at < ?`,
  );
  const dayFeedback = db.prepare(
    `SELECT kind, COUNT(*) AS n FROM feedback_event WHERE bot_id = ? AND created_at >= ? AND created_at < ? GROUP BY kind`,
  );
  const upsert = db.prepare(
    `INSERT INTO bot_score_day (bot_id, day, runs, finished, finished_with_changes, denied, failed, stopped, abandoned,
                                approvals, approved_unedited, corrections, thumbs_up, thumbs_down, cost_usd, active_minutes)
     VALUES (@bot_id, @day, @runs, @finished, @finished_with_changes, @denied, @failed, @stopped, @abandoned,
             @approvals, @approved_unedited, @corrections, @thumbs_up, @thumbs_down, @cost_usd, @active_minutes)
     ON CONFLICT (bot_id, day) DO UPDATE SET
       runs = excluded.runs, finished = excluded.finished, finished_with_changes = excluded.finished_with_changes,
       denied = excluded.denied, failed = excluded.failed, stopped = excluded.stopped, abandoned = excluded.abandoned,
       approvals = excluded.approvals, approved_unedited = excluded.approved_unedited, corrections = excluded.corrections,
       thumbs_up = excluded.thumbs_up, thumbs_down = excluded.thumbs_down, cost_usd = excluded.cost_usd,
       active_minutes = excluded.active_minutes`,
  );
  const dropDay = db.prepare('DELETE FROM bot_score_day WHERE bot_id = ? AND day = ?');
  const selectDays = db.prepare('SELECT * FROM bot_score_day WHERE bot_id = ? AND day >= ? AND day <= ? ORDER BY day ASC');
  const recent = db.prepare(
    `SELECT id, thread_id, prompt, started_at, ended_at, outcome, cost_usd FROM run
      WHERE bot_id = ? AND dry_run = 0 AND ended_at IS NOT NULL
      ORDER BY ended_at DESC, rowid DESC LIMIT ?`,
  );

  /** The outcome the rows say, without writing it. */
  function classify(r: RunFacts, now: string): RunOutcome | null {
    const calls = (toolCalls.all(r.id) as Array<{ tool: string; ok: number | null }>).map((c) => ({
      tool: c.tool,
      ok: c.ok === null ? null : c.ok === 1,
    }));
    const states = approvals.all(r.id) as Array<{ state: ApprovalState }>;
    const kinds = feedback.all(r.id) as Array<{ kind: FeedbackKind }>;
    const repliedAt = r.ended_at ? ((replied.get(r.thread_id, r.ended_at) as { at: string | null }).at ?? null) : null;
    return classifyOutcome(
      { status: r.status as RunStatus, error: r.error, endedAt: r.ended_at },
      calls,
      states,
      kinds,
      { repliedAt, now },
    );
  }

  function rollDay(botId: Id, day: DayKey): BotScoreDay | null {
    const { from, to } = dayRange(day);
    const row: DayRow = {
      bot_id: botId,
      day,
      runs: 0,
      finished: 0,
      finished_with_changes: 0,
      denied: 0,
      failed: 0,
      stopped: 0,
      abandoned: 0,
      approvals: 0,
      approved_unedited: 0,
      corrections: 0,
      thumbs_up: 0,
      thumbs_down: 0,
      cost_usd: 0,
      active_minutes: 0,
    };
    for (const g of dayRuns.all(botId, from, to) as Array<{ outcome: RunOutcome; n: number; usd: number; minutes: number }>) {
      const col = OUTCOME_COLUMN[g.outcome];
      if (!col) continue;
      (row[col] as number) += g.n;
      row.runs += g.n;
      row.cost_usd += g.usd;
      row.active_minutes += g.minutes;
    }
    row.approvals = (dayApprovals.get(botId, from, to) as { n: number }).n;
    for (const g of dayFeedback.all(botId, from, to) as Array<{ kind: FeedbackKind; n: number }>) {
      if (g.kind === 'sent_unedited') row.approved_unedited += g.n;
      else if (g.kind === 'thumb_up') row.thumbs_up += g.n;
      else if (g.kind === 'thumb_down') row.thumbs_down += g.n;
      else if (CHANGE_KINDS.has(g.kind)) row.corrections += g.n;
    }
    row.cost_usd = Math.round(row.cost_usd * 1_000_000) / 1_000_000;
    row.active_minutes = Math.round(row.active_minutes * 100) / 100;
    const empty = row.runs === 0 && row.approvals === 0 && row.approved_unedited === 0 && row.corrections === 0 && row.thumbs_up === 0 && row.thumbs_down === 0;
    if (empty) {
      dropDay.run(botId, day);
      return null;
    }
    upsert.run(row);
    return toDay(row);
  }

  function settle(runId: Id, now = nowIso()): { botId: Id; outcome: RunOutcome | null; changed: boolean } | undefined {
    const r = runFacts.get(runId) as RunFacts | undefined;
    if (!r) return undefined;
    const outcome = classify(r, now);
    const changed = outcome !== (r.outcome ?? null);
    if (changed) setOutcome.run(outcome, r.id);
    if (r.ended_at) rollDay(r.bot_id, localDay(r.ended_at));
    return { botId: r.bot_id, outcome, changed };
  }

  return {
    settle: (runId, now) => db.transaction(() => settle(runId, now))(),

    settlePending(now = nowIso(), threadId = null) {
      return db.transaction(() => {
        const changed = new Set<Id>();
        for (const { id } of pending.all(threadId, threadId) as Array<{ id: string }>) {
          const s = settle(id, now);
          if (s?.changed) changed.add(s.botId);
        }
        return [...changed];
      })();
    },

    rollDay: (botId, day) => db.transaction(() => rollDay(botId, day))(),

    days(botId, from, to) {
      return (selectDays.all(botId, from, to) as DayRow[]).map(toDay);
    },

    recentRuns(botId, limit = 20) {
      return (
        recent.all(botId, limit) as Array<{
          id: string;
          thread_id: string;
          prompt: string;
          started_at: string;
          ended_at: string | null;
          outcome: string | null;
          cost_usd: number;
        }>
      ).map(
        (r): ScoredRun => ({
          runId: r.id,
          threadId: r.thread_id,
          prompt: (r.prompt.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, 200),
          startedAt: r.started_at,
          endedAt: r.ended_at,
          outcome: (r.outcome as RunOutcome | null) ?? null,
          costUsd: r.cost_usd,
        }),
      );
    },

    /**
     * Everything again, from the source rows: each feedback event's run, every
     * ended run's outcome, and every bot-day. The open that applies migration
     * 41 runs it, so a database from before it has a scorecard for its whole
     * history -- the last 30 days included -- from the moment it opens.
     */
    rebuild(now = nowIso()) {
      return db.transaction(() => {
        const unlinked = db
          .prepare('SELECT id, bot_id, message_id, artifact_id, job_id, created_at FROM feedback_event WHERE run_id IS NULL')
          .all() as Array<{ id: string; bot_id: string | null; message_id: string | null; artifact_id: string | null; job_id: string | null; created_at: string }>;
        const link = db.prepare('UPDATE feedback_event SET run_id = ? WHERE id = ?');
        for (const e of unlinked) {
          const runId = resolveFeedbackRun(db, { botId: e.bot_id, messageId: e.message_id, artifactId: e.artifact_id, jobId: e.job_id, at: e.created_at });
          if (runId) link.run(runId, e.id);
        }

        const runs = db.prepare('SELECT id, bot_id, thread_id, status, error, ended_at, outcome FROM run WHERE ended_at IS NOT NULL').all() as RunFacts[];
        const days = new Set<string>();
        for (const r of runs) {
          const outcome = classify(r, now);
          if (outcome !== (r.outcome ?? null)) setOutcome.run(outcome, r.id);
          days.add(`${r.bot_id}\u0000${localDay(r.ended_at!)}`);
        }
        for (const a of db.prepare(`SELECT bot_id, decided_at FROM approval WHERE decided_by = 'person' AND decided_at IS NOT NULL`).all() as Array<{ bot_id: string; decided_at: string }>) {
          days.add(`${a.bot_id}\u0000${localDay(a.decided_at)}`);
        }
        for (const f of db.prepare('SELECT bot_id, created_at FROM feedback_event WHERE bot_id IS NOT NULL').all() as Array<{ bot_id: string; created_at: string }>) {
          days.add(`${f.bot_id}\u0000${localDay(f.created_at)}`);
        }

        db.prepare('DELETE FROM bot_score_day').run();
        for (const key of days) {
          const [botId, day] = key.split('\u0000') as [string, string];
          rollDay(botId, day);
        }
        return { runs: runs.length, days: days.size };
      })();
    },
  };
}
