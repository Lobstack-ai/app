import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifySignature } from './signatures.js';

/**
 * The three signatures a webhook trigger can check. Each is an HMAC-SHA256 of
 * the raw body under a shared secret; the two with a timestamp are checked
 * for replay against when lobstack.ai RECEIVED the event, because the app
 * collects events later than they arrive.
 */

const SECRET = 'whsec_test_1234567890';
const BODY = '{"type":"charge.succeeded","id":"evt_1"}';
const RECEIVED = '2026-09-30T12:00:00.000Z';
const TS = String(Date.parse(RECEIVED) / 1000);
const hmac = (text: string, key = SECRET): string => createHmac('sha256', key).update(text).digest('hex');

describe('GitHub', () => {
  it('accepts sha256=<hmac of the body>, refuses anything else', () => {
    const ok = { body: BODY, headers: { 'x-hub-signature-256': `sha256=${hmac(BODY)}` }, receivedAt: RECEIVED };
    expect(verifySignature('github', ok, SECRET)).toEqual({ ok: true });
    expect(verifySignature('github', { ...ok, body: `${BODY} ` }, SECRET).ok).toBe(false);
    expect(verifySignature('github', ok, 'another secret').ok).toBe(false);
    expect(verifySignature('github', { ...ok, headers: {} }, SECRET)).toEqual({ ok: false, reason: 'It had no x-hub-signature-256 header.' });
  });
});

describe('Stripe', () => {
  const header = (t: string, sig: string): Record<string, string> => ({ 'stripe-signature': `t=${t},v1=${sig}` });

  it('accepts t=…,v1=<hmac of "t.body">, including one of several v1 values', () => {
    expect(verifySignature('stripe', { body: BODY, headers: header(TS, hmac(`${TS}.${BODY}`)), receivedAt: RECEIVED }, SECRET)).toEqual({ ok: true });
    const two = { 'stripe-signature': `t=${TS},v1=${'0'.repeat(64)},v1=${hmac(`${TS}.${BODY}`)}` };
    expect(verifySignature('stripe', { body: BODY, headers: two, receivedAt: RECEIVED }, SECRET).ok).toBe(true);
  });

  it('refuses a replay: a timestamp more than five minutes from when it arrived', () => {
    const old = String(Number(TS) - 301);
    const out = verifySignature('stripe', { body: BODY, headers: header(old, hmac(`${old}.${BODY}`)), receivedAt: RECEIVED }, SECRET);
    expect(out.ok).toBe(false);
    expect(!out.ok && out.reason).toMatch(/five minutes/);
  });

  it('refuses a malformed header and a wrong signature', () => {
    expect(verifySignature('stripe', { body: BODY, headers: { 'stripe-signature': 'nonsense' }, receivedAt: RECEIVED }, SECRET).ok).toBe(false);
    expect(verifySignature('stripe', { body: BODY, headers: header(TS, hmac('other')), receivedAt: RECEIVED }, SECRET).ok).toBe(false);
  });
});

describe('Lobstack Console', () => {
  /* The algorithm in the site's src/lib/org-webhooks.ts: `signPayload(secret, ts, body)`. */
  const signed = (ts: string, sig: string) => ({
    body: BODY,
    headers: { 'x-lobstack-timestamp': ts, 'x-lobstack-signature': sig },
    receivedAt: RECEIVED,
  });

  it('accepts v1=<hmac of "ts.body">, and a rotated pair', () => {
    expect(verifySignature('lobstack', signed(TS, `v1=${hmac(`${TS}.${BODY}`)}`), SECRET)).toEqual({ ok: true });
    expect(verifySignature('lobstack', signed(TS, `v1=${hmac(`${TS}.${BODY}`, 'old')},v1=${hmac(`${TS}.${BODY}`)}`), SECRET).ok).toBe(true);
  });

  it('checks the timestamp against when lobstack.ai received it, not against now', () => {
    // Collected a day later, as a laptop would, and still genuine.
    expect(verifySignature('lobstack', signed(TS, `v1=${hmac(`${TS}.${BODY}`)}`), SECRET).ok).toBe(true);
    const skewed = String(Number(TS) + 400);
    expect(verifySignature('lobstack', signed(skewed, `v1=${hmac(`${skewed}.${BODY}`)}`), SECRET).ok).toBe(false);
  });

  it('needs both headers and the right secret', () => {
    expect(verifySignature('lobstack', { body: BODY, headers: {}, receivedAt: RECEIVED }, SECRET).ok).toBe(false);
    expect(verifySignature('lobstack', signed(TS, `v1=${hmac(`${TS}.${BODY}`)}`), 'wrong').ok).toBe(false);
  });
});

describe('no secret saved', () => {
  it('a trigger that checks signatures but has no secret refuses, and says why', () => {
    expect(verifySignature('stripe', { body: BODY, headers: {}, receivedAt: RECEIVED }, null)).toEqual({
      ok: false,
      reason: 'This trigger checks signatures but has no signing secret saved.',
    });
    expect(verifySignature('none', { body: BODY, headers: {}, receivedAt: RECEIVED }, null)).toEqual({ ok: true });
  });
});
