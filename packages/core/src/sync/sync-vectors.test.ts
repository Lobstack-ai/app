import { describe, expect, it } from 'vitest';
import vectors from './sync-vectors.json';
import { base64urlDecode, base64urlEncode, canonicalJson, utf8 } from '../relay/protocol';
import {
  SYNC_CODE_TAG,
  SYNC_DECISION_TAG,
  SYNC_HKDF_SALT,
  SYNC_INFO_ITEM,
  SYNC_INFO_RECOVERY,
  SYNC_INFO_WRAP,
  SYNC_KEYRING_SID,
  SYNC_PROTOCOL_VERSION,
  blindGroup,
  blindId,
  chunkAad,
  chunkNonce,
  decodeRecoveryWords,
  encodeRecoveryWords,
  importSyncDeviceKeys,
  itemAad,
  itemKeyInfo,
  openBlob,
  openItem,
  openRecovery,
  parseSyncKeyring,
  recoveryAad,
  sealBlob,
  sealItem,
  sealRecovery,
  syncCode,
  syncPaddedSize,
  syncPublicKeyJson,
  unwrapKey,
  verifyPayProof,
  verifySyncDecisionSignature,
  verifyWrap,
  wrapAad,
  wrapKey,
  type SignedSyncDecision,
  type SyncDeviceJwks,
  type SyncItemAddress,
  type SyncItemKind,
  type SyncWrapAddress,
  type SyncWrapStatement,
} from './crypto';

/*
 * The same vectors are checked by the website's copy of crypto.ts. A failure
 * here means this side changed the wire format; regenerate only on purpose
 * (pnpm --filter @harness/core sync:vectors) and ship the new JSON to both.
 */

const v = vectors;
const secrets = v.secrets as Record<string, string>;
const accountId = v.accountId;
const desktopJwks = v.keys.desktop.jwks as SyncDeviceJwks;
const phoneJwks = v.keys.phone.jwks as SyncDeviceJwks;
const keysFor = async (who: string) => importSyncDeviceKeys(who === 'phone' ? phoneJwks : desktopJwks);

async function sha256(bytes: Uint8Array): Promise<string> {
  return base64urlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))));
}

async function hkdf(ikm: Uint8Array<ArrayBuffer>, info: string): Promise<string> {
  const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(SYNC_HKDF_SALT), info: utf8(info) }, base, 256);
  return base64urlEncode(new Uint8Array(bits));
}

function blobPattern(bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  for (let k = 0; k < bytes; k += 1) out[k] = (k * 31 + 7) & 255;
  return out;
}

describe('sync test vectors', () => {
  it('pins the constants', () => {
    expect(v.version).toBe(SYNC_PROTOCOL_VERSION);
    expect(v.constants).toEqual({
      hkdfSalt: SYNC_HKDF_SALT, infoWrap: SYNC_INFO_WRAP, infoItem: SYNC_INFO_ITEM, infoRecovery: SYNC_INFO_RECOVERY,
      decisionTag: SYNC_DECISION_TAG, codeTag: SYNC_CODE_TAG, keyringSid: SYNC_KEYRING_SID,
    });
  });

  it('derives the public keys from the JWKs, and the devices.public_key JSON', async () => {
    const desktop = await importSyncDeviceKeys(desktopJwks);
    const phone = await importSyncDeviceKeys(phoneJwks);
    expect(desktop.publicKeys).toEqual(v.keys.desktop.publicKeys);
    expect(phone.publicKeys).toEqual(v.keys.phone.publicKeys);
    expect(phone.publicKeys.pay).toBeTruthy();
    expect(syncPublicKeyJson(desktop.publicKeys)).toBe(v.keys.desktop.publicKeyJson);
    expect(syncPublicKeyJson(phone.publicKeys)).toBe(v.keys.phone.publicKeyJson);
  });

  it('wraps byte for byte, unwraps on the recipient, and verifies wrapSig', async () => {
    for (const w of v.wraps) {
      const address = w.address as SyncWrapAddress;
      const recipient = await keysFor(w.to);
      const signer = await keysFor(w.by);
      expect(wrapAad(address)).toBe(w.aad);
      expect(canonicalJson({ e: address.epoch, k: w.key, kind: address.kind })).toBe(w.plaintext);
      expect(await wrapKey(w.key, recipient.publicKeys.ecdh, address, { ephemeralJwk: v.keys.ephemeral.jwk as never, nonce: base64urlDecode(w.nonce) })).toBe(w.wrap);
      expect(await unwrapKey(recipient.ecdh, w.wrap, address)).toBe(w.key);
      // Intermediates, for debugging a mismatch: ECDH from the recipient's side, then HKDF.
      const pub = await crypto.subtle.importKey('raw', base64urlDecode(v.keys.ephemeral.publicKey), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
      const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, recipient.ecdh, 256));
      expect(base64urlEncode(shared)).toBe(w.sharedSecret);
      expect(await hkdf(shared, SYNC_INFO_WRAP)).toBe(w.wrapKey);
      const statement = w.statement as SyncWrapStatement;
      expect(canonicalJson(statement)).toBe(w.statementCanonical);
      expect(statement.wrap).toBe(w.wrap);
      expect(await verifyWrap(signer.publicKeys.sign, statement, w.wrapSig)).toBe(true);
    }
  });

  it('blinds ids and groups', async () => {
    for (const b of v.blind.ids) {
      expect(`id|${b.kind}|${b.localId}`).toBe(b.input);
      expect(await blindId(secrets.ik!, b.kind as SyncItemKind, b.localId)).toBe(b.sid);
    }
    for (const g of v.blind.groups) expect(await blindGroup(secrets.ik!, g.groupId)).toBe(g.grp);
  });

  it('pads to the same buckets', () => {
    for (const p of v.padding) expect(syncPaddedSize(p.content)).toBe(p.padded);
  });

  it('derives the same item keys', async () => {
    for (const k of v.itemKeys) {
      expect(itemKeyInfo(k.kind as SyncItemKind, k.sid)).toBe(k.info);
      expect(await hkdf(base64urlDecode(secrets[k.epochKey]!), k.info)).toBe(k.key);
    }
  });

  it('seals and opens every item byte for byte', async () => {
    for (const it of v.items) {
      const address = it.address as SyncItemAddress;
      const key = secrets[it.epochKey]!;
      expect(itemAad(address)).toBe(it.aad);
      expect(utf8(canonicalJson(it.body)).length).toBe(it.canonicalBytes);
      const sealed = await sealItem(key, address, it.body, { nonce: base64urlDecode(it.nonce) });
      expect(sealed.size).toBe(it.size);
      if ('ct' in it && it.ct) {
        expect(sealed.ct).toBe(it.ct);
      } else {
        expect(sealed.ct.length).toBe((it as { ctLength: number }).ctLength);
        expect(await sha256(utf8(sealed.ct))).toBe((it as { ctSha256: string }).ctSha256);
      }
      const opened = await openItem(key, sealed.ct, address);
      expect(opened.body).toEqual(it.body);
      expect(opened.size).toBe(it.size);
    }
  });

  it('opens the keyring item to a valid keyring', async () => {
    const item = v.items.find((i) => i.address.kind === 'keyring')!;
    const opened = await openItem(secrets[item.epochKey]!, (item as { ct: string }).ct, item.address as SyncItemAddress);
    expect(parseSyncKeyring(opened.body)).toEqual(v.keyring);
  });

  it('seals blobs to the same chunks and ids, and opens them', async () => {
    for (const b of v.blobs) {
      const data = blobPattern(b.plaintext.bytes);
      const sealed = await sealBlob(secrets.blobKey!, data, { accountId });
      expect(sealed.n).toBe(b.n);
      expect(sealed.id).toBe(b.id);
      expect(sealed.sha256Plain).toBe(b.sha256Plain);
      for (const c of b.chunks) {
        expect(chunkAad({ accountId, i: c.i, n: b.n })).toBe(c.aad);
        expect(base64urlEncode(chunkNonce(c.i))).toBe(c.nonce);
        expect(sealed.chunks[c.i]!.length).toBe(c.ctBytes);
        expect(await sha256(sealed.chunks[c.i]!)).toBe(c.ctSha256);
      }
      const opened = await openBlob(secrets.blobKey!, sealed.chunks, { accountId, n: b.n, bytes: b.plaintext.bytes, sha256Plain: b.sha256Plain, id: b.id });
      expect(opened.length).toBe(data.length);
      expect(await sha256(opened)).toBe(b.sha256Plain);
    }
  });

  it('writes and reads the recovery words', async () => {
    const r = v.recovery;
    expect((await encodeRecoveryWords(r.rk)).join(' ')).toBe(r.words);
    expect(await decodeRecoveryWords(r.words)).toBe(r.rk);
    for (const t of r.typed) expect(await decodeRecoveryWords(t)).toBe(r.rk);
    expect(new Uint8Array(await crypto.subtle.digest('SHA-256', base64urlDecode(r.rk)))[0]).toBe(r.checksum);
  });

  it('matches the official BIP-39 24-word vectors', async () => {
    for (const b of v.recovery.bip39) {
      expect((await encodeRecoveryWords(b.entropy)).join(' ')).toBe(b.words);
      expect(await decodeRecoveryWords(b.words)).toBe(b.entropy);
    }
  });

  it('seals and opens the recovery wrap byte for byte', async () => {
    const s = v.recovery.seal;
    expect(recoveryAad(s.accountId, s.body.e)).toBe(s.aad);
    expect(await hkdf(base64urlDecode(v.recovery.rk), SYNC_INFO_RECOVERY)).toBe(s.key);
    expect(await sealRecovery(v.recovery.rk, s.body, { accountId: s.accountId, nonce: base64urlDecode(s.nonce) })).toBe(s.sealed);
    expect(await openRecovery(v.recovery.rk, s.sealed, { accountId: s.accountId, epoch: s.body.e })).toEqual(s.body);
  });

  it('shows the same enrolment code', async () => {
    const c = v.syncCode;
    expect(canonicalJson({ approver: c.approver, newcomer: c.newcomer, v: SYNC_CODE_TAG })).toBe(c.input);
    expect(await syncCode(c.approver, c.newcomer)).toBe(c.code);
    expect(await syncCode(c.newcomer, c.approver)).toBe(c.reversed);
    expect(c.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{3}-[0-9A-HJKMNP-TV-Z]{3}$/);
  });

  it('verifies the pinned decision signatures and payProof', async () => {
    for (const d of v.decisions) {
      const signed = d.signed as SignedSyncDecision;
      const keys: { sign: string; pay?: string } = d.by === 'phone' ? v.keys.phone.publicKeys : v.keys.desktop.publicKeys;
      expect(canonicalJson(signed.decision)).toBe(d.canonical);
      expect(await verifySyncDecisionSignature(keys.sign, signed)).toBe(true);
      expect(await verifySyncDecisionSignature(keys.sign, { ...signed, decision: { ...signed.decision, issuedAt: signed.decision.issuedAt + 1 } })).toBe(false);
      if (signed.payProof) {
        expect(await verifyPayProof(keys.pay!, signed)).toBe(true);
        // The pay key is not the sign key: each signature verifies only with its own key.
        expect(await verifyPayProof(keys.sign, signed)).toBe(false);
      }
    }
  });
});
