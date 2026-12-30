import type { Database } from 'better-sqlite3';
import {
  ftsQuery,
  isStructuralLine,
  EPISODE_TTL_DAYS,
  isTextBackedItem,
  itemPinned,
  memoryLines,
  newId,
  nowIso,
  reconcileMemory,
  withPin,
  type MemoryAction,
  type MemoryActor,
  type MemoryEvent,
  type MemoryItem,
  type MemoryKind,
  type MemoryScope,
  type RecallHit,
} from '@harness/core';
import type { MemoryRepo, NewMemoryItem } from '../types.js';
import { parseEvidence } from './improvements.js';

/**
 * Memory items and their history. See core/src/memory.ts for the model.
 *
 * Text-backed scopes (`bot`, `workspace`) are kept in step with their text in
 * one direction or the other:
 *
 *   - the text changed (a person edited Notes, a pack installed knowledge, a
 *     shared workspace synced): `reconcileText` lines the items up with it;
 *   - an item changed (the Memory page, a bot's `remember` or `forget`): the
 *     line is changed in the text, then `reconcileText` runs on the result, so
 *     the order of every other item follows the text it lives in.
 *
 * The same repo serves the person's own memory file (`me/memory.db`), where
 * there is no text at all and every scope is items only.
 */

interface ItemRow {
  id: string;
  scope: string;
  scope_id: string;
  kind: string;
  text: string;
  pinned: number;
  source: string;
  source_ref: string | null;
  ord: number;
  created_by_kind: string;
  created_by_id: string;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  forgotten_at: string | null;
  last_used_at: string | null;
  use_count: number;
  /** Migration 43. */
  confidence?: number | null;
  evidence_json?: string | null;
}

interface EventRow {
  id: string;
  item_id: string;
  action: string;
  actor_kind: string;
  actor_id: string;
  run_id: string | null;
  before_text: string | null;
  after_text: string | null;
  at: string;
  /** Migration 43. */
  source?: string | null;
  source_ref?: string | null;
}

/** What made a change, carried onto its event: a kept improvement and its id. */
export interface ChangeSource {
  source?: string | null;
  sourceRef?: string | null;
}

function toItem(r: ItemRow): MemoryItem {
  return {
    id: r.id,
    scope: r.scope as MemoryScope,
    scopeId: r.scope_id,
    kind: r.kind as MemoryKind,
    text: r.text,
    pinned: r.pinned === 1,
    source: r.source,
    sourceRef: r.source_ref,
    ord: r.ord,
    createdBy: { kind: r.created_by_kind as MemoryActor['kind'], id: r.created_by_id },
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    expiresAt: r.expires_at,
    forgottenAt: r.forgotten_at,
    lastUsedAt: r.last_used_at,
    useCount: r.use_count,
    confidence: typeof r.confidence === 'number' ? r.confidence : null,
    evidence: r.evidence_json ? parseEvidence(r.evidence_json) : null,
  };
}

function toEvent(r: EventRow): MemoryEvent {
  return {
    id: r.id,
    itemId: r.item_id,
    action: r.action as MemoryAction,
    actor: { kind: r.actor_kind as MemoryActor['kind'], id: r.actor_id },
    runId: r.run_id,
    before: r.before_text,
    after: r.after_text,
    at: r.at,
    source: r.source ?? null,
    sourceRef: r.source_ref ?? null,
  };
}

export const SYSTEM_ACTOR: MemoryActor = { kind: 'system', id: 'lobstack' };
export const OWNER: MemoryActor = { kind: 'person', id: 'owner' };

/** Replace (or with `after` null, remove) one line of a text: the `ord`-th non-blank line if it still reads `before`, else the first that does. */
export function replaceLine(md: string, ord: number, before: string, after: string | null): string {
  const lines = md.split('\n');
  let seen = -1;
  let at = -1;
  let first = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i]!.replace(/\r$/, '');
    if (!l.trim()) continue;
    seen += 1;
    if (l === before) {
      if (first < 0) first = i;
      if (seen === ord) at = i;
    }
  }
  const idx = at >= 0 ? at : first;
  if (idx < 0) return md;
  if (after === null) lines.splice(idx, 1);
  else lines[idx] = after;
  return lines.join('\n');
}

function appendLine(md: string, line: string): string {
  return md.trim() === '' ? line : `${md.replace(/\n+$/, '')}\n${line}`;
}

export function makeMemoryRepo(db: Database): MemoryRepo {
  let textTables: boolean | null = null;
  /* The person's own memory file has no bot or workspace table: items only. */
  const hasText = (): boolean =>
    (textTables ??= Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bot'").get()));

  const selectOne = db.prepare('SELECT * FROM memory_item WHERE id = ?');
  /* The items that mirror a scope's text: every live one but episodes, which no text holds. */
  const selectScope = db.prepare(
    "SELECT * FROM memory_item WHERE scope = ? AND scope_id = ? AND forgotten_at IS NULL AND kind <> 'episode' ORDER BY ord, created_at",
  );
  const setLearned = db.prepare('UPDATE memory_item SET confidence = ?, evidence_json = ? WHERE id = ?');
  const insertItem = db.prepare(
    `INSERT INTO memory_item (id, scope, scope_id, kind, text, pinned, source, source_ref, ord,
                              created_by_kind, created_by_id, created_at, updated_at, expires_at)
     VALUES (@id, @scope, @scope_id, @kind, @text, @pinned, @source, @source_ref, @ord,
             @created_by_kind, @created_by_id, @created_at, @updated_at, @expires_at)`,
  );
  const setText = db.prepare('UPDATE memory_item SET text = ?, pinned = ?, ord = ?, updated_at = ? WHERE id = ?');
  const setOrd = db.prepare('UPDATE memory_item SET ord = ? WHERE id = ? AND ord <> ?');
  const setForgotten = db.prepare('UPDATE memory_item SET forgotten_at = ?, updated_at = ? WHERE id = ?');
  const setKindStmt = db.prepare('UPDATE memory_item SET kind = ?, updated_at = ? WHERE id = ?');
  const setPinnedOnly = db.prepare('UPDATE memory_item SET pinned = ?, updated_at = ? WHERE id = ?');
  const maxOrd = db.prepare('SELECT COALESCE(MAX(ord), -1) AS m FROM memory_item WHERE scope = ? AND scope_id = ? AND forgotten_at IS NULL');
  const insertEvent = db.prepare(
    `INSERT INTO memory_event (id, item_id, action, actor_kind, actor_id, run_id, before_text, after_text, at, source, source_ref)
     VALUES (@id, @item_id, @action, @actor_kind, @actor_id, @run_id, @before_text, @after_text, @at, @source, @source_ref)`,
  );
  const selectEvents = db.prepare('SELECT * FROM memory_event WHERE item_id = ? ORDER BY at, rowid');
  /* A used episode lives another EPISODE_TTL_DAYS from the use: what keeps coming up is kept. */
  const markUsed = db.prepare(
    `UPDATE memory_item SET last_used_at = @now, use_count = use_count + 1,
            expires_at = CASE WHEN kind = 'episode' THEN @episode_until ELSE expires_at END
      WHERE id = @id`,
  );

  function log(
    itemId: string,
    action: MemoryAction,
    actor: MemoryActor,
    extra: { runId?: string | null; before?: string | null; after?: string | null } & ChangeSource = {},
  ): void {
    insertEvent.run({
      id: newId('mev'),
      item_id: itemId,
      action,
      actor_kind: actor.kind,
      actor_id: actor.id,
      run_id: extra.runId ?? null,
      before_text: extra.before ?? null,
      after_text: extra.after ?? null,
      at: nowIso(),
      source: extra.source ?? null,
      source_ref: extra.sourceRef ?? null,
    });
  }

  function get(id: string): MemoryItem | undefined {
    const row = selectOne.get(id) as ItemRow | undefined;
    return row ? toItem(row) : undefined;
  }

  function requireItem(id: string): MemoryItem {
    const it = get(id);
    if (!it) throw new Error(`memory item not found: ${id}`);
    return it;
  }

  /* ---- the text behind a text-backed scope ---- */

  function readText(scope: MemoryScope, scopeId: string): string {
    if (!hasText()) return '';
    if (scope === 'bot') {
      return ((db.prepare('SELECT profile_md AS t FROM bot WHERE id = ?').get(scopeId) as { t: string } | undefined)?.t) ?? '';
    }
    return ((db.prepare('SELECT knowledge_md AS t FROM workspace WHERE id = ?').get(scopeId) as { t: string } | undefined)?.t) ?? '';
  }

  function writeText(scope: MemoryScope, scopeId: string, md: string): void {
    const now = nowIso();
    if (scope === 'bot') db.prepare('UPDATE bot SET profile_md = ?, updated_at = ? WHERE id = ?').run(md, now, scopeId);
    else db.prepare('UPDATE workspace SET knowledge_md = ?, updated_at = ? WHERE id = ?').run(md, now, scopeId);
  }

  /* ---- applying a reconcile plan ---- */

  function reconcileText(scope: MemoryScope, scopeId: string, md: string, actor: MemoryActor, opts: { source?: string; runId?: string | null } = {}): void {
    const items = (selectScope.all(scope, scopeId) as ItemRow[]).map(toItem);
    const plan = reconcileMemory(items, md);
    const now = nowIso();
    for (const k of plan.keep) setOrd.run(k.ord, k.id, k.ord);
    for (const e of plan.edit) {
      setText.run(e.after, itemPinned(e.after) ? 1 : 0, e.ord, now, e.id);
      log(e.id, 'edit', actor, { runId: opts.runId ?? null, before: e.before, after: e.after });
      const wasPinned = itemPinned(e.before);
      if (wasPinned !== itemPinned(e.after)) log(e.id, itemPinned(e.after) ? 'pin' : 'unpin', actor, { runId: opts.runId ?? null });
    }
    for (const c of plan.create) {
      const id = newId('mem');
      insertItem.run({
        id,
        scope,
        scope_id: scopeId,
        kind: 'fact',
        text: c.text,
        pinned: itemPinned(c.text) ? 1 : 0,
        source: opts.source ?? 'edit',
        source_ref: null,
        ord: c.ord,
        created_by_kind: actor.kind,
        created_by_id: actor.id,
        created_at: now,
        updated_at: now,
        expires_at: null,
      });
      log(id, 'create', actor, { runId: opts.runId ?? null, after: c.text });
    }
    for (const f of plan.forget) {
      setForgotten.run(now, now, f.id);
      log(f.id, 'forget', actor, { runId: opts.runId ?? null, before: f.text });
    }
  }

  const repo: MemoryRepo = {
    get,

    list(filter = {}) {
      const where: string[] = [];
      const args: unknown[] = [];
      if (filter.scope) { where.push('scope = ?'); args.push(filter.scope); }
      if (filter.scopeId) { where.push('scope_id = ?'); args.push(filter.scopeId); }
      if (filter.kind) { where.push('kind = ?'); args.push(filter.kind); }
      if (!filter.includeForgotten) where.push('forgotten_at IS NULL');
      const sql = `SELECT * FROM memory_item ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY scope, scope_id, ord, created_at`;
      return (db.prepare(sql).all(...args) as ItemRow[]).map(toItem);
    },

    create(input: NewMemoryItem, actor, runId = null) {
      return db.transaction((): MemoryItem => {
        const now = nowIso();
        const textBacked = isTextBackedItem(input.scope, input.kind) && hasText();
        let text = input.text.replace(/\n+/g, ' ').trimEnd();
        if (textBacked && !/^\s*[-*+]\s/.test(text)) text = `- ${text}`;
        if (input.pinned && !itemPinned(text)) text = withPin(text, true);
        const id = newId('mem');
        const ord = (maxOrd.get(input.scope, input.scopeId) as { m: number }).m + 1;
        insertItem.run({
          id,
          scope: input.scope,
          scope_id: input.scopeId,
          kind: input.kind ?? 'fact',
          text,
          pinned: input.pinned || itemPinned(text) ? 1 : 0,
          source: input.source ?? 'edit',
          source_ref: input.sourceRef ?? null,
          ord,
          created_by_kind: actor.kind,
          created_by_id: actor.id,
          created_at: now,
          updated_at: now,
          expires_at: input.expiresAt ?? null,
        });
        log(id, 'create', actor, { runId, after: text, ...(input.source === 'improvement' ? { source: 'improvement', sourceRef: input.sourceRef ?? null } : {}) });
        if (input.confidence != null || input.evidence?.length) {
          setLearned.run(input.confidence ?? null, input.evidence?.length ? JSON.stringify(input.evidence) : null, id);
        }
        if (textBacked) {
          const md = appendLine(readText(input.scope, input.scopeId), text);
          writeText(input.scope, input.scopeId, md);
          reconcileText(input.scope, input.scopeId, md, actor, { runId });
        }
        return requireItem(id);
      })();
    },

    edit(id, text, actor, runId = null, from = {}) {
      return db.transaction((): MemoryItem => {
        const it = requireItem(id);
        if (it.forgottenAt) throw new Error('That memory was forgotten. Restore it before editing.');
        const next = text.replace(/\n+/g, ' ').trimEnd();
        if (!next.trim()) throw new Error('A memory cannot be empty. Forget it instead.');
        if (next === it.text) return it;
        const now = nowIso();
        setText.run(next, itemPinned(next) || (!isTextBackedItem(it.scope, it.kind) && it.pinned) ? 1 : 0, it.ord, now, id);
        log(id, 'edit', actor, { runId, before: it.text, after: next, ...from });
        if (isTextBackedItem(it.scope, it.kind) && hasText()) {
          const md = replaceLine(readText(it.scope, it.scopeId), it.ord, it.text, next);
          writeText(it.scope, it.scopeId, md);
          reconcileText(it.scope, it.scopeId, md, actor, { runId });
        }
        return requireItem(id);
      })();
    },

    setPinned(id, pinned, actor) {
      return db.transaction((): MemoryItem => {
        const it = requireItem(id);
        if (it.pinned === pinned) return it;
        if (isTextBackedItem(it.scope, it.kind) && hasText()) {
          const next = withPin(it.text, pinned);
          setText.run(next, pinned ? 1 : 0, it.ord, nowIso(), id);
          const md = replaceLine(readText(it.scope, it.scopeId), it.ord, it.text, next);
          writeText(it.scope, it.scopeId, md);
          reconcileText(it.scope, it.scopeId, md, actor);
        } else {
          setPinnedOnly.run(pinned ? 1 : 0, nowIso(), id);
        }
        log(id, pinned ? 'pin' : 'unpin', actor);
        return requireItem(id);
      })();
    },

    setKind(id, kind, actor) {
      const it = requireItem(id);
      if (it.kind === kind) return it;
      setKindStmt.run(kind, nowIso(), id);
      log(id, 'edit', actor, { before: `kind: ${it.kind}`, after: `kind: ${kind}` });
      return requireItem(id);
    },

    forget(id, actor, runId = null, from = {}) {
      return db.transaction((): MemoryItem => {
        const it = requireItem(id);
        if (it.forgottenAt) return it;
        const now = nowIso();
        setForgotten.run(now, now, id);
        log(id, 'forget', actor, { runId, before: it.text, ...from });
        if (isTextBackedItem(it.scope, it.kind) && hasText()) {
          const md = replaceLine(readText(it.scope, it.scopeId), it.ord, it.text, null);
          writeText(it.scope, it.scopeId, md);
          reconcileText(it.scope, it.scopeId, md, actor, { runId });
        }
        return requireItem(id);
      })();
    },

    restore(id, actor, from = {}) {
      return db.transaction((): MemoryItem => {
        const it = requireItem(id);
        if (!it.forgottenAt) return it;
        const now = nowIso();
        const ord = (maxOrd.get(it.scope, it.scopeId) as { m: number }).m + 1;
        db.prepare('UPDATE memory_item SET forgotten_at = NULL, ord = ?, updated_at = ? WHERE id = ?').run(ord, now, id);
        log(id, 'restore', actor, { after: it.text, ...from });
        if (isTextBackedItem(it.scope, it.kind) && hasText()) {
          const md = appendLine(readText(it.scope, it.scopeId), it.text);
          writeText(it.scope, it.scopeId, md);
          reconcileText(it.scope, it.scopeId, md, actor);
        }
        return requireItem(id);
      })();
    },

    reconcileText(scope, scopeId, md, actor, opts) {
      db.transaction(() => reconcileText(scope, scopeId, md, actor, opts))();
    },

    search(text, opts) {
      const q = ftsQuery(text);
      if (!q || opts.scopes.length === 0) return [];
      const scopeSql = opts.scopes.map(() => '(i.scope = ? AND i.scope_id = ?)').join(' OR ');
      const args: unknown[] = [q];
      for (const s of opts.scopes) args.push(s.scope, s.scopeId);
      args.push(opts.limit ?? 20);
      try {
        const rows = db
          .prepare(
            `SELECT i.*, bm25(memory_fts) AS rank
               FROM memory_fts JOIN memory_item i ON i.rowid = memory_fts.rowid
              WHERE memory_fts MATCH ? AND i.forgotten_at IS NULL AND (${scopeSql})
                AND (i.expires_at IS NULL OR i.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))
              ORDER BY rank LIMIT ?`,
          )
          .all(...args) as Array<ItemRow & { rank: number }>;
        return rows.filter((r) => !isStructuralLine(r.text)).map((r): RecallHit => ({ item: toItem(r), rank: r.rank }));
      } catch {
        // A query FTS cannot parse is a search that found nothing, not a failed turn.
        return [];
      }
    },

    events(itemId) {
      return (selectEvents.all(itemId) as EventRow[]).map(toEvent);
    },

    usedInRun(runId) {
      const rows = db
        .prepare(
          `SELECT DISTINCT i.* FROM memory_event e JOIN memory_item i ON i.id = e.item_id
            WHERE e.run_id = ? AND e.action = 'use' ORDER BY i.id`,
        )
        .all(runId) as ItemRow[];
      return rows.map(toItem);
    },

    recordUse(ids, actor, runId = null, opts = {}) {
      if (ids.length === 0) return;
      db.transaction(() => {
        const now = nowIso();
        const episodeUntil = new Date(Date.parse(now) + EPISODE_TTL_DAYS * 86_400_000).toISOString();
        for (const id of ids) {
          markUsed.run({ now, episode_until: episodeUntil, id });
          if (!opts.quiet) log(id, 'use', actor, { runId });
        }
      })();
    },

    recordExport(ids, actor) {
      db.transaction(() => {
        for (const id of ids) log(id, 'export', actor);
      })();
    },
  };
  return repo;
}

/**
 * Migration 29's backfill: every line of every bot's notes and of the
 * workspace's knowledge becomes an item, attributed to the migration. Runs
 * inside the migration's transaction.
 */
export function backfillMemory(db: Database): void {
  const repo = makeMemoryRepo(db);
  const actor: MemoryActor = { kind: 'system', id: 'migration' };
  const bots = db.prepare("SELECT id, profile_md FROM bot WHERE profile_md <> ''").all() as Array<{ id: string; profile_md: string }>;
  for (const b of bots) repo.reconcileText('bot', b.id, b.profile_md, actor, { source: 'migration' });
  const wss = db.prepare("SELECT id, knowledge_md FROM workspace WHERE knowledge_md <> ''").all() as Array<{ id: string; knowledge_md: string }>;
  for (const w of wss) repo.reconcileText('workspace', w.id, w.knowledge_md, actor, { source: 'migration' });
}

/** Re-exported for tests that want to check what a text becomes. */
export { memoryLines };
