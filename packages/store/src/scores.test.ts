import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ABANDON_AFTER_MS, addDays, buildScorecard, localDay, nowIso, type Id, type RunStatus } from '@harness/core';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore } from './store.js';
import type { Store } from './types.js';

/*
 * Bots that learn, phase 1: run outcomes and the daily scorecard
 * (migration 42, repos/scores.ts). The fixture below is a workspace with one
 * run of every kind; every expected number in it is a hand count.
 */

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 3));

interface Kit {
  store: Store;
  botId: Id;
  threadId: Id;
  run(opts: {
    status?: Extract<RunStatus, 'done' | 'failed' | 'cancelled'>;
    error?: string;
    tools?: Array<[string, boolean]>;
    approval?: 'granted' | 'denied';
    costUsd?: number;
    dryRun?: boolean;
  }): Promise<{ runId: Id; replyId: Id }>;
}

function kit(store: Store = openStore({ file: ':memory:' })): Kit {
  const bot = store.bots.create({ name: 'Reports', role: '', systemPrompt: '' });
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 'Weekly' });
  let n = 0;
  return {
    store,
    botId: bot.id,
    threadId: thread.id,
    async run({ status = 'done', error, tools = [], approval, costUsd = 0, dryRun = false }) {
      /* Timestamps are to the millisecond; a run's task must come after the one before it ended. */
      await tick();
      n += 1;
      store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: `task ${n}` });
      const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: `reply ${n}` });
      const run = store.runs.create({ messageId: reply.id, threadId: thread.id, botId: bot.id, prompt: `task ${n}\nmore`, initiator: 'person', dryRun });
      for (const [tool, ok] of tools) {
        const step = store.steps.create({ runId: run.id, kind: 'tool', summary: tool });
        const call = store.toolCalls.create({ stepId: step.id, runId: run.id, server: 'local', tool, args: {}, isReadOnly: false });
        store.toolCalls.complete(call.id, { ok, result: null });
      }
      if (approval) {
        const a = store.approvals.create({
          runId: run.id,
          threadId: thread.id,
          botId: bot.id,
          requestId: `req_${run.id}`,
          kind: 'write',
          intention: 'Send the report',
          target: 'send_email',
          detail: '',
          detailJson: null,
          initiator: 'person',
        });
        store.approvals.decide(a.id, approval, 'person');
        store.feedback.record({ kind: approval === 'granted' ? 'sent_unedited' : 'deny', botId: bot.id, runId: run.id });
      }
      if (costUsd) store.runs.addUsage(run.id, { tokensIn: 0, tokensOut: 0, tokensCached: 0, costUsd });
      store.runs.finish(run.id, status, error ?? null);
      store.scores.settle(run.id);
      return { runId: run.id, replyId: reply.id };
    },
  };
}

const today = (): string => localDay(nowIso());

describe('run outcomes and the scorecard', () => {
  it('matches a hand count on a workspace with one run of every kind', async () => {
    const k = kit();
    const { store, botId, threadId } = k;

    const r1 = await k.run({ tools: [['read_file', true], ['send_email', true]], approval: 'granted', costUsd: 0.1 });
    const r2 = await k.run({ costUsd: 0.2 });
    await tick();
    const correction = store.messages.create({ threadId, authorKind: 'human', authorId: 'user', bodyMd: 'no, the Tuesday numbers' });
    store.feedback.record({ kind: 'correction', botId, messageId: correction.id, text: 'no, the Tuesday numbers' });
    store.scores.settle(r2.runId);
    const r3 = await k.run({ tools: [['send_email', false]], approval: 'denied' });
    const r4 = await k.run({ status: 'failed', error: 'The model returned an error.' });
    const r5 = await k.run({ tools: [['read_file', true], ['fetch', false]], costUsd: 0.05 });
    const r6 = await k.run({ status: 'cancelled' });
    const r7 = await k.run({ status: 'failed', error: 'This turn has used all 25 of its tool rounds.' });
    const r10 = await k.run({ dryRun: true, costUsd: 9 });
    /* r8 asks the person something, and is answered: the next task in its thread is their reply. */
    const r8 = await k.run({ tools: [['ask_human', true]] });
    /* r9 asks too, and nobody has written since. */
    const r9 = await k.run({ tools: [['ask_human', true]] });
    store.feedback.record({ kind: 'thumb_up', botId, messageId: r1.replyId });
    store.feedback.record({ kind: 'thumb_down', botId, messageId: r5.replyId });
    /* What the daemon does when a person writes in a thread. */
    store.scores.settlePending(undefined, threadId);

    const outcome = (id: Id): string | null | undefined => store.runs.get(id)?.outcome;
    expect(outcome(r1.runId)).toBe('finished');
    expect(outcome(r2.runId)).toBe('finished_with_changes');
    expect(outcome(r3.runId)).toBe('denied');
    expect(outcome(r4.runId)).toBe('failed');
    expect(outcome(r5.runId)).toBe('failed');
    expect(outcome(r6.runId)).toBe('stopped');
    expect(outcome(r7.runId)).toBe('stopped');
    expect(outcome(r8.runId)).toBe('finished');
    // Waiting: no outcome, and not counted.
    expect(outcome(r9.runId)).toBeNull();
    expect(outcome(r10.runId)).toBe('finished');

    const [day] = store.scores.days(botId, today(), today());
    expect(day).toMatchObject({
      runs: 8, // r1–r8; r9 is waiting, r10 is a dry run
      finished: 2, // r1, r8
      finishedWithChanges: 1, // r2
      denied: 1, // r3
      failed: 2, // r4, r5
      stopped: 2, // r6, r7
      abandoned: 0,
      approvals: 2, // r1 granted, r3 denied
      approvedUnedited: 1, // r1
      corrections: 1, // r2
      thumbsUp: 1,
      thumbsDown: 1,
    });
    expect(day!.costUsd).toBeCloseTo(0.35, 6); // not r10's 9

    const card = buildScorecard(botId, store.scores.days(botId, addDays(today(), -29), today()), today());
    const by = Object.fromEntries(card.metrics.map((m) => [m.key, m.value]));
    expect(by['first_try']).toBeCloseTo(2 / 8);
    expect(by['kept_unedited']).toBeCloseTo(1 / 2);
    expect(by['corrections_per_run']).toBeCloseTo(1 / 8);
    expect(by['failure_rate']).toBeCloseTo(2 / 8);
    expect(by['cost_per_finished']).toBeCloseTo(0.35 / 3);

    // A day later r9 has still not been answered: abandoned, and counted.
    const later = new Date(Date.parse(store.runs.get(r9.runId)!.endedAt!) + ABANDON_AFTER_MS).toISOString();
    expect(store.scores.settlePending(later)).toEqual([botId]);
    expect(outcome(r9.runId)).toBe('abandoned');
    expect(store.scores.days(botId, today(), today())[0]).toMatchObject({ runs: 9, abandoned: 1 });

    // An edit to r1's work after the fact makes it finished with changes.
    store.feedback.record({ kind: 'edit', botId, runId: r1.runId, before: 'Hi!', after: 'Hi.' });
    expect(store.scores.settle(r1.runId)).toMatchObject({ outcome: 'finished_with_changes', changed: true });
    expect(store.scores.days(botId, today(), today())[0]).toMatchObject({ finished: 1, finishedWithChanges: 2, corrections: 2 });

    // The recent list: newest first, dry runs left out, waiting runs shown with no outcome.
    const recent = store.scores.recentRuns(botId, 20);
    expect(recent).toHaveLength(9);
    expect(recent.map((r) => r.runId)).not.toContain(r10.runId);
    expect(recent.find((r) => r.runId === r1.runId)).toMatchObject({ prompt: 'task 1', outcome: 'finished_with_changes' });
    store.close();
  });

  it('a waiting run is settled by the person answering in its thread', async () => {
    const k = kit();
    const r = await k.run({ tools: [['ask_human', true]] });
    expect(k.store.runs.get(r.runId)?.outcome).toBeNull();
    await tick();
    k.store.messages.create({ threadId: k.threadId, authorKind: 'human', authorId: 'user', bodyMd: 'Tuesday' });
    expect(k.store.scores.settlePending(undefined, k.threadId)).toEqual([k.botId]);
    expect(k.store.runs.get(r.runId)?.outcome).toBe('finished');
    k.store.close();
  });

  it('links feedback to its run from what it points at', async () => {
    const k = kit();
    const a = await k.run({});
    expect(k.store.feedback.record({ kind: 'thumb_up', botId: k.botId, messageId: a.replyId }).runId).toBe(a.runId);
    await tick();
    const m = k.store.messages.create({ threadId: k.threadId, authorKind: 'human', authorId: 'user', bodyMd: 'no' });
    expect(k.store.feedback.record({ kind: 'correction', botId: k.botId, messageId: m.id }).runId).toBe(a.runId);
    expect(k.store.feedback.record({ kind: 'reroute', botId: k.botId }).runId).toBeNull();
    k.store.close();
  });

  it('drops a day that has nothing left in it', () => {
    const k = kit();
    expect(k.store.scores.rollDay(k.botId, '2001-01-01')).toBeNull();
    expect(k.store.scores.days(k.botId, '2001-01-01', '2001-01-01')).toEqual([]);
    k.store.close();
  });
});

describe('the backfill', () => {
  let dir = '';
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it('opening a database from before migration 42 gives every past run an outcome and the last 30 days a scorecard', () => {
    dir = mkdtempSync(join(tmpdir(), 'scores-'));
    const file = join(dir, 'ws.db');

    /* A workspace at migration 41, written the way the app wrote it then. */
    const db = new Database(file);
    applyPragmas(db);
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 41),
    );
    /* From today's local noon, not now: a run that starts a minute before midnight ends on the next day. */
    const noon = new Date();
    noon.setHours(12, 0, 0, 0);
    const at = (daysAgo: number, plusMs = 0): string => new Date(noon.getTime() - daysAgo * 86_400_000 + plusMs).toISOString();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws', 'W', '', ?, ?)`).run(at(60), at(60));
    db.prepare(`INSERT INTO bot (id, workspace_id, name, created_at, updated_at) VALUES ('bot', 'ws', 'Reports', ?, ?)`).run(at(60), at(60));
    db.prepare(`INSERT INTO channel (id, workspace_id, kind, name, created_at) VALUES ('ch', 'ws', 'dm', 'Reports', ?)`).run(at(60));
    db.prepare(`INSERT INTO thread (id, channel_id, bot_id, created_at, last_active_at) VALUES ('th', 'ch', 'bot', ?, ?)`).run(at(60), at(1));
    const message = db.prepare(`INSERT INTO message (id, thread_id, author_kind, author_id, body_md, created_at) VALUES (?, 'th', ?, ?, '', ?)`);
    const run = db.prepare(
      `INSERT INTO run (id, message_id, thread_id, bot_id, status, error, cost_usd, started_at, ended_at)
       VALUES (?, ?, 'th', 'bot', ?, ?, ?, ?, ?)`,
    );
    /* One run a day for 40 days: every fifth failed, the rest done. */
    for (let d = 40; d >= 1; d -= 1) {
      message.run(`m${d}`, 'bot', 'bot', at(d));
      run.run(`r${d}`, `m${d}`, d % 5 === 0 ? 'failed' : 'done', d % 5 === 0 ? 'boom' : null, 0.01, at(d), at(d, 60_000));
    }
    /* A correction on day 3's run, from before runs were linked. */
    message.run('fix', 'human', 'user', at(3, 120_000));
    db.prepare(`INSERT INTO feedback_event (id, kind, bot_id, message_id, text, created_at) VALUES ('f1', 'correction', 'bot', 'fix', 'no', ?)`).run(at(3, 120_000));
    db.close();

    const store = openStore({ file });
    expect(store.runs.get('r10')?.outcome).toBe('failed');
    expect(store.runs.get('r4')?.outcome).toBe('finished');
    expect(store.runs.get('r3')?.outcome).toBe('finished_with_changes');
    expect(store.feedback.get('f1')?.runId).toBe('r3');

    const days = store.scores.days('bot', addDays(today(), -29), today());
    const sum = (k: 'runs' | 'failed' | 'finishedWithChanges' | 'corrections'): number => days.reduce((s, d) => s + d[k], 0);
    /* Days 1–29 ago fall inside "the last 30 days" (today has none): 29 runs, five of them failures (5, 10, 15, 20, 25). */
    expect(sum('runs')).toBe(29);
    expect(sum('failed')).toBe(5);
    expect(sum('finishedWithChanges')).toBe(1);
    expect(sum('corrections')).toBe(1);
    expect(store.workspace.get().labsLearning).toBe(true);
    store.close();
  });
});
