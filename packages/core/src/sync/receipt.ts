/*
 * SHARED RECEIPTS -- THE CRYPTOGRAPHY AND THE SNAPSHOT.
 *
 * "Copy link" on a receipt puts a read-only copy of it on lobstack.ai that
 * only people in the receipt's shared workspace can open, and that Lobstack
 * itself cannot read (approved design, 2026-12-15):
 *
 *   - The app builds a snapshot: the receipt's title, its steps in plain words
 *     (never a tool's raw input or output), who approved what and when, the
 *     agent, what it ran on, what it changed, the cost, the time and the
 *     workspace's name. `checkReceiptSnapshot` takes exactly those fields and
 *     nothing else, so a field added by mistake cannot ride along.
 *   - It is sealed with a FRESH random 256-bit key (AES-256-GCM, a random
 *     96-bit IV, the 128-bit tag), padded to the account-sync buckets so its
 *     length says little. The associated data names the version and the shared
 *     workspace, so a copy moved to another workspace does not open.
 *   - Only the ciphertext and the IV are uploaded. The key goes in the link's
 *     FRAGMENT (`https://www.lobstack.ai/r/<id>#k=<key>`), which a browser never
 *     sends to a server, so lobstack.ai stores a receipt it cannot open.
 *
 * SAME RULES AS ./crypto.ts, ON PURPOSE. The website copies this file
 * verbatim (to src/lib/sync/receipt.ts, beside its copy of ./crypto.ts) and
 * opens receipts with it in the browser. So it imports nothing but ./crypto
 * and the relay protocol, uses only `globalThis.crypto` (WebCrypto), and is
 * plain TypeScript the website's ES2017 build accepts.
 *
 * Every function that can fail throws a ReceiptError with a code.
 */
import { base64urlDecode, base64urlEncode, utf8 } from '../relay/protocol';
import { isSyncSecret, newSyncSecret, padPlaintext, unpadPlaintext } from './crypto';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

export const RECEIPT_SHARE_VERSION = 1 as const;
/** Associated data prefix: `lobstack-receipt-v1|<shared workspace id>`. */
export const RECEIPT_AAD_TAG = 'lobstack-receipt-v1';
/** How long a link works. */
export const RECEIPT_SHARE_TTL_MS = 30 * 24 * 60 * 60_000;
/** The most ciphertext (tag included) lobstack.ai keeps for one receipt. */
export const RECEIPT_MAX_CIPHERTEXT_BYTES = 256 * 1024;
/** A receipt id: 128 random bits, base64url (22 characters). lobstack.ai mints it. */
export const RECEIPT_ID_RE = /^[A-Za-z0-9_-]{22}$/;
/** A shared workspace id (`shared_workspaces.id`). */
export const RECEIPT_WORKSPACE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const IV_RE = /^[A-Za-z0-9_-]{16}$/;
const MAX_STEPS = 200;
const MAX_APPROVALS = 200;
const MAX_LINE = 2_000;
const MAX_SHORT = 200;

export type ReceiptErrorCode = 'bad_input' | 'bad_key' | 'too_big' | 'open_failed';

export class ReceiptError extends Error {
  constructor(
    readonly code: ReceiptErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ReceiptError';
  }
}

/* ------------------------------------------------------------------ */
/* The snapshot                                                        */
/* ------------------------------------------------------------------ */

/** One numbered step, as the receipt says it. */
export interface ReceiptSnapshotStep {
  title: string;
  /** One more line, or null. */
  detail: string | null;
  failed: boolean;
  /** "Approved by Brandon · 2:41 PM" under a step that asked; `yes` draws it gold in the app. */
  said: { text: string; yes: boolean } | null;
}

/** One approval the run asked for: who answered, and when. */
export interface ReceiptSnapshotApproval {
  state: 'granted' | 'denied' | 'expired' | 'pending';
  /** "Brandon", "its settings"; null when nobody answered. */
  by: string | null;
  /** ISO time it was answered, or null. */
  at: string | null;
}

/** What a shared receipt holds. Nothing else is ever sealed. */
export interface ReceiptSnapshot {
  v: typeof RECEIPT_SHARE_VERSION;
  title: string;
  /** "What Ledger did, what it changed, and who said yes." */
  intro: string;
  steps: ReceiptSnapshotStep[];
  approvals: ReceiptSnapshotApproval[];
  /** "Ledger · Finance" */
  agent: string;
  /** "Lobstack", "Claude Code" */
  runtime: string;
  /** "1 new spreadsheet" */
  changed: string;
  /** "1 asked · 1 approved" */
  approvalsLine: string;
  /** "$0.02" */
  cost: string;
  /** "Dec 15, 2:41 PM · 14 seconds" */
  time: string;
  /** ISO time the run ended (or started). */
  ranAt: string;
  /** The shared workspace's name: "Northwind". */
  workspace: string;
}

function plain(x: unknown): x is Record<string, unknown> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const proto = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null;
}

function onlyKeys(o: Record<string, unknown>, keys: readonly string[], what: string): void {
  for (const k of Object.keys(o)) {
    if (!keys.includes(k)) throw new ReceiptError('bad_input', `${what} has a field a receipt does not carry: ${k}`);
  }
}

function text(v: unknown, max: number, what: string): string {
  if (typeof v !== 'string' || v.length > max) throw new ReceiptError('bad_input', `${what} must be text of at most ${max} characters.`);
  return v;
}

function textOrNull(v: unknown, max: number, what: string): string | null {
  return v === null ? null : text(v, max, what);
}

function isoOrNull(v: unknown, what: string): string | null {
  if (v === null) return null;
  const s = text(v, 40, what);
  if (Number.isNaN(Date.parse(s))) throw new ReceiptError('bad_input', `${what} must be a time.`);
  return s;
}

const STEP_KEYS = ['title', 'detail', 'failed', 'said'] as const;
const APPROVAL_KEYS = ['state', 'by', 'at'] as const;
const SNAPSHOT_KEYS = [
  'v', 'title', 'intro', 'steps', 'approvals', 'agent', 'runtime', 'changed', 'approvalsLine', 'cost', 'time', 'ranAt', 'workspace',
] as const;
const STATES = ['granted', 'denied', 'expired', 'pending'] as const;

/**
 * The snapshot exactly as a receipt may carry it, or a ReceiptError. Rebuilt
 * field by field, so what comes back has no field the type does not name.
 */
export function checkReceiptSnapshot(x: unknown): ReceiptSnapshot {
  if (!plain(x)) throw new ReceiptError('bad_input', 'A receipt is an object.');
  onlyKeys(x, SNAPSHOT_KEYS, 'The receipt');
  if (x.v !== RECEIPT_SHARE_VERSION) throw new ReceiptError('bad_input', 'Not a version 1 receipt.');
  if (!Array.isArray(x.steps) || x.steps.length > MAX_STEPS) throw new ReceiptError('bad_input', `A receipt has at most ${MAX_STEPS} steps.`);
  if (!Array.isArray(x.approvals) || x.approvals.length > MAX_APPROVALS) {
    throw new ReceiptError('bad_input', `A receipt has at most ${MAX_APPROVALS} approvals.`);
  }
  const steps = x.steps.map((s, i): ReceiptSnapshotStep => {
    if (!plain(s)) throw new ReceiptError('bad_input', `Step ${i + 1} is not an object.`);
    onlyKeys(s, STEP_KEYS, `Step ${i + 1}`);
    if (typeof s.failed !== 'boolean') throw new ReceiptError('bad_input', `Step ${i + 1} must say whether it failed.`);
    let said: ReceiptSnapshotStep['said'] = null;
    if (s.said !== null) {
      if (!plain(s.said)) throw new ReceiptError('bad_input', `Step ${i + 1}'s approval line is not an object.`);
      onlyKeys(s.said, ['text', 'yes'], `Step ${i + 1}'s approval line`);
      if (typeof s.said.yes !== 'boolean') throw new ReceiptError('bad_input', `Step ${i + 1}'s approval line must say yes or no.`);
      said = { text: text(s.said.text, MAX_SHORT, `Step ${i + 1}'s approval line`), yes: s.said.yes };
    }
    return {
      title: text(s.title, MAX_LINE, `Step ${i + 1}'s title`),
      detail: textOrNull(s.detail, MAX_LINE, `Step ${i + 1}'s detail`),
      failed: s.failed,
      said,
    };
  });
  const approvals = x.approvals.map((a, i): ReceiptSnapshotApproval => {
    if (!plain(a)) throw new ReceiptError('bad_input', `Approval ${i + 1} is not an object.`);
    onlyKeys(a, APPROVAL_KEYS, `Approval ${i + 1}`);
    if (typeof a.state !== 'string' || !(STATES as readonly string[]).includes(a.state)) {
      throw new ReceiptError('bad_input', `Approval ${i + 1} has no state.`);
    }
    return {
      state: a.state as ReceiptSnapshotApproval['state'],
      by: textOrNull(a.by, MAX_SHORT, `Approval ${i + 1}'s answerer`),
      at: isoOrNull(a.at, `Approval ${i + 1}'s time`),
    };
  });
  const ranAt = isoOrNull(x.ranAt, 'The run time');
  if (ranAt === null) throw new ReceiptError('bad_input', 'A receipt says when the run was.');
  return {
    v: RECEIPT_SHARE_VERSION,
    title: text(x.title, MAX_SHORT, 'The title'),
    intro: text(x.intro, MAX_LINE, 'The introduction'),
    steps,
    approvals,
    agent: text(x.agent, MAX_SHORT, 'The agent'),
    runtime: text(x.runtime, MAX_SHORT, 'What it ran on'),
    changed: text(x.changed, MAX_LINE, 'What it changed'),
    approvalsLine: text(x.approvalsLine, MAX_LINE, 'The approvals line'),
    cost: text(x.cost, MAX_SHORT, 'The cost'),
    time: text(x.time, MAX_SHORT, 'The time'),
    ranAt,
    workspace: text(x.workspace, MAX_SHORT, 'The workspace'),
  };
}

/* ------------------------------------------------------------------ */
/* Sealing and opening                                                 */
/* ------------------------------------------------------------------ */

/** What is uploaded (ciphertext and IV) and what stays in the link (key). */
export interface SealedReceipt {
  /** base64url, 43 characters: 32 random bytes. Goes in the link's fragment, never to a server. */
  key: string;
  /** base64url, 16 characters: 12 random bytes. */
  iv: string;
  /** base64url AES-256-GCM ciphertext with its 16-byte tag. */
  ciphertext: string;
}

function subtle(): typeof globalThis.crypto.subtle {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new ReceiptError('bad_input', 'WebCrypto is not available here (a secure context is required).');
  return c.subtle;
}

/** `lobstack-receipt-v1|<shared workspace id>`: the associated data. */
export function receiptAad(workspaceId: string): string {
  if (!RECEIPT_WORKSPACE_RE.test(workspaceId)) throw new ReceiptError('bad_input', 'Not a shared workspace id.');
  return `${RECEIPT_AAD_TAG}|${workspaceId}`;
}

async function aesKey(key: string, use: 'encrypt' | 'decrypt') {
  if (!isSyncSecret(key)) throw new ReceiptError('bad_key', 'A receipt key is 32 bytes of base64url (43 characters).');
  return subtle().importKey('raw', base64urlDecode(key), { name: 'AES-GCM', length: 256 }, false, [use]);
}

/** The ciphertext's size in bytes, from its base64url length. */
export function receiptCiphertextBytes(ciphertext: string): number {
  return Math.floor((ciphertext.length * 3) / 4);
}

/**
 * Seal a snapshot for `workspaceId` with a fresh key and IV. The snapshot is
 * checked first; one too big to keep is refused here, before anything is sent.
 */
export async function sealReceipt(snapshot: ReceiptSnapshot, workspaceId: string): Promise<SealedReceipt> {
  const body = checkReceiptSnapshot(snapshot);
  const aad = receiptAad(workspaceId);
  const key = newSyncSecret();
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const padded = padPlaintext(utf8(JSON.stringify(body)));
  if (padded.length + 16 > RECEIPT_MAX_CIPHERTEXT_BYTES) {
    throw new ReceiptError('too_big', 'This receipt is too long to share as a link.');
  }
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8(aad), tagLength: 128 },
    await aesKey(key, 'encrypt'),
    padded,
  );
  return { key, iv: base64urlEncode(iv), ciphertext: base64urlEncode(new Uint8Array(ct)) };
}

/**
 * Open what lobstack.ai handed back, with the key from the link. A wrong or
 * missing key, an altered ciphertext, or one sealed for another workspace all
 * fail the same way: `open_failed` (or `bad_key` for a key that is not one).
 */
export async function openReceipt(
  sealed: { iv: string; ciphertext: string },
  key: string,
  workspaceId: string,
): Promise<ReceiptSnapshot> {
  const aad = receiptAad(workspaceId);
  const k = await aesKey(key, 'decrypt');
  if (typeof sealed.iv !== 'string' || !IV_RE.test(sealed.iv) || typeof sealed.ciphertext !== 'string') {
    throw new ReceiptError('open_failed', 'Not a sealed receipt.');
  }
  let plaintext: Uint8Array;
  try {
    const iv = base64urlDecode(sealed.iv);
    const ct = base64urlDecode(sealed.ciphertext);
    if (iv.length !== 12 || ct.length < 16 || ct.length > RECEIPT_MAX_CIPHERTEXT_BYTES) throw new Error('size');
    plaintext = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: utf8(aad), tagLength: 128 }, k, ct));
  } catch {
    throw new ReceiptError('open_failed', 'The receipt did not open: wrong key, or altered.');
  }
  try {
    return checkReceiptSnapshot(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unpadPlaintext(plaintext))));
  } catch {
    throw new ReceiptError('open_failed', 'The receipt opened but is not one.');
  }
}

/* ------------------------------------------------------------------ */
/* The link                                                            */
/* ------------------------------------------------------------------ */

/** A link the app made for a run, as the window shows it. The key is in `link`, and only on this computer. */
export interface ReceiptShareView {
  runId: string;
  link: string;
  expiresAt: string;
}

/** `https://www.lobstack.ai/r/<id>#k=<key>`. The key is in the fragment, which browsers never send. */
export function receiptLink(base: string, id: string, key: string): string {
  if (!RECEIPT_ID_RE.test(id)) throw new ReceiptError('bad_input', 'Not a receipt id.');
  if (!isSyncSecret(key)) throw new ReceiptError('bad_key', 'Not a receipt key.');
  let end = base.length;
  while (end > 0 && base.charCodeAt(end - 1) === 47 /* '/' */) end--;
  return `${base.slice(0, end)}/r/${id}#k=${key}`;
}

/** The key in a link's fragment (`#k=<key>`, with or without the `#`), or null. */
export function receiptKeyFromFragment(fragment: string): string | null {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  for (const part of raw.split('&')) {
    if (part.startsWith('k=')) {
      const k = part.slice(2);
      return isSyncSecret(k) ? k : null;
    }
  }
  return null;
}
