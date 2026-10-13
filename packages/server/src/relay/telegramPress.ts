import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/*
 * THE BUTTONS ON A TELEGRAM APPROVAL, AND WHY A PRESS CAN BE TRUSTED.
 *
 * A button's `callback_data` is the only thing Telegram hands back when it is
 * pressed, and anyone who can talk to the bot can send the bot any
 * `callback_data` they like. So the data is signed: an HMAC, under a key made
 * for this install and kept in the vault, over the verb, the approval id, the
 * moment the button stops working, and the chat and person it was sent to.
 *
 *   <verb>.<approval id>.<expires, unix seconds in base 36>.<mac>
 *
 * `a` approve, `d` deny, `o` open in Lobstack. Telegram allows 64 bytes; an
 * approval id is 24 characters, the expiry 7, and the MAC is the first 16
 * bytes of the HMAC in base64url (22), so a button is 57.
 *
 * A press counts only when all of these hold, checked here in this order:
 * the data has that shape; it came from the paired chat; it was pressed by
 * the paired person (in a group, nobody else's press counts, even on the same
 * message); the MAC matches; and it has not expired. Whether the approval is
 * still waiting is the caller's to check, against the store.
 */

export type PressVerb = 'approve' | 'deny' | 'open';

const VERB_CODE: Record<PressVerb, string> = { approve: 'a', deny: 'd', open: 'o' };
const CODE_VERB: Record<string, PressVerb> = { a: 'approve', d: 'deny', o: 'open' };
const DATA_RE = /^([ado])\.([A-Za-z0-9_]{1,40})\.([0-9a-z]{1,10})\.([A-Za-z0-9_-]{22})$/;
/** Telegram's limit on `callback_data`, in bytes. */
export const CALLBACK_DATA_MAX = 64;

export interface PressTarget {
  chatId: number;
  userId: number;
}

/** A fresh signing key for an install: 32 random bytes, hex. */
export function newPressSecret(): string {
  return randomBytes(32).toString('hex');
}

function mac(secret: string, code: string, approvalId: string, exp36: string, to: PressTarget): string {
  return createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(`lob-tg-1|${code}|${approvalId}|${exp36}|${to.chatId}|${to.userId}`)
    .digest()
    .subarray(0, 16)
    .toString('base64url');
}

/** The `callback_data` for one button. Throws if it would not fit Telegram's 64 bytes. */
export function signPress(secret: string, verb: PressVerb, approvalId: string, expiresAtMs: number, to: PressTarget): string {
  const code = VERB_CODE[verb];
  const exp36 = Math.floor(expiresAtMs / 1000).toString(36);
  const data = `${code}.${approvalId}.${exp36}.${mac(secret, code, approvalId, exp36, to)}`;
  if (!DATA_RE.test(data) || Buffer.byteLength(data) > CALLBACK_DATA_MAX) {
    throw new Error('That approval id does not fit in a Telegram button.');
  }
  return data;
}

export type PressCheck =
  | { ok: true; verb: PressVerb; approvalId: string; expiresAtMs: number }
  | { ok: false; reason: 'malformed' | 'wrong_chat' | 'wrong_user' | 'bad_signature' | 'expired'; approvalId?: string };

/**
 * Is this press one to act on? `from` is where Telegram says it came from;
 * `paired` is the chat and person kept in the vault.
 */
export function checkPress(opts: {
  data: unknown;
  secret: string;
  from: { chatId: number | null; userId: number | null };
  paired: PressTarget;
  now: number;
}): PressCheck {
  const m = typeof opts.data === 'string' ? DATA_RE.exec(opts.data) : null;
  if (!m) return { ok: false, reason: 'malformed' };
  const [, code, approvalId, exp36, given] = m as unknown as [string, string, string, string, string];
  if (opts.from.chatId === null || opts.from.chatId !== opts.paired.chatId) return { ok: false, reason: 'wrong_chat', approvalId };
  if (opts.from.userId === null || opts.from.userId !== opts.paired.userId) return { ok: false, reason: 'wrong_user', approvalId };
  const want = Buffer.from(mac(opts.secret, code, approvalId, exp36, opts.paired));
  const got = Buffer.from(given);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, reason: 'bad_signature', approvalId };
  const expiresAtMs = parseInt(exp36, 36) * 1000;
  if (!Number.isFinite(expiresAtMs) || opts.now >= expiresAtMs) return { ok: false, reason: 'expired', approvalId };
  return { ok: true, verb: CODE_VERB[code]!, approvalId, expiresAtMs };
}
