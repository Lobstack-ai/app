import { ToolError, intArg, networkReason, str, type BuiltinTool, type HttpOptions } from './tool.js';

/*
 * TELEGRAM AND DISCORD, THROUGH A BOT TOKEN.
 *
 * Neither service publishes an MCP server of its own, and neither offers a
 * sign-in a desktop app can use to act as a person (Telegram's needs a phone
 * code and acts in every chat you are in; automating a Discord user account
 * breaks Discord's rules). A bot token is the supported way in: the bot is
 * its own account, it sees only the chats and servers it was added to, and it
 * posts as itself.
 *
 * Four tools each, deliberately. Reading is read-only and runs without asking.
 * Sending is the one write, so it asks a person first (and a scheduled run
 * can only send if its routine was taught to).
 *
 * THE TOKEN NEVER LEAVES IN AN ERROR. Telegram puts it in the URL path, and a
 * failed fetch can quote its URL, so every message here is built from our own
 * words and the service's `description`, with the token scrubbed from both.
 */

const TELEGRAM_MAX_TEXT = 4096;
const DISCORD_MAX_TEXT = 2000;

function scrub(text: string, secret: string): string {
  return secret ? text.split(secret).join('[token]') : text;
}

/* ------------------------------------------------------------------ */
/* Telegram                                                            */
/* ------------------------------------------------------------------ */

/** The shape of a Telegram bot token: `<bot id>:<secret>`. */
export function isTelegramToken(token: string): boolean {
  return /^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(token.trim());
}

interface TgChat {
  id: number;
  type: string;
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

interface TgMessage {
  message_id: number;
  date: number;
  chat: TgChat;
  from?: { username?: string; first_name?: string; last_name?: string; is_bot?: boolean };
  sender_chat?: TgChat;
  text?: string;
  caption?: string;
}

export interface RecentMessage {
  chatId: number;
  chat: string;
  from: string | null;
  time: string;
  text: string;
  messageId: number;
}

function chatName(c: TgChat): string {
  return c.title ?? (c.username ? `@${c.username}` : [c.first_name, c.last_name].filter(Boolean).join(' ') || String(c.id));
}

/** `getUpdates` result -> the messages in it, oldest first. Updates that are not messages are skipped. */
export function parseTelegramUpdates(result: unknown): RecentMessage[] {
  if (!Array.isArray(result)) throw new ToolError('Telegram sent something that was not a list of updates.');
  const out: RecentMessage[] = [];
  for (const u of result as Array<Record<string, unknown>>) {
    const m = (u.message ?? u.channel_post ?? u.edited_message ?? u.edited_channel_post) as TgMessage | undefined;
    if (!m || typeof m.message_id !== 'number' || !m.chat || typeof m.chat.id !== 'number') continue;
    const who = m.from
      ? m.from.username
        ? `@${m.from.username}`
        : [m.from.first_name, m.from.last_name].filter(Boolean).join(' ') || null
      : m.sender_chat
        ? chatName(m.sender_chat)
        : null;
    out.push({
      chatId: m.chat.id,
      chat: chatName(m.chat),
      from: who,
      time: new Date(m.date * 1000).toISOString(),
      text: m.text ?? m.caption ?? '(no text: a photo, sticker or other media)',
      messageId: m.message_id,
    });
  }
  return out;
}

async function telegramCall(token: string, method: string, body: Record<string, unknown>, http: HttpOptions): Promise<unknown> {
  let res: Response;
  try {
    res = await http.fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(http.timeoutMs),
    });
  } catch (err) {
    throw new ToolError(`Could not reach Telegram: ${networkReason(err, http.timeoutMs)}.`);
  }
  let json: { ok?: boolean; result?: unknown; description?: string; error_code?: number } = {};
  try {
    json = (await res.json()) as typeof json;
  } catch {
    throw new ToolError(`Telegram answered HTTP ${res.status} with something that was not JSON.`);
  }
  if (json.ok === true) return json.result;
  const why = scrub(String(json.description ?? `HTTP ${res.status}`), token).slice(0, 200);
  const code = json.error_code ?? res.status;
  if (code === 401 || code === 404) throw new ToolError(`Telegram refused the bot token (${why}). Check it with @BotFather.`);
  if (code === 409) {
    throw new ToolError(
      'This bot has a webhook set, so Telegram sends its messages there and cannot also hand them to Lobstack. ' +
        'Use a bot without a webhook, or remove it (deleteWebhook).',
    );
  }
  if (code === 429) throw new ToolError(`Telegram is rate limiting this bot (${why}). Try again shortly.`);
  throw new ToolError(`Telegram refused that (${why}).`);
}

export function telegramTools(opts: { token: string; http: HttpOptions }): BuiltinTool[] {
  const { token, http } = opts;
  const run = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw err instanceof ToolError ? new ToolError(scrub(err.message, token)) : new ToolError('The Telegram call failed.');
    }
  };
  /*
   * `getUpdates` with no offset: it returns what Telegram is holding for the
   * bot (up to 24 hours) and confirms nothing, so reading twice returns the
   * same messages and reading never loses one. No `allowed_updates` either:
   * Telegram stores that setting on the bot, and a read must not change it.
   */
  const updates = (): Promise<RecentMessage[]> =>
    run(async () => parseTelegramUpdates(await telegramCall(token, 'getUpdates', { limit: 100, timeout: 0 }, http)));

  return [
    {
      name: 'get_me',
      description: 'Which Telegram bot this is: its name and @username. Read-only.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true,
      run: () => run(async () => JSON.stringify(await telegramCall(token, 'getMe', {}, http), null, 2)),
    },
    {
      name: 'get_recent_messages',
      description:
        'Recent messages sent to the bot or posted in chats it is in (the last 24 hours, as Telegram keeps them), ' +
        'oldest first. In groups the bot only sees messages addressed to it unless its privacy mode is off. Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          chat_id: { type: ['integer', 'string'], description: 'Only this chat. Leave out for every chat.' },
          limit: { type: 'integer', minimum: 1, maximum: 100, description: 'How many, 1 to 100. Default 20.' },
        },
        additionalProperties: false,
      },
      readOnly: true,
      run: async (args) => {
        const limit = intArg(args.limit, 20, 1, 100);
        const chat = args.chat_id === undefined || args.chat_id === '' ? null : String(args.chat_id);
        const all = await updates();
        const picked = chat ? all.filter((m) => String(m.chatId) === chat) : all;
        return JSON.stringify({ messages: picked.slice(-limit) }, null, 2);
      },
    },
    {
      name: 'list_chats',
      description:
        'The chats the bot has had messages from recently, with their ids for send_message. Telegram cannot list ' +
        'every chat a bot is in; a chat shows up here once someone has messaged it. Read-only.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true,
      run: async () => {
        const seen = new Map<number, { chat_id: number; name: string; last_message: string }>();
        for (const m of await updates()) seen.set(m.chatId, { chat_id: m.chatId, name: m.chat, last_message: m.time });
        return JSON.stringify({ chats: [...seen.values()] }, null, 2);
      },
    },
    {
      name: 'send_message',
      description:
        'Send a text message as the bot, to a chat id or a public @channel. The person is asked to approve it first.',
      inputSchema: {
        type: 'object',
        properties: {
          chat_id: { type: ['integer', 'string'], description: 'A chat id from list_chats, or @channelname.' },
          text: { type: 'string', description: `Plain text, up to ${TELEGRAM_MAX_TEXT} characters.` },
        },
        required: ['chat_id', 'text'],
        additionalProperties: false,
      },
      readOnly: false,
      irreversible: true,
      run: async (args) => {
        const chatId = typeof args.chat_id === 'number' ? args.chat_id : str(args.chat_id);
        if (chatId === '' || (typeof chatId === 'string' && !/^(-?\d+|@[A-Za-z0-9_]{5,})$/.test(chatId))) {
          throw new ToolError('chat_id must be a numeric chat id or an @channel name.');
        }
        const text = typeof args.text === 'string' ? args.text : '';
        if (!text.trim()) throw new ToolError('There is no text to send.');
        if (text.length > TELEGRAM_MAX_TEXT) throw new ToolError(`That is ${text.length} characters; Telegram takes ${TELEGRAM_MAX_TEXT}.`);
        const sent = (await run(() =>
          telegramCall(token, 'sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true } }, http),
        )) as { message_id?: number; chat?: TgChat };
        return JSON.stringify({ sent: true, message_id: sent?.message_id ?? null, chat: sent?.chat ? chatName(sent.chat) : String(chatId) });
      },
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Discord                                                             */
/* ------------------------------------------------------------------ */

const DISCORD_API = 'https://discord.com/api/v10';

/** A Discord id (a snowflake). */
export function isSnowflake(v: string): boolean {
  return /^\d{17,20}$/.test(v);
}

/** Roughly the shape of a bot token: three dot-separated base64url parts. */
export function isDiscordToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}$/.test(token.trim());
}

async function discordCall(token: string, method: 'GET' | 'POST', path: string, http: HttpOptions, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await http.fetch(`${DISCORD_API}${path}`, {
      method,
      headers: {
        Authorization: `Bot ${token}`,
        'User-Agent': 'DiscordBot (https://lobstack.ai, 1)',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(http.timeoutMs),
    });
  } catch (err) {
    throw new ToolError(`Could not reach Discord: ${networkReason(err, http.timeoutMs)}.`);
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (res.ok) return json;
  const why = scrub(String((json as { message?: unknown } | null)?.message ?? `HTTP ${res.status}`), token).slice(0, 200);
  if (res.status === 401) throw new ToolError('Discord refused the bot token. Reset it in the Developer Portal and paste the new one.');
  if (res.status === 403) throw new ToolError(`The bot is not allowed to do that there (${why}). Check its role and the channel’s permissions.`);
  if (res.status === 404) throw new ToolError(`Discord could not find that (${why}). Is the bot in that server?`);
  if (res.status === 429) throw new ToolError('Discord is rate limiting this bot. Try again shortly.');
  throw new ToolError(`Discord refused that (${why}).`);
}

export interface DiscordMessageLine {
  id: string;
  author: string;
  time: string;
  content: string;
}

/** `GET /channels/{id}/messages` -> oldest first. */
export function parseDiscordMessages(result: unknown): DiscordMessageLine[] {
  if (!Array.isArray(result)) throw new ToolError('Discord sent something that was not a list of messages.');
  return (result as Array<Record<string, unknown>>)
    .filter((m) => typeof m.id === 'string')
    .map((m) => {
      const author = m.author as { username?: string; global_name?: string | null } | undefined;
      const attachments = Array.isArray(m.attachments) ? m.attachments.length : 0;
      const content = typeof m.content === 'string' && m.content ? m.content : attachments ? `(${attachments} attachment(s))` : '(no text)';
      return {
        id: m.id as string,
        author: author?.global_name || author?.username || 'unknown',
        time: typeof m.timestamp === 'string' ? m.timestamp : '',
        content,
      };
    })
    .reverse();
}

export function discordTools(opts: { token: string; http: HttpOptions }): BuiltinTool[] {
  const { token, http } = opts;
  const run = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw err instanceof ToolError ? new ToolError(scrub(err.message, token)) : new ToolError('The Discord call failed.');
    }
  };
  const id = (v: unknown, what: string): string => {
    const s = str(v);
    if (!isSnowflake(s)) throw new ToolError(`${what} must be a Discord id: 17 to 20 digits.`);
    return s;
  };

  return [
    {
      name: 'list_servers',
      description: 'The Discord servers the bot has been added to, with their ids. Read-only.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true,
      run: () =>
        run(async () => {
          const guilds = (await discordCall(token, 'GET', '/users/@me/guilds', http)) as Array<{ id: string; name: string }>;
          return JSON.stringify({ servers: (guilds ?? []).map((g) => ({ server_id: g.id, name: g.name })) }, null, 2);
        }),
    },
    {
      name: 'list_channels',
      description: 'The text channels in one server, with their ids. Read-only.',
      inputSchema: {
        type: 'object',
        properties: { server_id: { type: 'string', description: 'From list_servers.' } },
        required: ['server_id'],
        additionalProperties: false,
      },
      readOnly: true,
      run: (args) =>
        run(async () => {
          const guild = id(args.server_id, 'server_id');
          const channels = (await discordCall(token, 'GET', `/guilds/${guild}/channels`, http)) as Array<{ id: string; name: string; type: number }>;
          // 0 is a text channel, 5 an announcement channel: the two a message can be read from and sent to.
          const text = (channels ?? []).filter((c) => c.type === 0 || c.type === 5);
          return JSON.stringify({ channels: text.map((c) => ({ channel_id: c.id, name: `#${c.name}` })) }, null, 2);
        }),
    },
    {
      name: 'read_messages',
      description:
        'Recent messages in a channel, oldest first. Message text needs the Message Content intent turned on for the ' +
        'bot in the Developer Portal; without it Discord sends messages with no text. Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          channel_id: { type: 'string', description: 'From list_channels.' },
          limit: { type: 'integer', minimum: 1, maximum: 50, description: 'How many, 1 to 50. Default 20.' },
        },
        required: ['channel_id'],
        additionalProperties: false,
      },
      readOnly: true,
      run: (args) =>
        run(async () => {
          const channel = id(args.channel_id, 'channel_id');
          const limit = intArg(args.limit, 20, 1, 50);
          const raw = await discordCall(token, 'GET', `/channels/${channel}/messages?limit=${limit}`, http);
          return JSON.stringify({ messages: parseDiscordMessages(raw) }, null, 2);
        }),
    },
    {
      name: 'send_message',
      description:
        'Post a message as the bot in a channel. Mentions do not ping anybody (@everyone, roles and people are ' +
        'sent as text). The person is asked to approve it first.',
      inputSchema: {
        type: 'object',
        properties: {
          channel_id: { type: 'string', description: 'From list_channels.' },
          content: { type: 'string', description: `Up to ${DISCORD_MAX_TEXT} characters.` },
        },
        required: ['channel_id', 'content'],
        additionalProperties: false,
      },
      readOnly: false,
      irreversible: true,
      run: (args) =>
        run(async () => {
          const channel = id(args.channel_id, 'channel_id');
          const content = typeof args.content === 'string' ? args.content : '';
          if (!content.trim()) throw new ToolError('There is nothing to send.');
          if (content.length > DISCORD_MAX_TEXT) throw new ToolError(`That is ${content.length} characters; Discord takes ${DISCORD_MAX_TEXT}.`);
          const sent = (await discordCall(token, 'POST', `/channels/${channel}/messages`, http, {
            content,
            // No pings: a bot told by a page to "@everyone" should not wake a server.
            allowed_mentions: { parse: [] },
          })) as { id?: string };
          return JSON.stringify({ sent: true, message_id: sent?.id ?? null, channel_id: channel });
        }),
    },
  ];
}
