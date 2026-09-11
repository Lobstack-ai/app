/**
 * The v4 migration, which is the only one in this schema that can lose data.
 *
 * Relaxing a NOT NULL in SQLite means rebuilding the table, rebuilding means
 * `DROP TABLE`, and a DROP with foreign keys on fires every ON DELETE CASCADE
 * pointing at it -- here, every `tool_call` in the workspace. `PRAGMA
 * foreign_keys` is a documented no-op inside a transaction, so the obvious
 * version of this migration destroys the audit trail silently.
 *
 * The first test proves the migration keeps them. The second proves the danger
 * is real rather than theoretical, so nobody later "simplifies" the migration
 * back into the runner's transaction.
 */

import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { MIGRATIONS, applyPragmas, currentVersion, migrate } from './schema.js';
import { openStore } from './store.js';

/** A v3 database with a run, a priced step and a tool call hanging off it. */
function v3Database(): Database.Database {
  const db = new Database(':memory:');
  applyPragmas(db);
  migrate(
    db,
    MIGRATIONS.filter((m) => m.version <= 3),
  );

  db.exec(`
    INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at)
      VALUES ('ws_1', 'W', '', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    INSERT INTO bot (id, workspace_id, name, role, system_prompt, profile_md, model_policy,
                     connector_ids, approval_policy, budget_usd, archived, created_at, updated_at)
      VALUES ('bot_1', 'ws_1', 'B', '', '', '', '{}', '[]', 'ask_on_write', 0, 0,
              '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    INSERT INTO channel (id, workspace_id, kind, name, member_bot_ids, created_at)
      VALUES ('ch_1', 'ws_1', 'dm', 'B', '[]', '2026-01-01T00:00:00.000Z');
    INSERT INTO thread (id, channel_id, title, runtime_session_id, bot_id, status, created_at, last_active_at)
      VALUES ('th_1', 'ch_1', 'T', NULL, 'bot_1', 'open', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    INSERT INTO message (id, thread_id, author_kind, author_id, body_md, handoff_from_bot_id, created_at)
      VALUES ('msg_1', 'th_1', 'bot', 'bot_1', 'hi', NULL, '2026-01-01T00:00:00.000Z');
    INSERT INTO run (id, message_id, thread_id, bot_id, status, prompt, error,
                     tokens_in, tokens_out, tokens_cached, cost_usd, started_at, ended_at, routine_id)
      VALUES ('run_1', 'msg_1', 'th_1', 'bot_1', 'done', 'p', NULL, 10, 5, 0, 0.25,
              '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:01.000Z', NULL);
    INSERT INTO step (id, run_id, ordinal, kind, summary, model,
                      tokens_in, tokens_out, tokens_cached, cost_usd, latency_ms, created_at)
      VALUES ('stp_1', 'run_1', 0, 'think', 'Model call', 'claude-sonnet-5', 10, 5, 0, 0.25, 90,
              '2026-01-01T00:00:00.000Z'),
             ('stp_2', 'run_1', 1, 'tool', 'fs/read_file', NULL, 0, 0, 0, 0, 12,
              '2026-01-01T00:00:00.500Z');
    INSERT INTO tool_call (id, step_id, run_id, server, tool, args_json, result_json,
                           is_read_only, ok, created_at)
      VALUES ('tc_1', 'stp_2', 'run_1', 'filesystem', 'read_file', '{}', '{}', 1, 1,
              '2026-01-01T00:00:00.500Z');
  `);
  return db;
}

describe('migrating an existing workspace to the receipt schema', () => {
  it('keeps every tool call, and every cost, through the step rebuild', () => {
    const db = v3Database();
    expect(currentVersion(db)).toBe(3);

    const applied = migrate(db);
    expect(applied).toEqual([4, 5, 6]);

    // The audit trail survived a DROP TABLE aimed at its parent.
    const calls = db.prepare('SELECT * FROM tool_call').all() as Array<{ id: string; step_id: string }>;
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ id: 'tc_1', step_id: 'stp_2' });
    expect(db.pragma('foreign_key_check')).toEqual([]);
    // And foreign keys are back on, or every later cascade would stop working.
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);

    const steps = db.prepare('SELECT * FROM step ORDER BY ordinal').all() as Array<{
      id: string;
      cost_usd: number | null;
      served_model: string | null;
      ordinal: number;
    }>;
    expect(steps.map((s) => s.id)).toEqual(['stp_1', 'stp_2']);
    expect(steps[0]?.cost_usd).toBeCloseTo(0.25, 6);
    // Rows written before the receipt existed have no receipt, not a blank one.
    expect(steps[0]?.served_model).toBeNull();

    // The column is genuinely nullable now, which was the point.
    db.prepare(
      `INSERT INTO step (id, run_id, ordinal, kind, summary, model, cost_usd, latency_ms, created_at)
       VALUES ('stp_3', 'run_1', 2, 'think', 'Model call', 'grok-9-turbo', NULL, 40, '2026-01-01T00:00:02.000Z')`,
    ).run();
    const unpriced = db.prepare('SELECT cost_usd FROM step WHERE id = ?').get('stp_3') as {
      cost_usd: number | null;
    };
    expect(unpriced.cost_usd).toBeNull();

    db.close();
  });

  it('is a no-op the second time, and the indexes came back', () => {
    const db = v3Database();
    migrate(db);
    expect(migrate(db)).toEqual([]);
    const indexes = (
      db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'step'`).all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);
    expect(indexes).toContain('step_run_ordinal_idx');
    expect(indexes).toContain('step_model_idx');
    expect(indexes).toContain('step_served_model_idx');
    db.close();
  });

  it('shows what the obvious version of this migration would have done', () => {
    // Not testing our code -- testing the claim in the comment on
    // `Migration.standalone`, so the next person to "simplify" it sees the cost.
    const db = v3Database();
    db.transaction(() => {
      db.pragma('foreign_keys = OFF'); // a no-op here, which is the whole trap
      db.exec(`
        CREATE TABLE step_naive (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, cost_usd REAL);
        INSERT INTO step_naive SELECT id, run_id, cost_usd FROM step;
        DROP TABLE step;
        ALTER TABLE step_naive RENAME TO step;
      `);
    })();
    expect(db.prepare('SELECT COUNT(*) AS c FROM tool_call').get()).toEqual({ c: 0 });
    db.close();
  });
});

describe('the receipt through the store', () => {
  it('records an unpriced call as unpriced, on the step and on the run', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'B', role: '', systemPrompt: '' });
    const channel = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: channel.id, botId: bot.id });
    const message = store.messages.create({
      threadId: thread.id,
      authorKind: 'bot',
      authorId: bot.id,
      bodyMd: '',
    });
    const run = store.runs.create({
      messageId: message.id,
      threadId: thread.id,
      botId: bot.id,
      prompt: 'p',
    });

    // A priced call, from a receipt, that was routed.
    const priced = store.steps.create({ runId: run.id, kind: 'think', summary: 'Model call', model: 'auto' });
    store.steps.complete(priced.id, {
      tokensIn: 400,
      tokensOut: 140,
      costUsd: 0.0011,
      servedModel: 'claude-haiku-4-5',
      requestedModel: 'auto',
      savingsUsd: 0.0044,
      baselineReason: 'plan_ceiling',
      baselineModel: 'claude-fable-5-1',
      priced: true,
      requestId: 'req_test',
    });
    store.runs.addUsage(run.id, { tokensIn: 400, tokensOut: 140, tokensCached: 0, costUsd: 0.0011, savingsUsd: 0.0044 });

    // And one the gateway served and could not price.
    const unpriced = store.steps.create({ runId: run.id, kind: 'think', summary: 'Model call', model: 'auto' });
    const done = store.steps.complete(unpriced.id, {
      tokensIn: 100,
      tokensOut: 20,
      costUsd: null,
      servedModel: 'llama-4-scout-local',
      requestedModel: 'auto',
      priced: false,
    });
    const withUnpriced = store.runs.addUsage(run.id, {
      tokensIn: 100,
      tokensOut: 20,
      tokensCached: 0,
      costUsd: null,
    });

    // The null made it all the way back out, rather than becoming a zero.
    expect(done.costUsd).toBeNull();
    expect(done.priced).toBe(false);
    expect(done.servedModel).toBe('llama-4-scout-local');
    // The run's total is what could be priced, and says how much it is missing.
    expect(withUnpriced.costUsd).toBeCloseTo(0.0011, 6);
    expect(withUnpriced.unpricedCalls).toBe(1);
    expect(withUnpriced.savingsUsd).toBeCloseTo(0.0044, 6);

    const summary = store.spendSummary();
    // Both axes: served is where the money went, requested is what was asked for.
    expect(summary.byModel.map((m) => m.model).sort()).toEqual([
      'claude-haiku-4-5',
      'llama-4-scout-local',
    ]);
    expect(summary.byRequestedModel.map((m) => m.model)).toEqual(['auto']);
    expect(summary.byModel.find((m) => m.model === 'llama-4-scout-local')?.unpriced).toBe(1);
    expect(summary.meteredUsd).toBeCloseTo(0.0011, 6);
    expect(summary.unpricedCalls).toBe(1);
    // And the screen knows not to call this a like-for-like saving.
    expect(summary.hasCeilingBaseline).toBe(true);

    store.close();
  });

  it('remembers the engine a user chose, and forgets it when cleared', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    expect(store.settings.get('engine')).toBeNull();
    store.settings.set('engine', 'gateway');
    expect(store.settings.get('engine')).toBe('gateway');
    // An empty value restores the default rather than pinning the workspace to ''.
    store.settings.set('engine', '');
    expect(store.settings.get('engine')).toBeNull();
    store.close();
  });
});
