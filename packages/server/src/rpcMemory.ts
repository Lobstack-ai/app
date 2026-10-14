/**
 * The protocol for memory as items: list, change, forget, explain, export.
 *
 * Two stores answer it. The workspace's own (`store.memory`: its knowledge,
 * each bot's notes, per-thread notes) and the person's (`userMemory`, the
 * `me/memory.db` file every workspace on this computer shares). An id is
 * looked up in both; scope decides where a new item goes.
 *
 * Every change made here is the person's: the audit trail says so, which is
 * what separates "you told it" from "it decided to remember" on the page that
 * shows the trail.
 */

import {
  clientTagFor,
  ErrorCodes,
  MEMORY_KINDS,
  MEMORY_SCOPES,
  ProtocolError,
  renderMemory,
  type MemoryItem,
  type MemoryKind,
  type MemoryScope,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import { OWNER, type MemoryRepo } from '@harness/store';
import type { RpcDeps } from './rpc.js';
import { USER_SCOPE_ID } from './memory.js';

type Handler<M extends MethodName> = (
  params: MethodParams[M],
  deps: RpcDeps,
) => Promise<MethodResults[M]> | MethodResults[M];

type Methods =
  | 'memory.list'
  | 'memory.create'
  | 'memory.update'
  | 'memory.forget'
  | 'memory.restore'
  | 'memory.events'
  | 'memory.export'
  | 'memory.import';

/** One line, and a line somebody can read in a list. */
export const MAX_MEMORY_TEXT = 1_000;

function cleanText(text: unknown): string {
  const t = String(text ?? '').replace(/\s*\n+\s*/g, ' ').trim();
  if (!t) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A memory needs some words in it.');
  if (t.length > MAX_MEMORY_TEXT) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Keep a memory under ${MAX_MEMORY_TEXT} characters; split a longer one into several.`);
  }
  return t;
}

function checkKind(kind: unknown): MemoryKind | undefined {
  if (kind === undefined) return undefined;
  if (!MEMORY_KINDS.includes(kind as MemoryKind)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Unknown kind of memory: ${String(kind)}.`);
  return kind as MemoryKind;
}

function repoFor(deps: RpcDeps, scope: MemoryScope): MemoryRepo {
  if (scope !== 'user') return deps.store.memory;
  if (!deps.userMemory) {
    throw new ProtocolError(ErrorCodes.CONFLICT, 'Your personal memory file could not be opened, so nothing can be saved to it right now.');
  }
  return deps.userMemory;
}

function find(deps: RpcDeps, id: string): { repo: MemoryRepo; item: MemoryItem } {
  const mine = deps.store.memory.get(id);
  if (mine) return { repo: deps.store.memory, item: mine };
  const theirs = deps.userMemory?.get(id);
  if (theirs && deps.userMemory) return { repo: deps.userMemory, item: theirs };
  throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That memory no longer exists.');
}

function scopeIdFor(deps: RpcDeps, scope: MemoryScope, given: string | undefined): string {
  if (scope === 'user') return USER_SCOPE_ID;
  if (scope === 'workspace') return deps.store.workspace.get().id;
  const ask: Record<string, string> = {
    bot: 'Say which agent this memory is for.',
    thread: 'Say which conversation this memory is for.',
    client: 'Say which client this memory is for.',
    repo: 'Say which repository this memory is for.',
  };
  if (!given) throw new ProtocolError(ErrorCodes.BAD_REQUEST, ask[scope] ?? 'Say where this memory is for.');
  if (scope === 'bot' && !deps.store.bots.get(given)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent no longer exists.');
  if (scope === 'thread' && !deps.store.threads.get(given)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That conversation no longer exists.');
  if (scope === 'repo' && !deps.store.repos.get(given)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That repository has been removed.');
  // A client item's id is the client's tag, so a name typed here becomes the tag the Gateway uses.
  if (scope === 'client') {
    const tag = clientTagFor(given);
    if (!tag) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That client name has no letters or digits to tag it with.');
    return tag;
  }
  return given;
}

/** Tell every window, and the sync engine when the shared knowledge moved. */
function changed(deps: RpcDeps, item: MemoryItem): void {
  deps.bus.emit('memory.changed', { scope: item.scope, scopeId: item.scopeId });
  if (item.scope === 'bot') {
    const bot = deps.store.bots.get(item.scopeId);
    if (bot) deps.bus.emit('bot.updated', { bot });
  }
  if (item.scope === 'workspace' && deps.workspaces) deps.sync?.saved(deps.workspaces.activeId);
}

interface ExportedItem {
  scope: MemoryScope;
  /** A bot's name for bot scope, so an import elsewhere can find the same bot. */
  bot?: string;
  kind: MemoryKind;
  text: string;
  pinned: boolean;
  source: string;
  createdAt: string;
}

interface ExportFile {
  format: 'lobstack-memory';
  version: 1;
  exportedAt: string;
  items: ExportedItem[];
}

function liveItems(deps: RpcDeps): MemoryItem[] {
  return [...(deps.userMemory?.list() ?? []), ...deps.store.memory.list()];
}

export const memoryHandlers: { [M in Methods]: Handler<M> } = {
  'memory.list': (p, deps) => {
    if (p.scope !== undefined && !MEMORY_SCOPES.includes(p.scope)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Unknown scope: ${String(p.scope)}.`);
    }
    const filter = {
      ...(p.scopeId ? { scopeId: p.scopeId } : {}),
      ...(p.includeForgotten ? { includeForgotten: true } : {}),
    };
    const items: MemoryItem[] = [];
    if ((!p.scope || p.scope === 'user') && deps.userMemory) items.push(...deps.userMemory.list({ scope: 'user', ...filter }));
    if (p.scope !== 'user') items.push(...deps.store.memory.list({ ...(p.scope ? { scope: p.scope } : {}), ...filter }));
    return { items, userAvailable: Boolean(deps.userMemory) };
  },

  'memory.create': (p, deps) => {
    if (!MEMORY_SCOPES.includes(p.scope)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Unknown scope: ${String(p.scope)}.`);
    const repo = repoFor(deps, p.scope);
    const kind = checkKind(p.kind);
    const item = repo.create(
      {
        scope: p.scope,
        scopeId: scopeIdFor(deps, p.scope, p.scopeId),
        text: cleanText(p.text),
        source: 'edit',
        ...(kind ? { kind } : {}),
        ...(p.pinned ? { pinned: true } : {}),
      },
      OWNER,
    );
    changed(deps, item);
    return item;
  },

  'memory.update': (p, deps) => {
    const { repo, item } = find(deps, p.id);
    let next = item;
    if (p.text !== undefined) next = repo.edit(item.id, cleanText(p.text), OWNER);
    const kind = checkKind(p.kind);
    if (kind) next = repo.setKind(item.id, kind, OWNER);
    if (p.pinned !== undefined) next = repo.setPinned(item.id, Boolean(p.pinned), OWNER);
    changed(deps, next);
    return next;
  },

  'memory.forget': (p, deps) => {
    const { repo, item } = find(deps, p.id);
    const next = repo.forget(item.id, OWNER);
    changed(deps, next);
    return next;
  },

  'memory.restore': (p, deps) => {
    const { repo, item } = find(deps, p.id);
    const next = repo.restore(item.id, OWNER);
    changed(deps, next);
    return next;
  },

  'memory.events': (p, deps) => {
    const { repo, item } = find(deps, p.id);
    return { item, events: repo.events(item.id) };
  },

  'memory.export': (_p, deps) => {
    const items = liveItems(deps);
    const botName = (id: string): string | undefined => deps.store.bots.get(id)?.name;
    const file: ExportFile = {
      format: 'lobstack-memory',
      version: 1,
      exportedAt: new Date().toISOString(),
      items: items.map((i) => ({
        scope: i.scope,
        ...(i.scope === 'bot' && botName(i.scopeId) ? { bot: botName(i.scopeId)! } : {}),
        kind: i.kind,
        text: i.text,
        pinned: i.pinned,
        source: i.source,
        createdAt: i.createdAt,
      })),
    };

    const ws = deps.store.workspace.get();
    const section = (title: string, list: MemoryItem[]): string => (list.length ? `## ${title}\n\n${renderMemory(list)}\n` : '');
    const byBot = new Map<string, MemoryItem[]>();
    for (const i of items.filter((x) => x.scope === 'bot')) byBot.set(i.scopeId, [...(byBot.get(i.scopeId) ?? []), i]);
    const markdown = [
      `# Memory\n\nExported ${file.exportedAt.slice(0, 10)} from ${ws.name}.\n`,
      section('About you', items.filter((i) => i.scope === 'user')),
      section(`${ws.name} knowledge`, items.filter((i) => i.scope === 'workspace')),
      ...[...byBot].map(([id, list]) => section(`${botName(id) ?? 'A removed agent'}’s notes`, list)),
      section('Notes for single conversations', items.filter((i) => i.scope === 'thread')),
      section('Notes for clients', items.filter((i) => i.scope === 'client')),
      section('Notes for repositories', items.filter((i) => i.scope === 'repo')),
    ]
      .filter(Boolean)
      .join('\n');

    const actor = OWNER;
    deps.store.memory.recordExport(items.filter((i) => i.scope !== 'user').map((i) => i.id), actor);
    deps.userMemory?.recordExport(items.filter((i) => i.scope === 'user').map((i) => i.id), actor);
    return { json: JSON.stringify(file, null, 2), markdown, count: items.length };
  },

  'memory.import': (p, deps) => {
    let file: ExportFile;
    try {
      file = JSON.parse(p.json) as ExportFile;
    } catch {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That file is not a memory export. Choose the .json file Export wrote.');
    }
    if (file?.format !== 'lobstack-memory' || !Array.isArray(file.items)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That file is not a memory export. Choose the .json file Export wrote.');
    }
    let imported = 0;
    let skipped = 0;
    const touched = new Map<string, MemoryItem>();
    for (const raw of file.items) {
      try {
        const scope = raw.scope;
        // Conversations, clients and repositories are this workspace's own ids: an export cannot name them elsewhere.
        if (!MEMORY_SCOPES.includes(scope) || scope === 'thread' || scope === 'client' || scope === 'repo') { skipped += 1; continue; }
        let scopeId: string;
        if (scope === 'bot') {
          const bot = raw.bot ? deps.store.bots.findByName(raw.bot) : undefined;
          if (!bot) { skipped += 1; continue; }
          scopeId = bot.id;
        } else {
          scopeId = scopeIdFor(deps, scope, undefined);
        }
        const repo = repoFor(deps, scope);
        const text = cleanText(raw.text);
        const exists = repo.list({ scope, scopeId }).some((i) => i.text.replace(/^\s*[-*+]\s+/, '') === text.replace(/^\s*[-*+]\s+/, ''));
        if (exists) { skipped += 1; continue; }
        const item = repo.create(
          { scope, scopeId, text, kind: checkKind(raw.kind) ?? 'fact', source: 'import', ...(raw.pinned ? { pinned: true } : {}) },
          OWNER,
        );
        touched.set(`${scope}:${scopeId}`, item);
        imported += 1;
      } catch {
        skipped += 1;
      }
    }
    for (const item of touched.values()) changed(deps, item);
    return { imported, skipped };
  },
};
