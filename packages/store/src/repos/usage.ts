import type { Database } from 'better-sqlite3';
import { newId, nowIso, toMicros, type CostBasis, type Id, type ModelCallSource } from '@harness/core';
import type { UsageRepo } from '../types.js';

/*
 * The request ledger (migration 37): one row per model request. The run and
 * step totals are what a bot spent doing a task; this is what the vendor
 * counted, request by request, which is the number its dashboard shows and the
 * one Spend has to agree with. Money is summed in whole millionths, like the
 * run ledger, so totals are exact sums of their parts.
 */

interface Row {
  source: string;
  bot_id: string | null;
  model: string;
  tokens_in: number;
  tokens_out: number;
  tokens_cached: number;
  tokens_cache_write: number;
  cost_usd: number;
  cost_basis: string;
  incomplete: number;
}

const SOURCES: ModelCallSource[] = ['turn', 'router', 'taste', 'review', 'replay', 'writing'];
const basisOf = (v: string): CostBasis => (v === 'metered' || v === 'unpriced' || v === 'local' ? v : 'estimated');

export function makeUsageRepo(db: Database): UsageRepo {
  const insert = db.prepare(
    `INSERT INTO model_call (id, source, bot_id, run_id, step_id, model, tokens_in, tokens_out,
                             tokens_cached, tokens_cache_write, cost_usd, cost_basis, incomplete, created_at)
     VALUES (@id, @source, @bot_id, @run_id, @step_id, @model, @tokens_in, @tokens_out,
             @tokens_cached, @tokens_cache_write, @cost_usd, @cost_basis, @incomplete, @created_at)`,
  );
  const sinceStmt = db.prepare(
    `SELECT source, bot_id, model, tokens_in, tokens_out, tokens_cached, tokens_cache_write,
            cost_usd, cost_basis, incomplete
       FROM model_call WHERE created_at >= ?`,
  );

  const sideCostStmt = db.prepare(
    'SELECT COALESCE(SUM(cost_usd), 0) AS usd FROM model_call WHERE bot_id = ? AND source = ? AND created_at >= ?',
  );

  const elsewhere = db.prepare(
    `SELECT bot_id, run_id, model, COUNT(*) AS requests, SUM(tokens_in) AS tokens_in, MAX(created_at) AS at
       FROM model_call WHERE created_at >= ? AND cost_basis <> 'local'
      GROUP BY bot_id, run_id, model ORDER BY at DESC`,
  );

  /* A model id with a maker in front is OpenRouter's, which charges the person itself. */
  const gatewayStmt = db.prepare(
    "SELECT cost_usd FROM model_call WHERE created_at >= ? AND cost_basis = 'metered' AND model NOT LIKE '%/%'",
  );

  return {
    gatewaySince(sinceIso) {
      return (gatewayStmt.all(sinceIso) as { cost_usd: number }[]).reduce((sum, r) => sum + toMicros(r.cost_usd ?? 0), 0) / 1_000_000;
    },
    elsewhereSince(sinceIso) {
      const rows = elsewhere.all(sinceIso) as { bot_id: string | null; run_id: string | null; model: string; requests: number; tokens_in: number; at: string }[];
      return rows.map((r) => ({ botId: r.bot_id, runId: r.run_id, model: r.model, requests: r.requests, tokensIn: r.tokens_in, at: r.at }));
    },
    sideCostSince(botId, source, sinceIso) {
      if (typeof source === 'string') return (sideCostStmt.get(botId, source, sinceIso) as { usd: number }).usd;
      if (source.length === 0) return 0;
      // Several kinds at once (the learning budget is reviews and replays): summed
      // in millionths, so a day of small calls adds up to what Spend shows.
      const rows = db
        .prepare(`SELECT cost_usd FROM model_call WHERE bot_id = ? AND created_at >= ? AND source IN (${source.map(() => '?').join(', ')})`)
        .all(botId, sinceIso, ...source) as { cost_usd: number }[];
      return rows.reduce((sum, r) => sum + Math.round(Number(r.cost_usd) * 1_000_000), 0) / 1_000_000;
    },
    record(u) {
      insert.run({
        id: newId('mc'),
        source: SOURCES.includes(u.source) ? u.source : 'turn',
        bot_id: u.botId ?? null,
        run_id: u.runId ?? null,
        step_id: u.stepId ?? null,
        model: u.model || '',
        tokens_in: Math.max(0, Math.round(u.tokensIn || 0)),
        tokens_out: Math.max(0, Math.round(u.tokensOut || 0)),
        tokens_cached: Math.max(0, Math.round(u.tokensCached || 0)),
        tokens_cache_write: Math.max(0, Math.round(u.tokensCacheWrite || 0)),
        cost_usd: Number.isFinite(u.costUsd) ? u.costUsd : 0,
        cost_basis: u.costBasis,
        incomplete: u.incomplete ? 1 : 0,
        created_at: nowIso(),
      });
    },

    since(sinceIso) {
      const rows = sinceStmt.all(sinceIso) as Row[];
      const basis: Record<CostBasis, number> = { metered: 0, estimated: 0, unpriced: 0, local: 0 };
      const models = new Map<
        string,
        { micros: number; requests: number; tokensIn: number; tokensOut: number; tokensCached: number; tokensCacheWrite: number }
      >();
      const requestsByBot = new Map<Id, number>();
      const sideMicrosByBot = new Map<Id, number>();
      const sources = new Map<ModelCallSource, { micros: number; requests: number }>();
      let incomplete = 0;

      for (const r of rows) {
        const micros = toMicros(r.cost_usd ?? 0);
        basis[basisOf(r.cost_basis)] += 1;
        if (r.incomplete) incomplete += 1;

        const key = r.model || 'unknown';
        const m = models.get(key) ?? { micros: 0, requests: 0, tokensIn: 0, tokensOut: 0, tokensCached: 0, tokensCacheWrite: 0 };
        m.micros += micros;
        m.requests += 1;
        m.tokensIn += r.tokens_in;
        m.tokensOut += r.tokens_out;
        m.tokensCached += r.tokens_cached;
        m.tokensCacheWrite += r.tokens_cache_write;
        models.set(key, m);

        if (r.bot_id) requestsByBot.set(r.bot_id, (requestsByBot.get(r.bot_id) ?? 0) + 1);
        const source = SOURCES.includes(r.source as ModelCallSource) ? (r.source as ModelCallSource) : 'turn';
        if (source !== 'turn') {
          if (r.bot_id) sideMicrosByBot.set(r.bot_id, (sideMicrosByBot.get(r.bot_id) ?? 0) + micros);
          const s = sources.get(source) ?? { micros: 0, requests: 0 };
          s.micros += micros;
          s.requests += 1;
          sources.set(source, s);
        }
      }

      return {
        requests: rows.length,
        incomplete,
        basis,
        byModel: [...models.entries()]
          .map(([model, m]) => ({
            model,
            usd: m.micros / 1_000_000,
            requests: m.requests,
            tokensIn: m.tokensIn,
            tokensOut: m.tokensOut,
            tokensCached: m.tokensCached,
            tokensCacheWrite: m.tokensCacheWrite,
          }))
          .sort((a, b) => b.usd - a.usd || b.requests - a.requests),
        requestsByBot,
        sideByBot: new Map([...sideMicrosByBot.entries()].map(([k, v]) => [k, v / 1_000_000] as const)),
        bySource: [...sources.entries()].map(([source, s]) => ({ source, usd: s.micros / 1_000_000, requests: s.requests })),
      };
    },
  };
}
