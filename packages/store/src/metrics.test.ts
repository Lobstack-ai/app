import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { nowIso } from '@harness/core';
import { openStore } from './store.js';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';

/*
 * Performance's rows (repos/metrics.ts) and job decisions (migration 47).
 * Every value checked here differs from the column's default, so a column the
 * SQL forgot cannot pass by reading its own default back (lessons 34).
 */

function setup() {
  const store = openStore({ file: ':memory:' });
  const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
  const other = store.bots.create({ name: 'Bea', role: '', systemPrompt: '' });
  const ch = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: ch.id, botId: bot.id });
  const reply = () => store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
  return { store, bot, other, thread, reply };
}

describe('the rows Performance reads', () => {
  it('reads a finished run with its steps, asks and questions, and leaves out dry runs and unfinished ones', () => {
    const { store, bot, thread, reply } = setup();
    const run = store.runs.create({ messageId: reply().id, threadId: thread.id, botId: bot.id, prompt: 'Audit pricing\nmore', initiator: 'person' });
    store.runs.addUsage(run.id, { tokensIn: 1200, tokensOut: 300, tokensCached: 0, costUsd: 0.0425 });
    const s1 = store.steps.create({ runId: run.id, kind: 'tool', summary: 'ask' });
    store.steps.create({ runId: run.id, kind: 'message', summary: 'reply' });
    store.toolCalls.create({ stepId: s1.id, runId: run.id, server: 'builtin', tool: 'ask_human', args: {}, isReadOnly: true });
    const web = store.toolCalls.create({ stepId: s1.id, runId: run.id, server: 'browser', tool: 'browser_navigate', args: {}, isReadOnly: true });
    store.toolCalls.complete(web.id, { ok: true, result: 'example.com requires a human check; skipped. The person skipped it.' });
    const base = { runId: run.id, threadId: thread.id, botId: bot.id, kind: 'write' as const, intention: 'x', target: 't', detail: '', detailJson: null, initiator: 'person' as const };
    const a1 = store.approvals.create({ ...base, requestId: 'r1' });
    store.approvals.decide(a1.id, 'granted', 'person');
    const a2 = store.approvals.create({ ...base, requestId: 'r2' });
    store.approvals.decide(a2.id, 'denied', 'person');
    const a3 = store.approvals.create({ ...base, requestId: 'r3' });
    store.approvals.decide(a3.id, 'granted', 'policy');
    const a4 = store.approvals.create({ ...base, requestId: 'r4' });
    store.approvals.decide(a4.id, 'granted', 'person', 'write:t');
    store.runs.finish(run.id, 'done');

    const dry = store.runs.create({ messageId: reply().id, threadId: thread.id, botId: bot.id, prompt: 'test', initiator: 'person', dryRun: true });
    const dryAsk = store.approvals.create({ ...base, runId: dry.id, requestId: 'r5' });
    store.approvals.decide(dryAsk.id, 'denied', 'person');
    store.runs.finish(dry.id, 'done');
    store.runs.create({ messageId: reply().id, threadId: thread.id, botId: bot.id, prompt: 'still going', initiator: 'person' });

    const input = store.metrics.input('2000-01-01T00:00:00.000Z', bot.id);
    expect(input.runs).toHaveLength(1);
    expect(input.runs[0]).toMatchObject({
      runId: run.id,
      botId: bot.id,
      status: 'done',
      costUsd: 0.0425,
      tokensIn: 1200,
      tokensOut: 300,
      steps: 2,
      prompt: 'Audit pricing',
      asks: 3, // a person answered three; the policy's yes is not an ask
      questions: 1,
      humanChecksSkipped: 1,
    });
    expect(input.runs[0]!.endedAt).not.toBeNull();
    expect(input.approvals.map((a) => [a.state, a.decidedBy, a.remembered]).sort()).toEqual(
      [
        ['denied', 'person', false],
        ['granted', 'person', false],
        ['granted', 'person', true],
        ['granted', 'policy', false],
      ].sort(),
    );
  });

  it('reads edits, budget refusals and job decisions, for one agent or all', () => {
    const { store, bot, other } = setup();
    store.feedback.record({ kind: 'edit', botId: bot.id, before: 'a', after: 'b' });
    store.feedback.record({ kind: 'thumb_up', botId: bot.id });
    const trg = store.triggers.create({ botId: bot.id, name: 'Issues', kind: 'custom', instructionMd: 'x', secretRef: 'trigger:t' });
    store.triggers.recordEvent({ triggerId: trg.id, deliveryId: 'd1', eventName: 'push', outcome: 'paused' });
    store.triggers.recordEvent({ triggerId: trg.id, deliveryId: 'd2', eventName: 'push', outcome: 'paused', test: true });
    store.triggers.recordEvent({ triggerId: trg.id, deliveryId: 'd3', eventName: 'push', outcome: 'ran' });
    const d = store.metrics.recordJobDecision({ jobId: 'job_1', botId: bot.id, stage: 'plan', action: 'edit' });
    store.metrics.recordJobDecision({ jobId: 'job_2', botId: other.id, stage: 'review', action: 'discard' });

    const mine = store.metrics.input('2000-01-01T00:00:00.000Z', bot.id);
    expect(mine.edits).toHaveLength(1);
    expect(mine.budgetRefusals).toHaveLength(1);
    expect(mine.decisions).toEqual([{ id: d.id, jobId: 'job_1', botId: bot.id, stage: 'plan', action: 'edit', at: d.at }]);
    const all = store.metrics.input('2000-01-01T00:00:00.000Z', null);
    expect(all.decisions.map((x) => x.action).sort()).toEqual(['discard', 'edit']);
    // The window holds.
    expect(store.metrics.input('2999-01-01T00:00:00.000Z', null).decisions).toEqual([]);
  });
});

describe('migration 47: job decisions', () => {
  it('starts the review history from the feedback reviews already heard', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 46));
    const now = nowIso();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws', 'A', '', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO bot (id, workspace_id, name, created_at, updated_at) VALUES ('bot', 'ws', 'b', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO job (id, title, brief, owner_bot_id, created_at, updated_at) VALUES ('job', 't', 'b', 'bot', ?, ?)`).run(now, now);
    const fb = db.prepare(`INSERT INTO feedback_event (id, kind, bot_id, job_id, created_at) VALUES (?, ?, ?, ?, ?)`);
    fb.run('f1', 'accept', 'bot', 'job', '2026-10-01T10:00:00.000Z');
    fb.run('f2', 'reject', null, 'job', '2026-10-02T10:00:00.000Z');
    fb.run('f3', 'correction', 'bot', 'job', '2026-10-03T10:00:00.000Z');
    fb.run('f4', 'correction', 'bot', null, '2026-10-03T10:00:00.000Z'); // a correction in a chat, not a review
    fb.run('f5', 'edit', 'bot', 'job', '2026-10-04T10:00:00.000Z');
    migrate(db, MIGRATIONS.filter((m) => m.version <= 47));
    expect(db.prepare('SELECT bot_id, stage, action, created_at FROM job_decision ORDER BY created_at').all()).toEqual([
      { bot_id: 'bot', stage: 'review', action: 'accept', created_at: '2026-10-01T10:00:00.000Z' },
      { bot_id: 'bot', stage: 'review', action: 'discard', created_at: '2026-10-02T10:00:00.000Z' },
      { bot_id: 'bot', stage: 'review', action: 'changes', created_at: '2026-10-03T10:00:00.000Z' },
    ]);
  });
});
