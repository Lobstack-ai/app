import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { memoryLines, nowIso } from '@harness/core';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore, openUserMemory } from './store.js';
import { OWNER } from './repos/memory.js';

const PROFILE = [
  '## Writing',
  '- Prefers short headlines',
  '',
  '- [pin] Deploys only on Tuesdays',
  '  - indented detail stays indented',
  '- Prefers short headlines',
].join('\n');
const KNOWLEDGE = '# Acme\n\n- Fiscal year starts in February\n- The CFO is Dana\n';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('migration 29: memory items', () => {
  it('turns every line of every note and of the knowledge into an item, and leaves both texts byte-identical', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 28));
    const now = nowIso();
    db.prepare(`INSERT INTO workspace (id, name, knowledge_md, created_at, updated_at) VALUES ('ws_1', 'Acme', ?, ?, ?)`).run(KNOWLEDGE, now, now);
    db.prepare(
      `INSERT INTO bot (id, workspace_id, name, profile_md, created_at, updated_at) VALUES ('bot_1', 'ws_1', 'Ada', ?, ?, ?)`,
    ).run(PROFILE, now, now);
    migrate(db);

    const items = db.prepare('SELECT * FROM memory_item ORDER BY scope, ord').all() as Array<{ scope: string; text: string; pinned: number; created_by_id: string; source: string }>;
    expect(items.filter((i) => i.scope === 'bot').map((i) => i.text)).toEqual(memoryLines(PROFILE));
    expect(items.filter((i) => i.scope === 'workspace').map((i) => i.text)).toEqual(memoryLines(KNOWLEDGE));
    expect(items.find((i) => i.text.includes('Tuesdays'))!.pinned).toBe(1);
    expect(new Set(items.map((i) => i.created_by_id))).toEqual(new Set(['migration']));
    expect(new Set(items.map((i) => i.source))).toEqual(new Set(['migration']));

    expect((db.prepare("SELECT profile_md FROM bot WHERE id = 'bot_1'").get() as { profile_md: string }).profile_md).toBe(PROFILE);
    expect((db.prepare("SELECT knowledge_md FROM workspace WHERE id = 'ws_1'").get() as { knowledge_md: string }).knowledge_md).toBe(KNOWLEDGE);

    const hits = db.prepare("SELECT text FROM memory_fts WHERE memory_fts MATCH 'fiscal'").all();
    expect(hits).toHaveLength(1);
  });
});

describe('memory items follow the text', () => {
  it('reads an edit in Notes as an edit, a new line as new and a removed line as forgotten', () => {
    const store = openStore({ file: ':memory:' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    store.bots.update(bot.id, { profileMd: '- Deploys on Tuesdays\n- Uses British spelling' });
    const [deploys, spelling] = store.memory.list({ scope: 'bot', scopeId: bot.id });

    store.bots.update(bot.id, { profileMd: '- Deploys on Thursdays\n- Likes tables' });
    const live = store.memory.list({ scope: 'bot', scopeId: bot.id });
    expect(live.map((i) => i.text)).toEqual(['- Deploys on Thursdays', '- Likes tables']);
    expect(live[0]!.id).toBe(deploys!.id);
    expect(store.memory.events(deploys!.id).map((e) => [e.action, e.before, e.after])).toEqual([
      ['create', null, '- Deploys on Tuesdays'],
      ['edit', '- Deploys on Tuesdays', '- Deploys on Thursdays'],
    ]);
    expect(store.memory.get(spelling!.id)!.forgottenAt).not.toBeNull();
    expect(store.memory.events(spelling!.id).at(-1)!.action).toBe('forget');
  });

  it('writes an item change back into the text, in place', () => {
    const store = openStore({ file: ':memory:' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    store.bots.update(bot.id, { profileMd: '## Notes\n\n- one\n- two\n- three' });
    const two = store.memory.list({ scope: 'bot', scopeId: bot.id }).find((i) => i.text === '- two')!;

    store.memory.edit(two.id, '- two, revised', OWNER);
    expect(store.bots.require(bot.id).profileMd).toBe('## Notes\n\n- one\n- two, revised\n- three');

    store.memory.setPinned(two.id, true, OWNER);
    expect(store.bots.require(bot.id).profileMd).toBe('## Notes\n\n- one\n- [pin] two, revised\n- three');
    expect(store.memory.get(two.id)!.pinned).toBe(true);

    store.memory.forget(two.id, OWNER);
    expect(store.bots.require(bot.id).profileMd).toBe('## Notes\n\n- one\n- three');
    expect(store.memory.list({ scope: 'bot', scopeId: bot.id }).map((i) => [i.text, i.ord])).toEqual([
      ['## Notes', 0],
      ['- one', 1],
      ['- three', 2],
    ]);

    store.memory.restore(two.id, OWNER);
    expect(store.bots.require(bot.id).profileMd).toBe('## Notes\n\n- one\n- three\n- [pin] two, revised');
    expect(store.memory.events(two.id).map((e) => e.action)).toEqual(['create', 'edit', 'pin', 'forget', 'restore']);
  });

  it('round-trips what a bot remembers, with its kind, source and run', () => {
    const store = openStore({ file: ':memory:' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const item = store.memory.create(
      { scope: 'bot', scopeId: bot.id, text: 'We picked Postgres over Mongo', kind: 'decision', source: 'remember', sourceRef: 'msg_9', expiresAt: '2099-01-01T00:00:00.000Z' },
      { kind: 'bot', id: bot.id },
      'run_7',
    );
    const back = store.memory.get(item.id)!;
    expect(back).toMatchObject({ kind: 'decision', source: 'remember', sourceRef: 'msg_9', expiresAt: '2099-01-01T00:00:00.000Z', text: '- We picked Postgres over Mongo' });
    expect(back.createdBy).toEqual({ kind: 'bot', id: bot.id });
    expect(store.memory.events(item.id)[0]).toMatchObject({ action: 'create', runId: 'run_7' });
    expect(store.bots.require(bot.id).profileMd).toBe('- We picked Postgres over Mongo');
  });

  it('keeps workspace knowledge in step too', () => {
    const store = openStore({ file: ':memory:' });
    store.workspace.update({ knowledgeMd: '- The CFO is Dana' });
    const ws = store.workspace.get();
    expect(store.memory.list({ scope: 'workspace', scopeId: ws.id }).map((i) => i.text)).toEqual(['- The CFO is Dana']);
  });

  it('attributes the old remember path to the bot', () => {
    const store = openStore({ file: ':memory:' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    store.bots.appendProfile(bot.id, '- Prefers PDFs');
    const [it] = store.memory.list({ scope: 'bot', scopeId: bot.id });
    expect(it!.createdBy).toEqual({ kind: 'bot', id: bot.id });
    expect(it!.source).toBe('remember');
  });
});

describe('search', () => {
  it('finds by word stem, within the scopes asked for, and never a forgotten item', () => {
    const store = openStore({ file: ':memory:' });
    const ada = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const ben = store.bots.create({ name: 'Ben', role: '', systemPrompt: '' });
    store.bots.update(ada.id, { profileMd: '- We decided to price the Pro plan at $49\n- Ships on Fridays' });
    store.bots.update(ben.id, { profileMd: '- Pricing is Ben’s call' });

    const hits = store.memory.search('what did we decide about pricing?', { scopes: [{ scope: 'bot', scopeId: ada.id }] });
    expect(hits.map((h) => h.item.text)).toEqual(['- We decided to price the Pro plan at $49']);

    store.memory.forget(hits[0]!.item.id, OWNER);
    expect(store.memory.search('pricing decision', { scopes: [{ scope: 'bot', scopeId: ada.id }] })).toEqual([]);
    expect(store.memory.search('"; DROP TABLE memory_item; --', { scopes: [{ scope: 'bot', scopeId: ada.id }] })).toEqual([]);
  });

  it('records use without touching the text', () => {
    const store = openStore({ file: ':memory:' });
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    const it = store.memory.create({ scope: 'thread', scopeId: 'th_1', text: 'Draft is due Friday' }, OWNER);
    expect(it.text).toBe('Draft is due Friday');
    store.memory.recordUse([it.id], { kind: 'bot', id: bot.id }, 'run_1');
    const back = store.memory.get(it.id)!;
    expect(back.useCount).toBe(1);
    expect(back.lastUsedAt).not.toBeNull();
    expect(store.memory.events(it.id).map((e) => e.action)).toEqual(['create', 'use']);
  });
});

describe('the person’s own memory', () => {
  it('lives in its own file, items only, and survives reopening', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mem-'));
    dirs.push(dir);
    const file = join(dir, 'memory.db');
    const me = openUserMemory(file);
    const it = me.create({ scope: 'user', scopeId: 'me', text: 'Based in Chicago', kind: 'fact' }, OWNER);
    me.setPinned(it.id, true, OWNER);
    me.close();

    const again = openUserMemory(file);
    expect(again.list({ scope: 'user' }).map((i) => [i.text, i.pinned])).toEqual([['Based in Chicago', true]]);
    expect(again.search('chicago', { scopes: [{ scope: 'user', scopeId: 'me' }] })).toHaveLength(1);
    again.close();
  });
});
