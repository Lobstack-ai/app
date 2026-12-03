import { describe, expect, it } from 'vitest';
import { openStore } from './store.js';
import type { SyncItemState } from './types.js';

/*
 * repos/syncRows.ts: account sync reads allow-listed columns, and writes a
 * received item and its version in one transaction, so a rollback or a row
 * that does not fit leaves nothing behind.
 */

const AT = '2026-12-03T10:00:00.000Z';

function record(kind: SyncItemState['kind'], localId: string, version: number): SyncItemState {
  return { sid: `sid_${kind}_${localId}`.slice(0, 22), kind, localId, version, epoch: 1, hash: 'h', fieldVersions: {}, deleted: false };
}

describe('syncRows', () => {
  it('reads allow-listed columns only, with a bot’s local connector and skill ids beside them', () => {
    const store = openStore({ file: ':memory:' });
    const bot = store.bots.create({ name: 'Ada', role: 'r', systemPrompt: 'p' });
    const read = store.syncRows.read('agent', bot.id);
    expect(read?.bot.name).toBe('Ada');
    expect(Object.keys(read?.bot ?? {})).not.toContain('profile_md');
    expect(read?.connectorIds).toEqual([]);
    expect(store.syncRows.read('agent', 'nope')).toBeUndefined();
    store.close();
  });

  it('inserts a received agent, then updates it, and refuses an older version without writing', () => {
    const store = openStore({ file: ':memory:' });
    const bot = {
      id: 'bot_remote_000000000001', name: 'Remote', avatar: null, role: 'r', system_prompt: 'p', model_policy: '{}',
      approval_policy: 'ask_on_write', budget_usd: 0, archived: 0, thinking_default: null, tools_off: '[]', created_at: AT,
    };
    expect(store.syncRows.apply('agent', { bot, connectorIds: [], skillIds: [] }, record('agent', bot.id, 2))).toBe('applied');
    expect(store.bots.get(bot.id)?.name).toBe('Remote');
    expect(store.syncRows.apply('agent', { bot: { ...bot, name: 'v3' }, connectorIds: [], skillIds: [] }, record('agent', bot.id, 3))).toBe('applied');
    expect(store.bots.get(bot.id)?.name).toBe('v3');
    expect(store.syncRows.apply('agent', { bot: { ...bot, name: 'old' }, connectorIds: [], skillIds: [] }, record('agent', bot.id, 1))).toBe('rollback');
    expect(store.bots.get(bot.id)?.name).toBe('v3');
    expect(store.syncItems.get('agent', bot.id)?.version).toBe(3);
    store.close();
  });

  it('writes nothing of an item whose rows do not fit (a thread before its channel)', () => {
    const store = openStore({ file: ':memory:' });
    const thread = {
      id: 'thr_remote_00000000001', channel_id: 'chn_missing', bot_id: 'bot_missing', title: 't', status: 'open', cleared_at: null,
      created_at: AT, last_active_at: AT,
    };
    expect(() => store.syncRows.apply('thread', { thread }, record('thread', thread.id, 1))).toThrow();
    expect(store.threads.get(thread.id)).toBeUndefined();
    expect(store.syncItems.get('thread', thread.id)).toBeUndefined();
    store.close();
  });

  it('removes a routine on a tombstone, and lists ids newest first', () => {
    const store = openStore({ file: ':memory:' });
    const bot = store.bots.create({ name: 'Ada', role: 'r', systemPrompt: 'p' });
    const r = store.routines.create({ botId: bot.id, name: 'Brief', instructionMd: 'x', toolAllowlist: [] });
    store.syncItems.recordApplied(record('routine', r.id, 1));
    expect(store.syncRows.remove('routine', r.id, { ...record('routine', r.id, 2), deleted: true })).toBe('applied');
    expect(store.routines.get(r.id)).toBeUndefined();
    expect(store.syncItems.get('routine', r.id)?.deleted).toBe(true);
    expect(store.syncRows.listIds('workspace', { limit: 10, offset: 0 })).toEqual([store.syncRows.workspaceRowId()]);
    expect(store.syncRows.listIds('agent', { limit: 10, offset: 0 })).toEqual([bot.id]);
    store.close();
  });
});
