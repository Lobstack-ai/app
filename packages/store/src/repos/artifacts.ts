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

  /*
   * What a document is, by what the file is. Markdown, Word, PDF and slide
   * decks are things people read and send on; everything else a bot posts (a
   * CSV, a spreadsheet, an image, a zip) is a file. Decided here once so Home
   * and the library agree.
   */
  const DOCUMENT_TYPES = `(a.media_type IN ('text/markdown', 'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation')
      OR lower(a.name) LIKE '%.md' OR lower(a.name) LIKE '%.docx' OR lower(a.name) LIKE '%.pdf'
      OR lower(a.name) LIKE '%.pptx')`;

  return {
    listAll({ kind = 'all', query, botId, limit }) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (kind === 'documents') where.push(DOCUMENT_TYPES);
      if (kind === 'files') where.push(`NOT ${DOCUMENT_TYPES}`);
      if (botId) {
        where.push('r.bot_id = ?');
        params.push(botId);
      }
      const q = query?.trim().toLowerCase();
      if (q) {
        where.push("(instr(lower(a.name), ?) > 0 OR instr(lower(a.title), ?) > 0)");
        params.push(q, q);
      }
      params.push(Math.max(1, Math.min(500, limit)));
      const rows = db
        .prepare(
          `SELECT a.*, r.bot_id AS lib_bot_id, r.thread_id AS lib_thread_id
             FROM artifact a JOIN run r ON r.id = a.run_id
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY a.created_at DESC, a.rowid DESC
            LIMIT ?`,
        )
        .all(...params) as Array<ArtifactRow & { lib_bot_id: string; lib_thread_id: string }>;
      return rows.map((row) => ({
        artifact: toArtifact(row),
        botId: row.lib_bot_id,
        threadId: row.lib_thread_id,
      }));
    },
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
