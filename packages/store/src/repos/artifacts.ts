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
  const selectByMessage = db.prepare(
    'SELECT * FROM artifact WHERE message_id = ? ORDER BY created_at ASC, rowid ASC',
  );
  const countBySha = db.prepare("SELECT COUNT(*) AS n FROM artifact WHERE sha256 = ?");
  const insert = db.prepare(
    `INSERT INTO artifact
       (id, run_id, message_id, kind, title, uri, name, media_type, bytes, sha256,
        meta_json, created_at)
     VALUES
       (@id, @run_id, @message_id, @kind, @title, @uri, @name, @media_type, @bytes, @sha256,
        @meta_json, @created_at)`,
  );

  return {
    listByRun(runId) {
      return (selectByRun.all(runId) as ArtifactRow[]).map(toArtifact);
    },
    listByThread(threadId) {
      return (selectByThread.all(threadId) as ArtifactRow[]).map(toArtifact);
    },
    listByMessage(messageId) {
      return (selectByMessage.all(messageId) as ArtifactRow[]).map(toArtifact);
    },
    referenceCount(sha256) {
      return (countBySha.get(sha256) as { n?: number } | undefined)?.n ?? 0;
    },
    create(input) {
      const artifact: Artifact = {
        id: newId('art'),
        runId: input.runId,
        messageId: input.messageId ?? null,
        kind: input.kind,
        title: input.title,
        uri: input.uri ?? '',
        name: input.name ?? '',
        mediaType: input.mediaType ?? '',
        bytes: input.bytes ?? 0,
        sha256: input.sha256 ?? '',
        metaJson: toJsonText(input.meta),
        createdAt: nowIso(),
      };
      insert.run(fromArtifact(artifact));
      return artifact;
    },
  };
}
