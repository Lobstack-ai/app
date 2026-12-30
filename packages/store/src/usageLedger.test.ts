import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { nowIso } from '@harness/core';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { monthStartIso, openStore } from './store.js';
import type { Store } from './types.js';

/*
 * The request ledger (migration 37). The report it answers: a BYOK month the
 * app put at $0.17 and the key's provider billed $2.88, because cache writes,
 * side calls and calls cut short were never counted, and the month was a UTC
 * month labelled in local time.
 */

function setup(): { store: Store; botId: string; runId: string } {
  const store = openStore({ file: ':memory:' });
  const bot = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 'Agencies' });
  store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: 'find agencies' });
  const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
  const run = store.runs.create({ messageId: reply.id, threadId: thread.id, botId: bot.id, prompt: 'find agencies', initiator: 'person' });
  return { store, botId: bot.id, runId: run.id };
}

describe('the request ledger', () => {
  it('counts every kind of token per model, and every request', () => {
    const { store, botId, runId } = setup();
    for (let i = 0; i < 3; i += 1) {
      store.usage.record({
        source: 'turn',
        botId,
        runId,
        model: 'claude-sonnet-5',
        tokensIn: 1_000,
        tokensOut: 200,
        tokensCached: 30_000,
        tokensCacheWrite: 20_000,
        costUsd: 0.06,
        costBasis: 'estimated',
      });
      store.runs.addUsage(runId, { tokensIn: 1_000, tokensOut: 200, tokensCached: 30_000, tokensCacheWrite: 20_000, costUsd: 0.06 });
    }
    const s = store.spendSummary();
    expect(s.requests).toBe(3);
    expect(s.byModel).toEqual([
      { model: 'claude-sonnet-5', usd: 0.18, requests: 3, tokensIn: 3_000, tokensOut: 600, tokensCached: 90_000, tokensCacheWrite: 60_000 },
    ]);
    expect(s.byBot[0]).toMatchObject({ botId, runs: 1, requests: 3, sideUsd: 0 });
    expect(s.totalUsd).toBeCloseTo(0.18, 6);
    expect(store.runs.get(runId)?.tokensCacheWrite).toBe(60_000);
    store.close();
  });

  it("puts the app's own side calls in the bot's month, its budget and the total", () => {
    const { store, botId, runId } = setup();
    store.runs.addUsage(runId, { tokensIn: 100, tokensOut: 10, tokensCached: 0, costUsd: 1 });
    store.usage.record({ source: 'turn', botId, runId, model: 'claude-sonnet-5', tokensIn: 100, tokensOut: 10, tokensCached: 0, costUsd: 1, costBasis: 'estimated' });
    store.usage.record({ source: 'router', botId, model: 'claude-haiku-4-5', tokensIn: 300, tokensOut: 20, tokensCached: 0, costUsd: 0.25, costBasis: 'estimated' });
    store.usage.record({ source: 'taste', botId, model: 'claude-haiku-4-5', tokensIn: 300, tokensOut: 20, tokensCached: 0, costUsd: 0.25, costBasis: 'estimated' });

    const s = store.spendSummary();
    expect(s.totalUsd).toBeCloseTo(1.5, 6);
    expect(s.byBot).toEqual([{ botId, botName: 'Prospecting', usd: 1.5, runs: 1, requests: 3, sideUsd: 0.5 }]);
    expect(s.bySource.sort((a, b) => a.source.localeCompare(b.source))).toEqual([
      { source: 'router', usd: 0.25, requests: 1 },
      { source: 'taste', usd: 0.25, requests: 1 },
    ]);

    store.bots.update(botId, { budgetUsd: 1.4 });
    const presence = store.presence().find((p) => p.botId === botId)!;
    expect(presence.spendMtdUsd).toBeCloseTo(1.5, 6);
    expect(presence.budgetPaused).toBe(true);
    store.close();
  });

  it('keeps how each request was priced, and the ones cut short', () => {
    const { store, botId, runId } = setup();
    const base = { source: 'turn' as const, botId, runId, model: 'm', tokensIn: 1, tokensOut: 1, tokensCached: 0, costUsd: 0 };
    store.usage.record({ ...base, costBasis: 'metered' });
    store.usage.record({ ...base, costBasis: 'estimated', incomplete: true });
    store.usage.record({ ...base, costBasis: 'unpriced' });
    // A model on this computer: its own basis, read back as itself rather than as an estimate.
    store.usage.record({ ...base, costBasis: 'local' });
    const s = store.spendSummary();
    expect(s.basis).toEqual({ metered: 1, estimated: 1, unpriced: 1, local: 1 });
    expect(s.incompleteRequests).toBe(1);
    store.close();
  });

  it('counts what Astacor cost as Astacor, says who answered, and puts it on its day', () => {
    const { store, botId, runId } = setup();
    const base = { source: 'turn' as const, botId, runId, tokensIn: 10, tokensOut: 1, tokensCached: 0, costBasis: 'metered' as const };
    store.runs.addUsage(runId, { tokensIn: 30, tokensOut: 3, tokensCached: 0, costUsd: 0.6, route: { engine: 'lobstack', model: 'glm-5.2', requested: 'auto', routed: true } });
    store.usage.record({ ...base, model: 'glm-5.2', costUsd: 0.1 });
    store.usage.record({ ...base, model: 'glm-5.2', costUsd: 0.2 });
    store.usage.record({ ...base, model: 'claude-haiku-4-5', costUsd: 0.3 });
    store.usage.record({ ...base, runId: null, source: 'router', model: 'claude-haiku-4-5', costUsd: 0.05 });
    const s = store.spendSummary();
    expect(s.chosen).toEqual([
      { model: 'auto', usd: 0.6, requests: 3, by: ['glm-5.2', 'claude-haiku-4-5'] },
      { model: 'claude-haiku-4-5', usd: 0.05, requests: 1, by: ['claude-haiku-4-5'] },
    ]);
    const now = new Date();
    expect(s.days).toHaveLength(now.getDate());
    expect(s.days.at(-1)).toMatchObject({ usd: 0.65 });
    expect(s.days.reduce((n, d) => n + d.usd, 0)).toBeCloseTo(s.totalUsd, 6);
    store.close();
  });

  it("measures the month on this computer's clock", () => {
    const start = new Date(monthStartIso(new Date(2026, 9, 1, 20, 47)));
    // Local midnight on the 1st, whatever the zone: the label reads October.
    expect([start.getFullYear(), start.getMonth(), start.getDate(), start.getHours()]).toEqual([2026, 9, 1, 0]);
    expect(start.toLocaleDateString('en-US', { month: 'long' })).toBe('October');
  });
});

describe('migration 37: usage_ledger', () => {
  it('backfills the ledger from the model calls already recorded', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 36));
    const now = nowIso();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws_1', 'Acme', '', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO bot (id, workspace_id, name, created_at, updated_at) VALUES ('bot_1', 'ws_1', 'Ada', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO channel (id, workspace_id, kind, name, created_at) VALUES ('ch_1', 'ws_1', 'dm', 'Ada', ?)`).run(now);
    db.prepare(`INSERT INTO thread (id, channel_id, title, bot_id, created_at, last_active_at) VALUES ('th_1', 'ch_1', 't', 'bot_1', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO message (id, thread_id, author_kind, author_id, body_md, created_at) VALUES ('msg_1', 'th_1', 'bot', 'bot_1', '', ?)`).run(now);
    db.prepare(`INSERT INTO run (id, message_id, thread_id, bot_id, started_at) VALUES ('run_1', 'msg_1', 'th_1', 'bot_1', ?)`).run(now);
    const step = db.prepare(
      `INSERT INTO step (id, run_id, ordinal, kind, model, tokens_in, tokens_out, tokens_cached, cost_usd, cost_basis, created_at)
       VALUES (?, 'run_1', ?, 'think', ?, ?, 20, 500, ?, ?, ?)`,
    );
    step.run('stp_1', 0, 'claude-sonnet-5', 100, 0.01, 'estimated', now);
    step.run('stp_2', 1, 'claude-sonnet-5', 200, 0.02, null, now);
    step.run('stp_3', 2, null, 0, 0, null, now); // reasoning, not a model call

    migrate(db);
    const rows = db.prepare('SELECT * FROM model_call ORDER BY step_id').all() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => [r.source, r.bot_id, r.run_id, r.tokens_in, r.tokens_cached, r.cost_basis])).toEqual([
      ['turn', 'bot_1', 'run_1', 100, 500, 'estimated'],
      ['turn', 'bot_1', 'run_1', 200, 500, 'estimated'],
    ]);
    db.close();
  });
});
