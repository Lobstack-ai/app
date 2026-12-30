import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_MODEL_POLICY } from '@harness/core';
import { migrate } from './schema.js';
import { openStore } from './store.js';

/*
 * Runtime is its own field (migration 60, core agentRuntime.ts): an agent
 * that ran on another agent program -- picked as its "model" before -- runs
 * on the same thing after, read from `runtime`.
 */

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lobstack-runtime-'));
  dirs.push(dir);
  return join(dir, 'harness.db');
}

describe('migration 60: bot runtime', () => {
  it('moves an outside agent out of the model policy into runtime, and leaves other agents alone', () => {
    const file = tempFile();
    const store = openStore({ file, workspaceName: 'W' });
    const outside = store.bots.create({ name: 'Coder', role: 'codes', systemPrompt: '' });
    const plain = store.bots.create({ name: 'Writer', role: 'writes', systemPrompt: '' });
    store.close();

    /* Put the database back as a 0.11.29 daemon left it: no column, the agent program in `primary`. */
    const db = new Database(file);
    db.prepare('UPDATE bot SET model_policy = ? WHERE id = ?').run(JSON.stringify({ primary: 'acp:claude-code', light: 'gpt-5.6-luna' }), outside.id);
    db.prepare('UPDATE bot SET model_policy = ? WHERE id = ?').run(JSON.stringify({ primary: 'gpt-5.5', light: 'gpt-5.6-luna', heavy: 'claude-opus-5' }), plain.id);
    db.exec('ALTER TABLE bot DROP COLUMN runtime');
    db.prepare('DELETE FROM schema_migrations WHERE version = 60').run();
    expect(migrate(db)).toEqual([60]);
    const rows = db.prepare('SELECT id, runtime, model_policy FROM bot ORDER BY name').all() as Array<{ id: string; runtime: string | null; model_policy: string }>;
    db.close();

    const coder = rows.find((r) => r.id === outside.id)!;
    expect(coder.runtime).toBe('acp:claude-code');
    expect(JSON.parse(coder.model_policy)).toEqual({ primary: DEFAULT_MODEL_POLICY.primary, light: 'gpt-5.6-luna' });
    const writer = rows.find((r) => r.id === plain.id)!;
    expect(writer.runtime).toBeNull();
    expect(JSON.parse(writer.model_policy)).toEqual({ primary: 'gpt-5.5', light: 'gpt-5.6-luna', heavy: 'claude-opus-5' });

    /* And the store reads it as the same agent on the same thing. */
    const again = openStore({ file, workspaceName: 'W' });
    expect(again.bots.require(outside.id).runtime).toBe('acp:claude-code');
    expect(again.bots.require(plain.id).runtime).toBeNull();
    again.close();
  });
});

describe('bots.runtime', () => {
  it('reads a row that still carries an outside agent in its model policy as that runtime', () => {
    const file = tempFile();
    const store = openStore({ file, workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Coder', role: 'codes', systemPrompt: '' });
    store.close();
    /* What sync from an older computer writes: the old spelling, no runtime. */
    const db = new Database(file);
    db.prepare('UPDATE bot SET model_policy = ?, runtime = NULL WHERE id = ?').run(JSON.stringify({ primary: 'acp:codex', light: 'acp:codex' }), bot.id);
    db.close();
    const again = openStore({ file, workspaceName: 'W' });
    const read = again.bots.require(bot.id);
    expect(read.runtime).toBe('acp:codex');
    expect(read.modelPolicy).toEqual({ primary: DEFAULT_MODEL_POLICY.primary, light: DEFAULT_MODEL_POLICY.light });
    again.close();
  });

  it('reads a model policy sent without a runtime the old way: its primary says the runtime too', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Coder', role: 'codes', systemPrompt: '' });
    const legacy = store.bots.update(bot.id, { modelPolicy: { primary: 'acp:gemini', light: 'gpt-5.6-luna' } });
    expect(legacy.runtime).toBe('acp:gemini');
    expect(legacy.modelPolicy.primary).toBe(DEFAULT_MODEL_POLICY.primary);
    // A model there, with no runtime said: back on the workspace's runtime, as picking a model did before.
    const model = store.bots.update(bot.id, { modelPolicy: { primary: 'gpt-5.5', light: 'gpt-5.6-luna' } });
    expect(model.runtime).toBeNull();
    expect(model.modelPolicy.primary).toBe('gpt-5.5');
    store.close();
  });

  it('keeps the runtime when the patch says it, whatever the models are', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Coder', role: 'codes', systemPrompt: '' });
    const on = store.bots.update(bot.id, { runtime: 'acp:gemini', modelPolicy: { primary: 'gpt-5.5', light: 'gpt-5.6-luna' } });
    expect(on.runtime).toBe('acp:gemini');
    expect(on.modelPolicy.primary).toBe('gpt-5.5');
    // Something else changes: the runtime stays.
    expect(store.bots.update(bot.id, { name: 'Coder 2' }).runtime).toBe('acp:gemini');
    const back = store.bots.update(bot.id, { runtime: null });
    expect(back.runtime).toBeNull();
    expect(back.modelPolicy.primary).toBe('gpt-5.5');
    store.close();
  });

  it('refuses anything that is not a runtime, reading it as the workspace’s', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bot = store.bots.create({ name: 'Coder', role: 'codes', systemPrompt: '' });
    expect(store.bots.update(bot.id, { runtime: 'rm -rf /' }).runtime).toBeNull();
    expect(store.bots.update(bot.id, { runtime: 'acp:' }).runtime).toBeNull();
    expect(store.bots.update(bot.id, { runtime: 'acp:Claude Code' }).runtime).toBeNull();
    store.close();
  });

  it('creates an agent on a runtime', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    expect(store.bots.create({ name: 'C', role: '', systemPrompt: '', runtime: 'acp:opencode' }).runtime).toBe('acp:opencode');
    expect(store.bots.create({ name: 'D', role: '', systemPrompt: '' }).runtime).toBeNull();
    store.close();
  });
});
