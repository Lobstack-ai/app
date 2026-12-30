import type { Database } from 'better-sqlite3';
import { nowIso, type Id } from '@harness/core';
import type { OutsideAccessRepo, OutsideAccessRow } from '../types.js';

/**
 * Each agent's door for apps outside Lobstack (migration 61, server
 * outsideMcp.ts): a hash of its key, never the key, and what last came in.
 */
export function makeOutsideAccessRepo(db: Database): OutsideAccessRepo {
  const one = db.prepare('SELECT * FROM outside_access WHERE bot_id = ?');
  const upsertKey = db.prepare(
    `INSERT INTO outside_access (bot_id, key_hash, key_hint, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (bot_id) DO UPDATE SET key_hash = excluded.key_hash, key_hint = excluded.key_hint, created_at = excluded.created_at`,
  );
  const off = db.prepare('UPDATE outside_access SET key_hash = NULL, key_hint = NULL WHERE bot_id = ?');
  const touchStmt = db.prepare('UPDATE outside_access SET last_used_at = ?, last_client = ? WHERE bot_id = ?');
  const threadsStmt = db.prepare('UPDATE outside_access SET threads_json = ? WHERE bot_id = ?');

  interface Row {
    bot_id: string;
    key_hash: string | null;
    key_hint: string | null;
    created_at: string | null;
    last_used_at: string | null;
    last_client: string | null;
    threads_json: string;
  }
  const threadsOf = (raw: string): Record<string, Id[]> => {
    try {
      const v = JSON.parse(raw) as unknown;
      if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
      const out: Record<string, Id[]> = {};
      for (const [k, ids] of Object.entries(v as Record<string, unknown>)) {
        if (Array.isArray(ids)) out[k] = ids.filter((x): x is string => typeof x === 'string');
      }
      return out;
    } catch {
      return {};
    }
  };
  const toRow = (r: Row): OutsideAccessRow => ({
    botId: r.bot_id,
    keyHash: r.key_hash,
    keyHint: r.key_hint,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
    lastClient: r.last_client,
    threads: threadsOf(r.threads_json),
  });
  const get = (botId: Id): OutsideAccessRow | undefined => {
    const r = one.get(botId) as Row | undefined;
    return r ? toRow(r) : undefined;
  };

  return {
    get,
    setKey(botId, keyHash, keyHint) {
      upsertKey.run(botId, keyHash, keyHint, nowIso());
      return get(botId)!;
    },
    revoke(botId) {
      off.run(botId);
      return get(botId);
    },
    touch(botId, client) {
      touchStmt.run(nowIso(), client, botId);
    },
    setThreads(botId, threads) {
      threadsStmt.run(JSON.stringify(threads), botId);
    },
  };
}
