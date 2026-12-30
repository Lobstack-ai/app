import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore } from './store.js';

/** Migration 52: a channel as a team, and a message that is part of a team run. */
describe('migration 52: channel team fields', () => {
  it('a channel from before it has no purpose, no brief, no lead, and nobody offers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'team-'));
    const file = join(dir, 'w.db');
    const db = new Database(file);
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 51));
    const t = new Date(Date.UTC(2026, 9, 1, 15)).toISOString();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws', 'W', '', ?, ?)`).run(t, t);
    db.prepare(`INSERT INTO channel (id, workspace_id, kind, name, member_bot_ids, created_at) VALUES ('ch', 'ws', 'channel', 'ops', '[]', ?)`).run(t);
    db.close();

    const store = openStore({ file });
    const channel = store.channels.require('ch');
    expect(channel).toMatchObject({ purpose: '', brief: null, leadBotId: null, proactive: false, digestRoutineId: null });
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('changes only the fields a patch names, and clears a lead with null', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Test' });
    const a = store.bots.create({ name: 'Ledger', role: 'books', systemPrompt: '' });
    const b = store.bots.create({ name: 'Pipeline', role: 'sales', systemPrompt: '' });
    const ch = store.channels.create({ kind: 'channel', name: 'finance', memberBotIds: [a.id, b.id], purpose: 'Money in and out' });
    expect(ch.purpose).toBe('Money in and out');

    const led = store.channels.update(ch.id, { leadBotId: b.id, proactive: true });
    expect(led).toMatchObject({ purpose: 'Money in and out', leadBotId: b.id, proactive: true, memberBotIds: [a.id, b.id] });

    const brief = { facts: [{ id: 'f1', text: 'Invoices go out on the 1st', by: 'person' as const, at: '2026-10-29T00:00:00.000Z', messageId: null }], decisions: [], questions: [], updatedAt: '2026-10-29T00:00:00.000Z' };
    const briefed = store.channels.update(ch.id, { brief, purpose: 'Books' });
    expect(briefed.brief).toEqual(brief);
    expect(briefed).toMatchObject({ purpose: 'Books', leadBotId: b.id, proactive: true });

    expect(store.channels.update(ch.id, { leadBotId: null }).leadBotId).toBeNull();
    store.close();
  });

  it('keeps a message part of the lead’s message', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Test' });
    const a = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
    const ch = store.channels.create({ kind: 'channel', name: 'finance', memberBotIds: [a.id] });
    const th = store.threads.create({ channelId: ch.id, botId: a.id });
    const lead = store.messages.create({ threadId: th.id, authorKind: 'bot', authorId: a.id, bodyMd: 'Combined' });
    const part = store.messages.create({ threadId: th.id, authorKind: 'bot', authorId: a.id, bodyMd: 'Part', partOf: lead.id });
    expect(store.messages.get(part.id)?.partOf).toBe(lead.id);
    expect(store.messages.get(lead.id)?.partOf).toBeNull();
    store.close();
  });
});
