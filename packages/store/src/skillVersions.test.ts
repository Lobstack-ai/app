import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { nowIso } from '@harness/core';
import { applyPragmas, migrate, MIGRATIONS, type Migration } from './schema.js';
import { openStore } from './store.js';

/**
 * Migration 44 and the skill repo's history (bots that learn, step 3).
 */

const skillInput = (slug: string, body: string) => ({
  slug,
  title: slug,
  description: `When to use ${slug}`,
  body,
  version: '',
  author: '',
  license: '',
  category: '',
  tags: [],
  source: 'paste' as const,
});

describe('migration 44: skill versions', () => {
  it('gives every existing skill exactly one version, its current words, from import', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 42));
    const now = nowIso();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws', 'A', '', ?, ?)`).run(now, now);
    for (const [id, body] of [['skl_a', 'Alpha'], ['skl_b', 'Beta']]) {
      db.prepare(
        `INSERT INTO skill (id, workspace_id, slug, title, description, body, created_at, updated_at)
         VALUES (?, 'ws', ?, ?, 'd', ?, ?, ?)`,
      ).run(id, id, id, body, now, now);
    }
    migrate(db);
    const versions = db.prepare('SELECT skill_id, n, body, source FROM skill_version ORDER BY skill_id').all();
    expect(versions).toEqual([
      { skill_id: 'skl_a', n: 1, body: 'Alpha', source: 'import' },
      { skill_id: 'skl_b', n: 1, body: 'Beta', source: 'import' },
    ]);
    expect(db.prepare('SELECT current_version FROM skill').all()).toEqual([{ current_version: 1 }, { current_version: 1 }]);
  });

  it('the runner applies a migration it has not recorded even below the highest one', () => {
    // Steps 2 and 3 of bots that learn take 43 and 44 in parallel; whichever
    // merges second must still run on a machine that opened the first.
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db); // up to 44
    const late: Migration = {
      version: 43,
      name: 'landed_after_44',
      up: (d) => d.exec('CREATE TABLE late_one (id TEXT)'),
    };
    expect(migrate(db, [...MIGRATIONS, late])).toEqual([43]);
    expect(migrate(db, [...MIGRATIONS, late])).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'late_one'").get()).toBeTruthy();
  });
});

describe('skill history', () => {
  function fresh() {
    return openStore({ file: ':memory:', workspaceName: 'Test' });
  }

  it('a new skill starts at version 1', () => {
    const store = fresh();
    const { skill } = store.skills.upsert(skillInput('notes', 'v1'));
    expect(skill.currentVersion).toBe(1);
    expect(store.skills.versions(skill.id).map((v) => [v.n, v.body, v.source])).toEqual([[1, 'v1', 'user']]);
  });

  it('a change appends n+1; a save with the same words appends nothing', () => {
    const store = fresh();
    const { skill } = store.skills.upsert(skillInput('notes', 'v1'));
    const two = store.skills.edit(skill.id, { body: 'v2' }, { source: 'user', createdBy: 'Brandon' });
    expect(two.currentVersion).toBe(2);
    const same = store.skills.edit(skill.id, { body: 'v2', tags: ['x'] });
    expect(same.currentVersion).toBe(2);
    expect(store.skills.versions(skill.id).map((v) => v.n)).toEqual([2, 1]);
    expect(store.skills.version(skill.id, 2)?.createdBy).toBe('Brandon');
  });

  it('every write path is versioned: a re-paste, a rename, Save as skill', () => {
    const store = fresh();
    const { skill } = store.skills.upsert(skillInput('notes', 'v1'));
    store.skills.upsert({ ...skillInput('notes', 'v1') }); // same file again: nothing
    store.skills.upsert({ ...skillInput('notes', 'v2'), source: 'thread' });
    store.skills.rename(skill.id, 'notes', 'Notes, renamed');
    expect(store.skills.versions(skill.id).map((v) => [v.n, v.source])).toEqual([
      [3, 'user'],
      [2, 'distill'],
      [1, 'user'],
    ]);
  });

  it('removing a skill removes its history', () => {
    const store = fresh();
    const { skill } = store.skills.upsert(skillInput('notes', 'v1'));
    store.skills.remove(skill.id);
    expect(store.skills.versions(skill.id)).toEqual([]);
  });

  it('versionAt answers what a past run saw', async () => {
    const store = fresh();
    const { skill } = store.skills.upsert(skillInput('notes', 'v1'));
    const between = new Date(Date.now() + 5).toISOString();
    await new Promise((r) => setTimeout(r, 15));
    store.skills.edit(skill.id, { body: 'v2' });
    expect(store.skills.versionAt(skill.id, between)?.body).toBe('v1');
    expect(store.skills.versionAt(skill.id, '2000-01-01T00:00:00.000Z')).toBeUndefined();
  });
});

describe('replay reports', () => {
  it('round-trip, newest first', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'Test' });
    const base = {
      botId: 'bot_x',
      change: { kind: 'skill' as const, skillId: 'skl_x', body: 'b' },
      cases: [],
      better: 2,
      worse: 1,
      ties: 0,
      costUsd: 0.03,
      note: null,
    };
    store.replayReports.create({ ...base, id: 'rpl_1', createdAt: 1 });
    store.replayReports.create({ ...base, id: 'rpl_2', createdAt: 2, note: 'No past runs to test against.' });
    expect(store.replayReports.get('rpl_1')).toEqual({ ...base, id: 'rpl_1', createdAt: 1 });
    expect(store.replayReports.listByBot('bot_x').map((r) => r.id)).toEqual(['rpl_2', 'rpl_1']);
  });
});
