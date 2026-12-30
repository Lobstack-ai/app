import type { Database } from 'better-sqlite3';
import type { ReplayCase, ReplayChange, ReplayReport } from '@harness/core';
import type { ReplayReportRepo } from '../types.js';

interface ReplayReportRow {
  id: string;
  bot_id: string;
  change_json: string;
  cases_json: string;
  better: number;
  worse: number;
  ties: number;
  cost_usd: number;
  note: string | null;
  created_at: number;
}

function parse<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

function toReport(r: ReplayReportRow): ReplayReport {
  return {
    id: r.id,
    botId: r.bot_id,
    change: parse<ReplayChange>(r.change_json, { kind: 'memory', scope: 'bot', scopeId: null, text: '' }),
    cases: parse<ReplayCase[]>(r.cases_json, []),
    better: Number(r.better),
    worse: Number(r.worse),
    ties: Number(r.ties),
    costUsd: Number(r.cost_usd),
    note: r.note,
    createdAt: Number(r.created_at),
  };
}

/** Replay reports (migration 44). Written once; a new test is a new report. */
export function makeReplayReportRepo(db: Database): ReplayReportRepo {
  const insert = db.prepare(
    `INSERT INTO replay_report (id, bot_id, change_json, cases_json, better, worse, ties, cost_usd, note, created_at)
     VALUES (@id, @bot_id, @change_json, @cases_json, @better, @worse, @ties, @cost_usd, @note, @created_at)`,
  );
  const one = db.prepare('SELECT * FROM replay_report WHERE id = ?');
  const byBot = db.prepare('SELECT * FROM replay_report WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?');
  return {
    create(report) {
      insert.run({
        id: report.id,
        bot_id: report.botId,
        change_json: JSON.stringify(report.change),
        cases_json: JSON.stringify(report.cases),
        better: report.better,
        worse: report.worse,
        ties: report.ties,
        cost_usd: report.costUsd,
        note: report.note,
        created_at: report.createdAt,
      });
      return report;
    },
    get(id) {
      const row = one.get(id) as ReplayReportRow | undefined;
      return row ? toReport(row) : undefined;
    },
    listByBot(botId, limit = 20) {
      return (byBot.all(botId, limit) as ReplayReportRow[]).map(toReport);
    },
  };
}
