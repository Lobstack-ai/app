import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS, applyPragmas, currentVersion, migrate } from './schema.js';
import { accountSyncStore, openStore } from './store.js';
import type { SyncItemState } from './types.js';

/*
 * Account sync's store side for the engine (A3): repos/syncRows.ts,
 * repos/syncParked.ts and migration 59. An item is written with its version
 * in one transaction, so a rollback or a row that does not fit leaves nothing
 * behind; a run from another computer is not this computer's work.
 */

const AT = '2026-12-03T10:00:00.000Z';

function record(kind: SyncItemState['kind'], localId: string, version: number, epoch = 1): SyncItemState {
  return { sid: `sid_${kind}_${localId}`.slice(0, 22), kind, localId, version, epoch, hash: 'h', fieldVersions: {}, deleted: false };
}

const remoteBot = {
  id: 'bot_remote_000000000001', name: 'Remote', avatar: null, role: 'r', system_prompt: 'p', model_policy: '{}',
  approval_policy: 'ask_on_write', budget_usd: 0, archived: 0, thinking_default: null, tools_off: '[]', created_at: AT, runtime: null,
};

describe('migration 59', () => {
  it('adds the writer column, run.synced_from and sync_parked to a database at 58, keeping its rows', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 58));
    expect(currentVersion(db)).toBe(58);
    db.prepare("INSERT INTO sync_item (kind, local_id, sid, version, epoch, hash) VALUES ('thread', 'thr_1', 'sidA', 3, 2, 'h')").run();
    db.prepare("INSERT INTO sync_meta (key, value) VALUES ('account.cursor', '42')").run();
    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 59))).toEqual([59]);
    expect(db.prepare('SELECT version, epoch, writer FROM sync_item WHERE sid = ?').get('sidA')).toEqual({ version: 3, epoch: 2, writer: null });
    expect(db.prepare("SELECT value FROM sync_meta WHERE key = 'account.cursor'").get()).toEqual({ value: '42' });
    const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
    expect(cols('run')).toContain('synced_from');
    expect(cols('sync_parked')).toEqual(['sid', 'version', 'envelope_json', 'parked_at']);
    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 59))).toEqual([]);
    db.close();
  });
});

describe('syncRows', () => {
  it('reads allow-listed columns only, with a bot’s local connector and skill ids beside them', () => {
    const store = openStore({ file: ':memory:' });
    const { rows } = accountSyncStore(store);
    const bot = store.bots.create({ name: 'Ada', role: 'r', systemPrompt: 'p' });
    const read = rows.read('agent', bot.id);
    expect(read?.bot.name).toBe('Ada');
    expect(Object.keys(read?.bot ?? {})).not.toContain('profile_md');
    expect(read?.connectorIds).toEqual([]);
    expect(rows.read('agent', 'nope')).toBeUndefined();
    store.close();
  });

  it('inserts a received agent, then updates it, and refuses an older version without writing', () => {
    const store = openStore({ file: ':memory:' });
    const { rows } = accountSyncStore(store);
    expect(rows.apply('agent', { bot: remoteBot, connectorIds: [], skillIds: [] }, record('agent', remoteBot.id, 2))).toBe('applied');
    expect(store.bots.get(remoteBot.id)?.name).toBe('Remote');
    expect(rows.apply('agent', { bot: { ...remoteBot, name: 'v3' }, connectorIds: [], skillIds: [] }, record('agent', remoteBot.id, 3))).toBe('applied');
    expect(store.bots.get(remoteBot.id)?.name).toBe('v3');
    expect(rows.apply('agent', { bot: { ...remoteBot, name: 'old' }, connectorIds: [], skillIds: [] }, record('agent', remoteBot.id, 1))).toBe('rollback');
    expect(store.bots.get(remoteBot.id)?.name).toBe('v3');
    expect(store.syncItems.get('agent', remoteBot.id)?.version).toBe(3);
    store.close();
  });

  it('refuses a column that is not on the allow-list, before any SQL', () => {
    const store = openStore({ file: ':memory:' });
    const { rows } = accountSyncStore(store);
    const sneaky = { ...remoteBot, profile_md: 'notes' } as typeof remoteBot;
    expect(() => rows.apply('agent', { bot: sneaky, connectorIds: [], skillIds: [] }, record('agent', remoteBot.id, 1))).toThrow(/allow-listed/);
    expect(store.bots.get(remoteBot.id)).toBeUndefined();
    store.close();
  });

  it('writes nothing of an item whose rows do not fit (a thread before its channel)', () => {
    const store = openStore({ file: ':memory:' });
    const { rows } = accountSyncStore(store);
    const thread = {
      id: 'thr_remote_00000000001', channel_id: 'chn_missing', bot_id: 'bot_missing', title: 't', status: 'open', cleared_at: null,
      created_at: AT, last_active_at: AT,
    };
    expect(() => rows.apply('thread', { thread }, record('thread', thread.id, 1))).toThrow();
    expect(store.threads.get(thread.id)).toBeUndefined();
    expect(store.syncItems.get('thread', thread.id)).toBeUndefined();
    store.close();
  });

  it('marks a run from another computer in its own transaction, and leaves it out of active runs and spend', () => {
    const store = openStore({ file: ':memory:' });
    const { rows } = accountSyncStore(store);
    const bot = store.bots.create({ name: 'Ada', role: 'r', systemPrompt: 'p' });
    const channel = store.channels.create({ kind: 'channel', name: 'g', memberBotIds: [bot.id] });
    const thread = store.threads.create({ channelId: channel.id, botId: bot.id });
    const msg = store.messages.create({ threadId: thread.id, authorKind: 'human', authorId: 'me', bodyMd: 'hi' });
    const run = {
      id: 'run_remote_000000000001', thread_id: thread.id, message_id: msg.id, bot_id: bot.id, status: 'running', initiator: 'person',
      routine_id: null, tokens_in: 1, tokens_out: 1, tokens_cached: 0, tokens_cache_write: 0, cost_usd: 7.5, started_at: AT, ended_at: null,
    };
    const step = {
      id: 'stp_remote_00000000001', run_id: run.id, ordinal: 1, kind: 'think', summary: 's', model: 'model-x', tokens_in: 1, tokens_out: 1,
      tokens_cached: 0, cost_usd: 2.5, latency_ms: 10, created_at: AT,
    };
    expect(rows.apply('run', { run, steps: [step], syncedFrom: 'devA' }, record('run', run.id, 1))).toBe('applied');
    expect(rows.read('run', run.id)?.syncedFrom).toBe('devA');
    expect(store.runs.active().map((r) => r.id)).not.toContain(run.id);
    expect(store.runs.spendSince('2026-01-01T00:00:00.000Z')).toBe(0);
    expect(store.runs.spendByBot('2026-01-01T00:00:00.000Z')).toEqual([]);
    expect(store.steps.spendByModel('2026-01-01T00:00:00.000Z')).toEqual([]);
    store.close();
  });

  it('removes a routine on a tombstone, and lists ids newest first within a time window', () => {
    const store = openStore({ file: ':memory:' });
    const { rows } = accountSyncStore(store);
    const bot = store.bots.create({ name: 'Ada', role: 'r', systemPrompt: 'p' });
    const r = store.routines.create({ botId: bot.id, name: 'Brief', instructionMd: 'x', toolAllowlist: [] });
    store.syncItems.recordApplied(record('routine', r.id, 1));
    expect(rows.remove('routine', r.id, { ...record('routine', r.id, 2), deleted: true })).toBe('applied');
    expect(store.routines.get(r.id)).toBeUndefined();
    expect(store.syncItems.get('routine', r.id)?.deleted).toBe(true);
    expect(rows.listIds('workspace', { limit: 10, offset: 0 })).toEqual([rows.workspaceRowId()]);
    expect(rows.listIds('agent', { limit: 10, offset: 0 })).toEqual([bot.id]);
    expect(rows.listIds('agent', { limit: 10, offset: 0, since: '2999-01-01T00:00:00.000Z' })).toEqual([]);
    expect(rows.listIds('agent', { limit: 10, offset: 0, before: '2999-01-01T00:00:00.000Z' })).toEqual([bot.id]);
    store.close();
  });

  it('keeps the first writer of an item', () => {
    const store = openStore({ file: ':memory:' });
    store.syncItems.recordApplied({ ...record('message', 'm1', 1), writer: 'devA' });
    store.syncItems.recordApplied({ ...record('message', 'm1', 2), writer: 'devB' });
    expect(store.syncItems.get('message', 'm1')?.writer).toBe('devA');
    store.close();
  });
});

describe('syncParked', () => {
  it('keeps the newest version per item, removes only what was dealt with, and refuses past the cap', () => {
    const store = openStore({ file: ':memory:' });
    const { parked } = accountSyncStore(store);
    expect(parked.park({ sid: 's1', version: 2, envelopeJson: '{}', parkedAt: AT }, 2)).toBe('parked');
    expect(parked.park({ sid: 's1', version: 1, envelopeJson: '{}', parkedAt: AT }, 2)).toBe('older');
    expect(parked.park({ sid: 's2', version: 1, envelopeJson: '{}', parkedAt: AT }, 2)).toBe('parked');
    expect(parked.park({ sid: 's3', version: 1, envelopeJson: '{}', parkedAt: AT }, 2)).toBe('full');
    expect(parked.count()).toBe(2);
    // A newer version parked while v2 was being handled stays.
    expect(parked.park({ sid: 's1', version: 3, envelopeJson: '{}', parkedAt: AT }, 2)).toBe('parked');
    expect(parked.remove('s1', 2)).toBe(false);
    expect(parked.remove('s1', 3)).toBe(true);
    expect(parked.list(10).map((p) => p.sid)).toEqual(['s2']);
    store.close();
  });
});

describe('accountSyncStore is for the engine only', () => {
  it('is imported nowhere but the store and server/src/accountSync', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const packages = join(here, '..', '..');
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && /accountSyncStore|makeSyncRowsRepo|makeSyncParkedRepo/.test(readFileSync(p, 'utf8'))) {
          const rel = relative(packages, p).split('\\').join('/');
          if (!rel.startsWith('store/src/') && !rel.startsWith('server/src/accountSync/')) offenders.push(rel);
        }
      }
    };
    walk(packages);
    expect(offenders).toEqual([]);
  });
});
