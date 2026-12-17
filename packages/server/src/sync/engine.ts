/**
 * Shared workspaces: keeping a workspace's bots in step with a team through
 * lobstack.ai.
 *
 * The wire contract is docs/specs/shared-sync-protocol.md; the product rules
 * are docs/specs/shared-workspaces.md §10. In short:
 *
 *   - Only a workspace someone here chose to share, or chose to Add, talks to
 *     lobstack.ai, and only while this computer is signed in with Lobstack. A
 *     workspace that was never shared makes no network call at all.
 *   - PULL when the app opens, when the person switches to a shared workspace,
 *     and every five minutes (plus up to 30 s of jitter, so two laptops do not
 *     arrive together). A failure backs off 1, 2, 4, 8, then 15 minutes.
 *   - PUSH when something shared is saved here, one item at a time, stating the
 *     version the edit started from. A newer version on lobstack.ai is a
 *     conflict the person settles: keep theirs, keep mine, or keep both.
 *   - Everything that arrives goes through `applyPack`, so the guard in
 *     `core/packs.ts` decides it: tightening applies, loosening (approvals, a
 *     wider tool list, a higher budget, a routine switched on, a new connector)
 *     and deletes become suggestions. Routines arrive switched off. Custom
 *     connectors are "review and add". Nothing here can make a bot on this
 *     computer ask less.
 *   - Credentials, conversations, a bot's notes and repositories never leave:
 *     the pack format has no field for them, and the site refuses one anyway.
 *
 * OFFLINE
 *
 * A save made with no network is not queued as a request; it is remembered as
 * a difference. `state.local` holds each item as this computer had it right
 * after its last sync, and an item whose data differs from that is waiting to
 * be sent. It stays waiting across restarts, and a pull never overwrites it:
 * an incoming version of a waiting item is left for the push, which meets it
 * as a conflict and asks. So a local edit is never lost.
 *
 * ONE THING AT A TIME
 *
 * Every pass over a workspace runs through that workspace's queue, so a pull
 * and a push never interleave their reads and writes of `shared-items.json`.
 */

import { join } from 'node:path';
import {
  PACK_FORMAT,
  canEditShared,
  isSharedAdmin,
  mergeForPush,
  newId,
  nowIso,
  packItemName,
  packItemSchema,
  packNeeds,
  sameSharedData,
  type PackItem,
  type PackItemKind,
  type PackSuggestion,
  type SharedAvailable,
  type SharedConflict,
  type SharedItemInfo,
  type SharedMembers,
  type SharedRole,
  type SharedTeam,
  type SharedVersion,
  type SharedWireItem,
  type SharingView,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from '../bus.js';
import { log } from '../logger.js';
import {
  applyPack,
  fileLinkStore,
  memoryLinkStore,
  packFromWorkspace,
  type PackDeps,
  type PackImport,
  type PackLinkStore,
} from '../packs.js';
import type { MaybePromise } from '../serial.js';
import type { SecretVault } from '../vault.js';
import { SharedClient, SharedHttpError, SharedOffline, type Conflict409, type SharedSite } from './client.js';
import type { SharedSyncState } from './state.js';
import { ReceiptShares, type ReceiptTarget } from './receipts.js';

/* ------------------------------------------------------------------ */
/* What the engine needs from the daemon                               */
/* ------------------------------------------------------------------ */

export interface SyncWorkspace {
  id: string;
  store: Store;
  bus: EventBus;
  /** The workspace's folder; `shared-items.json` lives here. */
  dir: string;
}

export interface SyncHost {
  ids(): string[];
  get(id: string): SyncWorkspace | undefined;
  /** Make a new workspace and return its id (`WorkspaceManager.create`). */
  create(name: string): string;
  /** The workspace list changed (a badge came or went). */
  announce(): void;
}

export interface SharedSyncOptions {
  host: SyncHost;
  /** The Lobstack key and host, or null when this computer is not signed in. Read at each call. */
  site: () => MaybePromise<SharedSite | null>;
  vault?: SecretVault;
  fetch?: typeof fetch;
  /** Words for a connector kind: "GitHub". */
  labelFor?: (kind: string) => string;
  now?: () => number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Between pulls. Five minutes. */
  intervalMs?: number;
  /** After a save, before the push. */
  pushDelayMs?: number;
  /** A link store per workspace. Defaults to `<dir>/shared-items.json`. */
  linksFor?: (ws: SyncWorkspace) => PackLinkStore;
}

export const PULL_INTERVAL_MS = 5 * 60_000;
export const PULL_JITTER_MS = 30_000;
/** 1, 2, 4, 8, then 15 minutes, and back to normal on the first success. */
export const BACKOFF_MS = [60_000, 120_000, 240_000, 480_000, 900_000];

/** The events that mean something shared may have been saved here. */
const SAVE_EVENTS = new Set([
  'bot.updated',
  'skill.updated',
  'skill.removed',
  'routine.updated',
  'trigger.updated',
  'trigger.removed',
  'connector.updated',
]);

/** Kinds that can be kept twice: they have a name to tell the copies apart. */
const TWO_OK: ReadonlySet<PackItemKind> = new Set(['bot', 'skill', 'routine', 'trigger', 'template']);

export class SharingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SharingError';
  }
}

interface Runtime {
  timer: unknown;
  pushTimer: unknown;
  failures: number;
  syncing: boolean;
  problem: string | null;
  queue: Promise<unknown>;
}

/* ------------------------------------------------------------------ */
/* The engine                                                          */
/* ------------------------------------------------------------------ */

export class SharedSync {
  private readonly runtime = new Map<string, Runtime>();
  private readonly cache = new Map<string, SharedSyncState | null>();
  private readonly detach = new Map<string, () => void>();
  /** The key that last got a 401. Nothing is tried with it again. */
  private refusedKey: string | null = null;
  private running = false;
  /** "Copy link" on a receipt: links only people in a shared workspace can open (receipts.ts). */
  readonly receipts: ReceiptShares;

  constructor(private readonly opts: SharedSyncOptions) {
    this.receipts = new ReceiptShares({
      site: () => this.opts.site(),
      ...(opts.vault ? { vault: opts.vault } : {}),
      fetch: (...a) => (this.opts.fetch ?? fetch)(...a),
      now: () => this.now(),
    });
  }

  /** Where a receipt from this workspace may be shared: its shared workspace, or null when it is not shared. */
  receiptTarget(id: string): ReceiptTarget | null {
    const st = this.state(id);
    const ws = this.opts.host.get(id);
    return st && ws ? { sharedId: st.sharedId, name: st.name, dir: ws.dir } : null;
  }

  /* ---------------- lifecycle ---------------- */

  /** Pull every shared workspace now ("on open"), and keep pulling. */
  start(): void {
    this.running = true;
    for (const id of this.opts.host.ids()) {
      if (this.state(id)) this.schedule(id, 0);
    }
  }

  stop(): void {
    this.running = false;
    for (const rt of this.runtime.values()) {
      if (rt.timer) this.clearTimer(rt.timer);
      if (rt.pushTimer) this.clearTimer(rt.pushTimer);
      rt.timer = null;
      rt.pushTimer = null;
    }
    for (const off of this.detach.values()) off();
    this.detach.clear();
  }

  /** Watch a workspace's saves. Returns the unsubscribe; `WorkspaceManager`'s onOpen calls this. */
  attach(ws: SyncWorkspace): () => void {
    const off = ws.bus.onAny((event) => {
      if (SAVE_EVENTS.has(event) && this.state(ws.id)) this.schedulePush(ws.id);
    });
    this.detach.set(ws.id, off);
    if (this.running && this.state(ws.id)) this.schedule(ws.id, 0);
    return () => {
      off();
      this.detach.delete(ws.id);
      const rt = this.runtime.get(ws.id);
      if (rt?.timer) this.clearTimer(rt.timer);
      if (rt?.pushTimer) this.clearTimer(rt.pushTimer);
      this.runtime.delete(ws.id);
      this.cache.delete(ws.id);
    };
  }

  /** Something shared was saved here without an event the engine hears (the knowledge page). */
  saved(id: string): void {
    if (this.state(id)) this.schedulePush(id);
  }

  /** The person switched to this workspace: pull now if it is shared. */
  touch(id: string): void {
    if (this.state(id)) this.schedule(id, 0);
  }

  /** For the switcher's badge. Reads memory, not the network. */
  summary(id: string): { team: string; role: SharedRole } | undefined {
    const st = this.state(id);
    return st ? { team: st.team.name, role: st.role } : undefined;
  }

  /** Wait for everything queued on a workspace (tests, and before answering the window). */
  async idle(id: string): Promise<void> {
    for (;;) {
      const rt = this.rt(id);
      const q = rt.queue;
      await q.catch(() => undefined);
      if (rt.queue === q) return;
    }
  }

  /* ---------------- what the window reads ---------------- */

  async view(id: string): Promise<SharingView> {
    const signedIn = (await this.opts.site()) !== null;
    const st = this.state(id);
    const ws = this.opts.host.get(id);
    if (!st || !ws) return { signedIn, shared: null, suggestions: [], conflicts: [], items: {}, needs: [] };
    const deps = this.deps(ws);
    const links = deps.links.load().links;
    const current = this.exportLocal(deps, false);
    const waitingIds = new Set(this.dirty(st, current).map((i) => i.id));
    const items: Record<string, SharedItemInfo> = {};
    for (const [itemId, wire] of Object.entries(st.server)) {
      const link = links.find((l) => l.itemId === itemId);
      if (!link?.localId || wire.deleted) continue;
      items[`${wire.kind}:${link.localId}`] = {
        itemId,
        kind: wire.kind,
        version: wire.version,
        editedBy: wire.editedBy,
        editedAt: wire.editedAt,
        waiting: waitingIds.has(itemId),
      };
    }
    for (const item of current.values()) {
      if (st.server[item.id]) continue;
      const link = links.find((l) => l.itemId === item.id);
      if (!link?.localId) continue;
      items[`${item.kind}:${link.localId}`] = {
        itemId: item.id,
        kind: item.kind,
        version: 0,
        editedBy: null,
        editedAt: item.editedAt,
        waiting: true,
      };
    }
    const rt = this.rt(id);
    return {
      signedIn,
      shared: {
        id: st.sharedId,
        name: st.name,
        team: st.team,
        role: st.role,
        lastSyncAt: st.lastSyncAt,
        syncing: rt.syncing,
        problem: rt.problem ?? (signedIn ? null : `Log In with Lobstack to keep ${st.name} in step.`),
        waiting: canEditShared(st.role) ? waitingIds.size : 0,
      },
      suggestions: st.suggestions,
      conflicts: st.conflicts.map(({ theirs: _t, mineDeleted: _m, ...c }) => c),
      items,
      needs: this.needs(ws, st),
    };
  }

  /** "3 bots need GitHub: connect yours", "This bot works on a repo: pick yours", "2 routines are off here". */
  private needs(ws: SyncWorkspace, st: SharedSyncState): string[] {
    const live = Object.values(st.server).filter((i) => !i.deleted) as PackItem[];
    const have = new Set(ws.store.connectors.list().map((c) => c.kind));
    const lines = packNeeds(live, have, this.opts.labelFor ?? ((k) => k)).map((n) => n.line);
    const deps = this.deps(ws);
    const links = deps.links.load().links;
    const localOf = (itemId: string) => links.find((l) => l.itemId === itemId)?.localId ?? null;
    for (const item of live) {
      if (item.kind !== 'bot' || !item.data.worksOnRepo) continue;
      const bot = localOf(item.id) ? ws.store.bots.get(localOf(item.id)!) : undefined;
      if (bot && !bot.archived && bot.repoId === null) lines.push(`${bot.name} works on a repository: pick yours`);
    }
    let off = 0;
    for (const item of live) {
      if (item.kind !== 'routine' || !item.data.enabled) continue;
      const r = localOf(item.id) ? ws.store.routines.get(localOf(item.id)!) : undefined;
      if (r && !r.enabled) off += 1;
    }
    if (off > 0) lines.push(off === 1 ? '1 schedule is off on this computer' : `${off} schedules are off on this computer`);
    return lines;
  }

  /* ---------------- the teams and workspaces on lobstack.ai ---------------- */

  async teams(): Promise<SharedTeam[]> {
    const { teams } = await (await this.client()).teams();
    return teams;
  }

  /** Shared workspaces this person could add, leaving out the ones already here. */
  async available(): Promise<SharedAvailable[]> {
    const { workspaces } = await (await this.client()).list();
    const here = new Set(
      this.opts.host
        .ids()
        .map((id) => this.state(id)?.sharedId)
        .filter(Boolean),
    );
    return workspaces
      .filter((w) => !here.has(w.id))
      .map((w) => ({ id: w.id, name: w.name, team: w.org, role: w.role, createdBy: w.createdBy, items: w.items }));
  }

  /* ---------------- share, add, leave, stop ---------------- */

  /** Share this workspace with a team: everything shared goes up at version 1. */
  share(id: string, teamId: string, invite: readonly string[] = []): Promise<SharingView> {
    return this.enqueue(id, async () => {
      if (this.state(id)) throw new SharingError('This workspace is already shared.');
      const ws = this.ws(id);
      const client = await this.client();
      const deps = this.deps(ws);
      const pack = packFromWorkspace(deps);
      const items = pack.items.map((i) => ({ kind: i.kind, id: i.id, data: i.data }));
      const res = await this.call(id, () => client.share({ orgId: teamId, name: pack.name || 'Shared workspace', items }));

      const state = deps.links.load();
      const st: SharedSyncState = {
        sharedId: res.workspace.id,
        name: res.workspace.name,
        team: res.workspace.org,
        role: res.workspace.role,
        cursor: res.cursor,
        server: {},
        local: {},
        suggestions: [],
        conflicts: [],
        lastSyncAt: new Date(this.now()).toISOString(),
      };
      const sent = new Map(pack.items.map((i) => [i.id, i] as const));
      for (const wire of res.items) {
        st.server[wire.id] = wire;
        const mine = sent.get(wire.id);
        if (mine) st.local[wire.id] = mine.data as Record<string, unknown>;
        const link = state.links.find((l) => l.itemId === wire.id);
        if (link) link.version = wire.version;
      }
      state.sync = st;
      deps.links.save(state);
      this.cache.set(id, st);
      this.opts.host.announce();
      log().info('sharing', 'shared a workspace', { items: res.items.length });

      const problems: string[] = [];
      for (const email of invite) {
        try {
          await client.invite(st.sharedId, email, 'member');
        } catch (err) {
          problems.push(`${email}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (problems.length > 0) {
        ws.bus.emit('notice', { level: 'warn', message: `Shared, but some invites did not go: ${problems.join('; ')}` });
      }
      if (this.running) this.schedule(id, this.nextDelay(id));
      return this.announceView(id);
    });
  }

  /**
   * Add a shared workspace here, as a new workspace, and pull everything into
   * it. The new workspace's starter bots are archived first: what the person
   * asked for is the team's bots, and a starter left in would be pushed to
   * everyone as a new shared bot.
   */
  async add(sharedId: string): Promise<string> {
    const client = await this.client();
    const { workspaces } = await client.list();
    const w = workspaces.find((x) => x.id === sharedId);
    if (!w) throw new SharingError('That shared workspace is not available to you any more.');
    const already = this.opts.host.ids().find((id) => this.state(id)?.sharedId === sharedId);
    if (already) return already;

    const id = this.opts.host.create(w.name);
    const ws = this.ws(id);
    clearStarters(ws.store);
    const deps = this.deps(ws);
    const state = deps.links.load();
    const st: SharedSyncState = {
      sharedId: w.id,
      name: w.name,
      team: w.org,
      role: w.role,
      cursor: '0',
      server: {},
      local: {},
      suggestions: [],
      conflicts: [],
      lastSyncAt: null,
    };
    state.sync = st;
    deps.links.save(state);
    this.cache.set(id, st);
    try {
      await this.enqueue(id, () => this.pullPass(id));
    } catch (err) {
      // Added and remembered; the timer pulls again. The window hears why.
      this.rt(id).failures += 1;
      ws.bus.emit('notice', {
        level: 'warn',
        message: `Added ${w.name}, but its agents could not be fetched yet. ${err instanceof Error ? err.message : ''}`.trim(),
      });
    }
    // #general has the starters in it; the team's bots belong there instead.
    const general = ws.store.channels.list().find((c) => c.kind === 'channel' && c.name === 'general');
    if (general) ws.bus.emit('channel.updated', { channel: ws.store.channels.setMembers(general.id, ws.store.bots.list().map((b) => b.id)) });
    this.opts.host.announce();
    if (this.running) this.schedule(id, this.nextDelay(id));
    return id;
  }

  leave(id: string): Promise<SharingView> {
    return this.enqueue(id, async () => {
      const st = this.need(id);
      try {
        await this.call(id, async () => (await this.client()).leave(st.sharedId));
      } catch (err) {
        // Already gone from the team: leaving here is still the right outcome.
        if (!(err instanceof SharedHttpError && err.status === 404)) throw err;
      }
      this.unshare(id);
      return this.announceView(id);
    });
  }

  stopSharing(id: string): Promise<SharingView> {
    return this.enqueue(id, async () => {
      const st = this.need(id);
      if (!isSharedAdmin(st.role)) throw new SharingError('Only an owner or admin can stop sharing.');
      await this.call(id, async () => (await this.client()).stop(st.sharedId));
      this.unshare(id);
      return this.announceView(id);
    });
  }

  async members(id: string): Promise<SharedMembers> {
    const st = this.need(id);
    return this.call(id, async () => (await this.client()).members(st.sharedId));
  }

  async invite(id: string, email: string, role: 'admin' | 'member' | 'viewer'): Promise<{ email: string; emailDelivered: boolean }> {
    const st = this.need(id);
    const res = await this.call(id, async () => (await this.client()).invite(st.sharedId, email, role));
    return { email, emailDelivered: res.emailDelivered };
  }

  /* ---------------- sync ---------------- */

  /** Push what is waiting, then pull. */
  syncNow(id: string): Promise<SharingView> {
    return this.enqueue(id, async () => {
      await this.cycle(id);
      return this.announceView(id);
    });
  }

  private async cycle(id: string): Promise<void> {
    if (!this.state(id)) return;
    await this.pushPass(id);
    if (this.state(id)) await this.pullPass(id);
  }

  /** Everything newer than the cursor, through the guard. */
  private async pullPass(id: string): Promise<void> {
    const st = this.need(id);
    const ws = this.ws(id);
    const client = await this.client();
    const deps = this.deps(ws);
    const rt = this.rt(id);
    rt.syncing = true;
    try {
      // Every page first, then one apply: a routine can arrive a page before its bot.
      const incoming: SharedWireItem[] = [];
      let cursor = st.cursor;
      for (let pages = 0; pages < 50; pages++) {
        let res: Awaited<ReturnType<SharedClient['changes']>>;
        try {
          res = await this.call(id, () => client.changes(st.sharedId, cursor));
        } catch (err) {
          if (err instanceof SharedHttpError && (err.status === 410 || err.status === 404)) {
            await this.ended(id, err.status === 410 ? 'stopped' : 'gone');
            return;
          }
          throw err;
        }
        st.role = res.workspace.role;
        st.name = res.workspace.name;
        incoming.push(...res.items);
        cursor = res.cursor;
        if (!res.more) break;
      }

      const current = this.exportLocal(deps, true);
      const waiting = new Set(this.dirty(st, current).map((i) => i.id));
      const conflicted = new Set(st.conflicts.map((c) => c.itemId));
      const newest = new Map<string, SharedWireItem>();
      for (const item of incoming) {
        const known = st.server[item.id];
        if (known && item.version <= known.version) continue;
        const prev = newest.get(item.id);
        if (!prev || item.version > prev.version) newest.set(item.id, item);
      }

      const apply: PackItem[] = [];
      for (const item of newest.values()) {
        // A waiting edit is not overwritten: the push meets this version as a conflict and asks.
        if (waiting.has(item.id) || conflicted.has(item.id)) continue;
        const parsed = packItemSchema.safeParse(item);
        if (!parsed.success) {
          // Never partly applied. Recorded, so it is not tried again until it changes.
          log().warn('sharing', 'skipped an item this app cannot read', { kind: item.kind });
          st.server[item.id] = item;
          continue;
        }
        apply.push(parsed.data);
      }

      if (apply.length > 0) {
        const result = await this.applyItems(ws, deps, st, apply, []);
        for (const item of apply) st.server[item.id] = newest.get(item.id)!;
        this.replaceSuggestions(st, new Set(apply.map((i) => i.id)), result);
        this.refreshLocal(deps, st, apply.map((i) => i.id));
      }
      st.cursor = cursor;
      st.lastSyncAt = new Date(this.now()).toISOString();
      this.save(id, deps, st);
    } finally {
      rt.syncing = false;
    }
  }

  /** Send every item that changed here since its last sync, and every delete an admin made here. */
  private async pushPass(id: string): Promise<void> {
    const st = this.need(id);
    if (!canEditShared(st.role)) return;
    const ws = this.ws(id);
    const client = await this.client();
    const deps = this.deps(ws);
    const current = this.exportLocal(deps, true);
    const conflicted = new Set(st.conflicts.map((c) => c.itemId));

    for (const item of this.dirty(st, current)) {
      if (conflicted.has(item.id) || !this.state(id)) continue;
      await this.pushOne(id, st, deps, item);
    }

    // Deletes: a row that was here and is gone. Only a row this computer had
    // counts -- an item that never arrived here (a connector not added yet) is
    // not a delete.
    const links = deps.links.load().links;
    for (const [itemId, known] of Object.entries(st.server)) {
      if (known.deleted || current.has(itemId) || conflicted.has(itemId)) continue;
      if (known.kind === 'knowledge' || known.kind === 'template') continue;
      const link = links.find((l) => l.itemId === itemId);
      if (!link?.localId || rowExists(ws.store, known.kind, link.localId)) continue;
      if (!isSharedAdmin(st.role)) {
        this.forgetLocalRow(deps, itemId);
        ws.bus.emit('notice', {
          level: 'info',
          message: `${packItemName(known as PackItem)} was removed from this computer only. Only an owner or admin can delete it for the team.`,
        });
        continue;
      }
      try {
        const res = await this.call(id, () => client.remove(st.sharedId, itemId, known.version));
        st.server[itemId] = res.item;
        delete st.local[itemId];
        this.forgetLocalRow(deps, itemId, res.item.version);
        this.save(id, deps, st);
      } catch (err) {
        if (err instanceof SharedHttpError && err.status === 409) {
          this.conflictFrom(id, st, err.body as unknown as Conflict409, true);
          this.save(id, deps, st);
          continue;
        }
        if (await this.endedBy(id, err)) return;
        throw err;
      }
    }
  }

  private async pushOne(id: string, st: SharedSyncState, deps: PackDeps, item: PackItem): Promise<void> {
    const ws = this.ws(id);
    const known = st.server[item.id];
    const base = st.local[item.id];
    const data =
      known && base
        ? mergeForPush(item.kind, known.data as Record<string, unknown>, base, item.data as Record<string, unknown>)
        : (item.data as Record<string, unknown>);
    try {
      const res = await this.call(id, async () =>
        (await this.client()).put(st.sharedId, item.id, { baseVersion: known?.version ?? null, kind: item.kind, data }),
      );
      st.server[item.id] = res.item;
      st.local[item.id] = item.data as Record<string, unknown>;
      this.setLinkVersion(deps, item.id, res.item.version);
      this.save(id, deps, st);
    } catch (err) {
      if (err instanceof SharedHttpError) {
        if (err.status === 409) {
          this.conflictFrom(id, st, err.body as unknown as Conflict409, false);
          this.save(id, deps, st);
          return;
        }
        if (err.status === 404 && known) {
          // Gone from lobstack.ai without a tombstone: send it as new.
          delete st.server[item.id];
          delete st.local[item.id];
          this.save(id, deps, st);
          return this.pushOne(id, st, deps, item);
        }
        if (err.status === 403) {
          st.role = 'viewer';
          this.save(id, deps, st);
          this.rt(id).problem = 'You can see this shared workspace but not change it. Your changes stay on this computer.';
          return;
        }
        if (err.status === 400 || err.status === 413 || err.status === 422) {
          // Refused as it is: stop offering it, and say so once.
          st.local[item.id] = item.data as Record<string, unknown>;
          if (!known) st.server[item.id] = { ...item, version: 0, deleted: false } as SharedWireItem;
          this.save(id, deps, st);
          ws.bus.emit('notice', { level: 'warn', message: `${packItemName(item)} could not be shared: ${err.message}` });
          return;
        }
      }
      if (await this.endedBy(id, err)) return;
      throw err;
    }
  }

  /* ---------------- answers: suggestions and conflicts ---------------- */

  /** "Apply here" or "Keep asking". */
  answer(id: string, suggestionId: string, accept: boolean): Promise<SharingView> {
    return this.enqueue(id, async () => {
      const st = this.need(id);
      const s = st.suggestions.find((x) => x.id === suggestionId);
      if (!s) return this.announceView(id);
      st.suggestions = st.suggestions.filter((x) => x.id !== suggestionId);
      const ws = this.ws(id);
      const deps = this.deps(ws);
      const item = st.server[s.itemId];
      if (accept && item && item.version === s.version) {
        const parsed = packItemSchema.safeParse(item);
        if (parsed.success) {
          await this.applyItems(ws, deps, st, [parsed.data], [suggestionId]);
          this.refreshLocal(deps, st, [s.itemId]);
        }
      }
      this.save(id, deps, st);
      return this.announceView(id);
    });
  }

  /** Keep theirs, keep mine, or keep both. */
  resolve(id: string, itemId: string, choice: 'theirs' | 'mine' | 'both'): Promise<SharingView> {
    return this.enqueue(id, async () => {
      const st = this.need(id);
      const c = st.conflicts.find((x) => x.itemId === itemId);
      if (!c) return this.announceView(id);
      const ws = this.ws(id);
      const deps = this.deps(ws);
      const theirs = c.theirs;
      const parsed = packItemSchema.safeParse(theirs);
      // "Keep mine" with nothing of mine left to send is "keep theirs".
      if (choice === 'mine' && !c.mineDeleted && !this.dirty(st, this.exportLocal(deps, true)).some((i) => i.id === itemId)) {
        choice = 'theirs';
      }

      if (choice === 'theirs') {
        st.conflicts = st.conflicts.filter((x) => x.itemId !== itemId);
        if (parsed.success) {
          // A delete kept is a delete here; anything else goes through the guard.
          const accept = theirs.deleted ? [`${theirs.id}@${theirs.version}:delete`] : [];
          const result = await this.applyItems(ws, deps, st, [parsed.data], accept);
          this.replaceSuggestions(st, new Set([itemId]), result);
        }
        st.server[itemId] = theirs;
        this.refreshLocal(deps, st, [itemId]);
        this.save(id, deps, st);
        return this.announceView(id);
      }

      if (choice === 'mine') {
        st.conflicts = st.conflicts.filter((x) => x.itemId !== itemId);
        if (c.mineDeleted) {
          // Deleted here, changed there: delete it on top of their version.
          const res = await this.call(id, async () => (await this.client()).remove(st.sharedId, itemId, theirs.version));
          st.server[itemId] = res.item;
          this.forgetLocalRow(deps, itemId, res.item.version);
          this.save(id, deps, st);
          return this.announceView(id);
        }
        if (theirs.deleted) {
          // Deleted there, changed here: bring it back, then put this version on top.
          const restored = await this.call(id, async () =>
            (await this.client()).restore(st.sharedId, itemId, theirs.version - 1, theirs.version),
          );
          st.server[itemId] = restored.item;
        } else {
          st.server[itemId] = theirs;
        }
        this.save(id, deps, st);
        await this.pushPass(id);
        return this.announceView(id);
      }

      // Both: this computer's copy becomes a new item under a new id; theirs arrives as it is.
      if (!TWO_OK.has(c.kind) || c.mineDeleted) throw new SharingError('This one cannot be kept twice.');
      st.conflicts = st.conflicts.filter((x) => x.itemId !== itemId);
      this.splitOff(ws, deps, st, itemId);
      if (parsed.success && !theirs.deleted) {
        const result = await this.applyItems(ws, deps, st, [parsed.data], []);
        this.replaceSuggestions(st, new Set([itemId]), result);
      }
      st.server[itemId] = theirs;
      this.refreshLocal(deps, st, [itemId]);
      this.save(id, deps, st);
      await this.pushPass(id);
      return this.announceView(id);
    });
  }

  /** Relink this computer's row to a new item id, renamed "(mine)", so theirs can arrive beside it. */
  private splitOff(ws: SyncWorkspace, deps: PackDeps, st: SharedSyncState, itemId: string): void {
    const state = deps.links.load();
    const link = state.links.find((l) => l.itemId === itemId);
    delete st.local[itemId];
    if (!link?.localId) return;
    const fresh = newId('shr');
    const { store } = ws;
    switch (link.kind) {
      case 'bot': {
        const bot = store.bots.get(link.localId);
        if (bot) store.bots.update(bot.id, { name: uniqueName(`${bot.name} (mine)`, (n) => Boolean(store.bots.findByName(n))) });
        break;
      }
      case 'routine': {
        const r = store.routines.get(link.localId);
        if (r) store.routines.update(r.id, { name: `${r.name} (mine)` });
        break;
      }
      case 'trigger': {
        const t = store.triggers.get(link.localId);
        if (t) store.triggers.update(t.id, { name: `${t.name} (mine)` });
        break;
      }
      case 'skill': {
        const sk = store.skills.get(link.localId);
        if (sk) {
          const slug = uniqueName(`${sk.slug}-mine`, (n) => Boolean(store.skills.bySlug(n)), '-');
          store.skills.rename(sk.id, slug, `${sk.title || sk.slug} (mine)`);
        }
        break;
      }
      case 'template': {
        const t = state.templates.find((x) => x.id === itemId);
        if (t) state.templates.push({ ...t, id: fresh, data: { ...t.data, name: `${t.data.name} (mine)` } });
        break;
      }
      default:
        break;
    }
    link.itemId = fresh;
    link.version = 1;
    state.sync = st;
    deps.links.save(state);
  }

  /* ---------------- history ---------------- */

  async history(id: string, itemId: string): Promise<SharedVersion[]> {
    const st = this.need(id);
    const { versions } = await this.call(id, async () => (await this.client()).history(st.sharedId, itemId));
    const kind = st.server[itemId]?.kind ?? 'bot';
    return versions.map((v) => ({
      version: v.version,
      deleted: v.deleted,
      editedBy: v.editedBy,
      editedAt: v.editedAt,
      name: nameOf(kind, v.data),
    }));
  }

  restore(id: string, itemId: string, version: number): Promise<SharingView> {
    return this.enqueue(id, async () => {
      const st = this.need(id);
      const known = st.server[itemId];
      if (!known) throw new SharingError('That item is not shared.');
      const ws = this.ws(id);
      const deps = this.deps(ws);
      try {
        const res = await this.call(id, async () => (await this.client()).restore(st.sharedId, itemId, version, known.version));
        const parsed = packItemSchema.safeParse(res.item);
        if (parsed.success) {
          const result = await this.applyItems(ws, deps, st, [parsed.data], []);
          this.replaceSuggestions(st, new Set([itemId]), result);
        }
        st.server[itemId] = res.item;
        st.conflicts = st.conflicts.filter((x) => x.itemId !== itemId);
        this.refreshLocal(deps, st, [itemId]);
        this.save(id, deps, st);
      } catch (err) {
        if (err instanceof SharedHttpError && err.status === 409) {
          this.conflictFrom(id, st, err.body as unknown as Conflict409, false);
          this.save(id, deps, st);
        } else throw err;
      }
      return this.announceView(id);
    });
  }

  /* ---------------- helpers: state ---------------- */

  private state(id: string): SharedSyncState | null {
    if (this.cache.has(id)) return this.cache.get(id) ?? null;
    const ws = this.opts.host.get(id);
    // Not open yet (the daemon is still opening workspaces): say nothing, and remember nothing.
    if (!ws) return null;
    const st = this.deps(ws).links.load().sync ?? null;
    this.cache.set(id, st);
    return st;
  }

  private need(id: string): SharedSyncState {
    const st = this.state(id);
    if (!st) throw new SharingError('This workspace is not shared.');
    return st;
  }

  private ws(id: string): SyncWorkspace {
    const ws = this.opts.host.get(id);
    if (!ws) throw new SharingError('That workspace is not open.');
    return ws;
  }

  private deps(ws: SyncWorkspace): PackDeps {
    return {
      store: ws.store,
      links: this.opts.linksFor ? this.opts.linksFor(ws) : fileLinkStore(join(ws.dir, 'shared-items.json')),
      ...(this.opts.vault ? { vault: this.opts.vault } : {}),
      person: null,
      now: () => new Date(this.now()).toISOString(),
    };
  }

  /** Write the sync state into the links file, beside the links as they are now. */
  private save(id: string, deps: PackDeps, st: SharedSyncState): void {
    const state = deps.links.load();
    state.sync = st;
    deps.links.save(state);
    this.cache.set(id, st);
  }

  /** Stop sharing here: the local copy stays, the badge goes, nothing more is pulled. */
  private unshare(id: string): void {
    const ws = this.ws(id);
    const deps = this.deps(ws);
    const state = deps.links.load();
    delete state.sync;
    deps.links.save(state);
    this.cache.set(id, null);
    const rt = this.rt(id);
    if (rt.timer) this.clearTimer(rt.timer);
    if (rt.pushTimer) this.clearTimer(rt.pushTimer);
    rt.timer = null;
    rt.pushTimer = null;
    rt.problem = null;
    this.opts.host.announce();
  }

  private async ended(id: string, why: 'stopped' | 'gone'): Promise<void> {
    const st = this.state(id);
    const ws = this.opts.host.get(id);
    if (!st || !ws) return;
    this.unshare(id);
    ws.bus.emit('notice', {
      level: 'info',
      message:
        why === 'stopped'
          ? `Sharing ${st.name} was stopped. Your copy stays on this computer.`
          : `${st.name} is no longer shared with you. Your copy stays on this computer.`,
    });
    ws.bus.emit('share.updated', await this.view(id));
  }

  /** 410/404 from any route: the workspace is no longer shared with this person. */
  private async endedBy(id: string, err: unknown): Promise<boolean> {
    if (err instanceof SharedHttpError && (err.status === 410 || err.status === 404)) {
      await this.ended(id, err.status === 410 ? 'stopped' : 'gone');
      return true;
    }
    return false;
  }

  /* ---------------- helpers: items ---------------- */

  /**
   * This workspace's items as they are now, keyed by item id.
   *
   * Exported through a scratch copy of the links, so an export does not bump
   * versions or touch hashes -- here a link's version is lobstack.ai's. Ids
   * minted for rows that never left are kept (when `keepNew`), so the next
   * push and this one agree on what a new bot is called.
   */
  private exportLocal(deps: PackDeps, keepNew: boolean): Map<string, PackItem> {
    const real = deps.links.load();
    const scratch = memoryLinkStore(real);
    const pack = packFromWorkspace({ ...deps, links: scratch });
    if (keepNew) {
      const known = new Set(real.links.map((l) => l.itemId));
      const minted = scratch.load().links.filter((l) => !known.has(l.itemId));
      if (minted.length > 0) {
        real.links.push(...minted);
        deps.links.save(real);
      }
    }
    return new Map(pack.items.map((i) => [i.id, i] as const));
  }

  /** Items changed here since their last sync, and items that never left. */
  private dirty(st: SharedSyncState, current: Map<string, PackItem>): PackItem[] {
    const out: PackItem[] = [];
    for (const item of current.values()) {
      const known = st.server[item.id];
      const base = st.local[item.id];
      if (!known) {
        out.push(item);
        continue;
      }
      if (known.deleted && !base) continue;
      // Here without a base only after an apply that did not record one: adopt, never guess an edit.
      if (!base) {
        st.local[item.id] = item.data as Record<string, unknown>;
        continue;
      }
      if (!sameSharedData(base, item.data)) out.push(item);
    }
    return out;
  }

  private async applyItems(
    ws: SyncWorkspace,
    deps: PackDeps,
    st: SharedSyncState,
    items: PackItem[],
    accept: string[],
  ): Promise<PackImport> {
    const result = await applyPack(
      deps,
      { lobstackPack: PACK_FORMAT, name: st.name, exportedAt: nowIso(), exportedBy: null, items },
      { accept, ...(this.opts.labelFor ? { labelFor: this.opts.labelFor } : {}) },
    );
    const { changed } = result;
    for (const connector of changed.connectors) ws.bus.emit('connector.updated', { connector });
    for (const skill of changed.skills) ws.bus.emit('skill.updated', { skill });
    for (const bot of changed.bots) ws.bus.emit('bot.updated', { bot });
    for (const routine of changed.routines) ws.bus.emit('routine.updated', { routine });
    for (const trigger of changed.triggers) ws.bus.emit('trigger.updated', { trigger });
    if (changed.bots.length > 0) ws.bus.emit('presence.updated', { presence: ws.store.presence() });
    return result;
  }

  private replaceSuggestions(st: SharedSyncState, ids: ReadonlySet<string>, result: PackImport): void {
    const accepted = new Set(result.accepted);
    const fresh: PackSuggestion[] = result.suggestions.filter((s) => !accepted.has(s.id));
    st.suggestions = [...st.suggestions.filter((s) => !ids.has(s.itemId)), ...fresh];
  }

  /** Record what these items look like here now, as the base for the next edit. */
  private refreshLocal(deps: PackDeps, st: SharedSyncState, ids: readonly string[]): void {
    const now = this.exportLocal(deps, true);
    for (const itemId of ids) {
      const item = now.get(itemId);
      if (item) st.local[itemId] = item.data as Record<string, unknown>;
      else delete st.local[itemId];
    }
  }

  private setLinkVersion(deps: PackDeps, itemId: string, version: number): void {
    const state = deps.links.load();
    const link = state.links.find((l) => l.itemId === itemId);
    if (link && link.version !== version) {
      link.version = version;
      deps.links.save(state);
    }
  }

  /** The row for this item is gone here; later versions do not bring it back on their own. */
  private forgetLocalRow(deps: PackDeps, itemId: string, version?: number): void {
    const state = deps.links.load();
    const link = state.links.find((l) => l.itemId === itemId);
    if (!link) return;
    link.localId = null;
    if (version !== undefined) link.version = version;
    deps.links.save(state);
  }

  private conflictFrom(id: string, st: SharedSyncState, body: Conflict409, mineDeleted: boolean): void {
    const theirs = body.theirs;
    if (!theirs || typeof theirs.id !== 'string') return;
    const kind = theirs.kind;
    const c: SharedSyncState['conflicts'][number] = {
      itemId: theirs.id,
      kind,
      name: nameOf(kind, theirs.data as Record<string, unknown>),
      message: typeof body.error === 'string' ? body.error : `${theirs.editedBy ?? 'A teammate'} changed this.`,
      editedBy: theirs.editedBy,
      editedAt: theirs.editedAt,
      deleted: Boolean(theirs.deleted),
      canKeepBoth: TWO_OK.has(kind) && !mineDeleted,
      theirs,
      ...(mineDeleted ? { mineDeleted: true } : {}),
    };
    st.conflicts = [...st.conflicts.filter((x) => x.itemId !== theirs.id), c];
    this.opts.host.get(id)?.bus.emit('notice', { level: 'warn', message: c.message });
  }

  /* ---------------- helpers: network, timers, queue ---------------- */

  private async client(): Promise<SharedClient> {
    const site = await this.opts.site();
    if (!site) throw new SharingError('Sharing needs Log In with Lobstack. Log In, then try again.');
    if (this.refusedKey === site.apiKey) {
      throw new SharingError('Log In with Lobstack again to keep shared workspaces in step.');
    }
    return new SharedClient(site, this.opts.fetch ?? fetch);
  }

  /** One call, with the answers that concern every route turned into state. */
  private async call<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const rt = this.rt(id);
    try {
      const out = await fn();
      rt.problem = null;
      return out;
    } catch (err) {
      if (err instanceof SharedHttpError) {
        if (err.status === 401) {
          this.refusedKey = (await this.opts.site())?.apiKey ?? null;
          const name = this.state(id)?.name ?? 'shared workspaces';
          rt.problem = `Log In with Lobstack again to keep ${name} in step.`;
          throw new SharingError(rt.problem);
        }
        if (err.status === 503) {
          rt.problem = 'Shared agents are not switched on on lobstack.ai yet. Everything here keeps working.';
          throw new SharingError(rt.problem);
        }
        if (err.status === 429) {
          rt.problem = 'lobstack.ai asked the app to slow down. It will try again in a few minutes.';
          throw err;
        }
      }
      if (err instanceof SharedOffline) {
        rt.problem = 'Offline. Changes made here are kept and sent when lobstack.ai can be reached.';
      }
      throw err;
    }
  }

  private rt(id: string): Runtime {
    let rt = this.runtime.get(id);
    if (!rt) {
      rt = { timer: null, pushTimer: null, failures: 0, syncing: false, problem: null, queue: Promise.resolve() };
      this.runtime.set(id, rt);
    }
    return rt;
  }

  private enqueue<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const rt = this.rt(id);
    const next = rt.queue.catch(() => undefined).then(fn);
    rt.queue = next;
    return next;
  }

  private schedule(id: string, delayMs: number): void {
    const rt = this.rt(id);
    if (rt.timer) this.clearTimer(rt.timer);
    rt.timer = this.setTimer(() => {
      rt.timer = null;
      void this.enqueue(id, async () => {
        if (!this.state(id) || !(await this.opts.site())) return;
        try {
          await this.cycle(id);
          rt.failures = 0;
        } catch (err) {
          rt.failures += 1;
          if (!(err instanceof SharingError)) {
            log().warn('sharing', 'sync did not finish; will try again', {
              err: err instanceof Error ? err.message : String(err),
            });
          }
        }
        this.opts.host.get(id)?.bus.emit('share.updated', await this.view(id));
        if (this.running && this.state(id)) this.schedule(id, this.nextDelay(id));
      });
    }, delayMs);
  }

  private schedulePush(id: string): void {
    const rt = this.rt(id);
    if (rt.pushTimer) return;
    rt.pushTimer = this.setTimer(() => {
      rt.pushTimer = null;
      void this.enqueue(id, async () => {
        if (!this.state(id) || !(await this.opts.site())) return;
        try {
          await this.pushPass(id);
        } catch {
          // Kept as a difference; the next pull cycle sends it.
        }
        this.opts.host.get(id)?.bus.emit('share.updated', await this.view(id));
      });
    }, this.opts.pushDelayMs ?? 1500);
  }

  private nextDelay(id: string): number {
    const f = this.rt(id).failures;
    if (f > 0) return BACKOFF_MS[Math.min(f, BACKOFF_MS.length) - 1]!;
    const jitter = Math.floor((this.opts.random ?? Math.random)() * PULL_JITTER_MS);
    return (this.opts.intervalMs ?? PULL_INTERVAL_MS) + jitter;
  }

  /** For tests: the delay the next timer would use. */
  delayFor(id: string): number {
    return this.nextDelay(id);
  }

  /** For tests and the window: how many passes have failed in a row. */
  failures(id: string): number {
    return this.rt(id).failures;
  }

  private async announceView(id: string): Promise<SharingView> {
    const v = await this.view(id);
    this.opts.host.get(id)?.bus.emit('share.updated', v);
    return v;
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  private setTimer(fn: () => void, ms: number): unknown {
    if (this.opts.setTimer) return this.opts.setTimer(fn, ms);
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  }

  private clearTimer(handle: unknown): void {
    if (this.opts.clearTimer) this.opts.clearTimer(handle);
    else clearTimeout(handle as ReturnType<typeof setTimeout>);
  }
}

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

function nameOf(kind: PackItemKind, data: Record<string, unknown>): string {
  if (kind === 'knowledge') return 'Knowledge page';
  for (const key of ['name', 'title', 'label', 'slug']) {
    const v = data[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return 'An item';
}

function uniqueName(wanted: string, taken: (name: string) => boolean, sep = ' '): string {
  if (!taken(wanted)) return wanted;
  for (let n = 2; ; n++) if (!taken(`${wanted}${sep}${n}`)) return `${wanted}${sep}${n}`;
}

/** Whether the local row an item was linked to is still here (and not archived). */
function rowExists(store: Store, kind: PackItemKind, localId: string): boolean {
  switch (kind) {
    case 'bot': {
      const b = store.bots.get(localId);
      return Boolean(b && !b.archived);
    }
    case 'skill':
      return Boolean(store.skills.get(localId));
    case 'routine':
      return Boolean(store.routines.get(localId));
    case 'trigger':
      return Boolean(store.triggers.get(localId));
    case 'connector':
      return Boolean(store.connectors.get(localId));
    default:
      return true;
  }
}

/**
 * A new workspace made for a shared one starts without the starter bots,
 * skills and knowledge page, which are this app's and not the team's. The
 * bots are archived rather than deleted so the workspace is never seeded again,
 * and renamed so their names are free for the team's.
 */
export function clearStarters(store: Store): void {
  store.tx(() => {
    for (const bot of store.bots.list()) {
      // Renamed as well: an archived bot still holds its name, and the team's
      // Ops must arrive as "Ops", not "Ops 2".
      store.bots.update(bot.id, { name: `${bot.name} (starter, archived ${bot.id.slice(-6)})` });
      store.bots.archive(bot.id);
    }
    for (const skill of store.skills.list()) store.skills.remove(skill.id);
    store.workspace.update({ knowledgeMd: '' });
  });
}

export type { SharedConflict };
