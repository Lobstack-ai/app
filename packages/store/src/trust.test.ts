import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore } from './store.js';

/** Migration 45: earned autonomy's track records, backfilled from approvals already decided. */
describe('migration 45: trust records', () => {
  it('the open that applies it works out a record for every shape already approved', () => {
    const dir = mkdtempSync(join(tmpdir(), 'trust-'));
    const file = join(dir, 'w.db');
    const db = new Database(file);
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 44));
    const t = (n: number) => new Date(Date.UTC(2026, 9, 1 + n, 15)).toISOString();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws', 'W', '', ?, ?)`).run(t(0), t(0));
    db.prepare(`INSERT INTO bot (id, workspace_id, name, created_at, updated_at) VALUES ('bot', 'ws', 'Ops', ?, ?)`).run(t(0), t(0));
    db.prepare(`INSERT INTO channel (id, workspace_id, kind, name, created_at) VALUES ('ch', 'ws', 'dm', 'Ops', ?)`).run(t(0));
    db.prepare(`INSERT INTO thread (id, channel_id, bot_id, created_at, last_active_at) VALUES ('th', 'ch', 'bot', ?, ?)`).run(t(0), t(0));
    for (let i = 0; i < 4; i++) {
      db.prepare(`INSERT INTO message (id, thread_id, author_kind, author_id, body_md, created_at) VALUES (?, 'th', 'bot', 'bot', '', ?)`).run(`m${i}`, t(i));
      db.prepare(`INSERT INTO run (id, message_id, thread_id, bot_id, status, started_at, ended_at, initiator) VALUES (?, ?, 'th', 'bot', 'done', ?, ?, 'person')`).run(`r${i}`, `m${i}`, t(i), t(i));
      db.prepare(
        `INSERT INTO approval (id, run_id, thread_id, bot_id, request_id, kind, intention, target, detail, detail_json, state, decided_by, decided_at, created_at, initiator)
         VALUES (?, ?, 'th', 'bot', ?, 'shell', 'Run the tests', 'pnpm test', '', '{"server":null}', 'granted', 'person', ?, ?, 'person')`,
      ).run(`a${i}`, `r${i}`, `q${i}`, t(i), t(i));
    }
    db.close();
    const store = openStore({ file });
    const [rec] = store.trust.listByBot('bot');
    expect(rec).toMatchObject({ fingerprint: 'shell:builtin:pnpm test', actionClass: 'shell', label: 'Run `pnpm test`', approved: 4, streak: 4, days: 4 });
    expect(store.workspace.get().labsLearningAutonomy).toBe(true);
    expect(store.bots.require('bot').autonomyEnabled).toBe(true);
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('grants: live for exactly the shape, revoke once, expiry', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    const g = store.grants.create({ botId: 'b', fingerprint: 'shell:builtin:pnpm test', actionClass: 'shell', label: 'Run `pnpm test`', attendedOnly: true });
    expect(store.grants.live('b', 'shell:builtin:pnpm test')?.id).toBe(g.id);
    expect(store.grants.live('b', 'shell:builtin:pnpm test --filter x')).toBeUndefined();
    expect(store.grants.use(g.id)?.uses).toBe(1);
    expect(store.grants.revoke(g.id, 'denied')?.revokedReason).toBe('denied');
    expect(store.grants.revoke(g.id, 'failed')).toBeUndefined();
    expect(store.grants.live('b', 'shell:builtin:pnpm test')).toBeUndefined();
    const trial = store.grants.create({ botId: 'b', fingerprint: 'k', actionClass: 'file_edit', label: 'x', attendedOnly: false, expiresAt: '2026-01-01T00:00:00.000Z' });
    expect(store.grants.live('b', 'k')).toBeUndefined();
    expect(store.grants.due().map((x) => x.id)).toEqual([trial.id]);
  });
});
