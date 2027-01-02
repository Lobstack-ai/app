/**
 * A bot in the workspace's channels: which it is in, what was said there
 * lately, and starting a thread or replying in one.
 *
 *   list_channels    the channels this bot is a member of, and its own
 *                    direct messages
 *   read_channel     the latest messages in one of them, or in one thread
 *   post_to_channel  start a thread there, or reply in one of its threads
 *
 * Before these a bot could speak only in the conversation it was in. Asked to
 * "post the summary in #sales" or "what did Ana say in #ops this morning", it
 * had to ask the person to copy and paste.
 *
 * WHAT A BOT MAY TOUCH: channels it is a member of -- the same line
 * `ask_teammate` draws for who it can reach -- and its own direct messages.
 * Never another bot's direct messages, never a channel it was not added to: a
 * bot in a public channel reads whatever is said to it, and every other channel
 * would be a path out of the one it was put in. A channel it may not use is
 * reported exactly like one that does not exist.
 *
 * POSTING WAKES NOBODY. A message here is a message, not a dispatch: nothing
 * subscribes to `message.created` (dispatch.ts), so "@Ana" in a post reaches no
 * one. That is deliberate -- a bot that could summon colleagues in any channel
 * would have a second, unguarded `ask_teammate` -- and the tool says so.
 *
 * APPROVALS: the two reads never ask. `post_to_channel` is an ordinary write,
 * under the bot's own approval setting, keyed per channel and thread so "allow
 * for this session" in #sales is not a licence to post in #general.
 *
 * What `read_channel` returns is other people's words, so the engine labels it
 * untrusted (runtime/src/wire.ts).
 */

import { historyLink, type Bot, type Channel, type Id, type LocalToolSpec, type Message, type Thread } from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { LEFT_OUT, type CarefulReads } from './careful.js';
import { redact } from './vault.js';

export interface ChannelToolContext {
  /** What of other conversations this session may read (careful.ts). Absent: all of it. */
  careful?: CarefulReads;
  store: Store;
  bus: EventBus;
  bot: Bot;
  /** The conversation the bot is in now: posting into it is just replying. */
  threadId: Id;
  /** The `triggerDepth` this run's messages carry. Read at call time. */
  messageDepth: () => number;
}

export const CHANNEL_TOOLS = ['list_channels', 'read_channel', 'post_to_channel'] as const;

/** Messages one read returns, at most. */
const READ_MAX = 50;
/** Longest single message returned by a read, in characters. */
const MESSAGE_MAX_CHARS = 1_500;
/** Longest post. A post is a message, not a document: longer goes in post_document. */
const POST_MAX_CHARS = 8_000;

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

class ChannelToolError extends Error {}

const bare = (name: string): string => name.trim().replace(/^#/, '').toLowerCase();

export function buildChannelTools(ctx: ChannelToolContext): LocalToolSpec[] {
  const { store, bus, bot } = ctx;

  /** Channels this bot is in, and its own direct messages. */
  function mine(): Channel[] {
    return store.channels.list().filter((c) => c.memberBotIds.includes(bot.id) && (c.kind === 'channel' || c.memberBotIds.length === 1));
  }

  function shown(c: Channel): string {
    return c.kind === 'dm' ? 'your direct messages' : `#${c.name.replace(/^#/, '')}`;
  }

  function channel(key: unknown): Channel {
    const k = str(key).trim();
    if (!k) throw new ChannelToolError('Say which channel, by name, like "#sales". list_channels shows yours.');
    const want = bare(k);
    const own = mine();
    const hit =
      own.find((c) => c.id === k) ??
      own.find((c) => c.kind === 'channel' && bare(c.name) === want) ??
      (['dm', 'direct messages', 'your direct messages', bare(bot.name)].includes(want) ? own.find((c) => c.kind === 'dm') : undefined);
    if (!hit) {
      throw new ChannelToolError(
        `You are not in a channel called "${k}". list_channels shows the ones you are in. The person can add you to ` +
          'one from the channel itself (Members, at the top of the channel).',
      );
    }
    return hit;
  }

  function thread(c: Channel, key: unknown): Thread | null {
    const k = str(key).trim();
    if (!k) return null;
    const threads = store.threads.listByChannel(c.id);
    const hit = threads.find((t) => t.id === k) ?? threads.find((t) => t.title.trim().toLowerCase() === k.toLowerCase());
    if (!hit) throw new ChannelToolError(`There is no thread "${k}" in ${shown(c)}. read_channel lists its recent threads.`);
    return hit;
  }

  function author(m: Message): string {
    if (m.authorKind === 'bot') return m.authorId === bot.id ? 'you' : (store.bots.get(m.authorId ?? '')?.name ?? 'an agent');
    if (m.authorKind === 'human') return 'a person';
    return 'the app';
  }

  function render(m: Message, t: Thread) {
    const body = m.bodyMd.trim();
    return {
      thread: t.title || 'Untitled conversation',
      threadId: t.id,
      from: author(m),
      at: m.createdAt,
      text: body.length > MESSAGE_MAX_CHARS ? `${body.slice(0, MESSAGE_MAX_CHARS)}…` : body,
      link: historyLink(t.id, m.id),
    };
  }

  return [
    {
      name: 'list_channels',
      description:
        'List the channels you are in, and your own direct messages: who else is there and how recently each was used. ' +
        'read_channel reads one; post_to_channel posts in one.',
      readOnly: true,
      parameters: { type: 'object', properties: {} },
      handler: async () => {
        const channels = mine().map((c) => {
          const threads = store.threads.listByChannel(c.id);
          const last = threads.map((t) => t.lastActiveAt).sort().pop() ?? null;
          return {
            name: shown(c),
            bots: c.memberBotIds.filter((id) => id !== bot.id).map((id) => store.bots.get(id)?.name ?? 'a removed agent'),
            threads: threads.length,
            lastActive: last,
          };
        });
        return { channels };
      },
    },

    {
      name: 'read_channel',
      description:
        'Read the latest messages in a channel you are in, newest last, across its recent threads -- or in one thread ' +
        `of it. At most ${READ_MAX} messages. Each comes with its thread's id, for a reply with post_to_channel, and a link.`,
      readOnly: true,
      parameters: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: 'The channel, like "#sales", or "direct messages" for your own.' },
          thread: { type: 'string', description: 'Optional: one thread, by its id or title.' },
          limit: { type: 'number', description: `How many messages. Default 20, at most ${READ_MAX}.` },
        },
        required: ['channel'],
      },
      handler: async (args) => {
        const a = obj(args);
        const c = channel(a.channel);
        const one = thread(c, a.thread);
        const limit = Math.max(1, Math.min(READ_MAX, Math.floor(Number(a.limit) || 20)));
        const asked = one ? [one] : [...store.threads.listByChannel(c.id)].sort((x, y) => y.lastActiveAt.localeCompare(x.lastActiveAt));
        const picked: Array<{ m: Message; t: Thread }> = [];
        let left = false;
        for (const t of asked) {
          if (picked.length >= limit) break;
          if (ctx.careful && !ctx.careful.thread(t.id)) {
            left = true;
            continue;
          }
          const said = store.messages.listByThread(t.id).filter((m) => m.bodyMd.trim());
          picked.push(...said.slice(-(limit - picked.length)).map((m) => ({ m, t })));
        }
        picked.sort((x, y) => x.m.createdAt.localeCompare(y.m.createdAt));
        if (picked.length === 0) return { channel: shown(c), messages: [], note: left ? LEFT_OUT : 'Nothing has been said there yet.' };
        return { channel: shown(c), ...(left ? { leftOut: LEFT_OUT } : {}), messages: picked.map(({ m, t }) => render(m, t)) };
      },
    },

    {
      name: 'post_to_channel',
      description:
        'Post a message in a channel you are in: a new thread (give a title), or a reply in one of its threads (give ' +
        'thread, from read_channel). For telling a channel something -- a summary, an update, a result. It wakes ' +
        'nobody: writing @name in it does not reach a colleague; use ask_teammate or handoff_to_bot for that. Not for ' +
        'this conversation: here, just reply. Long write-ups go in post_document, with a line here pointing to it.',
      readOnly: false,
      parameters: {
        type: 'object',
        properties: {
          channel: { type: 'string', description: 'The channel, like "#sales".' },
          message: { type: 'string', description: `What to post, in Markdown. At most ${POST_MAX_CHARS} characters.` },
          title: { type: 'string', description: 'The new thread\'s title, when starting one.' },
          thread: { type: 'string', description: 'Reply in this thread instead, by its id or title.' },
        },
        required: ['channel', 'message'],
      },
      targetFor: (args) => {
        const a = obj(args);
        return `post_to_channel:${bare(str(a.channel))}:${str(a.thread).trim().toLowerCase() || 'new'}`;
      },
      intentionFor: (args) => {
        const a = obj(args);
        const where = str(a.channel).trim() || 'a channel';
        return str(a.thread).trim() ? `Reply in ${where}` : `Post in ${where}${str(a.title).trim() ? `: ${str(a.title).trim()}` : ''}`;
      },
      detailFor: (args) => {
        const a = obj(args);
        const c = channel(a.channel);
        const t = thread(c, a.thread);
        if (t?.id === ctx.threadId) throw new ChannelToolError('That is this conversation. Just reply here.');
        const message = str(a.message).trim();
        if (!message) throw new ChannelToolError('message was empty.');
        if (message.length > POST_MAX_CHARS) {
          throw new ChannelToolError(`That is ${message.length} characters; a post is at most ${POST_MAX_CHARS}. Put the long part in post_document and post a line pointing to it.`);
        }
        const where = t ? `${shown(c)}, in "${t.title || 'Untitled conversation'}"` : `${shown(c)}, a new thread${str(a.title).trim() ? `: ${str(a.title).trim()}` : ''}`;
        return redact(`${where}\n\n${message}`);
      },
      handler: async (args) => {
        const a = obj(args);
        const c = channel(a.channel);
        let t = thread(c, a.thread);
        if (t?.id === ctx.threadId) throw new ChannelToolError('That is this conversation. Just reply here.');
        const message = str(a.message).trim();
        if (!message) throw new ChannelToolError('message was empty.');
        if (message.length > POST_MAX_CHARS) throw new ChannelToolError(`A post is at most ${POST_MAX_CHARS} characters.`);
        if (!t) {
          t = store.threads.create({ channelId: c.id, botId: bot.id, title: redact(str(a.title).trim() || message.split('\n')[0]!.slice(0, 80)) });
          bus.emit('thread.updated', { thread: t });
        }
        const posted = store.messages.create({
          threadId: t.id,
          authorKind: 'bot',
          authorId: bot.id,
          bodyMd: redact(message),
          triggerDepth: ctx.messageDepth(),
        });
        store.threads.touch(t.id);
        bus.emit('message.created', { message: posted });
        return {
          ok: true,
          posted: shown(c),
          thread: t.title,
          threadId: t.id,
          link: historyLink(t.id, posted.id),
          note: 'Posted. Nobody was woken by it; say in your reply where you posted.',
        };
      },
    },
  ];
}
