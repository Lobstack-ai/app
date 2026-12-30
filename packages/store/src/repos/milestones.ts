import type { Database } from 'better-sqlite3';
import { MILESTONES, nowIso, type Milestone, type MilestoneKey, type MilestoneSource } from '@harness/core';
import type { MilestoneRepo } from '../types.js';

/**
 * Moments that happen once (migration 54, core firstAnswer.ts). Written only
 * with INSERT OR IGNORE: the first write of a key is the only one that ever
 * lands, so nothing here can move a moment once it is recorded. There is no
 * update and no delete on purpose.
 */
export function makeMilestoneRepo(db: Database): MilestoneRepo {
  const insert = db.prepare('INSERT OR IGNORE INTO milestone (key, at, source, ref) VALUES (?, ?, ?, ?)');
  const one = db.prepare('SELECT key, at, source, ref FROM milestone WHERE key = ?');
  type Row = { key: string; at: string; source: string; ref: string | null };

  const toMilestone = (r: Row): Milestone => ({
    key: r.key as MilestoneKey,
    at: r.at,
    source: r.source === 'backfill' ? 'backfill' : 'live',
    ref: r.ref ?? null,
  });

  return {
    get(key) {
      const row = one.get(key) as Row | undefined;
      return row ? toMilestone(row) : undefined;
    },
    mark(key, at = nowIso(), source: MilestoneSource = 'live', ref: string | null = null) {
      if (!MILESTONES.includes(key)) throw new Error(`not a milestone: ${String(key)}`);
      return insert.run(key, at, source, ref).changes === 1;
    },
  };
}
