import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { CLEARED_BODY, HIT_CLOSE, HIT_OPEN, nowIso } from '@harness/core';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore } from './store.js';
import type { Store } from './types.js';

function setup(): { store: Store; botId: string; channelId: string } {
  const store = openStore({ file: ':memory:' });
  const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
  const channel = store.channels.dmFor(bot.id, bot.name);
  return { store, botId: bot.id, channelId: channel.id };
}

function say(store: Store, threadId: string, body: string, authorKind: 'human' | 'bot' = 'human', authorId = 'user') {
  return store.messages.create({ threadId, authorKind, authorId, bodyMd: body });
}

describe('migration 30: history', () => {
  it('indexes 50,000 existing messages in under ten seconds, and a search answers in under 50 ms', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 29));
    const now = nowIso();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws_1', 'Acme', '', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO bot (id, workspace_id, name, created_at, updated_at) VALUES ('bot_1', 'ws_1', 'Ada', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO channel (id, workspace_id, kind, name, created_at) VALUES ('ch_1', 'ws_1', 'dm', 'Ada', ?)`).run(now);
    const thread = db.prepare(`INSERT INTO thread (id, channel_id, title, bot_id, runtime_session_id, created_at, last_active_at) VALUES (?, 'ch_1', ?, 'bot_1', ?, ?, ?)`);
    const msg = db.prepare(`INSERT INTO message (id, thread_id, author_kind, author_id, body_md, created_at) VALUES (?, ?, 'human', 'user', ?, ?)`);
    const words = ['invoice', 'deploy', 'pricing', 'roadmap', 'hiring', 'budget', 'launch', 'refund', 'contract', 'design'];
    db.transaction(() => {
      for (let t = 0; t < 500; t += 1) {
        thread.run(`th_${t}`, `Thread ${t} about ${words[t % 10]}`, t === 0 ? 'sess_0' : null, now, now);
        for (let m = 0; m < 100; m += 1) {
          msg.run(`msg_${t}_${m}`, `th_${t}`, `Message ${m} on ${words[(t + m) % 10]} and ${words[(t * m) % 10]} with a little more text so it is not tiny`, now);
        }
      }
    })();
    db.prepare(`UPDATE message SET body_md = 'We decided the Pro plan is $49 per month' WHERE id = 'msg_7_7'`).run();

    const t0 = performance.now();
    migrate(db);
    const backfill = performance.now() - t0;
    expect(backfill).toBeLessThan(10_000);
    expect((db.prepare('SELECT COUNT(*) AS n FROM message_fts').get() as { n: number }).n).toBe(50_000);
    expect(db.prepare("SELECT runtime_session_id AS s FROM thread_session WHERE thread_id = 'th_0' AND bot_id = 'bot_1'").get()).toEqual({ s: 'sess_0' });

    const t1 = performance.now();
    const rows = db.prepare(`SELECT rowid FROM message_fts WHERE message_fts MATCH '"pro"* AND "plan"*' ORDER BY bm25(message_fts) LIMIT 20`).all();
    expect(performance.now() - t1).toBeLessThan(50);
    expect(rows).toHaveLength(1);
  });
});

describe('searching past conversations', () => {
  it('finds a message as soon as it is written, and after it streams in', () => {
    const { store, botId, channelId } = setup();
    const th = store.threads.create({ channelId, botId, title: 'Pricing review' });
    say(store, th.id, 'What should the Pro plan cost?');
    const reply = say(store, th.id, '', 'bot', botId);
    store.messages.appendBody(reply.id, 'I would price ');
    store.messages.appendBody(reply.id, 'it at $49 a month.');

    const hits = store.history.search('pro plan cost');
    expect(hits.map((h) => h.messageId)).toContain(store.messages.listByThread(th.id)[0]!.id);
    const priced = store.history.search('price 49');
    expect(priced[0]!.messageId).toBe(reply.id);
    expect(priced[0]!.snippet).toContain(`${HIT_OPEN}`);
    expect(priced[0]!.snippet).toContain(`${HIT_CLOSE}`);
    expect(priced[0]!.threadTitle).toBe('Pricing review');
  });

  it('puts a decision first, then relevance, and finds a conversation by its title', () => {
    const { store, botId, channelId } = setup();
    const a = store.threads.create({ channelId, botId, title: 'Brainstorm' });
    const b = store.threads.create({ channelId, botId, title: 'Quarterly pricing' });
    say(store, a.id, 'Pricing pricing pricing: maybe $39, maybe $59, pricing is hard');
    const decided = say(store, b.id, 'Final: pricing is $49');
    expect(store.history.search('pricing')[0]!.messageId).not.toBe(decided.id);
    store.history.markDecision(decided.id, true);
    const hits = store.history.search('pricing');
    expect(hits[0]).toMatchObject({ messageId: decided.id, decided: true });
    expect(store.messages.get(decided.id)!.decidedAt).not.toBeNull();

    const byTitle = store.history.search('quarterly');
    expect(byTitle[0]).toMatchObject({ threadId: b.id, messageId: null });
  });

  it('narrows to one bot, and to a date range', () => {
    const { store, botId, channelId } = setup();
    const ben = store.bots.create({ name: 'Ben', role: '', systemPrompt: '' });
    const benDm = store.channels.dmFor(ben.id, ben.name);
    const mine = store.threads.create({ channelId, botId });
    const his = store.threads.create({ channelId: benDm.id, botId: ben.id });
    say(store, mine.id, 'roadmap for October');
    say(store, his.id, 'roadmap for November');
    expect(store.history.search('roadmap', { botId }).map((h) => h.threadId)).toEqual([mine.id]);
    expect(store.history.search('roadmap', { until: '2000-01-01T00:00:00.000Z' })).toEqual([]);
    expect(store.history.search('"; DROP TABLE message; --')).toEqual([]);
  });
});

describe('a session per bot per conversation', () => {
  it('keeps each bot’s engine session apart in one thread', () => {
    const { store, botId, channelId } = setup();
    const ben = store.bots.create({ name: 'Ben', role: '', systemPrompt: '' });
    const th = store.threads.create({ channelId, botId });
    store.history.setSession(th.id, botId, 's_ada');
    store.history.setSession(th.id, ben.id, 's_ben');
    expect(store.history.sessionFor(th.id, botId)).toBe('s_ada');
    expect(store.history.sessionFor(th.id, ben.id)).toBe('s_ben');
    store.history.setSession(th.id, ben.id, null);
    expect(store.history.sessionFor(th.id, ben.id)).toBeNull();
    expect(store.history.clearSessions()).toBe(1);
  });

  it('keeps what a session read with that session, and forgets it with the session (migration 57)', () => {
    const { store, botId, channelId } = setup();
    const th = store.threads.create({ channelId, botId });
    store.history.setSession(th.id, botId, 's_1');
    expect(store.history.taintFor(th.id, botId, 's_1')).toBeNull();
    store.history.setTaint(th.id, botId, 's_1', 'This came after reading a web page.');
    expect(store.history.taintFor(th.id, botId, 's_1')).toBe('This came after reading a web page.');
    // The same id set again (a resume) keeps it.
    store.history.setSession(th.id, botId, 's_1');
    expect(store.history.taintFor(th.id, botId, 's_1')).toBe('This came after reading a web page.');
    // A taint for a session the pair no longer holds changes nothing.
    store.history.setTaint(th.id, botId, 's_other', 'x');
    expect(store.history.sessionFor(th.id, botId)).toBe('s_1');
    expect(store.history.taintFor(th.id, botId, 's_other')).toBeNull();
    // A new session starts clean.
    store.history.setSession(th.id, botId, 's_2');
    expect(store.history.taintFor(th.id, botId, 's_2')).toBeNull();
    expect(store.history.taintFor(th.id, botId, 's_1')).toBeNull();
    // A session the table has no row for yet (a thread's own, from before migration 30) gets one.
    const legacy = store.threads.create({ channelId, botId });
    store.history.setTaint(legacy.id, botId, 's_legacy', 'This came after reading a file.');
    expect(store.history.sessionFor(legacy.id, botId)).toBe('s_legacy');
    expect(store.history.taintFor(legacy.id, botId, 's_legacy')).toBe('This came after reading a file.');
    // The engine replaced: every id, and so every taint, is gone.
    store.history.clearSessions();
    expect(store.history.taintFor(legacy.id, botId, 's_legacy')).toBeNull();
  });
});

describe('retention', () => {
  it('clears the words of idle conversations and keeps their cost and runs', () => {
    const { store, botId, channelId } = setup();
    const old = store.threads.create({ channelId, botId, title: 'Old' });
    const fresh = store.threads.create({ channelId, botId, title: 'Fresh' });
    const m = say(store, old.id, 'the secret launch date is May 4');
    say(store, fresh.id, 'the launch date moved');
    const run = store.runs.create({ threadId: old.id, botId, messageId: m.id, prompt: 'the secret launch date', initiator: 'person' });
    store.runs.finish(run.id, 'done', null);
    store.history.setSession(old.id, botId, 's_old');

    // Nothing is old yet.
    expect(store.history.clearOlderThan(30)).toEqual([]);
    const cleared = store.history.clearOlderThan(30, new Date(Date.now() + 40 * 86_400_000));
    expect(cleared).toEqual(expect.arrayContaining([old.id, fresh.id]));

    expect(store.messages.get(m.id)!.bodyMd).toBe(CLEARED_BODY);
    expect(store.runs.get(run.id)).toBeDefined();
    expect(store.threads.get(old.id)!.clearedAt).not.toBeNull();
    expect(store.history.sessionFor(old.id, botId)).toBeNull();
    expect(store.history.search('secret').map((h) => h.threadId)).not.toContain(old.id);
  });
});
