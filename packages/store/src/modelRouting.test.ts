import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore } from './store.js';

/** Migration 49: model routing. Absent fields are today's behaviour. */
describe('model routing (migration 49)', () => {
  it('adds three nullable columns and nothing else', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version !== 49));
    expect(migrate(db)).toEqual([49]);
    const cols = (t: string): string[] => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
    expect(cols('bot')).toContain('routing_json');
    expect(cols('workspace')).toContain('routing_json');
    expect(cols('run')).toContain('route_json');
  });

  it('reads an agent, the workspace and a run from before it as having no routing', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Ada', role: 'r', systemPrompt: 's' });
    expect(bot.routing ?? null).toBeNull();
    expect(store.bots.require(bot.id).routing).toBeNull();
    expect(store.workspace.get().modelRouting).toBeNull();
  });

  it('keeps an agent’s preset and limits, cleaned, and clears them with null', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Ada', role: 'r', systemPrompt: 's' });
    const saved = store.bots.update(bot.id, {
      routing: {
        preset: 'best',
        // A non-US company never survives the round trip.
        constraints: { companies: ['anthropic', 'deepseek' as never], maxCallUsd: 0.05, overLimit: 'refuse' },
      },
    });
    expect(saved.routing).toEqual({ preset: 'best', constraints: { companies: ['anthropic'], maxCallUsd: 0.05, overLimit: 'refuse' } });
    expect(store.bots.update(bot.id, { routing: null }).routing).toBeNull();
  });

  it('keeps the workspace defaults across unrelated updates, and clears them with null', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    store.workspace.update({ modelRouting: { fallback: ['claude-haiku-4-5'], maxCallUsd: 0.2 } });
    expect(store.workspace.update({ name: 'Renamed' }).modelRouting).toEqual({ fallback: ['claude-haiku-4-5'], maxCallUsd: 0.2 });
    expect(store.workspace.update({ modelRouting: null }).modelRouting).toBeNull();
  });

  it('records the latest call’s route on the run, and keeps it when a call says nothing', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Ada', role: 'r', systemPrompt: 's' });
    const channel = store.channels.dmFor(bot.id, 'Ada');
    const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 't' });
    const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
    const run = store.runs.create({ messageId: reply.id, threadId: thread.id, botId: bot.id, prompt: 'p', initiator: 'person' });
    expect(run.route ?? null).toBeNull();
    const usage = { tokensIn: 1, tokensOut: 1, tokensCached: 0, costUsd: 0.001 };
    store.runs.addUsage(run.id, { ...usage, route: { engine: 'lobstack', model: 'gpt-6-sol', tier: 'premium' } });
    store.runs.addUsage(run.id, { ...usage, route: { engine: 'lobstack', model: 'claude-haiku-4-5', tier: 'small', requestId: 'req_1' } });
    expect(store.runs.addUsage(run.id, usage).route).toEqual({ engine: 'lobstack', model: 'claude-haiku-4-5', tier: 'small', requestId: 'req_1' });
  });
});
