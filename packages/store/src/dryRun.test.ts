import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { nowIso } from '@harness/core';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore } from './store.js';

/**
 * Migration 39: `run.dry_run` and `tool_call.simulated`.
 *
 * Both are round-tripped with the value that is NOT the column's default
 * (lesson 34): a forgotten column in an INSERT or UPDATE reads back as 0, so a
 * test that wrote `false` would pass with the SQL wrong.
 */

function setup() {
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bot = store.bots.create({ name: 'Ada', role: 'triage', systemPrompt: 'Be useful.' });
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 'Dry' });
  const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
  return { store, bot, thread, reply };
}

describe('migration 39: dry runs', () => {
  it('adds both columns, defaulting every existing row to a real run and a real call', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 37));
    const now = nowIso();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws', 'A', '', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO bot (id, workspace_id, name, created_at, updated_at) VALUES ('bot', 'ws', 'b', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO channel (id, workspace_id, kind, name, created_at) VALUES ('ch', 'ws', 'dm', 'x', ?)`).run(now);
    db.prepare(`INSERT INTO thread (id, channel_id, title, bot_id, created_at, last_active_at) VALUES ('th', 'ch', '', 'bot', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO message (id, thread_id, author_kind, author_id, body_md, created_at) VALUES ('m', 'th', 'bot', 'bot', '', ?)`).run(now);
    db.prepare(`INSERT INTO run (id, message_id, thread_id, bot_id, started_at) VALUES ('r', 'm', 'th', 'bot', ?)`).run(now);
    db.prepare(`INSERT INTO step (id, run_id, ordinal, kind, summary, created_at) VALUES ('s', 'r', 0, 'tool', '', ?)`).run(now);
    db.prepare(
      `INSERT INTO tool_call (id, step_id, run_id, server, tool, args_json, is_read_only, created_at)
       VALUES ('tc', 's', 'r', 'harness', 'add_rows', '{}', 0, ?)`,
    ).run(now);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 39));
    expect(db.prepare('SELECT dry_run FROM run').get()).toEqual({ dry_run: 0 });
    expect(db.prepare('SELECT simulated FROM tool_call').get()).toEqual({ simulated: 0 });
  });

  it('round-trips a dry run, and a plain run still reads as not one', () => {
    const { store, bot, thread, reply } = setup();
    const dry = store.runs.create({ messageId: reply.id, threadId: thread.id, botId: bot.id, prompt: 'x', initiator: 'person', dryRun: true });
    const real = store.runs.create({ messageId: reply.id, threadId: thread.id, botId: bot.id, prompt: 'y', initiator: 'person' });
    expect(dry.dryRun).toBe(true);
    expect(store.runs.require(dry.id).dryRun).toBe(true);
    expect(store.runs.require(real.id).dryRun).toBe(false);
    // Survives every later write to the row.
    store.runs.addUsage(dry.id, { tokensIn: 1, tokensOut: 1, tokensCached: 0, costUsd: 0.01 });
    expect(store.runs.finish(dry.id, 'done').dryRun).toBe(true);
  });

  it('round-trips a simulated tool call, and a real one still reads as not one', () => {
    const { store, bot, thread, reply } = setup();
    const run = store.runs.create({ messageId: reply.id, threadId: thread.id, botId: bot.id, prompt: 'x', initiator: 'person', dryRun: true });
    const step = store.steps.create({ runId: run.id, kind: 'tool', summary: 'harness/add_rows' });
    const call = store.toolCalls.create({ stepId: step.id, runId: run.id, server: 'harness', tool: 'add_rows', args: {}, isReadOnly: false });
    expect(call.simulated).toBe(false);
    const done = store.toolCalls.complete(call.id, { ok: true, result: 'Dry run: not done.', simulated: true });
    expect(done.simulated).toBe(true);
    expect(store.toolCalls.listByRun(run.id)[0]!.simulated).toBe(true);

    const step2 = store.steps.create({ runId: run.id, kind: 'tool', summary: 'harness/query_table' });
    const read = store.toolCalls.create({ stepId: step2.id, runId: run.id, server: 'harness', tool: 'query_table', args: {}, isReadOnly: true });
    expect(store.toolCalls.complete(read.id, { ok: true, result: [] }).simulated).toBe(false);
  });
});
