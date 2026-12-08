import { randomInt, timingSafeEqual } from 'node:crypto';
import {
  ErrorCodes,
  ProtocolError,
  relayExpiry,
  type Approval,
  type Caller,
  type PhoneWindow,
  type Run,
  type TelegramApprovalsView,
} from '@harness/core';
import { isTelegramToken } from '../builtin/messaging.js';
import { log } from '../logger.js';
import type { SecretVault } from '../vault.js';
import type { RelayWorkspace } from './service.js';
import { TelegramApiError, type TelegramBotApi } from './telegramApi.js';
import { checkPress, newPressSecret, signPress, type PressTarget } from './telegramPress.js';
import { isFromSync } from '../bus.js';

/*
 * APPROVE FROM TELEGRAM.
 *
 * The same job as the phone relay (./service.ts), through a Telegram bot the
 * person made with @BotFather. When a bot here stops to ask, a message goes
 * to the one chat paired in Settings, saying which bot, what it wants to do
 * and what it will touch, with Approve, Deny and Open in Lobstack under it.
 * A press goes through `Orchestrator.decideApproval` like a click on the
 * desktop, with `via` Telegram, so the trail reads "Approved from Telegram".
 *
 * THE RULES THIS FILE KEEPS (the phone's, and two of Telegram's own)
 *
 *   - Nothing is sent anywhere until a token is saved, and no approval goes
 *     out until a chat is paired. Pairing is the person sending the bot a code
 *     Settings shows; the chat it came from, and the person who sent it, are
 *     what is kept.
 *   - Inbound is long-polling `getUpdates` from here: no public URL, no
 *     webhook. It runs only while pairing, while a message is out, and for a
 *     little after, so a late press can still be told it is late.
 *   - A press counts only if its button is signed by this install (HMAC, key
 *     in the vault), it came from the paired chat, it was pressed by the
 *     paired person -- in a group, nobody else's press counts -- its time has
 *     not run out, and the approval is still waiting (./telegramPress.ts).
 *   - Payments are shown, with no Approve button; approve them on the
 *     computer. A forged Approve on a payment is refused here as well.
 *   - Scheduled runs never ask Telegram.
 *   - "Allow in this conversation" is not offered.
 *   - A message loses its buttons the moment its approval is decided
 *     anywhere, its run ends, or its time runs out -- the same window the
 *     phone uses.
 *   - The token is kept in the vault, never logged, never sent back to a
 *     window. Settings only ever sees the bot's @name.
 */

const VAULT_REF = 'relay:telegram-approvals';
const PAIRING_TTL_MS = 10 * 60_000;
/** After the last message is closed, keep listening this long for a late press. */
const LINGER_MS = 2 * 60_000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_SEEN = 2000;
const TEXT_MAX = 3500;

interface Paired {
  chatId: number;
  userId: number;
  chatName: string;
  person: string;
  pairedAt: string;
}

interface StoredState {
  v: 1;
  token: string | null;
  bot: string | null;
  secret: string | null;
  paired: Paired | null;
  /** Messages with buttons when the daemon last ran, so a restart can take the buttons off. */
  outstanding: Array<{ chatId: number; messageId: number; text: string }>;
}

const EMPTY: StoredState = { v: 1, token: null, bot: null, secret: null, paired: null, outstanding: [] };

interface Out {
  approvalId: string;
  workspaceId: string;
  runId: string;
  chatId: number;
  messageId: number;
  text: string;
  money: boolean;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface TgUser {
  id: number;
  is_bot?: boolean;
  username?: string;
  first_name?: string;
  last_name?: string;
}
interface TgChat {
  id: number;
  type: string;
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}
interface TgUpdate {
  update_id: number;
  message?: { message_id: number; chat: TgChat; from?: TgUser; text?: string };
  callback_query?: { id: string; from: TgUser; message?: { message_id: number; chat: TgChat }; data?: string };
}

export interface TelegramApprovalsOptions {
  vault: SecretVault;
  /** A Bot API client for a token. Tests pass a fake; the product passes `telegramBotApi`. */
  api: (token: string) => TelegramBotApi;
  /** How long a request can be answered away from the computer: the phone's window. */
  window: () => PhoneWindow;
  /** Who a press answers as: the daemon's owner, as for the phone. */
  owner?: () => Caller | undefined;
  /** Something Settings draws changed. */
  onChange?: () => void;
  /** With a public URL, Open in Lobstack is a link to the thread; without, a press says where to look. */
  publicUrl?: string | null;
  now?: () => number;
  /** When a request sent now stops being answerable here. The phone's window; a test makes it short. */
  expiry?: (createdAt: number) => number;
  /** Seconds each long-poll holds. 25 in the product. */
  pollWaitS?: number;
  retryMs?: number;
  lingerMs?: number;
}

export class TelegramApprovals {
  private state: StoredState;
  private readonly workspaces = new Map<string, RelayWorkspace>();
  private readonly out = new Map<string, Out>();
  private readonly seenPresses = new Set<string>();
  private readonly applying = new Set<string>();
  private pairing: { code: string; link: string; expiresAt: number } | null = null;
  private problem: string | null = null;
  private offset = 0;
  private polling = false;
  private stopped = false;
  private lingerUntil = 0;
  private abort = new AbortController();
  private readonly now: () => number;
  private readonly pollWaitS: number;
  private readonly retryMs: number;
  private readonly lingerMs: number;

  /** Made by `open`, which reads the saved state first: reading the vault takes an `await`, and a constructor cannot wait. */
  private constructor(private readonly opts: TelegramApprovalsOptions, state: StoredState) {
    this.now = opts.now ?? (() => Date.now());
    this.pollWaitS = opts.pollWaitS ?? 25;
    this.retryMs = opts.retryMs ?? 5000;
    this.lingerMs = opts.lingerMs ?? LINGER_MS;
    this.state = state;
  }

  /** Telegram approvals, with the bot and chat the vault holds. */
  static async open(opts: TelegramApprovalsOptions): Promise<TelegramApprovals> {
    return new TelegramApprovals(opts, await TelegramApprovals.load(opts.vault));
  }

  /* ---------------------------------------------------------------- */
  /* Persistence and the view                                          */
  /* ---------------------------------------------------------------- */

  private static async load(vault: SecretVault): Promise<StoredState> {
    try {
      const raw = (await vault.get(VAULT_REF)).state;
      if (!raw) return { ...EMPTY };
      const s = JSON.parse(raw) as Partial<StoredState>;
      return {
        v: 1,
        token: typeof s.token === 'string' ? s.token : null,
        bot: typeof s.bot === 'string' ? s.bot : null,
        secret: typeof s.secret === 'string' ? s.secret : null,
        paired: s.paired && typeof s.paired.chatId === 'number' && typeof s.paired.userId === 'number' ? s.paired : null,
        outstanding: Array.isArray(s.outstanding) ? s.outstanding : [],
      };
    } catch {
      log().warn('telegram-approvals', 'the saved Telegram pairing could not be read; starting with none');
      return { ...EMPTY };
    }
  }

  /**
   * Write the state as it is at this call. The vault applies writes in the
   * order they were made (vault.ts), so a later save is never overwritten by
   * an earlier one, awaited or not.
   */
  private save(): Promise<void> {
    this.state.outstanding = [...this.out.values()].map((o) => ({ chatId: o.chatId, messageId: o.messageId, text: o.text }));
    if (!this.state.token) return this.opts.vault.remove(VAULT_REF);
    return this.opts.vault.put(VAULT_REF, { state: JSON.stringify(this.state) });
  }

  /** `save`, from a timer or an event handler that has nobody to hand a failure to. */
  private saveSoon(): void {
    this.save().catch((err: unknown) => log().error('telegram-approvals', 'the Telegram pairing could not be saved', { err }));
  }

  view(): TelegramApprovalsView {
    const p = this.state.paired;
    return {
      bot: this.state.token ? this.state.bot : null,
      chat: p ? { name: p.chatName, person: p.person, pairedAt: p.pairedAt } : null,
      pairing: this.pairing ? { code: this.pairing.code, link: this.pairing.link, expiresAt: new Date(this.pairing.expiresAt).toISOString() } : null,
      problem: this.problem,
    };
  }

  private changed(): void {
    this.opts.onChange?.();
  }

  private api(): TelegramBotApi | null {
    return this.state.token ? this.opts.api(this.state.token) : null;
  }

  /* ---------------------------------------------------------------- */
  /* Settings                                                          */
  /* ---------------------------------------------------------------- */

  /**
   * Save a token (or, with '', use the saved one), check it with Telegram, and
   * show a code to send the bot. A different bot starts over: new key, no chat.
   */
  async connect(rawToken: string): Promise<TelegramApprovalsView> {
    const token = rawToken.trim() || this.state.token || '';
    if (!token) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Paste the bot token from @BotFather.');
    if (!isTelegramToken(token)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That doesn’t look like a bot token. It looks like 123456789:AA… and comes from @BotFather.');
    }
    let me: { username?: string; is_bot?: boolean };
    try {
      me = await this.opts.api(token).call<{ username?: string; is_bot?: boolean }>('getMe', {});
    } catch (err) {
      this.problem = this.say(err);
      this.changed();
      return this.view();
    }
    if (!me?.username) {
      this.problem = 'Telegram didn’t say which bot that token belongs to.';
      this.changed();
      return this.view();
    }
    if (token !== this.state.token) {
      this.closeAll('Lobstack approvals moved to another bot.');
      this.state = { ...EMPTY, token, secret: newPressSecret() };
      this.offset = 0;
      // A long-poll in flight belongs to the old bot.
      this.abort.abort();
      this.abort = new AbortController();
    }
    this.state.bot = `@${me.username}`;
    this.state.secret ??= newPressSecret();
    await this.save();
    this.problem = null;
    const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    this.pairing = { code, link: `https://t.me/${me.username}?start=${code}`, expiresAt: this.now() + PAIRING_TTL_MS };
    this.changed();
    this.ensurePolling();
    return this.view();
  }

  /** Approvals with a message out in Telegram right now, for "also sent to" on the card. */
  outIds(): string[] {
    return [...this.out.keys()];
  }

  cancelPairing(): TelegramApprovalsView {
    this.pairing = null;
    this.changed();
    return this.view();
  }

  /** Forget the token, the chat and the key. Buttons already out stop working with the key. */
  async remove(): Promise<TelegramApprovalsView> {
    this.closeAll('Lobstack approvals were turned off for this chat.');
    this.state = { ...EMPTY };
    this.pairing = null;
    this.problem = null;
    await this.save();
    this.abort.abort();
    this.abort = new AbortController();
    this.changed();
    return this.view();
  }

  /* ---------------------------------------------------------------- */
  /* Workspaces                                                        */
  /* ---------------------------------------------------------------- */

  attach(ws: RelayWorkspace): () => void {
    this.workspaces.set(ws.id, ws);
    const off = ws.bus.onAny((event, data) => {
      if (isFromSync(data)) return; // Work done on another computer (account sync): not this one's to act on.
      if (event === 'approval.requested') void this.send(ws, (data as { approval: Approval }).approval);
      else if (event === 'approval.resolved') this.resolved((data as { approval: Approval }).approval);
      else if (event === 'run.updated') this.runChanged((data as { run: Run }).run);
    });
    return () => {
      off();
      this.workspaces.delete(ws.id);
    };
  }

  /** At daemon start: a restart ends every pending approval, so take the buttons off what was left out. */
  async start(): Promise<void> {
    const left = this.state.outstanding;
    if (left.length === 0) return;
    const api = this.api();
    this.state.outstanding = [];
    await this.save();
    if (!api) return;
    for (const m of left) await this.close(api, m.chatId, m.messageId, m.text, 'Lobstack restarted, so this is no longer waiting.');
  }

  stop(): void {
    this.stopped = true;
    this.abort.abort();
    for (const o of this.out.values()) if (o.timer) clearTimeout(o.timer);
  }

  /* ---------------------------------------------------------------- */
  /* Messages out                                                      */
  /* ---------------------------------------------------------------- */

  private async send(ws: RelayWorkspace, approval: Approval): Promise<void> {
    const paired = this.state.paired;
    const secret = this.state.secret;
    const api = this.api();
    if (this.stopped || !paired || !secret || !api || approval.state !== 'pending') return;
    // A scheduled run never asks away from the computer. It refuses risky steps on its own.
    if (approval.initiator === 'routine') return;
    if (this.out.has(approval.id)) return;

    const bot = ws.store.bots.get(approval.botId);
    const money = parseJson(approval.detailJson).movesMoney === true;
    const expiresAt = this.opts.expiry ? this.opts.expiry(this.now()) : relayExpiry(this.opts.window(), this.now());
    const to: PressTarget = { chatId: paired.chatId, userId: paired.userId };
    const text = messageText({
      bot: bot?.name ?? 'An agent',
      intention: approval.intention,
      target: approval.target,
      detail: approval.detail,
      money,
      window: this.opts.window(),
    });
    let keyboard: Array<Array<Record<string, string>>>;
    try {
      const open: Record<string, string> = this.opts.publicUrl
        ? { text: 'Open in Lobstack', url: `${this.opts.publicUrl.replace(/\/+$/, '')}/?thread=${encodeURIComponent(approval.threadId)}` }
        : { text: 'Open in Lobstack', callback_data: signPress(secret, 'open', approval.id, expiresAt, to) };
      const deny = { text: 'Deny', callback_data: signPress(secret, 'deny', approval.id, expiresAt, to) };
      keyboard = money
        ? [[deny], [open]]
        : [[{ text: 'Approve', callback_data: signPress(secret, 'approve', approval.id, expiresAt, to) }, deny], [open]];
    } catch (err) {
      log().warn('telegram-approvals', 'an approval could not be put on Telegram buttons', { reason: (err as Error).message });
      return;
    }

    let sent: { message_id: number };
    try {
      sent = await api.call<{ message_id: number }>('sendMessage', {
        chat_id: paired.chatId,
        text,
        reply_markup: { inline_keyboard: keyboard },
        link_preview_options: { is_disabled: true },
      });
    } catch (err) {
      this.problem = this.say(err);
      log().warn('telegram-approvals', 'an approval could not be sent to Telegram', { reason: this.problem });
      this.changed();
      return;
    }
    // Decided while the send was in flight: take the buttons straight back.
    if (ws.store.approvals.get(approval.id)?.state !== 'pending') {
      await this.close(api, paired.chatId, sent.message_id, text, closedWords(ws.store.approvals.get(approval.id)));
      return;
    }
    if (this.problem) {
      this.problem = null;
      this.changed();
    }
    const o: Out = {
      approvalId: approval.id,
      workspaceId: ws.id,
      runId: approval.runId,
      chatId: paired.chatId,
      messageId: sent.message_id,
      text,
      money,
      expiresAt,
      timer: null,
    };
    const t = setTimeout(() => this.finish(approval.id, 'Time ran out to answer here. It’s still waiting in Lobstack on your computer.'), Math.max(0, expiresAt - this.now()));
    t.unref?.();
    o.timer = t;
    this.out.set(approval.id, o);
    await this.save();
    this.ensurePolling();
  }

  /** Take one message's buttons off and say why. */
  private finish(approvalId: string, why: string): void {
    const o = this.out.get(approvalId);
    if (!o) return;
    if (o.timer) clearTimeout(o.timer);
    this.out.delete(approvalId);
    this.lingerUntil = this.now() + this.lingerMs;
    this.saveSoon();
    const api = this.api();
    if (api) void this.close(api, o.chatId, o.messageId, o.text, why);
  }

  private closeAll(why: string): void {
    for (const id of [...this.out.keys()]) this.finish(id, why);
  }

  private async close(api: TelegramBotApi, chatId: number, messageId: number, text: string, why: string): Promise<void> {
    try {
      // No reply_markup: Telegram takes the buttons off.
      await api.call('editMessageText', { chat_id: chatId, message_id: messageId, text: `${text}\n\n${why}`, link_preview_options: { is_disabled: true } });
    } catch (err) {
      log().info('telegram-approvals', 'could not update a Telegram approval message', { reason: this.say(err) });
    }
  }

  private resolved(approval: Approval): void {
    if (!this.out.has(approval.id) || this.applying.has(approval.id)) return;
    this.finish(approval.id, closedWords(approval));
  }

  private runChanged(run: Run): void {
    if (run.status === 'running' || run.status === 'awaiting_approval' || run.status === 'queued') return;
    for (const [id, o] of [...this.out]) if (o.runId === run.id) this.finish(id, 'The run ended before an answer.');
  }

  /* ---------------------------------------------------------------- */
  /* Listening                                                         */
  /* ---------------------------------------------------------------- */

  private wanted(): boolean {
    if (this.stopped || !this.state.token) return false;
    // An expired pairing still counts: the loop is what clears it and says so.
    if (this.pairing) return true;
    return this.out.size > 0 || this.now() < this.lingerUntil;
  }

  private ensurePolling(): void {
    if (this.polling || !this.wanted()) return;
    this.polling = true;
    void this.pollLoop().finally(() => {
      this.polling = false;
      // Something new may have arrived as the loop was deciding to stop.
      if (this.wanted()) this.ensurePolling();
    });
  }

  private async pollLoop(): Promise<void> {
    while (this.wanted()) {
      if (this.pairing && this.now() >= this.pairing.expiresAt) {
        this.pairing = null;
        this.problem = 'Time ran out before the code arrived. Try again.';
        this.changed();
      }
      const api = this.api();
      if (!api) return;
      const signal = this.abort.signal;
      let updates: TgUpdate[];
      try {
        updates = await api.call<TgUpdate[]>(
          'getUpdates',
          { offset: this.offset, timeout: this.pollWaitS, allowed_updates: ['message', 'callback_query'] },
          { signal, timeoutMs: (this.pollWaitS + 10) * 1000 },
        );
      } catch (err) {
        if (this.stopped || signal.aborted) return;
        const why = this.say(err);
        if (why !== this.problem) {
          this.problem = why;
          this.changed();
        }
        log().warn('telegram-approvals', 'waiting for Telegram failed; trying again', { reason: why });
        if (err instanceof TelegramApiError && (err.code === 401 || err.code === 404)) return;
        await sleep(this.retryMs);
        continue;
      }
      if (!Array.isArray(updates)) continue;
      for (const u of updates) {
        if (typeof u?.update_id !== 'number') continue;
        this.offset = Math.max(this.offset, u.update_id + 1);
        try {
          if (u.callback_query) await this.press(api, u.callback_query);
          else if (u.message) await this.message(api, u.message);
        } catch (err) {
          log().warn('telegram-approvals', 'a Telegram update could not be handled', { reason: this.say(err) });
        }
      }
    }
  }

  /** While pairing: the code, sent by a person, from the chat to pair. */
  private async message(api: TelegramBotApi, m: NonNullable<TgUpdate['message']>): Promise<void> {
    const p = this.pairing;
    if (!p || this.now() >= p.expiresAt || !m.from || m.from.is_bot) return;
    const hit = /^\/start(?:@\w+)?\s+([A-Za-z0-9]{1,64})\s*$/.exec(m.text ?? '');
    if (!hit || !sameCode(hit[1]!, p.code)) return;
    const paired: Paired = {
      chatId: m.chat.id,
      userId: m.from.id,
      chatName: chatName(m.chat),
      person: personName(m.from),
      pairedAt: new Date(this.now()).toISOString(),
    };
    // A new chat: whatever is out goes with the old one.
    if (this.state.paired && this.state.paired.chatId !== paired.chatId) this.closeAll('Lobstack approvals moved to another chat.');
    this.state.paired = paired;
    this.pairing = null;
    this.problem = null;
    await this.save();
    this.changed();
    try {
      await api.call('sendMessage', {
        chat_id: paired.chatId,
        text:
          m.chat.type === 'private'
            ? 'Paired with Lobstack. When an agent needs your approval, it will ask here.'
            : `Paired with Lobstack. Approval requests will come to this chat, and only ${paired.person} can answer them.`,
      });
    } catch (err) {
      log().info('telegram-approvals', 'could not say hello in the paired chat', { reason: this.say(err) });
    }
  }

  /** A button. Check it, act on it through the orchestrator, and say what happened. */
  private async press(api: TelegramBotApi, cq: NonNullable<TgUpdate['callback_query']>): Promise<void> {
    const reply = (text: string) =>
      api.call('answerCallbackQuery', { callback_query_id: cq.id, text: text.slice(0, 200) }).catch(() => undefined);
    if (this.seenPresses.has(cq.id)) return;
    this.remember(cq.id);

    const paired = this.state.paired;
    const secret = this.state.secret;
    if (!paired || !secret) {
      await reply('This chat isn’t paired with Lobstack.');
      return;
    }
    const check = checkPress({
      data: cq.data,
      secret,
      from: { chatId: cq.message?.chat.id ?? null, userId: cq.from?.id ?? null },
      paired: { chatId: paired.chatId, userId: paired.userId },
      now: this.now(),
    });
    if (!check.ok) {
      log().info('telegram-approvals', 'refused a Telegram button press', { reason: check.reason });
      await reply(REFUSALS[check.reason].replace('{person}', paired.person));
      return;
    }
    const o = this.out.get(check.approvalId);
    const ws = o ? this.workspaces.get(o.workspaceId) : undefined;
    const approval = ws?.store.approvals.get(check.approvalId) ?? this.findApproval(check.approvalId);
    if (approval && approval.state !== 'pending') {
      await reply(approval.state === 'expired' ? 'The run ended before an answer.' : 'This was already answered.');
      return;
    }
    if (!o || !ws || !approval) {
      await reply('This is no longer waiting here. Answer it in Lobstack on your computer.');
      return;
    }
    if (check.verb === 'open') {
      await reply('It’s waiting in Lobstack on your computer.');
      return;
    }
    if (check.verb === 'approve' && o.money) {
      await reply('Payments are approved on the computer.');
      return;
    }
    if (this.applying.has(check.approvalId)) return;
    this.applying.add(check.approvalId);
    try {
      await ws.orchestrator.decideApproval(
        check.approvalId,
        check.verb === 'approve' ? 'approve_once' : 'deny',
        undefined,
        this.opts.owner?.(),
        { kind: 'telegram', label: 'Telegram' },
      );
    } catch (err) {
      const why = err instanceof ProtocolError && err.code === ErrorCodes.FORBIDDEN ? err.message : 'This was already answered.';
      await reply(why);
      return;
    } finally {
      this.applying.delete(check.approvalId);
    }
    const word = check.verb === 'approve' ? 'Approved' : 'Denied';
    await reply(word);
    this.finish(check.approvalId, `${word} from Telegram by ${paired.person}.`);
  }

  /** A late press: the message is closed, but the approval is still in some workspace's store. */
  private findApproval(id: string): Approval | undefined {
    for (const ws of this.workspaces.values()) {
      const a = ws.store.approvals.get(id);
      if (a) return a;
    }
    return undefined;
  }

  private remember(id: string): void {
    this.seenPresses.add(id);
    if (this.seenPresses.size > MAX_SEEN) {
      const first = this.seenPresses.values().next().value;
      if (first !== undefined) this.seenPresses.delete(first);
    }
  }

  /** A Telegram failure as a sentence a person can act on. Never contains the token. */
  private say(err: unknown): string {
    if (err instanceof TelegramApiError) {
      if (err.code === 401 || err.code === 404) return 'Telegram refused the bot token. Check it with @BotFather.';
      if (err.code === 409) {
        return /webhook/i.test(err.message)
          ? 'This bot has a webhook set, so Lobstack can’t hear its buttons. Use a bot made just for approvals.'
          : 'Something else is reading this bot’s messages. Use a bot made just for Lobstack approvals.';
      }
      if (err.code === 403) return 'The bot can’t post in the paired chat any more. Pair it again.';
      if (err.code === 429) return 'Telegram is slowing this bot down. It will try again shortly.';
      return err.code === 0 ? err.message : `Telegram said: ${err.message}`;
    }
    return 'Something went wrong talking to Telegram.';
  }
}

const REFUSALS: Record<'malformed' | 'wrong_chat' | 'wrong_user' | 'bad_signature' | 'expired', string> = {
  malformed: 'That button isn’t one Lobstack sent.',
  bad_signature: 'That button isn’t one Lobstack sent.',
  wrong_chat: 'This chat isn’t the one paired with Lobstack.',
  wrong_user: 'Only {person} can answer this.',
  expired: 'Too late to answer here. It’s still waiting in Lobstack on your computer.',
};

function closedWords(a: Approval | undefined): string {
  if (!a) return 'This is no longer waiting.';
  if (a.state === 'granted') return 'Approved on the computer.';
  if (a.state === 'denied') return 'Denied on the computer.';
  if (a.state === 'expired') return 'The run ended before an answer.';
  return 'This is no longer waiting.';
}

const WINDOW_WORDS: Record<PhoneWindow, string> = {
  '15m': 'for 15 minutes',
  '1h': 'for an hour',
  '4h': 'for 4 hours',
  run: 'until the run ends',
};

/** The message: the bot, what it wants to do, what it will touch. Plain text; Telegram shows it as written. */
export function messageText(a: { bot: string; intention: string; target: string; detail: string; money: boolean; window: PhoneWindow }): string {
  const lines = [`${a.bot} is asking to go ahead`, '', a.intention.trim()];
  if (a.target.trim()) lines.push(`Touches: ${a.target.trim()}`);
  const detail = a.detail.trim();
  if (detail) lines.push('', detail.length > 600 ? `${detail.slice(0, 600)}…` : detail);
  lines.push('');
  if (a.money) lines.push('This moves money. You can deny it here; approve it on the computer.');
  lines.push(`You can answer here ${WINDOW_WORDS[a.window]}.`);
  const text = lines.join('\n');
  return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}…` : text;
}

function sameCode(a: string, b: string): boolean {
  const x = Buffer.from(a.toUpperCase());
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function chatName(c: TgChat): string {
  if (c.type === 'private') return 'Your private chat with the bot';
  return c.title ?? (c.username ? `@${c.username}` : 'A group');
}

function personName(u: TgUser): string {
  return u.username ? `@${u.username}` : [u.first_name, u.last_name].filter(Boolean).join(' ') || 'the person who paired';
}

function parseJson(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => {
    const t = setTimeout(r, ms);
    t.unref?.();
  });
}
