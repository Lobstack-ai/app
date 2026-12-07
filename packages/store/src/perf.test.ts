import { afterEach, describe, expect, it } from 'vitest';
import { perf } from '@harness/core';
import { openStore } from './store.js';

/*
 * Every call on a store is timed under `<repo>.<method>` (core perf.ts), with
 * nothing about how the call behaves changed.
 */

afterEach(() => perf.reset());

describe('store calls are counted', () => {
  it('by repo and method, and once at the top for a call that makes others', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    perf.reset();

    const bot = store.bots.create({ name: 'Ada', role: 'r', systemPrompt: 'p' });
    expect(store.bots.get(bot.id)?.name).toBe('Ada');
    store.bots.list();
    store.bots.list();
    const presence = store.presence();
    expect(presence.map((p) => p.botId)).toEqual([bot.id]);
    const inTx = store.tx(() => store.bots.list().length);
    expect(inTx).toBe(1);

    const { db } = perf.snapshot();
    const by = new Map(db.busiest.map((s) => [s.name, s]));
    expect(by.get('bots.create')?.count).toBe(1);
    expect(by.get('bots.get')?.count).toBe(1);
    expect(by.get('bots.list')?.count, 'twice directly, once from presence, once in the transaction').toBe(4);
    expect(by.get('store.presence')?.count).toBe(1);
    expect(by.get('store.tx')?.count).toBe(1);
    expect(db.count, 'six calls from outside; the ones inside presence and tx are part of those').toBe(6);
    expect(db.totalMs).toBeGreaterThan(0);
    store.close();
  });

  it('still throws what the store throws', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    perf.reset();
    expect(() => store.threads.setTitle('thr_missing', 'x')).toThrow(/thread not found/);
    expect(perf.snapshot().db.busiest.find((s) => s.name === 'threads.setTitle')?.count).toBe(1);
    store.close();
  });

  it('names calls, never rows: the snapshot holds no value a call was given', () => {
    const store = openStore({ file: ':memory:', workspaceName: 'T' });
    perf.reset();
    store.bots.create({ name: 'A very private agent name', role: 'r', systemPrompt: 'the secret plan' });
    const text = JSON.stringify(perf.snapshot());
    expect(text).not.toContain('private agent');
    expect(text).not.toContain('secret plan');
    store.close();
  });
});
