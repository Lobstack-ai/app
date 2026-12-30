import { describe, expect, it } from 'vitest';
import { isDiscordToken, isSnowflake, isTelegramToken, parseDiscordMessages, parseTelegramUpdates } from './messaging.js';
import { callTool, createBuiltinServer, toolsFor } from './server.js';
import type { FetchLike, HttpOptions } from './tool.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

/*
 * Telegram and Discord against a fake network. Nothing here reaches either
 * service; the fixtures are the shapes their APIs answer with.
 */

const TG = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
const DC = 'MTAwMDAwMDAwMDAwMDAwMDAw.GAbcde.abcdefghijklmnopqrstuvwxyz0123456789AB';

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeHttp(handler: (req: Seen) => Response): HttpOptions & { seen: Seen[] } {
  const seen: Seen[] = [];
  const fetch: FetchLike = async (input, init) => {
    const req: Seen = {
      url: input,
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    seen.push(req);
    return handler(req);
  };
  return { fetch, timeoutMs: 1000, seen };
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

const UPDATES = [
  { update_id: 1, message: { message_id: 10, date: 1_790_000_000, chat: { id: 42, type: 'private', first_name: 'Dana' }, from: { id: 42, first_name: 'Dana', username: 'dana' }, text: 'hi bot' } },
  { update_id: 2, channel_post: { message_id: 3, date: 1_790_000_060, chat: { id: -1001, type: 'channel', title: 'Launch news' }, sender_chat: { id: -1001, type: 'channel', title: 'Launch news' }, caption: 'photo caption' } },
  { update_id: 3, my_chat_member: { chat: { id: -2002, type: 'group', title: 'Team' } } },
  { update_id: 4, message: { message_id: 11, date: 1_790_000_120, chat: { id: 42, type: 'private', first_name: 'Dana' }, from: { id: 42, first_name: 'Dana' } } },
];

describe('Telegram', () => {
  it('knows a bot token by its shape', () => {
    expect(isTelegramToken(TG)).toBe(true);
    expect(isTelegramToken('abc')).toBe(false);
    expect(isTelegramToken('123:short')).toBe(false);
  });

  it('turns updates into messages, skipping updates that are not messages', () => {
    expect(parseTelegramUpdates(UPDATES)).toEqual([
      { chatId: 42, chat: 'Dana', from: '@dana', time: new Date(1_790_000_000_000).toISOString(), text: 'hi bot', messageId: 10 },
      { chatId: -1001, chat: 'Launch news', from: 'Launch news', time: new Date(1_790_000_060_000).toISOString(), text: 'photo caption', messageId: 3 },
      { chatId: 42, chat: 'Dana', from: 'Dana', time: new Date(1_790_000_120_000).toISOString(), text: '(no text: a photo, sticker or other media)', messageId: 11 },
    ]);
    expect(() => parseTelegramUpdates({})).toThrow(/not a list/);
  });

  it('reads without confirming anything, and without changing the bot’s settings', async () => {
    const http = fakeHttp(() => json({ ok: true, result: UPDATES }));
    const tools = toolsFor('telegram', { TELEGRAM_BOT_TOKEN: TG }, http);
    const out = await callTool(tools, 'get_recent_messages', { chat_id: 42, limit: 1 });
    expect(JSON.parse(out.content[0]!.text)).toEqual({ messages: [expect.objectContaining({ messageId: 11 })] });
    // No offset (which would confirm updates) and no allowed_updates (which Telegram stores on the bot).
    expect(http.seen[0]!.body).toEqual({ limit: 100, timeout: 0 });
    const chats = JSON.parse((await callTool(tools, 'list_chats', {})).content[0]!.text) as { chats: Array<{ chat_id: number }> };
    expect(chats.chats.map((c) => c.chat_id)).toEqual([42, -1001]);
  });

  it('marks only send_message as a write', () => {
    const tools = toolsFor('telegram', { TELEGRAM_BOT_TOKEN: TG }, fakeHttp(() => json({ ok: true, result: [] })));
    expect(tools.filter((t) => !t.readOnly).map((t) => t.name)).toEqual(['send_message']);
  });

  it('sends plain text to the chat named, and checks what it was given first', async () => {
    const http = fakeHttp(() => json({ ok: true, result: { message_id: 99, chat: { id: 42, type: 'private', first_name: 'Dana' } } }));
    const tools = toolsFor('telegram', { TELEGRAM_BOT_TOKEN: TG }, http);
    const out = await callTool(tools, 'send_message', { chat_id: 42, text: 'Shipped.' });
    expect(JSON.parse(out.content[0]!.text)).toEqual({ sent: true, message_id: 99, chat: 'Dana' });
    expect(http.seen[0]!.url).toMatch(/\/sendMessage$/);
    expect(http.seen[0]!.body).toMatchObject({ chat_id: 42, text: 'Shipped.' });

    for (const bad of [{ chat_id: 'not a chat', text: 'x' }, { chat_id: 42, text: '  ' }, { chat_id: 42, text: 'x'.repeat(4097) }]) {
      const r = await callTool(tools, 'send_message', bad);
      expect(r.isError, JSON.stringify(bad).slice(0, 40)).toBe(true);
    }
    expect(http.seen).toHaveLength(1);
  });

  it('explains a refused token, a webhook and a network failure, and never repeats the token', async () => {
    const cases: Array<[Response | Error, RegExp]> = [
      [json({ ok: false, error_code: 401, description: 'Unauthorized' }, 401), /refused the bot token \(Unauthorized\)/],
      [json({ ok: false, error_code: 409, description: 'Conflict: can\'t use getUpdates method while webhook is active' }, 409), /webhook set/],
      [json({ ok: false, error_code: 400, description: `Bad Request: token ${TG} echoed` }, 400), /\[token\] echoed/],
      [Object.assign(new TypeError(`fetch failed for https://api.telegram.org/bot${TG}/getMe`), { cause: { code: 'ECONNRESET' } }), /Could not reach Telegram: the connection was reset/],
    ];
    for (const [answer, expected] of cases) {
      const http = fakeHttp(() => {
        if (answer instanceof Error) throw answer;
        return answer;
      });
      const out = await callTool(toolsFor('telegram', { TELEGRAM_BOT_TOKEN: TG }, http), 'get_me', {});
      expect(out.isError).toBe(true);
      expect(out.content[0]!.text).toMatch(expected);
      expect(out.content[0]!.text).not.toContain(TG);
      expect(out.content[0]!.text).not.toContain('AAHdqTcv');
    }
  });
});

describe('Discord', () => {
  it('knows ids and tokens by their shape', () => {
    expect(isSnowflake('123456789012345678')).toBe(true);
    expect(isSnowflake('12345')).toBe(false);
    expect(isDiscordToken(DC)).toBe(true);
    expect(isDiscordToken('not-a-token')).toBe(false);
  });

  it('reads messages oldest first', () => {
    expect(
      parseDiscordMessages([
        { id: '2', content: 'second', timestamp: '2026-09-29T10:01:00Z', author: { username: 'sam', global_name: 'Sam' }, attachments: [] },
        { id: '1', content: '', timestamp: '2026-09-29T10:00:00Z', author: { username: 'dana' }, attachments: [{}] },
      ]),
    ).toEqual([
      { id: '1', author: 'dana', time: '2026-09-29T10:00:00Z', content: '(1 attachment(s))' },
      { id: '2', author: 'Sam', time: '2026-09-29T10:01:00Z', content: 'second' },
    ]);
  });

  it('lists servers and text channels with the bot token, as the bot', async () => {
    const http = fakeHttp((req) => {
      if (req.url.endsWith('/users/@me/guilds')) return json([{ id: '100000000000000001', name: 'Acme' }]);
      return json([
        { id: '200000000000000001', name: 'general', type: 0 },
        { id: '200000000000000002', name: 'Voice', type: 2 },
        { id: '200000000000000003', name: 'news', type: 5 },
      ]);
    });
    const tools = toolsFor('discord', { DISCORD_BOT_TOKEN: DC }, http);
    expect(JSON.parse((await callTool(tools, 'list_servers', {})).content[0]!.text)).toEqual({
      servers: [{ server_id: '100000000000000001', name: 'Acme' }],
    });
    const channels = JSON.parse((await callTool(tools, 'list_channels', { server_id: '100000000000000001' })).content[0]!.text) as {
      channels: Array<{ name: string }>;
    };
    expect(channels.channels.map((c) => c.name)).toEqual(['#general', '#news']);
    expect(http.seen[0]!.headers.Authorization).toBe(`Bot ${DC}`);
    expect(http.seen[0]!.headers['User-Agent']).toMatch(/^DiscordBot \(/);
  });

  it('sends without pinging anybody, and refuses an id that is not one before calling', async () => {
    const http = fakeHttp(() => json({ id: '300000000000000001' }));
    const tools = toolsFor('discord', { DISCORD_BOT_TOKEN: DC }, http);
    const out = await callTool(tools, 'send_message', { channel_id: '200000000000000001', content: '@everyone shipped' });
    expect(JSON.parse(out.content[0]!.text)).toMatchObject({ sent: true, message_id: '300000000000000001' });
    expect(http.seen[0]).toMatchObject({ method: 'POST', body: { content: '@everyone shipped', allowed_mentions: { parse: [] } } });

    const bad = await callTool(tools, 'send_message', { channel_id: '../../guilds', content: 'x' });
    expect(bad.isError).toBe(true);
    expect(http.seen).toHaveLength(1);
    expect(tools.filter((t) => !t.readOnly).map((t) => t.name)).toEqual(['send_message']);
  });

  it('explains refusals in words, without the token', async () => {
    for (const [status, expected] of [
      [401, /refused the bot token/],
      [403, /not allowed to do that there/],
      [404, /Is the bot in that server/],
      [429, /rate limiting/],
    ] as const) {
      const http = fakeHttp(() => json({ message: `denied ${DC}`, code: 0 }, status));
      const out = await callTool(toolsFor('discord', { DISCORD_BOT_TOKEN: DC }, http), 'read_messages', { channel_id: '200000000000000001' });
      expect(out.isError).toBe(true);
      expect(out.content[0]!.text).toMatch(expected);
      expect(out.content[0]!.text).not.toContain(DC);
    }
  });
});

describe('the built-in MCP server', () => {
  it('annotates reads as read-only and sends as not, over the protocol', async () => {
    const server = createBuiltinServer('telegram', toolsFor('telegram', { TELEGRAM_BOT_TOKEN: TG }, fakeHttp(() => json({ ok: true, result: [] }))));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(b);
    const { tools } = await client.listTools();
    const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations?.readOnlyHint]));
    expect(hints).toEqual({ get_me: true, get_recent_messages: true, list_chats: true, send_message: false });
    // A message once sent cannot be taken back: the card says so (UX 16).
    const final = Object.fromEntries(tools.map((t) => [t.name, t.annotations?.destructiveHint]));
    expect(final).toEqual({ get_me: false, get_recent_messages: false, list_chats: false, send_message: true });
    const unknown = await client.callTool({ name: 'delete_everything', arguments: {} });
    expect(unknown.isError).toBe(true);
    await client.close();
  });

  it('refuses to start without its token or with an unknown name', () => {
    expect(() => toolsFor('telegram', {})).toThrow(/TELEGRAM_BOT_TOKEN/);
    expect(() => toolsFor('discord', {})).toThrow(/DISCORD_BOT_TOKEN/);
    expect(() => toolsFor('signer', {})).toThrow(/Unknown built-in server/);
  });
});
