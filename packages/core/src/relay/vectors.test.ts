import { describe, expect, it } from 'vitest';
import vectors from './vectors.json';
import {
  base64urlDecode,
  base64urlEncode,
  canonicalJson,
  cardAad,
  deriveRelayChannel,
  importComputerKeys,
  importPhoneKeys,
  lockScreenLine,
  openCard,
  openReason,
  normalizePairingShortCode,
  pairingCode,
  pairingShortCodeSecret,
  pairingMac,
  pairingUrl,
  parsePairingFragment,
  prepareCard,
  reasonAad,
  RELAY_DECISION_TAG,
  RELAY_HKDF_SALT,
  RELAY_INFO_CARD,
  RELAY_INFO_REASON,
  sealCard,
  sealReason,
  utf8,
  verifyDecisionSignature,
  verifyPairingMac,
  type RelayDecision,
  type RelayPrivateJwk,
} from './protocol.js';

/*
 * The same vectors are checked by the website's copy of protocol.ts. A failure
 * here means this side changed the wire format; regenerate only on purpose
 * (pnpm --filter @harness/core relay:vectors) and ship the new JSON to both.
 */

const v = vectors;
const computerJwk = v.keys.computer.jwk as RelayPrivateJwk;
const phoneJwks = { ecdh: v.keys.phone.ecdhJwk as RelayPrivateJwk, sign: v.keys.phone.signJwk as RelayPrivateJwk };
const phoneId = v.keys.phone.phoneId;
const approvalId = v.card.input.approvalId;

async function hkdf(shared: Uint8Array<ArrayBuffer>, info: string): Promise<string> {
  const ikm = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(RELAY_HKDF_SALT), info: utf8(info) }, ikm, 256);
  return base64urlEncode(new Uint8Array(bits));
}

describe('relay test vectors', () => {
  it('pins the constants', () => {
    expect(v.version).toBe(1);
    expect(v.constants).toEqual({ hkdfSalt: RELAY_HKDF_SALT, infoCard: RELAY_INFO_CARD, infoReason: RELAY_INFO_REASON, decisionTag: RELAY_DECISION_TAG });
  });

  it('derives the public keys from the JWKs', async () => {
    expect((await importComputerKeys(computerJwk)).publicKey).toBe(v.keys.computer.publicKey);
    expect((await importPhoneKeys(phoneJwks)).publicKeys).toEqual(v.keys.phone.publicKeys);
  });

  it('derives the same shared secret and keys from both ends', async () => {
    const computer = await importComputerKeys(computerJwk);
    const phone = await importPhoneKeys(phoneJwks);
    const ecdhPub = (raw: string) => crypto.subtle.importKey('raw', base64urlDecode(raw), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
    const fromComputer = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await ecdhPub(phone.publicKeys.ecdh) }, computer.ecdh, 256));
    const fromPhone = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await ecdhPub(computer.publicKey) }, phone.ecdh, 256));
    expect(base64urlEncode(fromComputer)).toBe(v.channel.sharedSecret);
    expect(base64urlEncode(fromPhone)).toBe(v.channel.sharedSecret);
    expect(await hkdf(fromComputer, RELAY_INFO_CARD)).toBe(v.channel.cardKey);
    expect(await hkdf(fromComputer, RELAY_INFO_REASON)).toBe(v.channel.reasonKey);
  });

  it('encodes canonical JSON exactly', () => {
    for (const c of v.canonical) expect(canonicalJson(c.input)).toBe(c.output);
    // One input that JSON cannot carry: a key whose value is undefined is left out.
    expect(canonicalJson({ skipped: undefined, emoji: 'café \u{1F600}', quote: 'say "hi"\n', ctrl: '\u0001' })).toBe(v.canonical[1]!.output);
  });

  it('matches the pairing URL, MAC and code', async () => {
    const phone = await importPhoneKeys(phoneJwks);
    const p = v.pairing;
    expect(pairingUrl('https://www.lobstack.ai', { pairingId: p.pairingId, secret: p.secret, computerPublicKey: v.keys.computer.publicKey })).toBe(p.url);
    expect(parsePairingFragment(new URL(p.url).hash)).toEqual({ pairingId: p.pairingId, secret: p.secret, computerPublicKey: v.keys.computer.publicKey });
    expect(canonicalJson(phone.publicKeys)).toBe(p.macInput);
    expect(await pairingMac(p.secret, phone.publicKeys)).toBe(p.mac);
    expect(await verifyPairingMac(p.secret, phone.publicKeys, p.mac)).toBe(true);
    expect(canonicalJson({ computer: v.keys.computer.publicKey, phone: phone.publicKeys })).toBe(p.codeInput);
    expect(await pairingCode(v.keys.computer.publicKey, phone.publicKeys)).toBe(p.code);
  });

  it('matches the typed-code pairing secret and its MAC', async () => {
    const phone = await importPhoneKeys(phoneJwks);
    const p = v.pairing;
    expect(normalizePairingShortCode(p.shortCode)).toBe(p.shortCode.replace('-', ''));
    expect(normalizePairingShortCode(p.shortCode.toLowerCase())).toBe(p.shortCode.replace('-', ''));
    expect(await pairingShortCodeSecret(p.pairingId, p.shortCode)).toBe(p.shortCodeSecret);
    expect(await pairingMac(p.shortCodeSecret, phone.publicKeys)).toBe(p.shortCodeMac);
  });

  it('prepares, digests and seals the card byte for byte, from either end', async () => {
    const computer = await importComputerKeys(computerJwk);
    const phone = await importPhoneKeys(phoneJwks);
    const { card, digest } = await prepareCard(v.card.input);
    expect(card).toEqual(v.card.card);
    expect(canonicalJson(card)).toBe(v.card.canonical);
    expect(digest).toBe(v.card.digest);
    expect(cardAad(approvalId, phoneId)).toBe(v.card.aad);

    const fromComputer = await deriveRelayChannel(computer.ecdh, phone.publicKeys.ecdh);
    const fromPhone = await deriveRelayChannel(phone.ecdh, computer.publicKey);
    const nonce = base64urlDecode(v.card.nonce);
    expect(await sealCard(fromComputer, card, phoneId, nonce)).toBe(v.card.sealed);
    expect(await sealCard(fromPhone, card, phoneId, nonce)).toBe(v.card.sealed);

    const opened = await openCard(fromPhone, v.card.sealed, { approvalId, phoneId });
    expect(opened.card).toEqual(v.card.card);
    expect(opened.digest).toBe(v.card.digest);
  });

  it('cuts an oversized detail the same way', async () => {
    const t = v.truncation;
    const { card, digest } = await prepareCard({ ...v.card.input, detail: t.detail.unit.repeat(t.detail.count), money: t.money });
    expect(card.truncated).toBe(t.truncated);
    expect(card.detail.length).toBe(t.detailLength);
    expect(digest).toBe(t.digest);
  });

  it('seals and opens the deny reason byte for byte', async () => {
    const computer = await importComputerKeys(computerJwk);
    const phone = await importPhoneKeys(phoneJwks);
    const fromPhone = await deriveRelayChannel(phone.ecdh, computer.publicKey);
    const fromComputer = await deriveRelayChannel(computer.ecdh, phone.publicKeys.ecdh);
    expect(reasonAad(approvalId, phoneId)).toBe(v.reason.aad);
    expect(await sealReason(fromPhone, v.reason.text, { approvalId, phoneId }, base64urlDecode(v.reason.nonce))).toBe(v.reason.sealed);
    expect(await openReason(fromComputer, v.reason.sealed, { approvalId, phoneId })).toBe(v.reason.text);
  });

  it('verifies the pinned decision signature', async () => {
    const decision = v.decision.decision as RelayDecision;
    expect(canonicalJson(decision)).toBe(v.decision.canonical);
    expect(decision.cardDigest).toBe(v.card.digest);
    expect(decision.reasonSealed).toBe(v.reason.sealed);
    expect(await verifyDecisionSignature(v.keys.phone.publicKeys.sign, { decision, signature: v.decision.signature })).toBe(true);
    expect(await verifyDecisionSignature(v.keys.phone.publicKeys.sign, { decision: { ...decision, decision: 'approve_once' }, signature: v.decision.signature })).toBe(false);
  });

  it('writes the same lock-screen lines', () => {
    for (const c of v.lockScreen) expect(lockScreenLine(c)).toBe(c.line);
  });
});
