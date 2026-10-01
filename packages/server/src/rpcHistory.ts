/**
 * The protocol for past conversations: search, rename, decisions, export.
 * See core/src/history.ts and repos/history.ts.
 *
 * Nothing here leaves the computer. Export writes a file the person saves;
 * search reads the local index.
 */

import {
  ErrorCodes,
  ProtocolError,
  type Message,
  type MethodName,
  type MethodParams,
  type MethodResults,
  type Thread,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (
  params: MethodParams[M],
  deps: RpcDeps,
) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'history.search' | 'thread.rename' | 'message.markDecision' | 'thread.export' | 'history.export';

const MAX_TITLE = 120;

function who(store: Store, m: Message): string {
  if (m.authorKind === 'human') return 'You';
  if (m.authorKind === 'bot') return store.bots.get(m.authorId)?.name ?? 'A removed bot';
  return 'Lobstack';
}

function threadName(t: Thread): string {
  return t.title.trim() || 'Untitled conversation';
}

function fileSafe(name: string): string {
  return name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'conversation';
}

/** One conversation as Markdown a person can read anywhere. */
export function threadMarkdown(store: Store, thread: Thread): string {
  const bot = store.bots.get(thread.botId);
  const lines = [
    `# ${threadName(thread)}`,
    '',
    `_With ${bot?.name ?? 'a removed bot'} · started ${thread.createdAt.slice(0, 10)} · exported ${new Date().toISOString().slice(0, 10)}_`,
    '',
  ];
  for (const m of store.messages.listByThread(thread.id)) {
    if (!m.bodyMd.trim()) continue;
    lines.push(`**${who(store, m)}** · ${m.createdAt.slice(0, 16).replace('T', ' ')}${m.decidedAt ? ' · Decision' : ''}`, '', m.bodyMd.trim(), '');
  }
  return lines.join('\n');
}

function threadJson(store: Store, thread: Thread): unknown {
  return {
    id: thread.id,
    title: threadName(thread),
    bot: store.bots.get(thread.botId)?.name ?? null,
    createdAt: thread.createdAt,
    lastActiveAt: thread.lastActiveAt,
    cleared: Boolean(thread.clearedAt),
    messages: store.messages
      .listByThread(thread.id)
      .filter((m) => m.bodyMd.trim())
      .map((m) => ({ from: who(store, m), at: m.createdAt, decision: Boolean(m.decidedAt), text: m.bodyMd })),
  };
}

export const historyHandlers: { [M in Methods]: Handler<M> } = {
  'history.search': (p, deps) => {
    const query = String(p.query ?? '').trim();
    if (!query) return { hits: [] };
    return {
      hits: deps.store.history.search(query, {
        ...(p.botId ? { botId: p.botId } : {}),
        ...(p.channelId ? { channelId: p.channelId } : {}),
        ...(p.since ? { since: p.since } : {}),
        ...(p.until ? { until: p.until } : {}),
        limit: Math.min(50, p.limit ?? 20),
      }),
    };
  },

  'thread.rename': (p, deps) => {
    if (!deps.store.threads.get(p.threadId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That conversation no longer exists.');
    const title = String(p.title ?? '').replace(/\s+/g, ' ').trim();
    if (!title) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A conversation needs a name.');
    if (title.length > MAX_TITLE) throw new ProtocolError(ErrorCodes.BAD_REQUEST, `Keep the name under ${MAX_TITLE} characters.`);
    const thread = deps.store.threads.setTitle(p.threadId, title);
    deps.bus.emit('thread.updated', { thread });
    return thread;
  },

  'message.markDecision': (p, deps) => {
    if (!deps.store.messages.get(p.messageId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That message no longer exists.');
    const message = deps.store.history.markDecision(p.messageId, Boolean(p.decided));
    deps.bus.emit('message.updated', { message });
    return message;
  },

  'thread.export': (p, deps) => {
    const thread = deps.store.threads.get(p.threadId);
    if (!thread) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That conversation no longer exists.');
    const base = fileSafe(threadName(thread));
    if (p.format === 'json') {
      return { name: `${base}.json`, mediaType: 'application/json', content: JSON.stringify(threadJson(deps.store, thread), null, 2) };
    }
    return { name: `${base}.md`, mediaType: 'text/markdown', content: threadMarkdown(deps.store, thread) };
  },

  'history.export': (p, deps) => {
    const channels = deps.store.channels.list({ includeArchived: true });
    const threads = channels
      .flatMap((c) => deps.store.threads.listByChannel(c.id))
      .filter((t) => !p.botId || t.botId === p.botId);
    const ws = deps.store.workspace.get();
    const file = {
      format: 'lobstack-conversations',
      version: 1,
      workspace: ws.name,
      exportedAt: new Date().toISOString(),
      conversations: threads.map((t) => threadJson(deps.store, t)),
    };
    const who = p.botId ? deps.store.bots.get(p.botId)?.name ?? 'bot' : ws.name;
    return { name: `${fileSafe(who)}-conversations.json`, json: JSON.stringify(file, null, 2), count: threads.length };
  },
};
