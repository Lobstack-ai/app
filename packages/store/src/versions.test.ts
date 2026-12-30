import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { nowIso } from '@harness/core';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore } from './store.js';

describe('migration 33: artifact versions', () => {
  it('keeps every existing artifact, in series the way Library grouped them', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 32));
    const t = (n: number) => new Date(Date.UTC(2026, 8, 1, 0, n)).toISOString();
    const now = nowIso();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws', 'A', '', ?, ?)`).run(now, now);
    for (const b of ['bot_a', 'bot_b']) db.prepare(`INSERT INTO bot (id, workspace_id, name, created_at, updated_at) VALUES (?, 'ws', ?, ?, ?)`).run(b, b, now, now);
    db.prepare(`INSERT INTO channel (id, workspace_id, kind, name, created_at) VALUES ('ch', 'ws', 'dm', 'x', ?)`).run(now);
    db.prepare(`INSERT INTO thread (id, channel_id, title, bot_id, created_at, last_active_at) VALUES ('th', 'ch', '', 'bot_a', ?, ?)`).run(now, now);
    db.prepare(`INSERT INTO message (id, thread_id, author_kind, author_id, body_md, created_at) VALUES ('m', 'th', 'bot', 'bot_a', '', ?)`).run(now);
    for (const [run, bot] of [['r1', 'bot_a'], ['r2', 'bot_a'], ['r3', 'bot_b']]) {
      db.prepare(`INSERT INTO run (id, message_id, thread_id, bot_id, started_at) VALUES (?, 'm', 'th', ?, ?)`).run(run, bot, now);
    }
    const art = db.prepare(`INSERT INTO artifact (id, run_id, kind, title, uri, name, media_type, bytes, sha256, meta_json, created_at) VALUES (?, ?, 'file', '', '', ?, 'text/markdown', 1, ?, '{}', ?)`);
    art.run('a1', 'r1', 'Report.md', 's1', t(1));
    art.run('a2', 'r2', 'report.md', 's2', t(2));
    art.run('a3', 'r3', 'report.md', 's3', t(3));
    migrate(db);
    const rows = db.prepare('SELECT id, series_id, version FROM artifact ORDER BY id').all();
    expect(rows).toEqual([
      { id: 'a1', series_id: 'a1', version: 1 },
      { id: 'a2', series_id: 'a1', version: 2 },
      { id: 'a3', series_id: 'a3', version: 1 },
    ]);
  });
});

describe('new versions', () => {
  it('a re-post by the same bot joins the series; a person’s edit joins it as theirs', () => {
    const store = openStore({ file: ':memory:' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const ch = store.channels.dmFor(bot.id, bot.name);
    const th = store.threads.create({ channelId: ch.id, botId: bot.id });
    const mk = () => {
      const m = store.messages.create({ threadId: th.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
      return store.runs.create({ threadId: th.id, botId: bot.id, messageId: m.id, prompt: '', initiator: 'person' });
    };
    const first = store.artifacts.create({ runId: mk().id, kind: 'file', title: 'Plan', name: 'plan.md', mediaType: 'text/markdown', sha256: 'x1', bytes: 1 });
    const second = store.artifacts.create({ runId: mk().id, kind: 'file', title: 'Plan', name: 'Plan.md', mediaType: 'text/markdown', sha256: 'x2', bytes: 1 });
    const mine = store.artifacts.create({ runId: second.runId, kind: 'file', title: 'Plan', name: 'plan.md', mediaType: 'text/markdown', sha256: 'x3', bytes: 1, seriesId: first.seriesId!, author: 'person' });
    const other = store.artifacts.create({ runId: mk().id, kind: 'app', title: 'Calc', name: 'calc.html', mediaType: 'text/html', sha256: 'x4', bytes: 1 });
    expect([first.version, second.version, mine.version]).toEqual([1, 2, 3]);
    expect(second.seriesId).toBe(first.id);
    expect(store.artifacts.get(mine.id)).toMatchObject({ author: 'person', seriesId: first.id, version: 3 });
    expect(store.artifacts.versions(second.id).map((a) => a.id)).toEqual([mine.id, second.id, first.id]);
    expect(other).toMatchObject({ kind: 'app', seriesId: other.id, version: 1 });
    expect(store.artifacts.listAll({ kind: 'apps', limit: 10 }).map((r) => r.artifact.id)).toEqual([other.id]);
    expect(store.artifacts.listAll({ threadId: th.id, limit: 10 })).toHaveLength(4);
  });
});
