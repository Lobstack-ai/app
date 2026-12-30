import { beforeAll, describe, expect, it } from 'vitest';
import {
  acceptDecision,
  base64urlDecode,
  base64urlEncode,
  canonicalJson,
  cardDigest,
  createSignedDecision,
  deriveRelayChannel,
  exportComputerKeys,
  generateComputerKeys,
  generatePhoneKeys,
  importComputerKeys,
  isRelayCard,
  isSignedRelayDecision,
  LOCK_SCREEN_FALLBACK,
  lockScreenLine,
  newPairingSecret,
  newRelayId,
  openCard,
  openReason,
  formatPairingShortCode,
  newPairingShortCode,
  normalizePairingShortCode,
  pairingCode,
  pairingMac,
  pairingShortCodeSecret,
  pairingUrl,
  RELAY_PAIRING_TTL_MS,
  parsePairingFragment,
  prepareCard,
  RELAY_CLOCK_SKEW_MS,
  RELAY_MAX_DETAIL_BYTES,
  RELAY_MAX_SEALED_CHARS,
  relayExpiry,
  RelayError,
  sealCard,
  sealReason,
  signDecision,
  verifyDecisionSignature,
  verifyPairingMac,
  type AcceptDecisionInput,
  type ComputerKeys,
  type PhoneKeys,
  type RelayCardInput,
  type RelayChannel,
  type SentCard,
  type SignedRelayDecision,
} from './protocol.js';

const T0 = 1_790_000_000_000;
const PHONE = 'ph_alpha';
const OTHER_PHONE = 'ph_bravo';

function cardInput(over: Partial<RelayCardInput> = {}): RelayCardInput {
  return {
    approvalId: 'apr_one',
    requestId: 'req-1',
    runId: 'run_one',
    botName: 'Coder',
    kind: 'shell',
    heading: 'Run a shell command',
    target: 'pnpm test',
    detail: '$ pnpm test\n',
    whatsNew: [],
    money: false,
    createdAt: T0,
    expiresAt: relayExpiry('1h', T0),
    ...over,
  };
}

/** Flip one bit of a base64url field of a sealed string: part 1 is the nonce, 2 the ciphertext. */
function flip(sealed: string, part: 1 | 2, byte = 0): string {
  const parts = sealed.split('.');
  const bytes = base64urlDecode(parts[part]!);
  bytes[byte] = (bytes[byte] as number) ^ 0x01;
  parts[part] = base64urlEncode(bytes);
  return parts.join('.');
}

let computer: ComputerKeys;
let phone: PhoneKeys;
let other: PhoneKeys;
let computerSide: RelayChannel;
let phoneSide: RelayChannel;
let otherSide: RelayChannel;

beforeAll(async () => {
  computer = await generateComputerKeys();
  phone = await generatePhoneKeys();
  other = await generatePhoneKeys();
  computerSide = await deriveRelayChannel(computer.ecdh, phone.publicKeys.ecdh);
  phoneSide = await deriveRelayChannel(phone.ecdh, computer.publicKey);
  otherSide = await deriveRelayChannel(other.ecdh, computer.publicKey);
});

describe('base64url', () => {
  it('round-trips every length', () => {
    for (let n = 0; n < 40; n += 1) {
      const b = new Uint8Array(n).map((_, i) => (i * 37 + n) & 0xff);
      expect(base64urlDecode(base64urlEncode(b))).toEqual(b);
    }
  });

  it('refuses padding, standard base64 and stray bits', () => {
    expect(() => base64urlDecode('AA==')).toThrow(RelayError);
    expect(() => base64urlDecode('a+b/')).toThrow(RelayError);
    expect(() => base64urlDecode('AB')).toThrow(RelayError); // "AB" leaves non-zero stray bits
    expect(() => base64urlDecode('A')).toThrow(RelayError);
    expect(base64urlDecode('AA')).toEqual(new Uint8Array([0]));
  });
});

describe('canonicalJson', () => {
  it('sorts keys at every depth and drops whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { f: 2, e: 3 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"e":3,"f":2}]},"b":1}');
  });

  it('refuses what it cannot encode the same way everywhere', () => {
    expect(() => canonicalJson(1.5)).toThrow(RelayError);
    expect(() => canonicalJson(Number.NaN)).toThrow(RelayError);
    expect(() => canonicalJson([undefined])).toThrow(RelayError);
    expect(() => canonicalJson(new Date(0))).toThrow(RelayError);
    expect(() => canonicalJson(10n as unknown)).toThrow(RelayError);
  });
});

describe('keys', () => {
  it('makes non-extractable phone keys by default', async () => {
    expect(phone.ecdh.extractable).toBe(false);
    expect(phone.sign.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('jwk', phone.sign)).rejects.toThrow();
    expect(phone.publicKeys.ecdh).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(phone.publicKeys.sign).toMatch(/^[A-Za-z0-9_-]{87}$/);
  });

  it('stores and restores the computer key through a JWK', async () => {
    const jwk = await exportComputerKeys(computer);
    const back = await importComputerKeys(jwk);
    expect(back.publicKey).toBe(computer.publicKey);
    const channel = await deriveRelayChannel(back.ecdh, phone.publicKeys.ecdh);
    const { card } = await prepareCard(cardInput());
    const sealed = await sealCard(channel, card, PHONE);
    expect((await openCard(phoneSide, sealed, { approvalId: 'apr_one', phoneId: PHONE })).card).toEqual(card);
  });

  it('refuses a public key that is not a point on P-256', async () => {
    const bogus = base64urlEncode(new Uint8Array(65).fill(7));
    await expect(deriveRelayChannel(computer.ecdh, bogus)).rejects.toMatchObject({ code: 'bad_key' });
  });
});

describe('pairing', () => {
  it('verifies the MAC and refuses a swapped key or a wrong secret', async () => {
    const secret = newPairingSecret();
    const mac = await pairingMac(secret, phone.publicKeys);
    expect(await verifyPairingMac(secret, phone.publicKeys, mac)).toBe(true);
    expect(await verifyPairingMac(secret, { ...phone.publicKeys, sign: other.publicKeys.sign }, mac)).toBe(false);
    expect(await verifyPairingMac(secret, other.publicKeys, mac)).toBe(false);
    expect(await verifyPairingMac(newPairingSecret(), phone.publicKeys, mac)).toBe(false);
    expect(await verifyPairingMac(secret, phone.publicKeys, 'not-a-mac')).toBe(false);
  });

  it('shows a XXX-XXX code that changes with either key', async () => {
    const code = await pairingCode(computer.publicKey, phone.publicKeys);
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{3}-[0-9A-HJKMNP-TV-Z]{3}$/);
    expect(await pairingCode(computer.publicKey, phone.publicKeys)).toBe(code);
    expect(await pairingCode(computer.publicKey, other.publicKeys)).not.toBe(code);
    const another = await generateComputerKeys();
    expect(await pairingCode(another.publicKey, phone.publicKeys)).not.toBe(code);
  });

  it('round-trips the QR URL and rejects a broken fragment', () => {
    const invite = { pairingId: 'pr_1', secret: newPairingSecret(), computerPublicKey: computer.publicKey };
    const url = pairingUrl('https://www.lobstack.ai/', invite);
    expect(url.startsWith('https://www.lobstack.ai/approve/pair#p=pr_1&s=')).toBe(true);
    expect(parsePairingFragment(new URL(url).hash)).toEqual(invite);
    expect(parsePairingFragment('#p=pr_1&s=short&k=x')).toBeNull();
    expect(parsePairingFragment('')).toBeNull();
  });
});

describe('the typed pairing code', () => {
  it('is eight Crockford characters as XXXX-XXXX, never I, L, O or U', () => {
    for (let i = 0; i < 300; i += 1) expect(newPairingShortCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it('reads what a person types forgivingly, and nothing else', () => {
    expect(normalizePairingShortCode(' k7f2 - qd9m ')).toBe('K7F2QD9M');
    expect(normalizePairingShortCode('OIL0-0000')).toBe('01100000');
    expect(normalizePairingShortCode('K7F2-QD9U')).toBeNull();
    expect(normalizePairingShortCode('K7F-2QD')).toBeNull();
    expect(normalizePairingShortCode('x'.repeat(40))).toBeNull();
    expect(formatPairingShortCode('k7f2qd9m')).toBe('K7F2-QD9M');
  });

  it('gives a secret that differs by slot and by code, and keys the same MAC on both sides', async () => {
    const a = await pairingShortCodeSecret('pr_aaaaaaaaaaaaaaaa', 'K7F2-QD9M');
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await pairingShortCodeSecret('pr_aaaaaaaaaaaaaaaa', 'k7f2qd9m')).toBe(a);
    expect(await pairingShortCodeSecret('pr_bbbbbbbbbbbbbbbb', 'K7F2-QD9M')).not.toBe(a);
    expect(await pairingShortCodeSecret('pr_aaaaaaaaaaaaaaaa', 'K7F2-QD9N')).not.toBe(a);
    await expect(pairingShortCodeSecret('pr_aaaaaaaaaaaaaaaa', 'nope')).rejects.toThrow();
  });

  it('keeps a slot open fifteen minutes', () => {
    expect(RELAY_PAIRING_TTL_MS).toBe(15 * 60_000);
  });
});

describe('cards', () => {
  it('round-trips, with a fresh nonce every time', async () => {
    const { card, digest } = await prepareCard(cardInput({ whatsNew: ['New command'] }));
    const a = await sealCard(computerSide, card, PHONE);
    const b = await sealCard(computerSide, card, PHONE);
    expect(a).not.toBe(b);
    expect(a.split('.')[1]).not.toBe(b.split('.')[1]);
    const opened = await openCard(phoneSide, a, { approvalId: 'apr_one', phoneId: PHONE });
    expect(opened.card).toEqual(card);
    expect(opened.digest).toBe(digest);
    expect(isRelayCard(opened.card)).toBe(true);
  });

  it('gives every card a salt, so equal cards have different digests', async () => {
    const a = await prepareCard(cardInput());
    const b = await prepareCard(cardInput());
    expect(a.card.salt).not.toBe(b.card.salt);
    expect(a.digest).not.toBe(b.digest);
    expect(await cardDigest(a.card)).toBe(a.digest);
  });

  it('does not open after a flipped bit in the ciphertext, the tag or the nonce', async () => {
    const { card } = await prepareCard(cardInput());
    const sealed = await sealCard(computerSide, card, PHONE);
    const ids = { approvalId: 'apr_one', phoneId: PHONE };
    const ctLen = base64urlDecode(sealed.split('.')[2]!).length;
    await expect(openCard(phoneSide, flip(sealed, 2, 0), ids)).rejects.toMatchObject({ code: 'open_failed' });
    await expect(openCard(phoneSide, flip(sealed, 2, ctLen - 1), ids)).rejects.toMatchObject({ code: 'open_failed' });
    await expect(openCard(phoneSide, flip(sealed, 1, 5), ids)).rejects.toMatchObject({ code: 'open_failed' });
    await expect(openCard(phoneSide, sealed.replace(/^v1\./, 'v2.'), ids)).rejects.toMatchObject({ code: 'open_failed' });
  });

  it('does not open under different associated data (another approval or another phone)', async () => {
    const { card } = await prepareCard(cardInput());
    const sealed = await sealCard(computerSide, card, PHONE);
    await expect(openCard(phoneSide, sealed, { approvalId: 'apr_two', phoneId: PHONE })).rejects.toMatchObject({ code: 'open_failed' });
    await expect(openCard(phoneSide, sealed, { approvalId: 'apr_one', phoneId: OTHER_PHONE })).rejects.toMatchObject({ code: 'open_failed' });
  });

  it('does not open on a phone it was not sealed to', async () => {
    const { card } = await prepareCard(cardInput());
    const sealed = await sealCard(computerSide, card, PHONE);
    await expect(openCard(otherSide, sealed, { approvalId: 'apr_one', phoneId: PHONE })).rejects.toMatchObject({ code: 'open_failed' });
  });

  it('caps the detail at 64 KB and says so instead of failing', async () => {
    const huge = 'x'.repeat(200_000) + '\u{1F600}';
    const { card } = await prepareCard(cardInput({ detail: huge }));
    expect(card.truncated).toBe(true);
    expect(new TextEncoder().encode(JSON.stringify(card.detail)).length).toBeLessThanOrEqual(RELAY_MAX_DETAIL_BYTES);
    expect(card.detail.length).toBeGreaterThan(RELAY_MAX_DETAIL_BYTES - 10);
    const sealed = await sealCard(computerSide, card, PHONE);
    expect(sealed.length).toBeLessThan(RELAY_MAX_SEALED_CHARS);
    expect((await openCard(phoneSide, sealed, { approvalId: 'apr_one', phoneId: PHONE })).card.truncated).toBe(true);
  });

  it('counts escaped control characters and never splits an emoji', async () => {
    const { card } = await prepareCard(cardInput({ detail: '\u0001'.repeat(20_000) }));
    expect(card.truncated).toBe(true);
    expect(new TextEncoder().encode(JSON.stringify(card.detail)).length).toBeLessThanOrEqual(RELAY_MAX_DETAIL_BYTES);
    const emoji = await prepareCard(cardInput({ detail: '\u{1F600}'.repeat(40_000) }));
    expect(emoji.card.detail.length % 2).toBe(0);
    expect(/[\uD800-\uDBFF]$/.test(emoji.card.detail)).toBe(false);
  });

  it('leaves a card that fits alone', async () => {
    const { card } = await prepareCard(cardInput({ detail: 'y'.repeat(60_000) }));
    expect(card.truncated).toBe(false);
    expect(card.detail.length).toBe(60_000);
  });

  it('refuses bad input rather than sealing it', async () => {
    await expect(prepareCard(cardInput({ approvalId: 'apr|one' }))).rejects.toMatchObject({ code: 'bad_input' });
    await expect(prepareCard(cardInput({ expiresAt: T0 }))).rejects.toMatchObject({ code: 'bad_input' });
    await expect(prepareCard(cardInput({ expiresAt: T0 + 25 * 3_600_000 }))).rejects.toMatchObject({ code: 'bad_input' });
    await expect(prepareCard(cardInput({ money: 'yes' as unknown as boolean }))).rejects.toMatchObject({ code: 'bad_input' });
  });
});

describe('deny reasons', () => {
  it('round-trips from the phone to the computer', async () => {
    const ids = { approvalId: 'apr_one', phoneId: PHONE };
    const sealed = await sealReason(phoneSide, 'Not on a Friday.', ids);
    expect(await openReason(computerSide, sealed, ids)).toBe('Not on a Friday.');
  });

  it('cannot be swapped with a card, or moved to another approval', async () => {
    const ids = { approvalId: 'apr_one', phoneId: PHONE };
    const { card } = await prepareCard(cardInput());
    const sealedCard = await sealCard(computerSide, card, PHONE);
    await expect(openReason(computerSide, sealedCard, ids)).rejects.toMatchObject({ code: 'open_failed' });
    const sealedReason = await sealReason(phoneSide, 'no', ids);
    await expect(openCard(phoneSide, sealedReason, ids)).rejects.toMatchObject({ code: 'open_failed' });
    await expect(openReason(computerSide, sealedReason, { approvalId: 'apr_two', phoneId: PHONE })).rejects.toMatchObject({ code: 'open_failed' });
    await expect(openReason(computerSide, flip(sealedReason, 2), ids)).rejects.toMatchObject({ code: 'open_failed' });
  });
});

describe('decisions', () => {
  it('sign and verify; any changed field breaks the signature', async () => {
    const signed = await createSignedDecision(phone.sign, {
      approvalId: 'apr_one', requestId: 'req-1', decision: 'approve_once', cardDigest: 'A'.repeat(43), phoneId: PHONE, now: T0,
    });
    expect(isSignedRelayDecision(signed)).toBe(true);
    expect(base64urlDecode(signed.signature).length).toBe(64);
    expect(await verifyDecisionSignature(phone.publicKeys.sign, signed)).toBe(true);
    expect(await verifyDecisionSignature(other.publicKeys.sign, signed)).toBe(false);
    for (const [k, val] of [['decision', 'deny'], ['approvalId', 'apr_two'], ['issuedAt', T0 + 1], ['cardDigest', 'B'.repeat(43)]] as const) {
      expect(await verifyDecisionSignature(phone.publicKeys.sign, { ...signed, decision: { ...signed.decision, [k]: val } })).toBe(false);
    }
    const sig = base64urlDecode(signed.signature);
    sig[10] = (sig[10] as number) ^ 0x80;
    expect(await verifyDecisionSignature(phone.publicKeys.sign, { ...signed, signature: base64urlEncode(sig) })).toBe(false);
  });

  it('rejects extra fields as malformed', async () => {
    const signed = await createSignedDecision(phone.sign, {
      approvalId: 'apr_one', requestId: 'req-1', decision: 'deny', cardDigest: 'A'.repeat(43), phoneId: PHONE, now: T0,
    });
    expect(isSignedRelayDecision({ ...signed, decision: { ...signed.decision, via: 'x' } })).toBe(false);
    expect(isSignedRelayDecision({ ...signed, extra: 1 })).toBe(false);
    await expect(signDecision(phone.sign, { ...signed.decision, decision: 'approve_for_session' as 'deny' })).rejects.toMatchObject({ code: 'bad_input' });
  });

  it('gives each decision a new id', () => {
    const ids = new Set(Array.from({ length: 100 }, () => newRelayId()));
    expect(ids.size).toBe(100);
  });
});

describe('acceptDecision', () => {
  let digest: string;
  let moneyDigest: string;

  beforeAll(async () => {
    digest = (await prepareCard(cardInput())).digest;
    moneyDigest = (await prepareCard(cardInput({ approvalId: 'apr_pay', money: true, kind: 'mcp' }))).digest;
  });

  const sent = (over: Partial<SentCard> = {}): SentCard => ({
    approvalId: 'apr_one', requestId: 'req-1', digest, createdAt: T0, expiresAt: relayExpiry('1h', T0), money: false, phoneIds: [PHONE], ...over,
  });

  async function decide(over: { decision?: 'approve_once' | 'deny'; now?: number; cardDigest?: string; approvalId?: string; requestId?: string; key?: PhoneKeys; phoneId?: string } = {}): Promise<SignedRelayDecision> {
    return createSignedDecision((over.key ?? phone).sign, {
      approvalId: over.approvalId ?? 'apr_one',
      requestId: over.requestId ?? 'req-1',
      decision: over.decision ?? 'approve_once',
      cardDigest: over.cardDigest ?? digest,
      phoneId: over.phoneId ?? PHONE,
      now: over.now ?? T0 + 60_000,
    });
  }

  function input(signed: unknown, over: Partial<AcceptDecisionInput> = {}): AcceptDecisionInput {
    return {
      signed,
      pairedPhones: [{ phoneId: PHONE, publicKeys: phone.publicKeys }],
      sent: sent(),
      pending: true,
      seenDecisionIds: new Set(),
      now: T0 + 60_000,
      ...over,
    };
  }

  it('accepts a good approve', async () => {
    const signed = await decide();
    const r = await acceptDecision(input(signed));
    expect(r).toMatchObject({ ok: true, decision: signed.decision, phone: { phoneId: PHONE } });
  });

  it('accepts a deny with a sealed reason, which the computer can open', async () => {
    const reasonSealed = await sealReason(phoneSide, 'Wrong branch', { approvalId: 'apr_one', phoneId: PHONE });
    const signed = await createSignedDecision(phone.sign, {
      approvalId: 'apr_one', requestId: 'req-1', decision: 'deny', cardDigest: digest, phoneId: PHONE, reasonSealed, now: T0 + 60_000,
    });
    const r = await acceptDecision(input(signed));
    expect(r.ok).toBe(true);
    if (r.ok) expect(await openReason(computerSide, r.decision.reasonSealed!, { approvalId: 'apr_one', phoneId: PHONE })).toBe('Wrong branch');
  });

  it('refuses junk as malformed', async () => {
    expect(await acceptDecision(input(null))).toEqual({ ok: false, reason: 'malformed' });
    expect(await acceptDecision(input({ decision: {}, signature: 'x' }))).toEqual({ ok: false, reason: 'malformed' });
    const signed = await decide();
    expect(await acceptDecision(input({ ...signed, decision: { ...signed.decision, decision: 'approve_for_session' } }))).toEqual({ ok: false, reason: 'malformed' });
  });

  it('refuses a phone that is not paired (or no longer) on this computer', async () => {
    const signed = await decide();
    expect(await acceptDecision(input(signed, { pairedPhones: [] }))).toEqual({ ok: false, reason: 'unpaired_phone' });
    expect(await acceptDecision(input(signed, { pairedPhones: [{ phoneId: OTHER_PHONE, publicKeys: other.publicKeys }] }))).toEqual({ ok: false, reason: 'unpaired_phone' });
  });

  it('refuses a decision signed by the wrong phone key', async () => {
    const signed = await decide({ key: other });
    expect(await acceptDecision(input(signed))).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('refuses a decision altered after signing', async () => {
    const signed = await decide({ decision: 'deny' });
    const altered = { ...signed, decision: { ...signed.decision, decision: 'approve_once' as const } };
    expect(await acceptDecision(input(altered))).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('refuses a replayed decisionId', async () => {
    const signed = await decide();
    expect(await acceptDecision(input(signed, { seenDecisionIds: new Set([signed.decision.decisionId]) }))).toEqual({ ok: false, reason: 'replayed' });
  });

  it('refuses an approval that is no longer pending, or a card it never sent', async () => {
    const signed = await decide();
    expect(await acceptDecision(input(signed, { pending: false }))).toEqual({ ok: false, reason: 'not_pending' });
    expect(await acceptDecision(input(signed, { sent: null }))).toEqual({ ok: false, reason: 'not_pending' });
  });

  it('refuses a decision naming another approval or request', async () => {
    expect(await acceptDecision(input(await decide({ approvalId: 'apr_two' })))).toEqual({ ok: false, reason: 'wrong_approval' });
    expect(await acceptDecision(input(await decide({ requestId: 'req-2' })))).toEqual({ ok: false, reason: 'wrong_approval' });
  });

  it('refuses a phone the card was not sealed for', async () => {
    const signed = await decide();
    expect(await acceptDecision(input(signed, { sent: sent({ phoneIds: [OTHER_PHONE] }) }))).toEqual({ ok: false, reason: 'not_sent_to_phone' });
  });

  it('refuses a digest that does not match what was sealed', async () => {
    const signed = await decide({ cardDigest: moneyDigest });
    expect(await acceptDecision(input(signed))).toEqual({ ok: false, reason: 'digest_mismatch' });
  });

  it('refuses once the window has closed', async () => {
    const end = relayExpiry('1h', T0);
    expect(await acceptDecision(input(await decide({ now: end - 1000 }), { now: end + 1 }))).toEqual({ ok: false, reason: 'expired' });
    expect(await acceptDecision(input(await decide({ now: end + 1 }), { now: end }))).toEqual({ ok: false, reason: 'expired' });
    expect((await acceptDecision(input(await decide({ now: end }), { now: end }))).ok).toBe(true);
  });

  it('refuses a decision dated more than two minutes ahead of the computer', async () => {
    const now = T0 + 60_000;
    expect(await acceptDecision(input(await decide({ now: now + RELAY_CLOCK_SKEW_MS + 1 }), { now }))).toEqual({ ok: false, reason: 'future_dated' });
    expect((await acceptDecision(input(await decide({ now: now + RELAY_CLOCK_SKEW_MS }), { now }))).ok).toBe(true);
  });

  it('refuses a decision dated before the card (beyond the clock slack)', async () => {
    expect(await acceptDecision(input(await decide({ now: T0 - RELAY_CLOCK_SKEW_MS - 1 })))).toEqual({ ok: false, reason: 'before_window' });
    expect((await acceptDecision(input(await decide({ now: T0 - RELAY_CLOCK_SKEW_MS })))).ok).toBe(true);
  });

  it('refuses to approve a payment from the phone', async () => {
    const signed = await decide({ approvalId: 'apr_pay', cardDigest: moneyDigest });
    const r = await acceptDecision(input(signed, { sent: sent({ approvalId: 'apr_pay', digest: moneyDigest, money: true }) }));
    expect(r).toEqual({ ok: false, reason: 'payment_needs_desktop' });
  });

  it('accepts a deny on a payment', async () => {
    const signed = await decide({ approvalId: 'apr_pay', cardDigest: moneyDigest, decision: 'deny' });
    const r = await acceptDecision(input(signed, { sent: sent({ approvalId: 'apr_pay', digest: moneyDigest, money: true }) }));
    expect(r.ok).toBe(true);
  });

  it('runs end to end: seal, open on the phone, sign, accept', async () => {
    const { card, digest: d } = await prepareCard(cardInput({ approvalId: 'apr_e2e', requestId: 'req-e2e' }));
    const sealed = await sealCard(computerSide, card, PHONE);
    const opened = await openCard(phoneSide, sealed, { approvalId: 'apr_e2e', phoneId: PHONE });
    const signed = await createSignedDecision(phone.sign, {
      approvalId: opened.card.approvalId, requestId: opened.card.requestId, decision: 'approve_once', cardDigest: opened.digest, phoneId: PHONE, now: T0 + 30_000,
    });
    // Through the relay as JSON and back.
    const wire = JSON.parse(JSON.stringify(signed)) as unknown;
    const r = await acceptDecision(input(wire, {
      sent: { approvalId: 'apr_e2e', requestId: 'req-e2e', digest: d, createdAt: card.createdAt, expiresAt: card.expiresAt, money: false, phoneIds: [PHONE] },
    }));
    expect(r.ok).toBe(true);
  });
});

describe('lockScreenLine', () => {
  it('names the bot and the action in one short line', () => {
    expect(lockScreenLine({ botName: 'Coder', kind: 'shell', heading: 'Run a shell command', target: 'pnpm test' })).toBe('Coder wants to run pnpm test');
    expect(lockScreenLine({ botName: 'Mailer', kind: 'mcp', heading: 'Send an email to 3 recipients.', target: 'gmail.send' })).toBe('Mailer wants to send an email to 3 recipients');
    expect(lockScreenLine({ botName: 'Writer', kind: 'write', heading: 'GitHub: open a pull request', target: 'x' })).toBe('Writer wants to open a pull request on GitHub');
  });

  it('never exceeds 80 characters and flattens newlines', () => {
    const line = lockScreenLine({ botName: 'Coder', kind: 'shell', heading: '', target: `echo one\necho two\n${'x'.repeat(200)}` });
    expect(Array.from(line).length).toBeLessThanOrEqual(80);
    expect(line).not.toMatch(/\n/);
    expect(line.endsWith('…')).toBe(true);
  });

  it('never includes the detail', async () => {
    const { card } = await prepareCard(cardInput({ detail: 'SECRET-DIFF-CONTENT' }));
    expect(lockScreenLine(card)).not.toContain('SECRET');
  });

  it('falls back when there is nothing to say', () => {
    expect(lockScreenLine({ botName: 'X', kind: 'mcp', heading: '', target: '' })).toBe(LOCK_SCREEN_FALLBACK);
  });
});
