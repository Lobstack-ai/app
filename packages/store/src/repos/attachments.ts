import type { Database } from 'better-sqlite3';
import { newId, nowIso, type Attachment, type Id } from '@harness/core';
import { fromAttachment, toAttachment, type AttachmentRow } from '../rows.js';
import type { AttachmentRepo } from '../types.js';

export function makeAttachmentRepo(db: Database): AttachmentRepo {
  const selectByMessage = db.prepare(
    'SELECT * FROM attachment WHERE message_id = ? ORDER BY created_at ASC, rowid ASC',
  );
  /*
   * Every attachment in a thread, in one statement.
   *
   * Joined through `message` rather than fetched per message, for the same
   * reason `ThreadView` carries steps: a thread with forty messages would
   * otherwise be forty round trips, and a `message.created` landing between
   * them would produce a view missing one.
   */
  const selectByThread = db.prepare(
    `SELECT a.* FROM attachment a
       JOIN message m ON m.id = a.message_id
      WHERE m.thread_id = ?
      ORDER BY a.created_at ASC, a.rowid ASC`,
  );
  const insert = db.prepare(
    `INSERT INTO attachment (id, message_id, kind, name, media_type, bytes, sha256, created_at)
     VALUES (@id, @message_id, @kind, @name, @media_type, @bytes, @sha256, @created_at)`,
  );
  const countBySha = db.prepare(
    'SELECT COUNT(*) AS n FROM attachment WHERE sha256 = ?',
  );

  return {
    listByMessage(messageId) {
      return (selectByMessage.all(messageId) as AttachmentRow[]).map(toAttachment);
    },
    listByThread(threadId) {
      return (selectByThread.all(threadId) as AttachmentRow[]).map(toAttachment);
    },
    create(input) {
      const attachment: Attachment = {
        id: newId('att'),
        messageId: input.messageId,
        kind: input.kind,
        name: input.name,
        mediaType: input.mediaType,
        bytes: input.bytes,
        sha256: input.sha256,
        createdAt: nowIso(),
      };
      insert.run(fromAttachment(attachment));
      return attachment;
    },
    /**
     * How many rows still point at these bytes.
     *
     * The question any sweep of orphaned files has to answer before deleting
     * one, and the reason content addressing needs an index on the hash. Zero
     * means the file is unreferenced; it does not mean deleting it is urgent.
     */
    referenceCount(sha256: Id | string) {
      return Number((countBySha.get(sha256) as { n: number }).n);
    },
  };
}
