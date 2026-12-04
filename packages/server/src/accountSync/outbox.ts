/**
 * The outbox (phase 1 spec §5.1): bus events to `(kind, localId)` marks in
 * the workspace's `sync_outbox`. A mark is only "this item may have
 * changed"; the pusher reads the row as it is when it drains, and skips it
 * when its content matches what was last synced.
 *
 * Streaming: `message.delta` is never synced as such. A message or run that
 * is streaming is marked at most once every 2 s, and once more when it is
 * done (the final write), so a long answer is a handful of writes, not one
 * per token.
 *
 * Echo: while the engine applies an item it received, events for that item
 * are ignored (`quiet`), so nothing it was sent is sent back.
 */
import type { EventName } from '@harness/core';
import type { SyncAppliedKind } from '@harness/store';
import { isFromSync } from '../bus.js';
import { syncWorkspaceId, workspaceOptedOut, type AccountSyncWorkspace } from './sources.js';

/** A streaming item is marked at most this often. */
export const STREAM_MARK_MS = 2_000;

const TERMINAL_RUN = new Set(['done', 'failed', 'cancelled', 'blocked']);

interface Mapped {
  kind: SyncAppliedKind;
  localId: string;
  /** Mid-stream: throttle. Otherwise mark now (and cancel any pending trailing mark). */
  streaming: boolean;
}

type Data = Record<string, unknown>;
const idOf = (x: unknown): string | null => (x && typeof x === 'object' && typeof (x as Data).id === 'string' ? ((x as Data).id as string) : null);

/** One event to the items it may have changed. `memory.changed` names a scope, not an item: the caller rescans it. */
export function mapEvent(event: EventName, data: unknown, wsSyncId: string): Mapped[] {
  const d = (data ?? {}) as Data;
  const one = (kind: SyncAppliedKind, id: unknown, streaming = false): Mapped[] =>
    typeof id === 'string' && id.length > 0 ? [{ kind, localId: id, streaming }] : [];
  switch (event) {
    case 'bot.updated':
      return one('agent', idOf(d.bot));
    case 'channel.updated':
      return one('channel', idOf(d.channel));
    case 'thread.updated':
      return one('thread', idOf(d.thread));
    case 'message.created':
    case 'message.updated':
      return one('message', idOf(d.message));
    case 'message.delta':
      return one('message', d.messageId, true);
    case 'run.updated': {
      const run = d.run as Data | undefined;
      return one('run', idOf(run), !TERMINAL_RUN.has(String(run?.status ?? '')));
    }
    case 'step.created':
    case 'step.updated':
      return one('run', (d.step as Data | undefined)?.runId, true);
    case 'artifact.created':
      return one('artifact', idOf(d.artifact));
    case 'routine.updated':
      return one('routine', idOf(d.routine));
    case 'routine.removed':
      return one('routine', d.routineId);
    case 'trigger.updated':
      return one('trigger', idOf(d.trigger));
    case 'trigger.removed':
      return one('trigger', d.triggerId);
    case 'workspace.updated':
      return one('workspace', wsSyncId);
    default:
      return [];
  }
}

export interface OutboxOptions {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  /** True while the engine is applying this item: its events are not echoed. */
  quiet: (wsId: string, kind: SyncAppliedKind, localId: string) => boolean;
  /** Something was marked: the pusher may run. */
  onMark: (wsId: string) => void;
}

/** Watches one workspace's bus and marks its outbox. */
export class Outbox {
  private readonly lastMark = new Map<string, number>();
  private readonly trailing = new Map<string, unknown>();
  private off: (() => void) | null = null;

  constructor(
    private readonly ws: AccountSyncWorkspace,
    private readonly opts: OutboxOptions,
  ) {}

  attach(): void {
    if (this.off) return;
    this.off = this.ws.bus.onAny((event, data) => this.onEvent(event, data));
  }

  detach(): void {
    this.off?.();
    this.off = null;
    for (const t of this.trailing.values()) this.opts.clearTimer(t);
    this.trailing.clear();
  }

  /** Mark now, no throttle (backfill, a rescan). */
  mark(kind: SyncAppliedKind, localId: string, at?: string): void {
    if (workspaceOptedOut(this.ws)) return;
    // Always stamp with the engine's clock, so event marks and backfill stamps
    // share one timeline (the queue drains oldest dirty_at first).
    this.ws.store.syncOutbox.markDirty(kind, localId, at ?? new Date(this.opts.now()).toISOString());
    this.opts.onMark(this.ws.id);
  }

  private onEvent(event: EventName, data: unknown): void {
    // What sync itself applied is never sent back (the `quiet` check is the second guard).
    if (isFromSync(data) || workspaceOptedOut(this.ws)) return;
    if (event === 'memory.changed') {
      this.rescanMemory();
      return;
    }
    for (const m of mapEvent(event, data, syncWorkspaceId(this.ws))) {
      if (this.opts.quiet(this.ws.id, m.kind, m.localId)) continue;
      if (m.streaming) this.throttled(m.kind, m.localId);
      else this.now(m.kind, m.localId);
    }
  }

  private key(kind: string, id: string): string {
    return `${kind}:${id}`;
  }

  private now(kind: SyncAppliedKind, localId: string): void {
    const key = this.key(kind, localId);
    const t = this.trailing.get(key);
    if (t !== undefined) {
      this.opts.clearTimer(t);
      this.trailing.delete(key);
    }
    this.lastMark.set(key, this.opts.now());
    this.mark(kind, localId);
  }

  private throttled(kind: SyncAppliedKind, localId: string): void {
    const key = this.key(kind, localId);
    const since = this.opts.now() - (this.lastMark.get(key) ?? -Infinity);
    if (since >= STREAM_MARK_MS) {
      this.now(kind, localId);
      return;
    }
    if (this.trailing.has(key)) return;
    const handle = this.opts.setTimer(() => {
      this.trailing.delete(key);
      this.lastMark.set(key, this.opts.now());
      this.mark(kind, localId);
    }, STREAM_MARK_MS - since);
    this.trailing.set(key, handle);
  }

  /**
   * `memory.changed` says which scope, not which item: mark every agent or
   * workspace memory whose content differs from what was last synced, and
   * any that has never been synced. The pusher's hash check is the final say.
   */
  rescanMemory(): void {
    const { store } = this.ws;
    const items = store.memory.list({ includeForgotten: true }).filter((m) => m.scope === 'bot' || m.scope === 'workspace');
    for (const m of items) {
      if (this.opts.quiet(this.ws.id, 'memory', m.id)) continue;
      const state = store.syncItems.get('memory', m.id);
      if (!state || m.updatedAt > (store.syncMeta.get(`memory.at:${m.id}`) ?? '')) this.mark('memory', m.id);
    }
  }
}
