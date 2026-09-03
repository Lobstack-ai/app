import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Artifact } from '@harness/core';
import { fromArtifact, toArtifact, toJsonText, type ArtifactRow } from '../rows.js';
import type { ArtifactRepo } from '../types.js';

export function makeArtifactRepo(db: Database): ArtifactRepo {
  const selectByRun = db.prepare(
    'SELECT * FROM artifact WHERE run_id = ? ORDER BY created_at ASC, rowid ASC',
  );
  const selectByThread = db.prepare(
    `SELECT a.* FROM artifact a
       JOIN run r ON r.id = a.run_id
      WHERE r.thread_id = ?
      ORDER BY a.created_at ASC, a.rowid ASC`,
  );
  const insert = db.prepare(
    `INSERT INTO artifact (id, run_id, kind, title, uri, meta_json, created_at)
     VALUES (@id, @run_id, @kind, @title, @uri, @meta_json, @created_at)`,
  );

  return {
    listByRun(runId) {
      return (selectByRun.all(runId) as ArtifactRow[]).map(toArtifact);
    },
    listByThread(threadId) {
      return (selectByThread.all(threadId) as ArtifactRow[]).map(toArtifact);
    },
    create(input) {
      const artifact: Artifact = {
        id: newId('art'),
        runId: input.runId,
        kind: input.kind,
        title: input.title,
        uri: input.uri,
        metaJson: toJsonText(input.meta),
        createdAt: nowIso(),
      };
      insert.run(fromArtifact(artifact));
      return artifact;
    },
  };
}
