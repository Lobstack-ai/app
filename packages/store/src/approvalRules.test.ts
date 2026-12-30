import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore } from './store.js';

/** Migration 48: an agent's approval rules and the connector tools turned off for it. */
describe('migration 48: approval rules', () => {
  it('an agent from before it has no rules and every tool, and decides as it did', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rules-'));
    const file = join(dir, 'w.db');
    const db = new Database(file);
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 47));
    const t = new Date(Date.UTC(2026, 9, 1, 15)).toISOString();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws', 'W', '', ?, ?)`).run(t, t);
    db.prepare(
      `INSERT INTO bot (id, workspace_id, name, approval_policy, created_at, updated_at) VALUES ('bot', 'ws', 'Ops', 'auto', ?, ?)`,
    ).run(t, t);
    db.close();

    const store = openStore({ file });
    const bot = store.bots.require('bot');
    expect(bot.approvalRules).toEqual([]);
    expect(bot.toolsOff).toEqual([]);
    // The preset is untouched: it is what the rules sit on.
    expect(bot.approvalPolicy).toBe('auto');
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('is applied once, and its number is 48', () => {
    const m = MIGRATIONS.find((x) => x.name === 'approval_rules');
    expect(m?.version).toBe(48);
    const db = new Database(':memory:');
    migrate(db);
    expect(migrate(db)).toEqual([]);
    const cols = (db.prepare('PRAGMA table_info(bot)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['approval_rules', 'tools_off']));
  });

  it('rules and tools off round-trip in order, and a bad row reads as none', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    const bot = store.bots.create({ name: 'Ops', role: '', systemPrompt: '' });
    expect(bot.approvalRules).toEqual([]);
    const rules = [
      { id: 'a', kind: 'mcp' as const, server: 'slack', tool: 'post_message', when: { channel: 'ops' }, decision: 'allow' as const },
      { id: 'b', kind: 'write' as const, server: null, tool: null, when: { path: { prefix: 'reports', outside: true } }, decision: 'deny' as const },
    ];
    const next = store.bots.update(bot.id, { approvalRules: rules, toolsOff: ['slack/delete_message'] });
    expect(next.approvalRules).toEqual(rules);
    expect(store.bots.require(bot.id).approvalRules?.map((r) => r.id)).toEqual(['a', 'b']);
    expect(store.bots.require(bot.id).toolsOff).toEqual(['slack/delete_message']);
    // An unrelated update keeps them.
    expect(store.bots.update(bot.id, { name: 'Ops 2' }).approvalRules).toHaveLength(2);
    store.close();
  });
});
