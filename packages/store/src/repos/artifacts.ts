import type { Database, Statement } from 'better-sqlite3';
import { newId, nowIso, type Artifact } from '@harness/core';
import { fromArtifact, toArtifact, toJsonText, type ArtifactRow } from '../rows.js';
import type { ArtifactRepo } from '../types.js';
import { READABLE_THREADS_SQL } from './readable.js';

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
        meta_json, created_at, series_id, version, author)
     VALUES
       (@id, @run_id, @message_id, @kind, @title, @uri, @name, @media_type, @bytes, @sha256,
        @meta_json, @created_at, @series_id, @version, @author)`,
  );
  const selectOne = db.prepare('SELECT * FROM artifact WHERE id = ?');
  const selectSeries = db.prepare('SELECT * FROM artifact WHERE series_id = ? ORDER BY version DESC, created_at DESC, rowid DESC');
  /* The newest earlier version: same bot, same name. What makes a re-post a new version. */
  const selectPrior = db.prepare(
    `SELECT a.series_id, a.id, (SELECT MAX(b.version) FROM artifact b WHERE b.series_id = COALESCE(a.series_id, a.id)) AS top
       FROM artifact a JOIN run r ON r.id = a.run_id
      WHERE r.bot_id = (SELECT bot_id FROM run WHERE id = ?) AND lower(a.name) = lower(?) AND a.name <> ''
      ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1`,
  );
  const topOf = db.prepare('SELECT MAX(version) AS top FROM artifact WHERE series_id = ?');
  /*
   * What one agent may read (`listReadable`): its own work anywhere, and what
   * was posted in the conversations READABLE_THREADS_SQL names. One statement,
   * prepared once; `@query` empty matches everything.
   */
  const selectReadable = db.prepare(
    `SELECT a.*, r.bot_id AS lib_bot_id, r.thread_id AS lib_thread_id
       FROM artifact a JOIN run r ON r.id = a.run_id
      WHERE (r.bot_id = @bot OR r.thread_id IN (${READABLE_THREADS_SQL}))
        AND a.kind NOT IN ('link', 'diff')
        AND (@query = '' OR instr(lower(a.name), @query) > 0 OR instr(lower(a.title), @query) > 0)
      ORDER BY a.created_at DESC, a.rowid DESC
      LIMIT @limit`,
  );
  /* The versions of one series this agent may read: the same rule, one series. */
  const selectSeriesReadable = db.prepare(
    `SELECT a.*, r.thread_id AS lib_thread_id
       FROM artifact a JOIN run r ON r.id = a.run_id
      WHERE a.series_id = @series
        AND (r.bot_id = @bot OR r.thread_id IN (${READABLE_THREADS_SQL}))
      ORDER BY a.version DESC, a.created_at DESC, a.rowid DESC`,
  );
  /* listAll's statements, one per shape of filter, prepared on first use and kept. */
  const listAllStmts = new Map<string, Statement<unknown[]>>();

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
    get(id) {
      const row = selectOne.get(id) as ArtifactRow | undefined;
      return row ? toArtifact(row) : undefined;
    },
    versions(id) {
      const row = selectOne.get(id) as ArtifactRow | undefined;
      if (!row) return [];
      return (selectSeries.all(row.series_id ?? row.id) as ArtifactRow[]).map(toArtifact);
    },
    listAll({ kind = 'all', query, botId, threadId, limit }) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (kind === 'documents') where.push(DOCUMENT_TYPES);
      /* An app has a tab of its own; "other files" is what is neither. */
      if (kind === 'files') where.push(`NOT ${DOCUMENT_TYPES} AND a.kind <> 'app'`);
      if (kind === 'apps') where.push("a.kind = 'app'");
      if (threadId) {
        where.push('r.thread_id = ?');
        params.push(threadId);
      }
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
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      let stmt = listAllStmts.get(whereSql);
      if (!stmt) {
        stmt = db.prepare(
          `SELECT a.*, r.bot_id AS lib_bot_id, r.thread_id AS lib_thread_id
             FROM artifact a JOIN run r ON r.id = a.run_id
            ${whereSql}
            ORDER BY a.created_at DESC, a.rowid DESC
            LIMIT ?`,
        );
        listAllStmts.set(whereSql, stmt);
      }
      const rows = stmt.all(...params) as Array<ArtifactRow & { lib_bot_id: string; lib_thread_id: string }>;
      return rows.map((row) => ({
        artifact: toArtifact(row),
        botId: row.lib_bot_id,
        threadId: row.lib_thread_id,
      }));
    },
    listReadable({ botId, threadId, query, limit }) {
      const rows = selectReadable.all({
        bot: botId,
        thread: threadId,
        query: query?.trim().toLowerCase() ?? '',
        limit: Math.max(1, Math.min(2000, limit)),
      }) as Array<ArtifactRow & { lib_bot_id: string; lib_thread_id: string }>;
      return rows.map((row) => ({ artifact: toArtifact(row), botId: row.lib_bot_id, threadId: row.lib_thread_id }));
    },
    readableVersions(id, { botId, threadId }) {
      const row = selectOne.get(id) as ArtifactRow | undefined;
      if (!row) return [];
      return (selectSeriesReadable.all({ series: row.series_id ?? row.id, bot: botId, thread: threadId }) as Array<
        ArtifactRow & { lib_thread_id: string }
      >).map((r) => ({ artifact: toArtifact(r), threadId: r.lib_thread_id }));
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
      const id = newId('art');
      /*
       * Which series this joins. Said explicitly (a person's edit, a requested
       * revision), or found: the newest artifact the same bot posted under the
       * same name. Otherwise it starts a series of its own.
       */
      let seriesId = input.seriesId ?? null;
      let version = 1;
      if (seriesId) {
        version = (((topOf.get(seriesId) as { top: number | null }).top) ?? 0) + 1;
      } else if (input.name) {
        const prior = selectPrior.get(input.runId, input.name) as { series_id: string | null; id: string; top: number | null } | undefined;
        if (prior) {
          seriesId = prior.series_id ?? prior.id;
          version = (prior.top ?? 1) + 1;
        }
      }
      const artifact: Artifact = {
        id,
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
        seriesId: seriesId ?? id,
        version,
        author: input.author ?? 'bot',
      };
      insert.run(fromArtifact(artifact));
      return artifact;
    },
  };
}
