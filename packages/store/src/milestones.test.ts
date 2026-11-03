import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { applyPragmas, migrate } from './schema.js';
import { openStore } from './store.js';
import type { Store } from './types.js';

/*
 * Install-to-first-answer's two moments (migration 54, core firstAnswer.ts):
 * written once, never overwritten, and backfilled on an older database from
 * what it already had.
 */

const dir = mkdtempSync(join(tmpdir(), 'milestones-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function answered(store: Store, opts: { body: string; status: 'done' | 'cancelled'; initiator?: 'person' | 'routine' }) {
  const bot = store.bots.list()[0] ?? store.bots.create({ name: 'Ada', role: 'helps', systemPrompt: 'Be useful.' });
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 'A question' });
  store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: 'Help me.' });
  const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: opts.body });
  const run = store.runs.create({
    messageId: reply.id,
    threadId: thread.id,
    botId: bot.id,
    prompt: 'Help me.',
    initiator: opts.initiator ?? 'person',
  });
  return { bot, reply, run: store.runs.finish(run.id, opts.status) };
}

describe('milestones', () => {
  it('records the workspace being created, once, with the workspace row', () => {
    const file = join(dir, 'fresh.db');
    const store = openStore({ file, workspaceName: 'Fresh' });
    const created = store.milestones.get('workspace_created');
    expect(created).toEqual({ key: 'workspace_created', at: store.workspace.get().createdAt, source: 'live', ref: null });
    store.close();

    // Opening it again is not a new install.
    const again = openStore({ file, workspaceName: 'Fresh' });
    expect(again.milestones.get('workspace_created')).toEqual(created);
    again.close();
  });

  it('never overwrites a moment once it is recorded', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    expect(store.milestones.get('first_answer')).toBeUndefined();
    expect(store.milestones.mark('first_answer', '2026-11-02T10:03:12.000Z')).toBe(true);
    expect(store.milestones.mark('first_answer', '2026-11-02T11:00:00.000Z')).toBe(false);
    expect(store.milestones.mark('workspace_created', '2020-01-01T00:00:00.000Z')).toBe(false);
    expect(store.milestones.get('first_answer')).toEqual({ key: 'first_answer', at: '2026-11-02T10:03:12.000Z', source: 'live', ref: null });
    expect(store.milestones.get('workspace_created')?.at).toBe(store.workspace.get().createdAt);
    store.close();
  });

  it('refuses a key that is not a milestone', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    expect(() => store.milestones.mark('anything' as never)).toThrow(/not a milestone/);
    store.close();
  });

  it('backfills an older database from its history, skipping what was stopped, rated down or not a person', () => {
    const file = join(dir, 'older.db');
    const store = openStore({ file, workspaceName: 'Older' });
    const createdAt = store.workspace.get().createdAt;
    answered(store, { body: 'Stopped halfway', status: 'cancelled' });
    answered(store, { body: 'Morning summary', status: 'done', initiator: 'routine' });
    const disliked = answered(store, { body: 'A bad answer', status: 'done' });
    store.feedback.record({ kind: 'thumb_down', botId: disliked.bot.id, messageId: disliked.reply.id });
    answered(store, { body: '_No reply._', status: 'done' });
    const good = answered(store, { body: 'Here is your plan.', status: 'done' });
    answered(store, { body: 'A later one', status: 'done' });
    store.close();

    // Make it the database it was before migration 54.
    const db = new Database(file);
    applyPragmas(db);
    db.exec('DROP TABLE milestone; DELETE FROM schema_migrations WHERE version = 54;');
    expect(migrate(db)).toEqual([54]);
    db.close();

    const reopened = openStore({ file, workspaceName: 'Older' });
    expect(reopened.milestones.get('workspace_created')).toEqual({ key: 'workspace_created', at: createdAt, source: 'backfill', ref: null });
    expect(reopened.milestones.get('first_answer')).toEqual({ key: 'first_answer', at: good.run.endedAt, source: 'backfill', ref: good.reply.id });
    reopened.close();
  });

  it('backfills nothing on a database with no answer yet', () => {
    const file = join(dir, 'quiet.db');
    openStore({ file, workspaceName: 'Quiet' }).close();
    const db = new Database(file);
    applyPragmas(db);
    db.exec('DROP TABLE milestone; DELETE FROM schema_migrations WHERE version = 54;');
    migrate(db);
    db.close();
    const reopened = openStore({ file, workspaceName: 'Quiet' });
    expect(reopened.milestones.get('first_answer')).toBeUndefined();
    expect(reopened.milestones.get('workspace_created')?.source).toBe('backfill');
    reopened.close();
  });
});
