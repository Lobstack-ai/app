/**
 * Between a workspace's rows and item sources (core sync/items.ts): which
 * workspace an item belongs to, how local-only ids become kinds and slugs and
 * back, and the events a received item fires once it is written.
 *
 * Reads and writes go through the store (`store.syncRows`, one transaction
 * per item with the rollback check). Events go through the workspace's bus,
 * so everything that listens today (the window, notices) hears a synced
 * change the same way as a local one.
 */
import type { SyncSources } from '@harness/core';
import { accountSyncStore, type Store, type SyncAppliedKind, type SyncItemState, type SyncRowSet, type SyncRowsRepo } from '@harness/store';
import { markFromSync, type EventBus } from '../bus.js';
import type { LastSynced } from './merge.js';

export interface AccountSyncWorkspace {
  /** The registry id (WorkspaceManager). */
  id: string;
  store: Store;
  bus: EventBus;
}

/** The kinds A3 pushes and applies. `approval` and `decision` are A6, `lease` and `inbox_message` A8, `keyring` the engine's own. */
export const ENGINE_KINDS: readonly SyncAppliedKind[] = [
  'workspace', 'agent', 'channel', 'routine', 'trigger', 'memory', 'thread', 'message', 'run', 'artifact',
];

export function isEngineKind(kind: string): kind is SyncAppliedKind {
  return (ENGINE_KINDS as readonly string[]).includes(kind);
}

/** sync_meta key: the workspace id items carry, when this workspace came from another device. */
export const META_WORKSPACE_SYNC_ID = 'account.workspaceId';
/** sync_meta key: "Keep this workspace on this computer" (spec §5.1). */
export const META_WORKSPACE_OFF = 'account.off';

/**
 * The id every item of this workspace carries as `workspaceId`. The device
 * that made the workspace uses its database's own workspace row id; another
 * device that received it remembers that id here, since its own database
 * made its own.
 */
export function syncWorkspaceId(ws: AccountSyncWorkspace): string {
  return ws.store.syncMeta.get(META_WORKSPACE_SYNC_ID) ?? rowsOf(ws).workspaceRowId();
}

/** The engine's row access for a workspace (store `accountSyncStore`; not on `Store`). */
export function rowsOf(ws: AccountSyncWorkspace): SyncRowsRepo {
  return accountSyncStore(ws.store).rows;
}

export function workspaceOptedOut(ws: AccountSyncWorkspace): boolean {
  return ws.store.syncMeta.get(META_WORKSPACE_OFF) === '1';
}

const uniq = (xs: Iterable<string>): string[] => [...new Set(xs)];

/**
 * The source of one item, ready for `encodeSyncItem` (with empty field
 * versions; the engine stamps them). Undefined when the row is gone.
 * `last` supplies what has no column here: an agent's runner and placement,
 * and connector kinds or skill slugs this computer has nothing for, which
 * are carried through unchanged rather than dropped.
 */
export function readSource<K extends SyncAppliedKind>(
  ws: AccountSyncWorkspace,
  kind: K,
  localId: string,
  opts: { me: string; last?: LastSynced },
): SyncSources[K] | undefined {
  const { store } = ws;
  const wsId = syncWorkspaceId(ws);
  const k = kind as SyncAppliedKind;
  if (k === 'workspace') {
    if (localId !== wsId) return undefined;
    const r = rowsOf(ws).read('workspace', rowsOf(ws).workspaceRowId());
    if (!r) return undefined;
    return { workspaceId: wsId, workspace: { ...r.workspace, id: wsId }, fv: {} } as SyncSources[K];
  }
  const rows = rowsOf(ws).read(k, localId);
  if (!rows) return undefined;
  switch (k) {
    case 'agent': {
      const r = rows as SyncRowSet['agent'];
      const connectors = store.connectors.list();
      const haveKinds = new Set(connectors.map((c) => c.kind));
      const mine = r.connectorIds.map((id) => connectors.find((c) => c.id === id)?.kind).filter((x): x is string => !!x);
      const lastBody = opts.last?.body;
      const carriedKinds = ((lastBody?.connectorKinds as string[] | undefined) ?? []).filter((x) => !haveKinds.has(x));
      const skills = store.skills.list();
      const haveSlugs = new Set(skills.map((s) => s.slug));
      const slugs = r.skillIds.map((id) => skills.find((s) => s.id === id)?.slug).filter((x): x is string => !!x);
      const carriedSlugs = ((lastBody?.skillSlugs as string[] | undefined) ?? []).filter((x) => !haveSlugs.has(x));
      return {
        workspaceId: wsId,
        bot: r.bot,
        connectorKinds: uniq([...mine, ...carriedKinds]).sort(),
        skillSlugs: uniq([...slugs, ...carriedSlugs]).sort(),
        placement: (lastBody?.placement as 'computer' | 'cloud' | undefined) ?? 'computer',
        runnerDeviceId: (lastBody?.runnerDeviceId as string | null | undefined) ?? null,
        fv: {},
      } as SyncSources[K];
    }
    case 'message': {
      const r = rows as SyncRowSet['message'];
      // Blob references arrive with A5; until then an attachment travels as metadata.
      return { workspaceId: wsId, message: r.message, attachments: r.attachments.map((attachment) => ({ attachment, blobRef: null })) } as SyncSources[K];
    }
    case 'run': {
      const r = rows as SyncRowSet['run'];
      // The runner is the device it ran on: this one, unless it arrived from another (run.synced_from).
      // An engine may record a fractional duration; the schema (and canonical JSON) want whole milliseconds.
      const steps = r.steps.map((st) => ({ ...st, latency_ms: Math.max(0, Math.round(Number(st.latency_ms) || 0)) }));
      return { workspaceId: wsId, run: r.run, steps, runnerDeviceId: r.syncedFrom ?? opts.me } as SyncSources[K];
    }
    case 'artifact':
      return { workspaceId: wsId, artifact: (rows as SyncRowSet['artifact']).artifact, blobRef: null } as SyncSources[K];
    case 'memory': {
      const m = { ...(rows as SyncRowSet['memory']).memory };
      if (m.scope === 'workspace') m.scope_id = wsId;
      return { workspaceId: wsId, memory: m, fv: {} } as SyncSources[K];
    }
    default:
      return { workspaceId: wsId, ...(rows as object), fv: {} } as SyncSources[K];
  }
}

/** A decoded source back to this workspace's rows: local workspace ids, and local connector and skill ids for kinds and slugs. */
export function rowsFor<K extends SyncAppliedKind>(ws: AccountSyncWorkspace, kind: K, source: SyncSources[K], me: string): SyncRowSet[K] {
  const { store } = ws;
  const k = kind as SyncAppliedKind;
  switch (k) {
    case 'workspace': {
      const s = source as SyncSources['workspace'];
      return { workspace: { ...s.workspace, id: rowsOf(ws).workspaceRowId() } } as SyncRowSet[K];
    }
    case 'agent': {
      const s = source as SyncSources['agent'];
      const connectorIds: string[] = [];
      for (const want of s.connectorKinds) {
        const c = store.connectors.list().find((x) => x.kind === want);
        if (c) connectorIds.push(c.id);
      }
      const skillIds = s.skillSlugs.map((slug) => store.skills.bySlug(slug)?.id).filter((x): x is string => !!x);
      return { bot: s.bot, connectorIds, skillIds } as SyncRowSet[K];
    }
    case 'message': {
      const s = source as SyncSources['message'];
      return { message: s.message, attachments: s.attachments.map((a) => a.attachment) } as SyncRowSet[K];
    }
    case 'run': {
      const s = source as SyncSources['run'];
      return { run: s.run, steps: s.steps, syncedFrom: s.runnerDeviceId === me ? null : s.runnerDeviceId } as SyncRowSet[K];
    }
    case 'artifact':
      return { artifact: (source as SyncSources['artifact']).artifact } as SyncRowSet[K];
    case 'memory': {
      const m = { ...(source as SyncSources['memory']).memory };
      if (m.scope === 'workspace') m.scope_id = rowsOf(ws).workspaceRowId();
      return { memory: m } as SyncRowSet[K];
    }
    case 'channel':
      return { channel: (source as SyncSources['channel']).channel } as SyncRowSet[K];
    case 'thread':
      return { thread: (source as SyncSources['thread']).thread } as SyncRowSet[K];
    case 'routine':
      return { routine: (source as SyncSources['routine']).routine } as SyncRowSet[K];
    case 'trigger':
      return { trigger: (source as SyncSources['trigger']).trigger } as SyncRowSet[K];
  }
}

/** The local id an item's body names (its row id; the workspace id for a workspace). */
export function localIdOf(kind: SyncAppliedKind, body: Record<string, unknown>): string | null {
  const v = kind === 'workspace' ? body.workspaceId : body.id;
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/**
 * Write a received item and fire the events a local change would, each
 * payload marked `fromSync` (bus.ts): the window shows them, automation
 * (triggers, spend, learning, notices) leaves them to the computer the work
 * happened on. Phase 1 spec §5.2 step 4 says "through the store
 * repositories, so the existing events fire": the write goes through the
 * store's sync repository (no SQL here), and the events are fired here, by
 * hand, because the store's repositories fire none themselves.
 */
export function applyRows<K extends SyncAppliedKind>(
  ws: AccountSyncWorkspace,
  kind: K,
  rows: SyncRowSet[K],
  record: SyncItemState,
): 'applied' | 'rollback' {
  const k = kind as SyncAppliedKind;
  const rowId = k === 'workspace' ? rowsOf(ws).workspaceRowId() : record.localId;
  const existed = rowsOf(ws).read(k, rowId) !== undefined;
  const result = rowsOf(ws).apply(kind, rows, record);
  if (result === 'applied') emitApplied(ws, k, record.localId, existed);
  return result;
}

export function removeRows(ws: AccountSyncWorkspace, kind: SyncAppliedKind, record: SyncItemState): 'applied' | 'rollback' {
  const result = rowsOf(ws).remove(kind, record.localId, record);
  if (result !== 'applied') return result;
  if (kind === 'routine') ws.bus.emit('routine.removed', markFromSync({ routineId: record.localId }));
  if (kind === 'trigger') ws.bus.emit('trigger.removed', markFromSync({ triggerId: record.localId }));
  return result;
}

function emitApplied(ws: AccountSyncWorkspace, kind: SyncAppliedKind, localId: string, existed: boolean): void {
  const { store, bus } = ws;
  switch (kind) {
    case 'workspace':
      // The switcher reads names from each store; the manager announces on its own schedule.
      return;
    case 'agent': {
      const bot = store.bots.get(localId);
      if (bot) bus.emit('bot.updated', markFromSync({ bot }));
      return;
    }
    case 'channel': {
      const channel = store.channels.get(localId);
      if (channel) bus.emit('channel.updated', markFromSync({ channel }));
      return;
    }
    case 'thread': {
      const thread = store.threads.get(localId);
      if (thread) bus.emit('thread.updated', markFromSync({ thread }));
      return;
    }
    case 'message': {
      const message = store.messages.get(localId);
      if (!message) return;
      if (existed) bus.emit('message.updated', markFromSync({ message }));
      else bus.emit('message.created', markFromSync({ message, attachments: store.attachments.listByMessage(localId) }));
      return;
    }
    case 'run': {
      const run = store.runs.get(localId);
      if (run) bus.emit('run.updated', markFromSync({ run }));
      return;
    }
    case 'artifact': {
      const artifact = store.artifacts.get(localId);
      if (artifact && !existed) bus.emit('artifact.created', markFromSync({ artifact }));
      return;
    }
    case 'memory': {
      const item = store.memory.get(localId);
      if (item) bus.emit('memory.changed', markFromSync({ scope: item.scope, scopeId: item.scopeId }));
      return;
    }
    case 'routine': {
      const routine = store.routines.get(localId);
      if (routine) bus.emit('routine.updated', markFromSync({ routine }));
      return;
    }
    case 'trigger': {
      const trigger = store.triggers.get(localId);
      if (trigger) bus.emit('trigger.updated', markFromSync({ trigger }));
      return;
    }
  }
}
