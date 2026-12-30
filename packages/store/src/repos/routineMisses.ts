import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Id, type RoutineMiss } from '@harness/core';
import type { RoutineMissRepo } from '../types.js';

interface RoutineMissRow {
  id: string;
  routine_id: string;
  occurrences: number;
  first_at: string;
  last_at: string;
  detected_at: string;
  resolved_at: string | null;
  resolution: string | null;
}

function toMiss(r: RoutineMissRow): RoutineMiss {
  return {
    id: r.id,
    routineId: r.routine_id,
    occurrences: Number(r.occurrences) || 0,
    firstAt: r.first_at,
    lastAt: r.last_at,
    detectedAt: r.detected_at,
    resolvedAt: r.resolved_at ?? null,
    resolution: r.resolution === 'dismissed' || r.resolution === 'caught_up' ? r.resolution : null,
  };
}

export function makeRoutineMissRepo(db: Database, workspaceId: string): RoutineMissRepo {
  const selectOpen = db.prepare(
    'SELECT * FROM routine_miss WHERE resolved_at IS NULL ORDER BY first_at ASC',
  );
  const selectOne = db.prepare('SELECT * FROM routine_miss WHERE id = ?');
  const selectOpenFor = db.prepare(
    'SELECT * FROM routine_miss WHERE routine_id = ? AND resolved_at IS NULL LIMIT 1',
  );
  const insert = db.prepare(
    `INSERT INTO routine_miss (id, routine_id, occurrences, first_at, last_at, detected_at)
     VALUES (@id, @routine_id, @occurrences, @first_at, @last_at, @detected_at) RETURNING *`,
  );
  const widen = db.prepare(
    `UPDATE routine_miss SET occurrences = @occurrences, last_at = @last_at, detected_at = @detected_at
      WHERE id = @id RETURNING *`,
  );
  const resolveStmt = db.prepare(
    `UPDATE routine_miss SET resolved_at = ?, resolution = ? WHERE id = ? AND resolved_at IS NULL
     RETURNING *`,
  );
  const checkedAt = db.prepare('SELECT routines_checked_at AS at FROM workspace WHERE id = ?');
  const markChecked = db.prepare('UPDATE workspace SET routines_checked_at = ? WHERE id = ?');

  return {
    listOpen() {
      return (selectOpen.all() as RoutineMissRow[]).map(toMiss);
    },
    get(id: Id) {
      const row = selectOne.get(id) as RoutineMissRow | undefined;
      return row ? toMiss(row) : undefined;
    },
    record(input) {
      const detectedAt = input.detectedAt ?? nowIso();
      const open = selectOpenFor.get(input.routineId) as RoutineMissRow | undefined;
      if (open) {
        // The same stretch of absence seen twice (a crash between recording
        // and re-arming) must not count twice: only times after what is
        // already recorded are added.
        const extra = input.lastAt > open.last_at ? input.occurrencesAfter(open.last_at) : 0;
        return toMiss(
          widen.get({
            id: open.id,
            occurrences: open.occurrences + extra,
            last_at: input.lastAt > open.last_at ? input.lastAt : open.last_at,
            detected_at: detectedAt,
          }) as RoutineMissRow,
        );
      }
      return toMiss(
        insert.get({
          id: newId('rms'),
          routine_id: input.routineId,
          occurrences: input.occurrences,
          first_at: input.firstAt,
          last_at: input.lastAt,
          detected_at: detectedAt,
        }) as RoutineMissRow,
      );
    },
    resolve(id, resolution) {
      const row = resolveStmt.get(nowIso(), resolution, id) as RoutineMissRow | undefined;
      return row ? toMiss(row) : undefined;
    },
    checkedAt() {
      const row = checkedAt.get(workspaceId) as { at: string | null } | undefined;
      return row?.at ?? null;
    },
    markChecked(at) {
      markChecked.run(at, workspaceId);
    },
  };
}
