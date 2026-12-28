import type { Database, Statement } from 'better-sqlite3';
import {
  SYNC_SOURCE_COLUMNS,
  nowIso,
  type SyncAttachmentCols,
  type SyncBotCols,
  type SyncChannelCols,
  type SyncMemoryCols,
  type SyncMessageCols,
  type SyncRoutineCols,
  type SyncRunCols,
  type SyncStepCols,
  type SyncThreadCols,
  type SyncTriggerCols,
  type SyncArtifactCols,
  type SyncWorkspaceCols,
} from '@harness/core';
import type { SyncAppliedKind, SyncItemRepo, SyncItemState, SyncRowSet, SyncRowsRepo } from '../types.js';

/*
 * Account sync's row access (phase 1 spec §5.1, §5.2). The engine (A3,
 * packages/server/src/accountSync) never runs SQL: it reads the allow-listed
 * columns of one item through `read`, and writes a received item through
 * `apply`, which is one transaction with the rollback check
 * (`syncItems.recordApplied`). So an item lands whole or not at all, and a
 * version older than the one recorded changes nothing.
 *
 * Only allow-listed columns (core SYNC_SOURCE_COLUMNS) are read or written,
 * plus what a row needs locally to exist at all: the workspace it belongs to,
 * a bot's local connector and skill ids (the engine resolves them from kinds
 * and slugs), and a received trigger's empty secret reference (its secret
 * stays on the computer that made it, so it runs only there).
 *
 * `approval` is not handled here: approvals over sync are A6.
 */

/** Thrown inside a transaction to undo it when the rollback check refuses the version. */
class Refused extends Error {}

/**
 * A tombstone for these kinds removes the row. An archive or a forget is a
 * field and never comes as one: only a delete does (repos/erase.ts), on the
 * person's own other computer, and it means the same here.
 */
const REMOVABLE: ReadonlySet<SyncAppliedKind> = new Set(['agent', 'channel', 'thread', 'message', 'run', 'artifact', 'memory', 'routine', 'trigger']);

const cols = <K extends keyof typeof SYNC_SOURCE_COLUMNS, T extends string>(kind: K, table: T): readonly string[] =>
  (SYNC_SOURCE_COLUMNS[kind] as unknown as Record<string, readonly string[]>)[table] ?? [];

export function makeSyncRowsRepo(db: Database, workspaceId: string, items: SyncItemRepo): SyncRowsRepo {
  const cache = new Map<string, Statement<unknown[]>>();
  const prep = (sql: string): Statement<unknown[]> => {
    let s = cache.get(sql);
    if (!s) {
      s = db.prepare<unknown[]>(sql);
      cache.set(sql, s);
    }
    return s;
  };

  /** `SELECT <allow-listed> FROM table WHERE id = ?`. */
  const one = <T>(table: string, columns: readonly string[], id: string, extra: readonly string[] = []): T | undefined =>
    prep(`SELECT ${[...columns, ...extra].join(', ')} FROM ${table} WHERE id = ?`).get(id) as T | undefined;

  /**
   * Insert or update one row by id. `row` is the allow-listed columns;
   * `insertOnly` fills what the row needs to exist here and is never changed
   * by a later version; `always` is local bookkeeping written either way.
   */
  function upsert(
    table: string,
    allowed: readonly string[],
    row: Record<string, unknown>,
    insertOnly: Record<string, unknown> = {},
    always: Record<string, unknown> = {},
  ): void {
    // Only allow-listed columns come from an item; the local ones are named here, never by the caller's row.
    for (const c of Object.keys(row)) if (!allowed.includes(c)) throw new Error(`${table}.${c} is not an allow-listed column`);
    const all = { ...insertOnly, ...always, ...row };
    const names = Object.keys(all);
    const updates = [...Object.keys(row), ...Object.keys(always)].filter((c) => c !== 'id' && c !== 'created_at');
    const set = updates.map((c) => (table === 'artifact' && c === 'uri' ? `uri = CASE WHEN excluded.uri <> '' THEN excluded.uri ELSE artifact.uri END` : `${c} = excluded.${c}`));
    const sql = `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map((c) => `@${c}`).join(', ')})
      ON CONFLICT(id) DO ${set.length > 0 ? `UPDATE SET ${set.join(', ')}` : 'NOTHING'}`;
    prep(sql).run(all);
  }

  function readRows(kind: SyncAppliedKind, id: string): SyncRowSet[SyncAppliedKind] | undefined {
    switch (kind) {
      case 'workspace': {
        if (id !== workspaceId) return undefined;
        const workspace = one<SyncWorkspaceCols>('workspace', cols('workspace', 'workspace'), id);
        return workspace ? { workspace } : undefined;
      }
      case 'agent': {
        const row = one<SyncBotCols & { connector_ids: string; skill_ids: string }>('bot', cols('agent', 'bot'), id, ['connector_ids', 'skill_ids']);
        if (!row) return undefined;
        const { connector_ids, skill_ids, ...bot } = row;
        return { bot, connectorIds: parseIds(connector_ids), skillIds: parseIds(skill_ids) };
      }
      case 'channel': {
        const channel = one<SyncChannelCols>('channel', cols('channel', 'channel'), id);
        return channel ? { channel } : undefined;
      }
      case 'thread': {
        const thread = one<SyncThreadCols>('thread', cols('thread', 'thread'), id);
        return thread ? { thread } : undefined;
      }
      case 'message': {
        const message = one<SyncMessageCols>('message', cols('message', 'message'), id);
        if (!message) return undefined;
        const attachments = prep(`SELECT ${cols('message', 'attachment').join(', ')} FROM attachment WHERE message_id = ? ORDER BY created_at ASC, id ASC`).all(id) as SyncAttachmentCols[];
        return { message, attachments };
      }
      case 'run': {
        const row = one<SyncRunCols & { synced_from: string | null }>('run', cols('run', 'run'), id, ['synced_from']);
        if (!row) return undefined;
        const { synced_from, ...run } = row;
        const steps = prep(`SELECT ${cols('run', 'step').join(', ')} FROM step WHERE run_id = ? ORDER BY ordinal ASC, id ASC`).all(id) as SyncStepCols[];
        return { run, steps, syncedFrom: synced_from };
      }
      case 'artifact': {
        const artifact = one<SyncArtifactCols>('artifact', cols('artifact', 'artifact'), id);
        return artifact ? { artifact } : undefined;
      }
      case 'memory': {
        const memory = one<SyncMemoryCols>('memory_item', cols('memory', 'memory_item'), id);
        return memory ? { memory } : undefined;
      }
      case 'routine': {
        const routine = one<SyncRoutineCols>('routine', cols('routine', 'routine'), id);
        return routine ? { routine } : undefined;
      }
      case 'trigger': {
        const trigger = one<SyncTriggerCols>('trigger', cols('trigger', 'trigger'), id);
        return trigger ? { trigger } : undefined;
      }
    }
  }

  function writeRows(kind: SyncAppliedKind, rows: SyncRowSet[SyncAppliedKind]): void {
    const now = nowIso();
    switch (kind) {
      case 'workspace': {
        const { workspace } = rows as SyncRowSet['workspace'];
        prep('UPDATE workspace SET name = ?, knowledge_md = ?, updated_at = ? WHERE id = ?').run(workspace.name, workspace.knowledge_md, now, workspaceId);
        return;
      }
      case 'agent': {
        const r = rows as SyncRowSet['agent'];
        upsert('bot', cols('agent', 'bot'), { ...r.bot }, { workspace_id: workspaceId }, {
          connector_ids: JSON.stringify(r.connectorIds),
          skill_ids: JSON.stringify(r.skillIds),
          updated_at: now,
        });
        return;
      }
      case 'channel':
        upsert('channel', cols('channel', 'channel'), { ...(rows as SyncRowSet['channel']).channel }, { workspace_id: workspaceId });
        return;
      case 'thread':
        upsert('thread', cols('thread', 'thread'), { ...(rows as SyncRowSet['thread']).thread });
        return;
      case 'message': {
        const r = rows as SyncRowSet['message'];
        upsert('message', cols('message', 'message'), { ...r.message });
        for (const a of r.attachments) {
          if (a.message_id !== r.message.id) throw new Error('an attachment of another message');
          upsert('attachment', cols('message', 'attachment'), { ...a });
        }
        return;
      }
      case 'run': {
        const r = rows as SyncRowSet['run'];
        // Which device the run ran on, written in the same transaction as the run (never NULL for a synced run).
        upsert('run', cols('run', 'run'), { ...r.run }, {}, { synced_from: r.syncedFrom });
        for (const s of r.steps) {
          if (s.run_id !== r.run.id) throw new Error('a step of another run');
          upsert('step', cols('run', 'step'), { ...s });
        }
        return;
      }
      case 'artifact':
        upsert('artifact', cols('artifact', 'artifact'), { ...(rows as SyncRowSet['artifact']).artifact });
        return;
      case 'memory':
        upsert('memory_item', cols('memory', 'memory_item'), { ...(rows as SyncRowSet['memory']).memory }, {}, { updated_at: now });
        return;
      case 'routine':
        upsert('routine', cols('routine', 'routine'), { ...(rows as SyncRowSet['routine']).routine });
        return;
      case 'trigger':
        upsert('trigger', cols('trigger', 'trigger'), { ...(rows as SyncRowSet['trigger']).trigger }, { secret_ref: '' });
        return;
    }
  }

  const TABLE: Record<SyncAppliedKind, string> = {
    workspace: 'workspace', agent: 'bot', channel: 'channel', thread: 'thread', message: 'message', run: 'run',
    artifact: 'artifact', memory: 'memory_item', routine: 'routine', trigger: 'trigger',
  };

  /** The time column backfill orders by, newest first (spec §5.4). */
  const TIME: Record<SyncAppliedKind, string> = {
    workspace: 'created_at',
    agent: 'created_at',
    channel: 'created_at',
    thread: 'last_active_at',
    message: 'created_at',
    run: 'started_at',
    artifact: 'created_at',
    memory: 'created_at',
    routine: 'created_at',
    trigger: 'created_at',
  };

  const applyTx = db.transaction((kind: SyncAppliedKind, rows: SyncRowSet[SyncAppliedKind], record: SyncItemState) => {
    writeRows(kind, rows);
    if (!items.recordApplied(record)) throw new Refused();
  });
  const removeTx = db.transaction((kind: SyncAppliedKind, localId: string, record: SyncItemState) => {
    if (REMOVABLE.has(kind)) prep(`DELETE FROM ${TABLE[kind]} WHERE id = ?`).run(localId);
    if (!items.recordApplied(record)) throw new Refused();
  });

  return {
    workspaceRowId: () => workspaceId,
    read(kind, localId) {
      return readRows(kind, localId) as never;
    },
    apply(kind, rows, record) {
      try {
        applyTx(kind, rows, record);
        return 'applied';
      } catch (e) {
        if (e instanceof Refused) return 'rollback';
        throw e;
      }
    },
    remove(kind, localId, record) {
      try {
        removeTx(kind, localId, record);
        return 'applied';
      } catch (e) {
        if (e instanceof Refused) return 'rollback';
        throw e;
      }
    },
    listIds(kind, opts) {
      if (kind === 'workspace') return opts.offset > 0 ? [] : [workspaceId];
      const t = TIME[kind];
      const where = [
        kind === 'memory' ? "scope IN ('bot', 'workspace')" : '1 = 1',
        `(@since IS NULL OR ${t} >= @since)`,
        `(@before IS NULL OR ${t} < @before)`,
      ].join(' AND ');
      return (prep(`SELECT id FROM ${TABLE[kind]} WHERE ${where} ORDER BY ${t} DESC, id ASC LIMIT @limit OFFSET @offset`).all({
        since: opts.since ?? null,
        before: opts.before ?? null,
        limit: Math.max(0, Math.floor(opts.limit)),
        offset: Math.max(0, Math.floor(opts.offset)),
      }) as { id: string }[]).map((r) => r.id);
    },
  };
}

function parseIds(text: string): string[] {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
