import type { Database } from 'better-sqlite3';
import type { SyncParkedEntry, SyncParkedRepo } from '../types.js';

/*
 * Items the account sync engine received but could not apply yet (migration
 * 59): a thread before its channel, or a version that met a change of this
 * device's own still waiting to go. The envelope is kept as it came, still
 * sealed. One row per item, the newest version; a row is removed only once
 * the engine has dealt with that version.
 */
export function makeSyncParkedRepo(db: Database): SyncParkedRepo {
  const one = db.prepare('SELECT version FROM sync_parked WHERE sid = ?');
  const count = db.prepare('SELECT COUNT(*) AS n FROM sync_parked');
  const upsert = db.prepare(
    `INSERT INTO sync_parked (sid, version, envelope_json, parked_at) VALUES (@sid, @version, @envelopeJson, @parkedAt)
     ON CONFLICT(sid) DO UPDATE SET version = excluded.version, envelope_json = excluded.envelope_json, parked_at = excluded.parked_at
     WHERE excluded.version >= sync_parked.version`,
  );
  const list = db.prepare('SELECT sid, version, envelope_json, parked_at FROM sync_parked ORDER BY parked_at ASC, sid ASC LIMIT ?');
  const remove = db.prepare('DELETE FROM sync_parked WHERE sid = ? AND version <= ?');
  const parkTx = db.transaction((e: SyncParkedEntry, max: number): 'parked' | 'older' | 'full' => {
    const existing = one.get(e.sid) as { version: number } | undefined;
    if (existing && existing.version > e.version) return 'older';
    if (!existing && (count.get() as { n: number }).n >= max) return 'full';
    upsert.run(e);
    return 'parked';
  });
  return {
    park: (entry, max) => parkTx(entry, max),
    list: (limit) =>
      (list.all(Math.max(0, Math.floor(limit))) as Array<{ sid: string; version: number; envelope_json: string; parked_at: string }>).map((r) => ({
        sid: r.sid,
        version: r.version,
        envelopeJson: r.envelope_json,
        parkedAt: r.parked_at,
      })),
    remove: (sid, version) => remove.run(sid, version).changes === 1,
    count: () => (count.get() as { n: number }).n,
  };
}
