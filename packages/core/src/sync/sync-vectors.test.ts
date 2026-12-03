import { describe, expect, it } from 'vitest';
import vectors from './sync-vectors.json';
import { base64urlDecode, base64urlEncode, canonicalJson, utf8 } from '../relay/protocol';
import {
  RECOVERY_WARNING,
  SYNC_CODE_TAG,
  SYNC_DECISION_TAG,
  SYNC_ENROL_COMMIT_TAG,
  SYNC_HKDF_SALT,
  SYNC_INFO_BLOB,
  SYNC_INFO_ITEM,
  SYNC_INFO_RECOVERY,
  SYNC_INFO_WRAP,
  SYNC_KEYRING_SIG_TAG,
  SYNC_KEYRING_SID,
  SYNC_PROTOCOL_VERSION,
  SYNC_WRAP_SIG_TAG,
  blindGroup,
  blindId,
  blobKeyInfo,
  chunkAad,
  chunkNonce,
  createSignedWrap,
  decodeRecoveryWords,
  encodeRecoveryWords,
  enrolCommit,
  importSyncDeviceKeys,
  itemAad,
  itemKeyInfo,
  keyringStatement,
  openBlob,
  openEnrolmentWrap,
  openItem,
  openKeyring,
  openRecovery,
  openSignedWrap,
  recoveryAad,
  sealItem,
  sealKeyring,
  sealRecovery,
  syncCode,
  syncPaddedSize,
  syncPublicKeyJson,
  verifyEnrolCommit,
  verifyPayProof,
  verifySyncDecisionSignature,
  verifyWrap,
  wrapAad,
  wrapKeyInfo,
  wrapStatement,
  type SignedSyncDecision,
  type SyncBlobRef,
  type SyncDeviceJwks,
  type SyncEnrolParty,
  type SyncItemAddress,
  type SyncItemKind,
  type SyncKeyring,
  type SyncWrapAddress,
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
const idOf = (who: string) => (who === 'phone' ? v.keys.phone.deviceId : v.keys.desktop.deviceId);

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
      hkdfSalt: SYNC_HKDF_SALT, infoWrap: SYNC_INFO_WRAP, infoItem: SYNC_INFO_ITEM, infoRecovery: SYNC_INFO_RECOVERY, infoBlob: SYNC_INFO_BLOB,
      decisionTag: SYNC_DECISION_TAG, wrapSigTag: SYNC_WRAP_SIG_TAG, keyringSigTag: SYNC_KEYRING_SIG_TAG,
      enrolCommitTag: SYNC_ENROL_COMMIT_TAG, codeTag: SYNC_CODE_TAG, keyringSid: SYNC_KEYRING_SID,
    });
    expect(v.recovery.warning).toBe(RECOVERY_WARNING);
  });

  it('derives the public keys from the JWKs, and the devices.public_key JSON', async () => {
    const desktop = await importSyncDeviceKeys(desktopJwks);
    const phone = await importSyncDeviceKeys(phoneJwks);
    expect(desktop.publicKeys).toEqual(v.keys.desktop.publicKeys);
    expect(phone.publicKeys).toEqual(v.keys.phone.publicKeys);
    expect(phone.publicKeys.pay).toBeTruthy();
    expect(await syncPublicKeyJson(desktop.publicKeys)).toBe(v.keys.desktop.publicKeyJson);
    expect(await syncPublicKeyJson(phone.publicKeys)).toBe(v.keys.phone.publicKeyJson);
  });

  it('commits, reveals and shows the same enrolment code', async () => {
    const e = v.enrolment;
    const approver = e.approver as SyncEnrolParty;
    const newcomer = e.newcomer as SyncEnrolParty;
    expect(canonicalJson({ keys: newcomer.keys, kind: newcomer.kind, label: newcomer.label, nN: newcomer.nonce, v: SYNC_ENROL_COMMIT_TAG })).toBe(e.commitInput);
    expect(await enrolCommit(newcomer)).toBe(e.commit);
    expect(await verifyEnrolCommit(e.commit, newcomer)).toBe(true);
    expect(await verifyEnrolCommit(e.commit, { ...newcomer, label: 'iPad' })).toBe(false);
    expect(await syncCode(approver, newcomer)).toBe(e.code);
    expect(e.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{3}-[0-9A-HJKMNP-TV-Z]{3}$/);
    expect(await sha256(utf8(e.codeInput))).toBe(await sha256(utf8(canonicalJson(JSON.parse(e.codeInput)))));
  });

  it('wraps byte for byte, verifies wrapSig, and opens only through a verified signer', async () => {
    for (const w of v.wraps) {
      const address = w.address as SyncWrapAddress;
      const recipient = await keysFor(w.to);
      const signerId = address.by;
      const signer = await keysFor(signerId === v.keys.phone.deviceId ? 'phone' : 'desktop');
      expect(wrapAad(address)).toBe(w.aad);
      expect(wrapKeyInfo(v.keys.ephemeral.publicKey, recipient.publicKeys.ecdh)).toBe(w.info);
      expect(canonicalJson({ e: address.epoch, k: w.key, kind: address.kind })).toBe(w.plaintext);
      const made = await createSignedWrap(signer.sign, w.key, recipient.publicKeys.ecdh, address, { ephemeralJwk: v.keys.ephemeral.jwk as never, nonce: base64urlDecode(w.nonce) });
      expect(made.wrap).toBe(w.wrap);
      expect(canonicalJson(wrapStatement(w.wrap, address))).toBe(w.statementCanonical);
      expect(await verifyWrap(signer.publicKeys.sign, w.wrap, address, w.wrapSig)).toBe(true);
      expect(await openEnrolmentWrap(recipient, w.wrap, w.wrapSig, address, signer.publicKeys.sign)).toBe(w.key);
      const roster = (v.keyrings[0]!.keyring as SyncKeyring).roster;
      expect(await openSignedWrap(recipient, w.wrap, w.wrapSig, address, roster)).toBe(w.key);
      // Intermediates, for debugging a mismatch: ECDH from the recipient's side, then HKDF.
      const pub = await crypto.subtle.importKey('raw', base64urlDecode(v.keys.ephemeral.publicKey), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
      const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, recipient.ecdh, 256));
      expect(base64urlEncode(shared)).toBe(w.sharedSecret);
      expect(await hkdf(shared, w.info)).toBe(w.wrapKey);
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

  it('signs, seals and opens the keyrings byte for byte, and checks succession', async () => {
    let prev: SyncKeyring | null = null;
    for (const k of v.keyrings) {
      const keyring = k.keyring as SyncKeyring;
      const signer = await keysFor(k.by);
      const statement = await keyringStatement(keyring, k.address, idOf(k.by));
      expect(canonicalJson(statement)).toBe(k.statementCanonical);
      const sealed = await sealKeyring(keyring, k.address, { deviceId: idOf(k.by), sign: signer.sign }, { nonce: base64urlDecode(k.nonce), keyringSig: k.keyringSig });
      expect(sealed.ct).toBe(k.ct);
      expect(sealed.size).toBe(k.size);
      const opened = await openKeyring(secrets[k.epochKey]!, k.ct, k.address, prev);
      expect(opened).toEqual({ keyring, by: idOf(k.by) });
      prev = keyring;
    }
  });

  it('opens the reference blobs and pins their format', async () => {
    for (const b of v.blobs) {
      expect(blobKeyInfo(b.salt)).toBe(b.info);
      expect(await hkdf(base64urlDecode(b.key), b.info)).toBe(b.chunkKey);
      // Rebuild the chunks from the format alone, then open them with openBlob.
      const ck = await crypto.subtle.importKey('raw', base64urlDecode(b.chunkKey), 'AES-GCM', false, ['encrypt']);
      const data = blobPattern(b.plaintext.bytes);
      const chunks: Uint8Array[] = [];
      for (const c of b.chunks) {
        expect(chunkAad(accountId, b.salt, c.i, b.n)).toBe(c.aad);
        expect(base64urlEncode(chunkNonce(c.i))).toBe(c.nonce);
        let part = data.slice(c.i * 1048576, (c.i + 1) * 1048576);
        if (c.i === b.n - 1) {
          const padded = new Uint8Array(Math.ceil((part.length + 1) / 65536) * 65536);
          padded.set(part);
          padded[part.length] = 0x80;
          part = padded;
        }
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: chunkNonce(c.i), additionalData: utf8(c.aad), tagLength: 128 }, ck, new Uint8Array(part)));
        expect(ct.length).toBe(c.ctBytes);
        expect(await sha256(ct)).toBe(c.ctSha256);
        chunks.push(ct);
      }
      const ref: SyncBlobRef = { id: b.id, key: b.key, salt: b.salt, n: b.n, bytes: b.plaintext.bytes, sha256Plain: b.sha256Plain };
      const opened = await openBlob(chunks, ref, { accountId });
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

  it('verifies the pinned decision signatures and payProof', async () => {
    for (const d of v.decisions) {
      const signed = d.signed as SignedSyncDecision;
      const keys: { sign: string; pay?: string } = d.by === 'phone' ? v.keys.phone.publicKeys : v.keys.desktop.publicKeys;
      expect(canonicalJson(signed.decision)).toBe(d.canonical);
      expect(signed.decision.accountId).toBe(accountId);
      expect(await verifySyncDecisionSignature(keys.sign, signed)).toBe(true);
      expect(await verifySyncDecisionSignature(keys.sign, { ...signed, decision: { ...signed.decision, issuedAt: signed.decision.issuedAt + 1 } })).toBe(false);
      if (signed.payProof) {
        expect(await verifyPayProof(keys.pay!, signed)).toBe(true);
        expect(await verifyPayProof(keys.sign, signed)).toBe(false);
      }
    }
  });
});
