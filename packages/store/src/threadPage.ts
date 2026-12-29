import type { Database } from 'better-sqlite3';
import type { Id, Message, Run, Step, ToolCall, Approval, Artifact, Attachment } from '@harness/core';
import { toApproval, toArtifact, toAttachment, toMessage, toRun, toStep, toToolCall, type ApprovalRow, type ArtifactRow, type AttachmentRow, type MessageRow, type RunRow, type StepRow, type ToolCallRow } from './rows.js';

/** One screenful or two of a conversation, and everything that hangs off it. */
export interface ThreadPage {
  messages: Message[];
  runs: Run[];
  steps: Step[];
  toolCalls: ToolCall[];
  approvals: Approval[];
  artifacts: Artifact[];
  attachments: Attachment[];
  /** How many messages come before the first of these. */
  earlier: number;
}
export interface PageAsk {
  limit: number;
  /** Only what comes before this message. */
  before?: Id;
  /** Go back at least as far as this one: a search result, a link. */
  reach?: Id;
}

/** A question left open a very long time ago doesn't make every opening read everything since. */
const MOST_FOR_WAITING = 1_000;

/**
 * A page of a conversation, newest last. A long one is read a piece at a time,
 * so opening it costs the same on its first day and its thousandth.
 *
 * The rest follows the messages: a run belongs to the message it wrote. A run
 * still going, and a question still waiting, always come with the newest page,
 * however far back they started.
 */
export function makeThreadPage(db: Database): (threadId: Id, ask: PageAsk) => ThreadPage {
  const place = db.prepare('SELECT created_at, rowid AS n FROM message WHERE id = ? AND thread_id = ?');
  const page = db.prepare(
    `SELECT * FROM message
      WHERE thread_id = @thread AND (@at IS NULL OR created_at < @at OR (created_at = @at AND rowid < @n))
      ORDER BY created_at DESC, rowid DESC LIMIT @limit`,
  );
  const since = db.prepare(
    'SELECT count(*) AS n FROM message WHERE thread_id = @thread AND (created_at > @at OR (created_at = @at AND rowid >= @n))',
  );
  const before = db.prepare(
    'SELECT count(*) AS n FROM message WHERE thread_id = @thread AND (created_at < @at OR (created_at = @at AND rowid < @n))',
  );
  const runs = db.prepare(
    `SELECT * FROM run
      WHERE thread_id = @thread
        AND (message_id IN (SELECT value FROM json_each(@messages)) OR (@newest = 1 AND status IN ('queued', 'running', 'awaiting_approval')))
      ORDER BY started_at ASC, rowid ASC`,
  );
  const steps = db.prepare(
    `SELECT s.* FROM step s JOIN run r ON r.id = s.run_id
      WHERE r.id IN (SELECT value FROM json_each(?))
      ORDER BY r.started_at ASC, r.rowid ASC, s.ordinal ASC`,
  );
  const calls = db.prepare(
    `SELECT tc.* FROM tool_call tc JOIN run r ON r.id = tc.run_id JOIN step s ON s.id = tc.step_id
      WHERE r.id IN (SELECT value FROM json_each(?))
      ORDER BY r.started_at ASC, r.rowid ASC, s.ordinal ASC, tc.created_at ASC, tc.rowid ASC`,
  );
  const approvals = db.prepare(
    `SELECT * FROM approval
      WHERE thread_id = @thread AND (run_id IN (SELECT value FROM json_each(@runs)) OR (@newest = 1 AND state = 'pending'))
      ORDER BY created_at ASC`,
  );
  const artifacts = db.prepare('SELECT * FROM artifact WHERE run_id IN (SELECT value FROM json_each(?)) ORDER BY created_at ASC, rowid ASC');
  const attachments = db.prepare('SELECT * FROM attachment WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY created_at ASC, rowid ASC');

  /* The oldest message something is still happening under: a run going, or a question nobody answered. */
  const waiting = db.prepare(
    `SELECT m.created_at, m.rowid AS n FROM message m JOIN run r ON r.message_id = m.id
      WHERE m.thread_id = @thread
        AND (r.status IN ('queued', 'running', 'awaiting_approval') OR r.id IN (SELECT run_id FROM approval WHERE thread_id = @thread AND state = 'pending'))
      ORDER BY m.created_at ASC, m.rowid ASC LIMIT 1`,
  );

  return (threadId, ask) => {
    const at = (id: Id | undefined): { at: string; n: number } | null => {
      const row = id ? (place.get(id, threadId) as { created_at: string; n: number } | undefined) : undefined;
      return row ? { at: row.created_at, n: row.n } : null;
    };
    const end = at(ask.before);
    const far = at(ask.reach);
    const newest = ask.before === undefined ? 1 : 0;
    const open = newest ? (waiting.get({ thread: threadId }) as { created_at: string; n: number } | undefined) : undefined;
    const backTo = (row: { at: string; n: number }): number => (since.get({ thread: threadId, ...row }) as { n: number }).n;
    const limit = Math.max(
      ask.limit,
      far ? backTo(far) : 0,
      open ? Math.min(MOST_FOR_WAITING, backTo({ at: open.created_at, n: open.n })) : 0,
    );
    const messages = (page.all({ thread: threadId, at: end?.at ?? null, n: end?.n ?? null, limit: ask.before && !end ? 0 : limit }) as MessageRow[]).map(toMessage).reverse();
    const ids = JSON.stringify(messages.map((m) => m.id));
    const its = (runs.all({ thread: threadId, messages: ids, newest }) as RunRow[]).map(toRun);
    const runIds = JSON.stringify(its.map((r) => r.id));
    const first = at(messages[0]?.id);
    return {
      messages,
      runs: its,
      steps: (steps.all(runIds) as StepRow[]).map(toStep),
      toolCalls: (calls.all(runIds) as ToolCallRow[]).map(toToolCall),
      approvals: (approvals.all({ thread: threadId, runs: runIds, newest }) as ApprovalRow[]).map(toApproval),
      artifacts: (artifacts.all(runIds) as ArtifactRow[]).map(toArtifact),
      attachments: (attachments.all(ids) as AttachmentRow[]).map(toAttachment),
      earlier: first ? (before.get({ thread: threadId, ...first }) as { n: number }).n : 0,
    };
  };
}
