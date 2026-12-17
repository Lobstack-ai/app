import type { Database } from 'better-sqlite3';
import {
  clientTagFor,
  newId,
  toMicros,
  nowIso,
  type Id,
  type LedgerRun,
  type Run,
  type RunStatus,
} from '@harness/core';
import { fromRun, toRun, type RunRow } from '../rows.js';
import type { RunRepo } from '../types.js';

export function makeRunRepo(db: Database): RunRepo {
  const selectOne = db.prepare('SELECT * FROM run WHERE id = ?');
  const selectByThread = db.prepare(
    // Ties on the timestamp are common (runs are cheap to start), and the id is
    // a random uuid, so insertion order is the only meaningful tie-break.
    'SELECT * FROM run WHERE thread_id = ? ORDER BY started_at ASC, rowid ASC',
  );
  const selectActive = db.prepare(
    // A run that ran on another computer (account sync, migration 59) is not active here.
    `SELECT * FROM run WHERE status IN ('running', 'awaiting_approval') AND synced_from IS NULL ORDER BY started_at ASC`,
  );
  const insert = db.prepare(
    `INSERT INTO run (id, message_id, thread_id, bot_id, status, prompt, error,
                      tokens_in, tokens_out, tokens_cached, cost_usd, started_at, ended_at,
                      routine_id, initiator, started_by, client, effort, workflow_run_id, dry_run)
     VALUES (@id, @message_id, @thread_id, @bot_id, @status, @prompt, @error,
             @tokens_in, @tokens_out, @tokens_cached, @cost_usd, @started_at, @ended_at,
             @routine_id, @initiator, @started_by, @client, @effort, @workflow_run_id, @dry_run)`,
  );
  const setStatusStmt = db.prepare(
    'UPDATE run SET status = ?, error = ? WHERE id = ? RETURNING *',
  );
  const finishStmt = db.prepare(
    'UPDATE run SET status = ?, error = ?, ended_at = ? WHERE id = ? RETURNING *',
  );
  /** Incremented in SQL so concurrent step completions cannot lose an update. */
  const addUsageStmt = db.prepare(
    `UPDATE run
        SET tokens_in = tokens_in + @tokens_in,
            tokens_out = tokens_out + @tokens_out,
            tokens_cached = tokens_cached + @tokens_cached,
            tokens_cache_write = tokens_cache_write + @tokens_cache_write,
            cost_usd = cost_usd + @cost_usd,
            route_json = COALESCE(@route_json, route_json)
      WHERE id = @id RETURNING *`,
  );
  /*
   * Summed in whole millionths of a dollar, per run, in JS -- with the same
   * `toMicros` the run ledger and its CSV use. A float SUM in SQL and a sum of
   * rounded run amounts can differ in the sixth decimal, and "the ledger for
   * this month" and "Spend for this month" must be the same number, not two
   * numbers that agree to the cent.
   */
  const endedByBotStmt = db.prepare(
    `SELECT * FROM run WHERE bot_id = ? AND dry_run = 0 AND ended_at IS NOT NULL
      ORDER BY started_at DESC, rowid DESC LIMIT ?`,
  );
  /* Spend is this computer's: a run that ran on another one (synced_from) is counted there. */
  const spendByBotStmt = db.prepare('SELECT bot_id AS botId, cost_usd AS usd FROM run WHERE started_at >= ? AND synced_from IS NULL');

  const spendSinceStmt = db.prepare(
    'SELECT COALESCE(SUM(cost_usd), 0) AS usd FROM run WHERE started_at >= ? AND synced_from IS NULL',
  );
  const finishedSinceStmt = db.prepare(
    `SELECT * FROM run
      WHERE ended_at IS NOT NULL AND ended_at >= ? AND status IN ('done', 'failed', 'cancelled', 'blocked')
      ORDER BY ended_at DESC, rowid DESC LIMIT ?`,
  );
  const finishedSinceByBotStmt = db.prepare(
    `SELECT * FROM run
      WHERE bot_id = ? AND ended_at IS NOT NULL AND ended_at >= ? AND status IN ('done', 'failed', 'cancelled', 'blocked')
      ORDER BY ended_at DESC, rowid DESC LIMIT ?`,
  );
  const realTaskStmt = db.prepare(
    `SELECT COUNT(*) AS n FROM run r
      WHERE r.status = 'done' AND r.initiator = 'person'
        AND (EXISTS (SELECT 1 FROM tool_call c WHERE c.run_id = r.id)
          OR EXISTS (SELECT 1 FROM artifact a WHERE a.run_id = r.id))`,
  );

  /*
   * The ledger. `cost_usd` and `started_at` are exactly what `spendByBot`
   * reads, which is what makes a month here equal to the month in Spend.
   * A run is `metered` only when every model call in it was; one estimated
   * call makes it estimated, and a run with no model call has no label.
   */
  const ledgerStmt = db.prepare(
    `SELECT r.*, COALESCE(b.name, 'A deleted agent') AS bot_name,
            (SELECT t.title FROM thread t WHERE t.id = r.thread_id) AS thread_title,
            (SELECT COUNT(*) FROM step s WHERE s.run_id = r.id) AS step_count,
            (SELECT COUNT(*) FROM step s
              WHERE s.run_id = r.id AND s.model IS NOT NULL AND s.model <> '') AS model_steps,
            (SELECT COUNT(*) FROM step s
              WHERE s.run_id = r.id AND s.model IS NOT NULL AND s.model <> ''
                AND s.cost_basis = 'metered') AS metered_steps,
            (SELECT COUNT(*) FROM step s
              WHERE s.run_id = r.id AND s.model IS NOT NULL AND s.model <> ''
                AND s.cost_basis = 'local') AS local_steps
       FROM run r LEFT JOIN bot b ON b.id = r.bot_id
      WHERE (@from IS NULL OR r.started_at >= @from)
        AND (@to IS NULL OR r.started_at < @to)
        AND (@bot_id IS NULL OR r.bot_id = @bot_id)
        AND (@status IS NULL OR r.status = @status)
        AND (@no_client = 0 OR r.client IS NULL)
        AND r.synced_from IS NULL
      ORDER BY r.started_at DESC, r.rowid DESC`,
  );
  const clientsStmt = db.prepare(
    `SELECT DISTINCT client FROM run WHERE client IS NOT NULL AND client <> '' ORDER BY client COLLATE NOCASE`,
  );

  function get(id: Id): Run | undefined {
    const row = selectOne.get(id) as RunRow | undefined;
    return row ? toRun(row) : undefined;
  }

  function require(id: Id): Run {
    const run = get(id);
    if (!run) throw new Error(`run not found: ${id}`);
    return run;
  }

  function updated(row: RunRow | undefined, id: Id): Run {
    if (!row) throw new Error(`run not found: ${id}`);
    return toRun(row);
  }

  return {
    get,
    require,
    listByThread(threadId) {
      return (selectByThread.all(threadId) as RunRow[]).map(toRun);
    },
    create(input) {
      const run: Run = {
        id: newId('run'),
        messageId: input.messageId,
        threadId: input.threadId,
        botId: input.botId,
        status: 'queued',
        prompt: input.prompt,
        error: null,
        tokensIn: 0,
        tokensOut: 0,
        tokensCached: 0,
        costUsd: 0,
        startedAt: nowIso(),
        endedAt: null,
        routineId: input.routineId ?? null,
        initiator: input.initiator,
        startedBy: input.startedBy ?? null,
        client: input.client ?? null,
        effort: input.effort ?? null,
        workflowRunId: input.workflowRunId ?? null,
        dryRun: input.dryRun ?? false,
      };
      insert.run(fromRun(run));
      return run;
    },
    setStatus(id, status, error) {
      const current = require(id);
      return updated(
        setStatusStmt.get(status, error === undefined ? current.error : error, id) as
          | RunRow
          | undefined,
        id,
      );
    },
    addUsage(id, u) {
      return updated(
        addUsageStmt.get({
          id,
          tokens_in: u.tokensIn,
          tokens_out: u.tokensOut,
          tokens_cached: u.tokensCached,
          tokens_cache_write: u.tokensCacheWrite ?? 0,
          cost_usd: u.costUsd,
          // The latest call's route replaces the last: the call that wrote the reply is the last one.
          route_json: u.route ? JSON.stringify(u.route) : null,
        }) as RunRow | undefined,
        id,
      );
    },
    finish(id, status: Extract<RunStatus, 'done' | 'failed' | 'cancelled'>, error) {
      const current = require(id);
      return updated(
        finishStmt.get(status, error === undefined ? current.error : error, nowIso(), id) as
          | RunRow
          | undefined,
        id,
      );
    },
    active() {
      return (selectActive.all() as RunRow[]).map(toRun);
    },
    spendSince(sinceIso) {
      return (spendSinceStmt.get(sinceIso) as { usd: number }).usd ?? 0;
    },
    finishedSince(sinceIso, limit, botId) {
      const rows = botId ? finishedSinceByBotStmt.all(botId, sinceIso, limit) : finishedSinceStmt.all(sinceIso, limit);
      return (rows as RunRow[]).map(toRun);
    },
    endedByBot(botId, limit) {
      return (endedByBotStmt.all(botId, limit) as RunRow[]).map(toRun);
    },
    realTaskCount() {
      return (realTaskStmt.get() as { n: number }).n;
    },
    ledger(f) {
      const rows = ledgerStmt.all({
        from: f.from ?? null,
        to: f.to ?? null,
        bot_id: f.botId ?? null,
        status: f.status ?? null,
        no_client: f.client === null ? 1 : 0,
      }) as Array<RunRow & { bot_name: string; thread_title: string | null; step_count: number; model_steps: number; metered_steps: number; local_steps: number }>;
      const wantTag = typeof f.client === 'string' ? clientTagFor(f.client) : null;
      return rows
        .filter((r) => (typeof f.client === 'string' ? clientTagFor(r.client) === wantTag : true))
        .map((r): LedgerRun => {
          const run = toRun(r);
          return {
            runId: run.id,
            botId: run.botId,
            botName: r.bot_name,
            client: run.client ?? null,
            status: run.status,
            startedAt: run.startedAt,
            endedAt: run.endedAt,
            tokensIn: run.tokensIn,
            tokensOut: run.tokensOut,
            tokensCached: run.tokensCached,
            costUsd: run.costUsd,
            costLabel:
              r.model_steps === 0
                ? 'none'
                : r.metered_steps === r.model_steps
                  ? 'metered'
                  : r.local_steps === r.model_steps
                    ? 'local'
                    : 'estimated',
            steps: r.step_count,
            /* A run with no prompt of its own (a schedule's, an event's) is named
               by its conversation, never "A task" (UX sweep A-45). */
            prompt: ((run.prompt.split('\n')[0] ?? '').trim() || (r.thread_title ?? '').trim()).slice(0, 200),
            threadId: run.threadId,
            threadTitle: r.thread_title ?? null,
          };
        });
    },
    clients() {
      const seen = new Map<string, string>();
      for (const { client } of clientsStmt.all() as Array<{ client: string }>) {
        const tag = clientTagFor(client) ?? client;
        if (!seen.has(tag)) seen.set(tag, client);
      }
      return [...seen.values()];
    },
    spendByBot(sinceIso) {
      const byBot = new Map<string, { micros: number; runs: number }>();
      for (const r of spendByBotStmt.all(sinceIso) as Array<{ botId: string; usd: number | null }>) {
        const b = byBot.get(r.botId) ?? { micros: 0, runs: 0 };
        b.micros += toMicros(r.usd ?? 0);
        b.runs += 1;
        byBot.set(r.botId, b);
      }
      return [...byBot.entries()]
        .map(([botId, b]) => ({ botId, usd: b.micros / 1_000_000, runs: b.runs }))
        .sort((x, y) => y.usd - x.usd);
    },
  };
}
