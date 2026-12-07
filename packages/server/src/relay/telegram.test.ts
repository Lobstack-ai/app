import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Approval, Id, PhoneWindow } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from '../bus.js';
import { ConnectorManager } from '../connectors/manager.js';
import { Dispatcher } from '../dispatch.js';
import { Orchestrator } from '../orchestrator.js';
import { seedIfEmpty } from '../seed.js';
import { memoryVault, type SecretVault } from '../vault.js';
import type { RelayWorkspace } from './service.js';
import { TelegramApprovals } from './telegram.js';
import { TelegramApiError, telegramBotApi, type TelegramBotApi } from './telegramApi.js';
import { CALLBACK_DATA_MAX, checkPress, newPressSecret, signPress } from './telegramPress.js';

/*
 * APPROVE FROM TELEGRAM.
 *
 * The press checks on their own first (signature, chat, person, expiry), then
 * the whole path in one process: `FakeTelegram` is the Bot API as the daemon
 * uses it -- getMe, a getUpdates long-poll, sendMessage, editMessageText,
 * answerCallbackQuery -- and behind TelegramApprovals is a real Orchestrator
 * on the mock engine, so a press goes through the same `decideApproval` a
 * click does.
 */

const TOKEN = '123456789:AAHfake-token-for-tests_abcdefghijklmnop';
const OWNER = { chatId: 1001, userId: 2002 };

describe('signed buttons', () => {
  const secret = newPressSecret();
  const now = Date.UTC(2026, 9, 13, 12, 0, 0);
  const exp = now + 60 * 60_000;
  const id = 'apr_0123456789abcdef0123';

  it('fits in Telegram’s 64 bytes and checks out for the paired chat and person', () => {
    const data = signPress(secret, 'approve', id, exp, OWNER);
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(CALLBACK_DATA_MAX);
    expect(checkPress({ data, secret, from: OWNER, paired: OWNER, now })).toEqual({
      ok: true,
      verb: 'approve',
      approvalId: id,
      expiresAtMs: Math.floor(exp / 1000) * 1000,
    });
  });

  it('refuses a press from another chat, and from another person in the paired chat', () => {
    const data = signPress(secret, 'approve', id, exp, OWNER);
    expect(checkPress({ data, secret, from: { chatId: 9, userId: OWNER.userId }, paired: OWNER, now })).toMatchObject({ ok: false, reason: 'wrong_chat' });
    expect(checkPress({ data, secret, from: { chatId: OWNER.chatId, userId: 3003 }, paired: OWNER, now })).toMatchObject({ ok: false, reason: 'wrong_user' });
    expect(checkPress({ data, secret, from: { chatId: OWNER.chatId, userId: null }, paired: OWNER, now })).toMatchObject({ ok: false, reason: 'wrong_user' });
  });

  it('refuses a button whose verb, approval, expiry or MAC was changed, or signed with another key', () => {
    const data = signPress(secret, 'deny', id, exp, OWNER);
    const [, a, e, mac] = data.split('.') as [string, string, string, string];
    const tries = [
      `a.${a}.${e}.${mac}`, // deny turned into approve
      `d.apr_0123456789abcdef9999.${e}.${mac}`, // another approval
      `d.${a}.${(parseInt(e, 36) + 3600).toString(36)}.${mac}`, // more time
      `d.${a}.${e}.${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`, // a bit of the MAC
      signPress(newPressSecret(), 'deny', id, exp, OWNER), // someone else's key
    ];
    for (const t of tries) expect(checkPress({ data: t, secret, from: OWNER, paired: OWNER, now })).toMatchObject({ ok: false, reason: 'bad_signature' });
    // Signed for a different person: the MAC binds who it was sent to.
    const other = signPress(secret, 'deny', id, exp, { chatId: OWNER.chatId, userId: 3003 });
    expect(checkPress({ data: other, secret, from: OWNER, paired: OWNER, now })).toMatchObject({ ok: false, reason: 'bad_signature' });
  });

  it('refuses anything that is not a button Lobstack makes', () => {
    for (const data of [undefined, '', 'approve', 'x.apr_1.abc.0123456789012345678901', `a.${id}.zz.short`, 'a'.repeat(65)]) {
      expect(checkPress({ data, secret, from: OWNER, paired: OWNER, now })).toMatchObject({ ok: false, reason: 'malformed' });
    }
  });

  it('works until its time and not after', () => {
    const data = signPress(secret, 'approve', id, exp, OWNER);
    expect(checkPress({ data, secret, from: OWNER, paired: OWNER, now: exp - 1001 }).ok).toBe(true);
    expect(checkPress({ data, secret, from: OWNER, paired: OWNER, now: exp })).toMatchObject({ ok: false, reason: 'expired', approvalId: id });
    expect(checkPress({ data, secret, from: OWNER, paired: OWNER, now: exp + 86_400_000 })).toMatchObject({ ok: false, reason: 'expired' });
  });

  it('refuses to make a button that would not fit', () => {
    expect(() => signPress(secret, 'approve', `apr_${'x'.repeat(40)}`, exp, OWNER)).toThrow(/does not fit/);
  });
});

describe('the Bot API client', () => {
  it('never puts the token in an error', async () => {
    const api = telegramBotApi(TOKEN, (async () =>
      new Response(JSON.stringify({ ok: false, error_code: 400, description: `Bad Request: bot${TOKEN} said no` }), { status: 400 })) as typeof fetch);
    const err = (await api.call('getMe', {}).catch((e: unknown) => e)) as TelegramApiError;
    expect(err).toBeInstanceOf(TelegramApiError);
    expect(err.message).not.toContain(TOKEN);
    const offline = telegramBotApi(TOKEN, (async () => {
      throw new TypeError(`fetch failed for https://api.telegram.org/bot${TOKEN}/getMe`);
    }) as typeof fetch);
    const err2 = (await offline.call('getMe', {}).catch((e: unknown) => e)) as Error;
    expect(err2.message).not.toContain(TOKEN);
  });
});

/* ------------------------------------------------------------------ */
/* Telegram, in memory                                                 */
/* ------------------------------------------------------------------ */

interface SentMessage {
  chatId: number;
  messageId: number;
  text: string;
  buttons: Array<{ text: string; callback_data?: string; url?: string }>;
}

class FakeTelegram {
  calls: string[] = [];
  messages: SentMessage[] = [];
  answers: Array<{ id: string; text: string }> = [];
  private queue: Array<Record<string, unknown>> = [];
  private nextUpdate = 1;
  private nextMessage = 1;
  tokenOk = true;

  api: TelegramBotApi = {
    call: async <T,>(method: string, body: Record<string, unknown>, opts?: { signal?: AbortSignal }): Promise<T> => {
      this.calls.push(method);
      if (!this.tokenOk) throw new TelegramApiError(401, 'Unauthorized');
      switch (method) {
        case 'getMe':
          return { id: 123456789, is_bot: true, username: 'lob_approvals_bot' } as T;
        case 'getUpdates': {
          const offset = Number(body.offset ?? 0);
          this.queue = this.queue.filter((u) => (u.update_id as number) >= offset);
          const until = Date.now() + Math.min(Number(body.timeout ?? 0) * 1000, 200);
          while (this.queue.length === 0 && Date.now() < until && !opts?.signal?.aborted) await tick(5);
          return [...this.queue] as T;
        }
        case 'sendMessage': {
          const kb = (body.reply_markup as { inline_keyboard?: SentMessage['buttons'][] } | undefined)?.inline_keyboard ?? [];
          const m: SentMessage = { chatId: Number(body.chat_id), messageId: this.nextMessage++, text: String(body.text), buttons: kb.flat() };
          this.messages.push(m);
          return { message_id: m.messageId } as T;
        }
        case 'editMessageText': {
          const m = this.messages.find((x) => x.chatId === Number(body.chat_id) && x.messageId === Number(body.message_id));
          if (m) {
            m.text = String(body.text);
            m.buttons = ((body.reply_markup as { inline_keyboard?: SentMessage['buttons'][] } | undefined)?.inline_keyboard ?? []).flat();
          }
          return true as T;
        }
        case 'answerCallbackQuery':
          this.answers.push({ id: String(body.callback_query_id), text: String(body.text ?? '') });
          return true as T;
        default:
          throw new TelegramApiError(404, 'Not Found');
      }
    },
  };

  say(text: string, from: { userId: number; chatId: number; type?: string; username?: string }): void {
    this.queue.push({
      update_id: this.nextUpdate++,
      message: {
        message_id: this.nextMessage++,
        chat: { id: from.chatId, type: from.type ?? 'private', title: from.type === 'group' ? 'Ops' : undefined },
        from: { id: from.userId, is_bot: false, username: from.username ?? 'brandon' },
        text,
      },
    });
  }

  /** Press a button on a message, as `userId`. Returns the press id, to find its answer. */
  press(m: SentMessage, label: string, userId = OWNER.userId, data?: string): string {
    const button = m.buttons.find((b) => b.text === label);
    const id = `cq_${this.nextUpdate}`;
    this.queue.push({
      update_id: this.nextUpdate++,
      callback_query: {
        id,
        from: { id: userId, is_bot: false, username: userId === OWNER.userId ? 'brandon' : 'someone' },
        message: { message_id: m.messageId, chat: { id: m.chatId, type: 'private' } },
        data: data ?? button?.callback_data,
      },
    });
    return id;
  }

  answer(id: string): string | undefined {
    return this.answers.find((a) => a.id === id)?.text;
  }
}

/* ------------------------------------------------------------------ */

let dir: string;
let store: Store;
let bus: EventBus;
let orchestrator: Orchestrator;
let vault: SecretVault;
let tg: FakeTelegram;
let telegram: TelegramApprovals;
let window: PhoneWindow;
let clock: number | null;
let changes: number;
let decideCalls: unknown[][];

function make(): Promise<TelegramApprovals> {
  return TelegramApprovals.open({
    vault,
    api: () => tg.api,
    window: () => window,
    owner: () => ({ name: 'owner', role: 'admin', kind: 'owner' }),
    onChange: () => void changes++,
    now: () => clock ?? Date.now(),
    pollWaitS: 1,
    retryMs: 20,
    lingerMs: 500,
  });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'telegram-approvals-'));
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  bus = new EventBus();
  vault = memoryVault();
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
  await runtime.start();
  orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, vault), { workDir: dir, attachmentDir: dir });
  orchestrator.attachDispatcher(new Dispatcher(store, bus, orchestrator));
  seedIfEmpty(store, bus);
  tg = new FakeTelegram();
  window = '1h';
  clock = null;
  changes = 0;
  decideCalls = [];
  telegram = await make();
  const ws: RelayWorkspace = {
    id: 'ws1',
    store,
    bus,
    orchestrator: {
      decideApproval: (...args) => {
        decideCalls.push(args);
        return orchestrator.decideApproval(...args);
      },
    },
  };
  telegram.attach(ws);
});

afterEach(() => {
  telegram.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function tick(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function until<T>(fn: () => T | undefined | null | false, ms = 5000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - start > ms) throw new Error('timed out');
    await tick(5);
  }
}

async function pairChat(opts: { chatId?: number; type?: string } = {}): Promise<void> {
  const view = await telegram.connect(TOKEN);
  expect(view.bot).toBe('@lob_approvals_bot');
  const code = view.pairing!.code;
  expect(view.pairing!.link).toBe(`https://t.me/lob_approvals_bot?start=${code}`);
  tg.say(`/start ${code}`, { userId: OWNER.userId, chatId: opts.chatId ?? OWNER.chatId, type: opts.type });
  await until(() => telegram.view().chat);
}

async function ask(body = 'write the summary to notes.md'): Promise<{ runId: Id; approval: Approval }> {
  const bot = store.bots.findByName('Research')!;
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id });
  const { runId } = await orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: body });
  const approval = await until(() => store.approvals.listPending()[0]);
  return { runId, approval };
}

function raise(opts: { initiator?: Approval['initiator']; money?: boolean } = {}): Approval {
  const bot = store.bots.findByName('Research')!;
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id });
  const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
  const run = store.runs.create({ messageId: reply.id, threadId: thread.id, botId: bot.id, prompt: 'x', initiator: opts.initiator ?? 'person' });
  const approval = store.approvals.create({
    runId: run.id,
    threadId: thread.id,
    botId: bot.id,
    requestId: `req_${run.id}`,
    kind: 'mcp',
    intention: 'Stripe: refund a charge',
    target: 'stripe.create_refund',
    detail: '{"amount": 4900}',
    detailJson: JSON.stringify({ kind: 'mcp', server: 'stripe', movesMoney: opts.money ?? false }),
    initiator: opts.initiator ?? 'person',
  });
  bus.emit('approval.requested', { approval });
  return approval;
}

const card = (approvalId?: string) =>
  until(() => tg.messages.find((m) => m.buttons.some((b) => b.text === 'Deny') && (!approvalId || m.buttons.some((b) => b.callback_data?.includes(approvalId)))));

describe('pairing a chat', () => {
  it('checks the token, shows a code, and pairs the chat and person the code comes from', async () => {
    await pairChat();
    expect(telegram.view()).toMatchObject({
      bot: '@lob_approvals_bot',
      chat: { name: 'Your private chat with the bot', person: '@brandon' },
      pairing: null,
      problem: null,
    });
    expect(tg.messages.at(-1)?.text).toMatch(/Paired with Lobstack/);
    // The token is in the vault and nowhere a window can see.
    expect(JSON.stringify(telegram.view())).not.toContain(TOKEN);
    expect((await vault.get('relay:telegram-approvals')).state).toContain(TOKEN);
    // A second daemon on the same install knows the same chat.
    const again = await make();
    expect(again.view().chat?.person).toBe('@brandon');
    again.stop();
  });

  it('ignores a wrong code and a code from a bot', async () => {
    const view = await telegram.connect(TOKEN);
    tg.say('/start WRONGCODE', { userId: OWNER.userId, chatId: OWNER.chatId });
    tg.say('hello', { userId: OWNER.userId, chatId: OWNER.chatId });
    await tick(80);
    expect(telegram.view().chat).toBeNull();
    expect(telegram.view().pairing?.code).toBe(view.pairing!.code);
  });

  it('refuses a token that is not one and says so when Telegram refuses one', async () => {
    await expect(telegram.connect('not a token')).rejects.toThrow(/bot token/);
    tg.tokenOk = false;
    const view = await telegram.connect(TOKEN);
    expect(view.problem).toMatch(/refused the bot token/);
    expect(view.pairing).toBeNull();
  });

  it('sends nothing to Telegram before a token is saved, and no approval before a chat is paired', async () => {
    raise();
    await tick(30);
    expect(tg.calls).toEqual([]);
    await telegram.connect(TOKEN);
    raise();
    await tick(30);
    expect(tg.calls.filter((c) => c === 'sendMessage')).toEqual([]);
  });
});

describe('an approval in Telegram', () => {
  it('says which bot, what and what it touches; Approve goes through decideApproval and the trail says Telegram', async () => {
    await pairChat();
    const { runId, approval } = await ask();
    const m = await card(approval.id);
    expect(m.chatId).toBe(OWNER.chatId);
    expect(m.text).toContain('Research is asking to go ahead');
    expect(m.text).toContain(approval.intention);
    if (approval.target) expect(m.text).toContain(`Touches: ${approval.target}`);
    expect(m.text).toContain('for an hour');
    expect(m.buttons.map((b) => b.text)).toEqual(['Approve', 'Deny', 'Open in Lobstack']);
    for (const b of m.buttons) expect(Buffer.byteLength(b.callback_data ?? '')).toBeLessThanOrEqual(64);

    const press = tg.press(m, 'Approve');
    await until(() => store.approvals.get(approval.id)?.state === 'granted');
    expect(decideCalls[0]).toEqual([approval.id, 'approve_once', undefined, { name: 'owner', role: 'admin', kind: 'owner' }, { kind: 'telegram', label: 'Telegram' }]);
    expect(store.approvals.get(approval.id)).toMatchObject({ decidedVia: 'telegram', decidedViaLabel: 'Telegram' });
    await until(() => tg.answer(press));
    expect(tg.answer(press)).toBe('Approved');
    await until(() => m.buttons.length === 0);
    expect(m.text).toMatch(/Approved from Telegram by @brandon\.$/);
    await orchestrator.waitFor(runId);
    expect(telegram.outIds()).toEqual([]);
  });

  it('Deny denies', async () => {
    await pairChat();
    const approval = raise();
    const m = await card(approval.id);
    tg.press(m, 'Deny');
    await until(() => store.approvals.get(approval.id)?.state === 'denied');
    expect(store.approvals.get(approval.id)?.decidedVia).toBe('telegram');
  });

  it('in a group, refuses a press from anyone but the person who paired', async () => {
    await pairChat({ chatId: -500, type: 'group' });
    expect(telegram.view().chat?.name).toBe('Ops');
    const approval = raise();
    const m = await card(approval.id);
    const press = tg.press(m, 'Approve', 3003);
    await until(() => tg.answer(press));
    expect(tg.answer(press)).toBe('Only @brandon can answer this.');
    expect(store.approvals.get(approval.id)?.state).toBe('pending');
    expect(decideCalls).toEqual([]);
  });

  it('refuses a forged button', async () => {
    await pairChat();
    const approval = raise();
    const m = await card(approval.id);
    const deny = m.buttons.find((b) => b.text === 'Deny')!.callback_data!;
    const press = tg.press(m, 'Deny', OWNER.userId, `a${deny.slice(1)}`);
    await until(() => tg.answer(press));
    expect(tg.answer(press)).toBe('That button isn’t one Lobstack sent.');
    expect(store.approvals.get(approval.id)?.state).toBe('pending');
  });

  it('shows a payment with no Approve button, and refuses an Approve for one even when signed', async () => {
    await pairChat();
    const approval = raise({ money: true });
    const m = await card(approval.id);
    expect(m.buttons.map((b) => b.text)).toEqual(['Deny', 'Open in Lobstack']);
    expect(m.text).toMatch(/This moves money\. You can deny it here; approve it on the computer\./);
    const secret = (JSON.parse((await vault.get('relay:telegram-approvals')).state!) as { secret: string }).secret;
    const deny = m.buttons.find((b) => b.text === 'Deny')!.callback_data!;
    const exp = parseInt(deny.split('.')[2]!, 36) * 1000;
    const press = tg.press(m, 'Approve', OWNER.userId, signPress(secret, 'approve', approval.id, exp, OWNER));
    await until(() => tg.answer(press));
    expect(tg.answer(press)).toBe('Payments are approved on the computer.');
    expect(store.approvals.get(approval.id)?.state).toBe('pending');
  });

  it('never asks Telegram from a scheduled run', async () => {
    await pairChat();
    const sent = tg.messages.length;
    raise({ initiator: 'routine' });
    await tick(40);
    expect(tg.messages.length).toBe(sent);
  });

  it('takes the buttons off when it is decided on the computer, and a late press says so', async () => {
    await pairChat();
    const approval = raise();
    const m = await card(approval.id);
    const approve = m.buttons.find((b) => b.text === 'Approve')!.callback_data!;
    await orchestrator.decideApproval(approval.id, 'deny');
    await until(() => m.buttons.length === 0);
    expect(m.text).toMatch(/Denied on the computer\.$/);
    const press = tg.press(m, 'Approve', OWNER.userId, approve);
    await until(() => tg.answer(press));
    expect(tg.answer(press)).toBe('This was already answered.');
  });

  it('expires with the phone’s window: the buttons come off, and a late press is told it is too late', async () => {
    await pairChat();
    window = '15m';
    const approval = raise();
    const m = await card(approval.id);
    expect(m.text).toContain('for 15 minutes');
    const approve = m.buttons.find((b) => b.text === 'Approve')!.callback_data!;
    const exp = parseInt(approve.split('.')[2]!, 36) * 1000;
    expect(exp - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(exp - Date.now()).toBeLessThanOrEqual(15 * 60_000);

    // Sixteen minutes on, a press that was already in flight.
    clock = Date.now() + 16 * 60_000;
    const press = tg.press(m, 'Approve', OWNER.userId, approve);
    await until(() => tg.answer(press));
    expect(tg.answer(press)).toMatch(/^Too late to answer here/);
    expect(store.approvals.get(approval.id)?.state).toBe('pending');
  });

  it('takes the buttons off when the time runs out', async () => {
    await pairChat();
    telegram.stop();
    telegram = await TelegramApprovals.open({ vault, api: () => tg.api, window: () => window, expiry: (c) => c + 150, pollWaitS: 1, retryMs: 20, lingerMs: 500 });
    telegram.attach({ id: 'ws1', store, bus, orchestrator });
    const approval = raise();
    const m = await card(approval.id);
    expect(telegram.outIds()).toEqual([approval.id]);
    await until(() => m.buttons.length === 0);
    expect(m.text).toMatch(/Time ran out to answer here\. It’s still waiting in Lobstack on your computer\.$/);
    expect(telegram.outIds()).toEqual([]);
    expect(store.approvals.get(approval.id)?.state).toBe('pending');
  });

  it('after a restart, takes the buttons off what the last run left out', async () => {
    await pairChat();
    const approval = raise();
    const m = await card(approval.id);
    telegram.stop();
    const next = await make();
    await next.start();
    expect(m.buttons).toEqual([]);
    expect(m.text).toMatch(/Lobstack restarted/);
    next.stop();
  });

  it('forgets the token, the chat and the key when Telegram is removed', async () => {
    await pairChat();
    const approval = raise();
    const m = await card(approval.id);
    expect(await telegram.remove()).toEqual({ bot: null, chat: null, pairing: null, problem: null });
    expect(await vault.get('relay:telegram-approvals')).toEqual({});
    await until(() => m.buttons.length === 0);
    expect(m.text).toMatch(/turned off/);
  });
});
