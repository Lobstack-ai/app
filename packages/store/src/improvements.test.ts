import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyPragmas, MIGRATIONS, migrate, openStore, openUserMemory, OWNER } from './index.js';

/*
 * Bots that learn, step 2 (migration 43): the improvement table, taste moved
 * into it, tool call trust, and memory that holds up.
 */

let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
});

/** A workspace at migration 42, written the way the app wrote it then. */
function workspaceAt42(file: string): void {
  const db = new Database(file);
  applyPragmas(db);
  migrate(
    db,
    MIGRATIONS.filter((m) => m.version <= 42),
  );
  const at = '2026-10-01T10:00:00.000Z';
  db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws', 'W', '', ?, ?)`).run(at, at);
  db.prepare(`INSERT INTO bot (id, workspace_id, name, profile_md, created_at, updated_at) VALUES ('bot', 'ws', 'Reports', '- Reports go out on Fridays', ?, ?)`).run(at, at);
  db.prepare(
    `INSERT INTO memory_item (id, scope, scope_id, text, ord, created_at, updated_at) VALUES ('mem_n', 'bot', 'bot', '- Reports go out on Fridays', 0, ?, ?)`,
  ).run(at, at);
  db.prepare(`INSERT INTO channel (id, workspace_id, kind, name, created_at) VALUES ('ch', 'ws', 'dm', 'Reports', ?)`).run(at);
  db.prepare(`INSERT INTO thread (id, channel_id, bot_id, created_at, last_active_at) VALUES ('th', 'ch', 'bot', ?, ?)`).run(at, at);
  db.prepare(`INSERT INTO message (id, thread_id, author_kind, author_id, body_md, created_at) VALUES ('m1', 'th', 'bot', 'bot', '', ?)`).run(at);
  db.prepare(`INSERT INTO run (id, message_id, thread_id, bot_id, status, started_at, ended_at) VALUES ('r1', 'm1', 'th', 'bot', 'done', ?, ?)`).run(at, at);
  db.prepare(`INSERT INTO step (id, run_id, ordinal, kind, summary, created_at) VALUES ('s1', 'r1', 0, 'tool', 'x', ?)`).run(at);
  const call = db.prepare(`INSERT INTO tool_call (id, step_id, run_id, server, tool, created_at) VALUES (?, 's1', 'r1', ?, ?, ?)`);
  call.run('tc_web', 'browser', 'web_fetch', at);
  call.run('tc_file', 'harness', 'read_file', at);
  call.run('tc_note', 'harness', 'remember', at);
  call.run('tc_mail', 'gmail', 'send_message', at);
  const event = db.prepare(`INSERT INTO feedback_event (id, kind, bot_id, text, before_text, after_text, created_at) VALUES (?, 'edit', ?, '', 'Hi!', 'Hi', ?)`);
  for (const id of ['f1', 'f2', 'f3', 'f4']) event.run(id, 'bot', at);
  const proposal = db.prepare(
    `INSERT INTO taste_proposal (id, scope, bot_id, text, evidence_json, source, status, memory_id, created_at, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  proposal.run('tst_a', 'bot', 'bot', 'No exclamation marks.', '["f1","f2","f3"]', 'no-exclamations', 'proposed', null, at, null);
  proposal.run('tst_b', 'bot', 'bot', 'Short sentences.', '["f4"]', 'model', 'kept', 'mem_x', at, '2026-10-02T10:00:00.000Z');
  proposal.run('tst_c', 'user', null, 'No emoji.', '["f1","f2"]', 'no-emoji', 'dismissed', null, at, '2026-10-02T11:00:00.000Z');
  db.close();
}

describe('migration 43', () => {
  it('moves every taste proposal into improvements, and Taste reads exactly what it read before', () => {
    dir = mkdtempSync(join(tmpdir(), 'improvements-'));
    const file = join(dir, 'ws.db');
    workspaceAt42(file);

    /* What Taste read at 42, through the repo of the day: the raw rows. */
    const before = new Database(file);
    const rows = before.prepare('SELECT COUNT(*) AS n FROM taste_proposal').get() as { n: number };
    before.close();

    const store = openStore({ file });
    expect(store.improvements.list({ kinds: ['taste'] })).toHaveLength(rows.n);

    const a = store.feedback.proposal('tst_a')!;
    expect(a).toMatchObject({ scope: 'bot', botId: 'bot', text: 'No exclamation marks.', evidence: ['f1', 'f2', 'f3'], source: 'no-exclamations', status: 'proposed', memoryId: null });
    expect(store.feedback.proposal('tst_b')).toMatchObject({ status: 'kept', source: 'model', memoryId: 'mem_x', decidedAt: '2026-10-02T10:00:00.000Z' });
    expect(store.feedback.proposal('tst_c')).toMatchObject({ scope: 'user', botId: null, status: 'dismissed' });

    const imp = store.improvements.get('tst_a')!;
    expect(imp).toMatchObject({ kind: 'taste', source: 'detector', scope: 'bot', scopeId: 'bot', status: 'proposed', evidence: [{ type: 'feedback', id: 'f1' }, { type: 'feedback', id: 'f2' }, { type: 'feedback', id: 'f3' }] });
    expect(store.improvements.get('tst_c')).toMatchObject({ scope: 'user', scopeId: 'me', status: 'rejected', decidedBy: 'owner' });

    /* The panel's queries: a bot's list and the person's. */
    expect(store.feedback.proposals({ botId: 'bot' }).map((p) => p.id).sort()).toEqual(['tst_a', 'tst_b']);
    expect(store.feedback.proposals({ scope: 'user' }).map((p) => p.id)).toEqual(['tst_c']);
    expect(store.feedback.keys().size).toBe(3);
    store.close();

    /* The old name answers, read-only, for one release. */
    const after = new Database(file);
    const view = after.prepare('SELECT id, status, text, memory_id FROM taste_proposal ORDER BY id').all();
    expect(view).toEqual([
      { id: 'tst_a', status: 'proposed', text: 'No exclamation marks.', memory_id: null },
      { id: 'tst_b', status: 'kept', text: 'Short sentences.', memory_id: 'mem_x' },
      { id: 'tst_c', status: 'dismissed', text: 'No emoji.', memory_id: null },
    ]);
    expect(() => after.prepare(`INSERT INTO taste_proposal (id, scope, text, source, created_at) VALUES ('x', 'bot', 't', 's', 'now')`).run()).toThrow();
    after.close();
  });

  it('marks what came from outside external, by tool, and leaves the rest internal', () => {
    dir = mkdtempSync(join(tmpdir(), 'improvements-'));
    const file = join(dir, 'ws.db');
    workspaceAt42(file);
    const store = openStore({ file });
    const trust = Object.fromEntries(store.toolCalls.listByRun('r1').map((t) => [t.id, t.trust]));
    expect(trust).toEqual({ tc_web: 'external', tc_file: 'external', tc_note: 'internal', tc_mail: 'external' });

    const step = store.steps.create({ runId: 'r1', kind: 'tool', summary: 'x' });
    expect(store.toolCalls.create({ stepId: step.id, runId: 'r1', server: 'browser', tool: 'browser_read', args: {}, isReadOnly: true }).trust).toBe('external');
    expect(store.toolCalls.create({ stepId: step.id, runId: 'r1', server: 'harness', tool: 'save_routine', args: {}, isReadOnly: false }).trust).toBe('internal');
    store.close();
  });

  it('gives every bot learning on and a $0.05 budget, and the workspace "Suggest improvements" on', () => {
    dir = mkdtempSync(join(tmpdir(), 'improvements-'));
    const file = join(dir, 'ws.db');
    workspaceAt42(file);
    const store = openStore({ file });
    expect(store.bots.require('bot')).toMatchObject({ learningEnabled: true, learningBudgetUsd: 0.05 });
    expect(store.workspace.get().labsLearningImprovements).toBe(true);
    /* The bot's notes made it through the memory columns being added. */
    expect(store.memory.list({ scope: 'bot', scopeId: 'bot' }).map((i) => [i.text, i.confidence, i.evidence])).toEqual([['- Reports go out on Fridays', null, null]]);
    store.close();
  });
});

describe('improvements repo', () => {
  const fresh = () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    return { store, bot };
  };

  it('moves a proposal once: a second decision is refused', () => {
    const { store, bot } = fresh();
    const p = store.improvements.propose({ botId: bot.id, scope: 'bot', scopeId: bot.id, kind: 'lesson', afterText: 'Send reports as PDF.', rationale: 'Asked three times.', evidence: [{ type: 'feedback', id: 'f1' }], confidence: 0.9, source: 'review' });
    expect(p).toMatchObject({ status: 'proposed', decidedAt: null, appliedRef: null, replay: null, source: 'review' });
    expect(store.improvements.countProposed()).toEqual({ [bot.id]: 1 });
    const kept = store.improvements.decide(p.id, 'edited', { afterText: 'Send reports as PDF, never Word.', decidedBy: 'owner', appliedRef: 'mem_1' })!;
    expect(kept).toMatchObject({ status: 'edited', afterText: 'Send reports as PDF, never Word.', decidedBy: 'owner', appliedRef: 'mem_1' });
    expect(store.improvements.decide(p.id, 'rejected', { decidedBy: 'owner' })).toBeUndefined();
    expect(store.improvements.markUndone(p.id)?.status).toBe('undone');
    expect(store.improvements.markUndone(p.id)).toBeUndefined();
    expect(store.improvements.countProposed()).toEqual({});
  });

  it('expires only proposals older than the cut-off', () => {
    const { store, bot } = fresh();
    const base = { botId: bot.id, scope: 'bot' as const, scopeId: bot.id, kind: 'memory_add' as const, evidence: [{ type: 'run' as const, id: 'r' }], confidence: 0.5, source: 'review' as const };
    const old = store.improvements.propose({ ...base, afterText: 'old', createdAt: '2026-09-01T00:00:00.000Z' });
    const young = store.improvements.propose({ ...base, afterText: 'young', createdAt: '2026-10-10T00:00:00.000Z' });
    expect(store.improvements.expire('2026-09-28T00:00:00.000Z').map((i) => i.id)).toEqual([old.id]);
    expect(store.improvements.get(old.id)).toMatchObject({ status: 'expired', decidedBy: 'system' });
    expect(store.improvements.get(young.id)?.status).toBe('proposed');
  });
});

describe('memory that holds up', () => {
  it('keeps an episode out of the bot’s notes, through edits of the notes', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    store.memory.create({ scope: 'bot', scopeId: bot.id, text: 'Ships on Fridays' }, OWNER);
    const ep = store.memory.create({ scope: 'bot', scopeId: bot.id, kind: 'episode', text: 'Wrote the Acme weekly report; asked for PDF.', source: 'episode', expiresAt: '2027-01-01T00:00:00.000Z' }, { kind: 'bot', id: bot.id });
    expect(store.bots.require(bot.id).profileMd).toBe('- Ships on Fridays');
    expect(ep.text).toBe('Wrote the Acme weekly report; asked for PDF.');

    /* A person rewrites the notes: the episode is not theirs to lose. */
    store.bots.update(bot.id, { profileMd: '- Ships on Thursdays' });
    expect(store.memory.get(ep.id)?.forgottenAt).toBeNull();
    store.memory.forget(ep.id, OWNER);
    expect(store.bots.require(bot.id).profileMd).toBe('- Ships on Thursdays');
    expect(store.memory.get(ep.id)?.forgottenAt).not.toBeNull();
  });

  it('pushes an episode’s expiry out when it is used, and nothing else’s', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const ep = store.memory.create({ scope: 'bot', scopeId: bot.id, kind: 'episode', text: 'Did a thing', expiresAt: '2026-11-01T00:00:00.000Z' }, OWNER);
    const fact = store.memory.create({ scope: 'thread', scopeId: 'th', text: 'Due Friday', expiresAt: '2026-11-01T00:00:00.000Z' }, OWNER);
    store.memory.recordUse([ep.id, fact.id], { kind: 'bot', id: bot.id }, 'r1');
    expect(Date.parse(store.memory.get(ep.id)!.expiresAt!)).toBeGreaterThan(Date.now() + 89 * 86_400_000);
    expect(store.memory.get(fact.id)!.expiresAt).toBe('2026-11-01T00:00:00.000Z');
  });

  it('keeps client and repo items, with what they were learned from, in the person’s own file too', () => {
    dir = mkdtempSync(join(tmpdir(), 'improvements-'));
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const c = store.memory.create({ scope: 'client', scopeId: 'acme', kind: 'lesson', text: 'Acme wants invoices itemised', source: 'improvement', sourceRef: 'imp_1', confidence: 0.8, evidence: [{ type: 'feedback', id: 'f1' }] }, OWNER);
    expect(c).toMatchObject({ scope: 'client', scopeId: 'acme', confidence: 0.8, evidence: [{ type: 'feedback', id: 'f1' }], source: 'improvement', sourceRef: 'imp_1' });
    store.memory.create({ scope: 'repo', scopeId: 'repo_1', text: 'Run pnpm verify before saying tests pass' }, OWNER);
    expect(store.memory.search('invoices', { scopes: [{ scope: 'client', scopeId: 'acme' }] }).map((h) => h.item.id)).toEqual([c.id]);
    expect(store.memory.search('tests verify', { scopes: [{ scope: 'repo', scopeId: 'repo_1' }] })).toHaveLength(1);

    /* An older personal memory file, from before the columns. */
    const file = join(dir, 'me.db');
    const old = new Database(file);
    old.exec(`CREATE TABLE memory_item (id TEXT PRIMARY KEY, scope TEXT NOT NULL, scope_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'fact', text TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT 'edit', source_ref TEXT, ord INTEGER NOT NULL DEFAULT 0,
      created_by_kind TEXT NOT NULL DEFAULT 'person', created_by_id TEXT NOT NULL DEFAULT 'owner', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      expires_at TEXT, forgotten_at TEXT, last_used_at TEXT, use_count INTEGER NOT NULL DEFAULT 0)`);
    old.close();
    const me = openUserMemory(file);
    const kept = me.create({ scope: 'user', scopeId: 'me', kind: 'taste', text: 'No emoji', pinned: true, confidence: 0.6, evidence: [{ type: 'feedback', id: 'f9' }] }, OWNER);
    expect(me.get(kept.id)).toMatchObject({ confidence: 0.6, evidence: [{ type: 'feedback', id: 'f9' }] });
    me.close();
  });
});

describe('the learning budget', () => {
  it('adds up one bot’s side calls of one kind since an instant', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const call = (source: 'review' | 'taste', costUsd: number) =>
      store.usage.record({ source, botId: bot.id, model: 'm', tokensIn: 1, tokensOut: 1, tokensCached: 0, tokensCacheWrite: 0, costUsd, costBasis: 'metered', incomplete: false });
    call('review', 0.01);
    call('review', 0.02);
    call('taste', 0.5);
    expect(store.usage.sideCostSince(bot.id, 'review', '2000-01-01T00:00:00.000Z')).toBeCloseTo(0.03);
    expect(store.usage.sideCostSince(bot.id, 'review', '2999-01-01T00:00:00.000Z')).toBe(0);
  });
});
