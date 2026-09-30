import { createHmac, timingSafeEqual } from 'node:crypto';
import type { WebhookSignature } from '@harness/core';
import { signatureMatches } from '../events.js';

/**
 * Checking that a webhook came from who it says it came from.
 *
 * Three senders, three spellings of the same idea -- an HMAC-SHA256 of the raw
 * body under a secret both sides hold:
 *
 *   GitHub           x-hub-signature-256: sha256=<hex of HMAC(secret, body)>
 *   Stripe           stripe-signature:    t=<unix>,v1=<hex of HMAC(secret, "t.body")>[,v1=…]
 *   Lobstack Console x-lobstack-timestamp: <unix>
 *                    x-lobstack-signature: v1=<hex of HMAC(secret, "<ts>.<body>")>[,v1=…]
 *                    (src/lib/org-webhooks.ts in the site: `signPayload`)
 *
 * The two with a timestamp inside the MAC are checked for replay against when
 * lobstack.ai RECEIVED the event, not against now: the app collects events by
 * polling, and one sent while the laptop was shut is still genuine an hour
 * later. Five minutes either side, the tolerance both senders document.
 *
 * Every comparison is `timingSafeEqual` on equal-length buffers; a wrong length
 * gets the same answer as a wrong digest.
 */

export const SIGNATURE_TOLERANCE_S = 300;

export interface SignedRequest {
  body: string;
  /** Lower-cased names. */
  headers: Record<string, string>;
  /** When lobstack.ai received it. */
  receivedAt: string;
}

export type SignatureVerdict = { ok: true } | { ok: false; reason: string };

function hmacHex(secret: string, text: string): Buffer {
  return createHmac('sha256', secret).update(text, 'utf8').digest();
}

function anyMatch(expected: Buffer, candidates: string[]): boolean {
  let hit = false;
  for (const value of candidates) {
    if (!/^[0-9a-f]+$/i.test(value)) continue;
    const got = Buffer.from(value, 'hex');
    // No early return: every candidate is compared, so which one matched is not timed.
    if (got.length === expected.length && timingSafeEqual(got, expected)) hit = true;
  }
  return hit;
}

function withinTolerance(ts: string, receivedAt: string): boolean {
  if (!/^\d{1,12}$/.test(ts)) return false;
  const received = Date.parse(receivedAt);
  if (!Number.isFinite(received)) return false;
  return Math.abs(Math.floor(received / 1000) - Number(ts)) <= SIGNATURE_TOLERANCE_S;
}

export function verifyGithub(req: SignedRequest, secret: string): SignatureVerdict {
  const header = req.headers['x-hub-signature-256'];
  if (!header) return { ok: false, reason: 'It had no x-hub-signature-256 header.' };
  return signatureMatches(Buffer.from(req.body, 'utf8'), secret, header)
    ? { ok: true }
    : { ok: false, reason: 'The x-hub-signature-256 header did not match the secret.' };
}

export function verifyStripe(req: SignedRequest, secret: string): SignatureVerdict {
  const header = req.headers['stripe-signature'];
  if (!header) return { ok: false, reason: 'It had no stripe-signature header.' };
  let t = '';
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2);
    if (k === 't' && v) t = v;
    if (k === 'v1' && v) v1.push(v);
  }
  if (!t || v1.length === 0) return { ok: false, reason: 'The stripe-signature header was not in the form t=…,v1=….' };
  if (!withinTolerance(t, req.receivedAt)) return { ok: false, reason: 'The Stripe timestamp was more than five minutes off.' };
  return anyMatch(hmacHex(secret, `${t}.${req.body}`), v1)
    ? { ok: true }
    : { ok: false, reason: 'The stripe-signature header did not match the secret.' };
}

export function verifyLobstack(req: SignedRequest, secret: string): SignatureVerdict {
  const header = req.headers['x-lobstack-signature'];
  const ts = req.headers['x-lobstack-timestamp'];
  if (!header || !ts) return { ok: false, reason: 'It had no x-lobstack-signature and x-lobstack-timestamp headers.' };
  if (!withinTolerance(ts, req.receivedAt)) return { ok: false, reason: 'The Lobstack timestamp was more than five minutes off.' };
  const values = header
    .split(',')
    .map((p) => p.trim().split('=', 2))
    .filter(([scheme, v]) => scheme === 'v1' && v)
    .map(([, v]) => v!);
  return anyMatch(hmacHex(secret, `${ts}.${req.body}`), values)
    ? { ok: true }
    : { ok: false, reason: 'The x-lobstack-signature header did not match the secret.' };
}

export function verifySignature(kind: WebhookSignature, req: SignedRequest, secret: string | null): SignatureVerdict {
  if (kind === 'none') return { ok: true };
  if (!secret) return { ok: false, reason: 'This trigger checks signatures but has no signing secret saved.' };
  if (kind === 'github') return verifyGithub(req, secret);
  if (kind === 'stripe') return verifyStripe(req, secret);
  return verifyLobstack(req, secret);
}
