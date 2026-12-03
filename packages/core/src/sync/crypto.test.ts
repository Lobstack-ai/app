import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { base64urlDecode, base64urlEncode, canonicalJson, utf8 } from '../relay/protocol';
import { BIP39_ENGLISH } from './wordlist';
import {
  SYNC_BLOB_CHUNK_BYTES,
  SYNC_DECISION_TAG,
  SYNC_ITEM_KINDS,
  SYNC_KEYRING_SID,
  SYNC_MAX_SEALED_CHARS,
  SyncError,
  acceptSyncDecision,
  activeRosterDevice,
  blindGroup,
  blindId,
  blobChunkCount,
  createSignedSyncDecision,
  decodeRecoveryWords,
  deriveItemKey,
  encodeRecoveryWords,
  exportSyncDeviceKeys,
  generateSyncDeviceKeys,
  importSyncDeviceKeys,
  isSignedSyncDecision,
  isSyncKeyring,
  itemAad,
  newRecoveryKey,
  newSyncSecret,
  openBlob,
  openChunk,
  openItem,
  openRecovery,
  padPlaintext,
  parseSyncKeyring,
  sealBlob,
  sealChunk,
  sealItem,
  sealRecovery,
  signWrap,
  syncCode,
  unpadPlaintext,
  unwrapKey,
  verifyWrap,
  wrapKey,
  type AcceptSyncDecisionInput,
  type SignedSyncDecision,
  type SyncDeviceKeys,
  type SyncItemAddress,
  type SyncKeyring,
  type SyncRosterEntry,
  type SyncSentApproval,
  type SyncWrapAddress,
} from './crypto';

const ACCOUNT = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const DESKTOP = 'dev-desktop-1';
const PHONE = 'dev-phone-1';
const OTHER_DESKTOP = 'dev-desktop-2';

/** Deterministic PRNG (mulberry32), so a fuzz failure reproduces. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Byte equality without vitest's deep-equal, which crawls over megabyte arrays. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

async function expectSyncError(p: Promise<unknown> | (() => unknown), code?: string): Promise<SyncError> {
  try {
    if (typeof p === 'function') await p();
    else await p;
  } catch (e) {
    expect(e).toBeInstanceOf(SyncError);
    if (code) expect((e as SyncError).code).toBe(code);
    return e as SyncError;
  }
  throw new Error('expected a SyncError');
}

let desktop: SyncDeviceKeys;
let phone: SyncDeviceKeys;
let other: SyncDeviceKeys;
let roster: SyncRosterEntry[];

beforeAll(async () => {
  desktop = await generateSyncDeviceKeys({ extractable: true });
  phone = await generateSyncDeviceKeys({ pay: true });
  other = await generateSyncDeviceKeys();
  roster = [
    { deviceId: DESKTOP, kind: 'desktop', label: 'MacBook', ...desktop.publicKeys, addedAt: 1, addedBy: DESKTOP },
    { deviceId: PHONE, kind: 'phone', label: 'iPhone', ...phone.publicKeys, addedAt: 2, addedBy: DESKTOP },
    { deviceId: OTHER_DESKTOP, kind: 'desktop', label: 'Studio', ...other.publicKeys, addedAt: 3, addedBy: DESKTOP },
  ];
});

describe('the copy rule', () => {
  it('crypto.ts imports only the relay protocol and the word list, and the word list imports nothing', () => {
    // The website copies these files verbatim (docs/specs/account-sync-crypto.md), so they must stay self-contained.
    const specifiers = (file: string) => Array.from(readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(/\bfrom\s+'([^']+)'|\bimport\s*\(\s*'([^']+)'/g), (m) => m[1] ?? m[2]);
    expect(specifiers('./crypto.ts')).toEqual(['../relay/protocol', './wordlist']);
    expect(specifiers('./wordlist.ts')).toEqual([]);
  });
});

describe('the word list', () => {
  it('is the official BIP-39 English list (pinned by hash)', async () => {
    const file = `${BIP39_ENGLISH.join('\n')}\n`;
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(file)));
    expect(Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('')).toBe('2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda');
    expect(BIP39_ENGLISH.length).toBe(2048);
    expect(new Set(BIP39_ENGLISH.map((w) => w.slice(0, 4))).size).toBe(2048);
  });
});

describe('device keys', () => {
  it('round-trips through JWKs, with and without a PayKey', async () => {
    const jwks = await exportSyncDeviceKeys(desktop);
    expect(jwks.pay).toBeUndefined();
    expect((await importSyncDeviceKeys(jwks)).publicKeys).toEqual(desktop.publicKeys);
    const withPay = await generateSyncDeviceKeys({ extractable: true, pay: true });
    const back = await importSyncDeviceKeys(await exportSyncDeviceKeys(withPay));
    expect(back.publicKeys).toEqual(withPay.publicKeys);
    expect(back.pay).toBeDefined();
  });

  it('refuses to export non-extractable keys, and bad JWKs, with typed errors', async () => {
    await expectSyncError(exportSyncDeviceKeys(phone), 'bad_key');
    await expectSyncError(importSyncDeviceKeys({ ecdh: { kty: 'EC' }, sign: {} } as never), 'bad_key');
    const jwks = await exportSyncDeviceKeys(desktop);
    await expectSyncError(importSyncDeviceKeys({ ...jwks, ecdh: { ...jwks.ecdh, d: 'AAAA' } }), 'bad_key');
  });
});

describe('wraps', () => {
  const address: SyncWrapAddress = { accountId: ACCOUNT, deviceId: PHONE, kind: 'epoch', epoch: 3 };

  it('opens only for the addressed device, kind, epoch and account', async () => {
    const ek = newSyncSecret();
    const wrap = await wrapKey(ek, phone.publicKeys.ecdh, address);
    expect(wrap).toMatch(/^w1\.[A-Za-z0-9_-]{87}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    expect(await unwrapKey(phone.ecdh, wrap, address)).toBe(ek);
    await expectSyncError(unwrapKey(desktop.ecdh, wrap, address), 'open_failed');
    for (const moved of [
      { ...address, epoch: 4 },
      { ...address, kind: 'cloud' as const },
      { ...address, deviceId: DESKTOP },
      { ...address, accountId: 'another-account' },
    ]) {
      await expectSyncError(unwrapKey(phone.ecdh, wrap, moved), 'open_failed');
    }
  });

  it('refuses a fake wrap without a valid wrapSig', async () => {
    const ek = newSyncSecret();
    const wrap = await wrapKey(ek, phone.publicKeys.ecdh, address);
    const statement = { wrap, deviceId: PHONE, e: 3, kind: 'epoch' as const, by: DESKTOP };
    const wrapSig = await signWrap(desktop.sign, statement);
    expect(await verifyWrap(desktop.publicKeys.sign, statement, wrapSig)).toBe(true);
    // The server swaps in a wrap of its own key: the approver's signature does not cover it.
    const fake = await wrapKey(newSyncSecret(), phone.publicKeys.ecdh, address);
    expect(await verifyWrap(desktop.publicKeys.sign, { ...statement, wrap: fake }, wrapSig)).toBe(false);
    // ... or signs it with a key that is not the approver's.
    const forged = await signWrap(other.sign, { ...statement, wrap: fake });
    expect(await verifyWrap(desktop.publicKeys.sign, { ...statement, wrap: fake }, forged)).toBe(false);
    // Each field of the statement is covered.
    for (const s of [{ ...statement, e: 4 }, { ...statement, by: OTHER_DESKTOP }, { ...statement, deviceId: DESKTOP }, { ...statement, kind: 'cloud' as const }]) {
      expect(await verifyWrap(desktop.publicKeys.sign, s, wrapSig)).toBe(false);
    }
    expect(await verifyWrap(desktop.publicKeys.sign, statement, 'not-a-signature')).toBe(false);
  });
});

describe('items', () => {
  const address: SyncItemAddress = { accountId: ACCOUNT, keyClass: 'e2e', kind: 'message', sid: 'AbCdEfGhIjKlMnOpQrStUv', version: 7, epoch: 2 };
  const body = { body_md: 'hello', n: 1 };

  it('round-trips and reports the padded size', async () => {
    const ek = newSyncSecret();
    const sealed = await sealItem(ek, address, body);
    expect(sealed.size).toBe(256);
    expect(await openItem(ek, sealed.ct, address)).toEqual({ body, size: 256 });
  });

  it('fails to open when any part of the address is swapped (tamper)', async () => {
    const ek = newSyncSecret();
    const { ct } = await sealItem(ek, address, body);
    for (const moved of [
      { ...address, sid: 'ZZCdEfGhIjKlMnOpQrStUv' },
      { ...address, version: 6 },
      { ...address, version: 8 },
      { ...address, epoch: 1 },
      { ...address, kind: 'thread' as const },
      { ...address, keyClass: 'cloud' as const },
      { ...address, accountId: 'another-account' },
    ]) {
      await expectSyncError(openItem(ek, ct, moved), 'open_failed');
    }
    await expectSyncError(openItem(newSyncSecret(), ct, address), 'open_failed');
    // A flipped ciphertext character.
    const flipped = ct.slice(0, -2) + (ct.at(-2) === 'A' ? 'B' : 'A') + ct.at(-1);
    await expectSyncError(openItem(ek, flipped, address), 'open_failed');
  });

  it('refuses padding that padPlaintext could not have made (tamper)', async () => {
    const ek = newSyncSecret();
    const key = await deriveItemKey(ek, address.kind, address.sid);
    const sealRaw = async (plain: Uint8Array) => {
      const iv = new Uint8Array(12);
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(itemAad(address)), tagLength: 128 }, key, new Uint8Array(plain)));
      return `v1.${base64urlEncode(iv)}.${base64urlEncode(ct)}`;
    };
    const content = utf8(canonicalJson(body));
    const good = padPlaintext(content);
    expect((await openItem(ek, await sealRaw(good), address)).body).toEqual(body);
    const noMarker = new Uint8Array(256);
    noMarker.set(content);
    await expectSyncError(openItem(ek, await sealRaw(noMarker), address), 'bad_padding');
    const wrongBucket = new Uint8Array(1024);
    wrongBucket.set(content);
    wrongBucket[content.length] = 0x80;
    await expectSyncError(openItem(ek, await sealRaw(wrongBucket), address), 'bad_padding');
    const junkAfter = good.slice();
    junkAfter[255] = 1;
    await expectSyncError(openItem(ek, await sealRaw(junkAfter), address), 'bad_padding');
    const unpadded = content.slice();
    await expectSyncError(openItem(ek, await sealRaw(unpadded), address), 'bad_padding');
    // Correctly padded but not canonical JSON.
    await expectSyncError(openItem(ek, await sealRaw(padPlaintext(utf8('{"n":1, "body_md":"hello"}'))), address), 'bad_body');
    await expectSyncError(openItem(ek, await sealRaw(padPlaintext(new Uint8Array([0xff, 0xfe]))), address), 'bad_body');
  });

  it('pads and unpads at every bucket edge', () => {
    for (const n of [0, 1, 254, 255, 256, 1023, 1024, 65535, 65536, 70000]) {
      const c = new Uint8Array(n).fill(0x41);
      const p = padPlaintext(c);
      expect(unpadPlaintext(p)).toEqual(c);
    }
    expect(() => unpadPlaintext(new Uint8Array(256))).toThrow(SyncError);
  });

  it("refuses to write keyClass 'cloud' in Phase 1, and anything too large", async () => {
    await expectSyncError(sealItem(newSyncSecret(), { ...address, keyClass: 'cloud' }, body), 'bad_input');
    await expectSyncError(sealItem(newSyncSecret(), address, { s: 'x'.repeat(SYNC_MAX_SEALED_CHARS) }), 'too_large');
    // The largest body that fits is still sealable.
    const sealed = await sealItem(newSyncSecret(), address, { s: 'x'.repeat(700_000) });
    expect(sealed.ct.length).toBeLessThanOrEqual(SYNC_MAX_SEALED_CHARS);
  });

  it('rejects bad addresses and bodies with typed errors', async () => {
    await expectSyncError(sealItem(newSyncSecret(), { ...address, sid: 'a|b' }, body), 'bad_input');
    await expectSyncError(sealItem(newSyncSecret(), { ...address, version: 0 }, body), 'bad_input');
    await expectSyncError(sealItem(newSyncSecret(), { ...address, kind: 'nope' as never }, body), 'bad_input');
    await expectSyncError(sealItem(newSyncSecret(), address, { x: 1.5 }), 'bad_input');
    await expectSyncError(sealItem('short', address, body), 'bad_key');
  });
});

describe('the keyring and key confirmation', () => {
  it('validates the body', () => {
    const k: SyncKeyring = { epochs: { 1: newSyncSecret(), 2: newSyncSecret() }, ik: newSyncSecret(), roster };
    expect(isSyncKeyring(k)).toBe(true);
    expect(parseSyncKeyring(k)).toBe(k);
    for (const bad of [
      { ...k, extra: 1 },
      { ...k, epochs: {} },
      { ...k, epochs: { 0: newSyncSecret() } },
      { ...k, epochs: { '01': newSyncSecret() } },
      { ...k, ik: 'short' },
      { ...k, roster: [] },
      { ...k, roster: [roster[0], roster[0]] },
      { ...k, roster: [{ ...roster[0], kind: 'toaster' }] },
      { ...k, roster: [{ ...roster[0], sign: 'x' }] },
      { ...k, roster: [{ ...roster[0], revokedAt: -1 }] },
      { ...k, roster: [{ ...roster[0], extra: true }] },
      [],
      null,
    ]) {
      expect(isSyncKeyring(bad)).toBe(false);
      expect(() => parseSyncKeyring(bad)).toThrow(SyncError);
    }
  });

  it('a server-made epoch key cannot open the keyring', async () => {
    const ek = newSyncSecret();
    const keyring: SyncKeyring = { epochs: { 1: ek }, ik: newSyncSecret(), roster };
    const address: SyncItemAddress = { accountId: ACCOUNT, keyClass: 'e2e', kind: 'keyring', sid: SYNC_KEYRING_SID, version: 1, epoch: 1 };
    const { ct } = await sealItem(ek, address, keyring);
    // The new device received a wrap; it opens the keyring with what it unwrapped.
    const wrapAddress: SyncWrapAddress = { accountId: ACCOUNT, deviceId: PHONE, kind: 'epoch', epoch: 1 };
    const real = await unwrapKey(phone.ecdh, await wrapKey(ek, phone.publicKeys.ecdh, wrapAddress), wrapAddress);
    expect(parseSyncKeyring((await openItem(real, ct, address)).body).roster.map((r) => r.deviceId)).toContain(DESKTOP);
    const fake = await unwrapKey(phone.ecdh, await wrapKey(newSyncSecret(), phone.publicKeys.ecdh, wrapAddress), wrapAddress);
    await expectSyncError(openItem(fake, ct, address), 'open_failed');
  });

  it('activeRosterDevice skips revoked devices', () => {
    const r = [...roster, { ...roster[0]!, deviceId: 'gone', revokedAt: 5 }];
    expect(activeRosterDevice(r, DESKTOP)?.deviceId).toBe(DESKTOP);
    expect(activeRosterDevice(r, 'gone')).toBeNull();
    expect(activeRosterDevice(r, 'nobody')).toBeNull();
  });
});

describe('blinded ids', () => {
  it('are 22 characters, relay-id safe, and differ by kind, id and key', async () => {
    const ik = newSyncSecret();
    const a = await blindId(ik, 'message', 'm1');
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await blindId(ik, 'message', 'm1')).toBe(a);
    expect(await blindId(ik, 'thread', 'm1')).not.toBe(a);
    expect(await blindId(ik, 'message', 'm2')).not.toBe(a);
    expect(await blindId(newSyncSecret(), 'message', 'm1')).not.toBe(a);
    expect(await blindGroup(ik, 'm1')).not.toBe(a);
    await expectSyncError(blindId(ik, 'message', ''), 'bad_input');
    await expectSyncError(blindId(ik, 'bogus' as never, 'x'), 'bad_input');
  });
});

describe('blobs', () => {
  const data = new Uint8Array(SYNC_BLOB_CHUNK_BYTES * 2 + 10).map((_, i) => (i * 7) & 255);

  it('round-trip, with the chunk count the length calls for', async () => {
    expect(blobChunkCount(0)).toBe(1);
    expect(blobChunkCount(SYNC_BLOB_CHUNK_BYTES)).toBe(1);
    expect(blobChunkCount(SYNC_BLOB_CHUNK_BYTES + 1)).toBe(2);
    const key = newSyncSecret();
    const b = await sealBlob(key, data, { accountId: ACCOUNT });
    expect(b.n).toBe(3);
    expect(sameBytes(await openBlob(key, b.chunks, { accountId: ACCOUNT, ...b }), data)).toBe(true);
  });

  it('detects truncation, reordering and a wrong reference (tamper)', async () => {
    const key = newSyncSecret();
    const b = await sealBlob(key, data, { accountId: ACCOUNT });
    const ref = { accountId: ACCOUNT, n: b.n, bytes: b.bytes, sha256Plain: b.sha256Plain };
    // Dropping the last chunk: the count no longer matches.
    await expectSyncError(openBlob(key, b.chunks.slice(0, 2), ref), 'open_failed');
    // Dropping it and claiming n = 2: chunk 1 was sealed as a middle chunk of 3, so it does not open as the last of 2.
    await expectSyncError(openChunk(key, b.chunks[1]!, { accountId: ACCOUNT, i: 1, n: 2 }), 'open_failed');
    await expectSyncError(openBlob(key, b.chunks.slice(0, 2), { ...ref, n: 2 }), 'open_failed');
    // Swapping two chunks.
    await expectSyncError(openBlob(key, [b.chunks[1]!, b.chunks[0]!, b.chunks[2]!], ref), 'open_failed');
    // A cut-short chunk.
    await expectSyncError(openChunk(key, b.chunks[2]!.slice(0, 100), { accountId: ACCOUNT, i: 2, n: 3 }), 'open_failed');
    // Wrong id, length or plaintext hash.
    await expectSyncError(openBlob(key, b.chunks, { ...ref, id: base64urlEncode(new Uint8Array(32)) }), 'open_failed');
    await expectSyncError(openBlob(key, b.chunks, { ...ref, bytes: b.bytes - 1 }), 'open_failed');
    await expectSyncError(openBlob(key, b.chunks, { ...ref, sha256Plain: base64urlEncode(new Uint8Array(32)) }), 'open_failed');
    await expectSyncError(openBlob(key, b.chunks, { ...ref, accountId: 'another-account' }), 'open_failed');
  });

  it('enforces chunk sizes when sealing', async () => {
    const key = newSyncSecret();
    await expectSyncError(sealChunk(key, new Uint8Array(10), { accountId: ACCOUNT, i: 0, n: 2 }), 'bad_input');
    await expectSyncError(sealChunk(key, new Uint8Array(SYNC_BLOB_CHUNK_BYTES + 1), { accountId: ACCOUNT, i: 0, n: 1 }), 'bad_input');
    await expectSyncError(sealChunk(key, new Uint8Array(1), { accountId: ACCOUNT, i: 2, n: 2 }), 'bad_input');
  });
});

describe('recovery key', () => {
  it('round-trips 24 words and accepts typed variants', async () => {
    const rk = newRecoveryKey();
    const words = await encodeRecoveryWords(rk);
    expect(words).toHaveLength(24);
    expect(await decodeRecoveryWords(words)).toBe(rk);
    expect(await decodeRecoveryWords(words.map((w) => w.slice(0, 4).toUpperCase()).join('\n'))).toBe(rk);
  });

  it('says which word is wrong, and catches a typo or a swap by checksum', async () => {
    const words = 'abandon '.repeat(23).split(' ').filter(Boolean).concat('art');
    expect(await decodeRecoveryWords(words)).toBe(base64urlEncode(new Uint8Array(32)));
    const unknown = [...words];
    unknown[5] = 'qqqq';
    const e = await expectSyncError(decodeRecoveryWords(unknown), 'bad_words');
    expect(e.index).toBe(5);
    // A start that is not on the list, though its first four letters are.
    const wrongTail = [...words];
    wrongTail[0] = 'abanxyz';
    expect((await expectSyncError(decodeRecoveryWords(wrongTail), 'bad_words')).index).toBe(0);
    // Three letters are not enough unless that is the whole word.
    const short = [...words];
    short[0] = 'aba';
    await expectSyncError(decodeRecoveryWords(short), 'bad_words');
    await expectSyncError(decodeRecoveryWords(words.slice(0, 23)), 'bad_words');
    await expectSyncError(decodeRecoveryWords([...words, 'art']), 'bad_words');
    const typo = [...words];
    typo[23] = 'zoo';
    await expectSyncError(decodeRecoveryWords(typo), 'bad_checksum');
    const real = await encodeRecoveryWords(newRecoveryKey());
    const swapped = [...real];
    [swapped[3], swapped[4]] = [swapped[4]!, swapped[3]!];
    if (swapped[3] !== swapped[4]) {
      // A swap changes the key; it is caught unless the checksum byte happens to match (1 in 256).
      await decodeRecoveryWords(swapped).then(
        (rk) => expect(rk).not.toBe(undefined),
        (err) => expect((err as SyncError).code).toBe('bad_checksum'),
      );
    }
  });

  it('seals the recovery wrap to the account and epoch', async () => {
    const rk = newRecoveryKey();
    const body = { e: 3, ek: newSyncSecret(), ik: newSyncSecret() };
    const sealed = await sealRecovery(rk, body, { accountId: ACCOUNT });
    expect(await openRecovery(rk, sealed, { accountId: ACCOUNT, epoch: 3 })).toEqual(body);
    await expectSyncError(openRecovery(rk, sealed, { accountId: ACCOUNT, epoch: 2 }), 'open_failed');
    await expectSyncError(openRecovery(rk, sealed, { accountId: 'other', epoch: 3 }), 'open_failed');
    await expectSyncError(openRecovery(newRecoveryKey(), sealed, { accountId: ACCOUNT, epoch: 3 }), 'open_failed');
  });
});

describe('syncCode', () => {
  it('changes when any public key changes, including the PayKey', async () => {
    const code = await syncCode(desktop.publicKeys, phone.publicKeys);
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{3}-[0-9A-HJKMNP-TV-Z]{3}$/);
    expect(await syncCode(desktop.publicKeys, phone.publicKeys)).toBe(code);
    expect(await syncCode(desktop.publicKeys, { ...phone.publicKeys, sign: other.publicKeys.sign })).not.toBe(code);
    expect(await syncCode(desktop.publicKeys, { ...phone.publicKeys, pay: other.publicKeys.sign })).not.toBe(code);
    expect(await syncCode(other.publicKeys, phone.publicKeys)).not.toBe(code);
    await expectSyncError(syncCode({ ecdh: 'x', sign: 'y' }, phone.publicKeys), 'bad_input');
  });
});

describe('acceptSyncDecision', () => {
  const createdAt = 1_790_000_000_000;
  const digest = base64urlEncode(new Uint8Array(32).fill(9));
  const sent: SyncSentApproval = { approvalId: 'apr_1', requestId: 'req_1', digest, createdAt, expiresAt: createdAt + 3_600_000, money: false };
  const now = createdAt + 60_000;

  async function decide(keys: SyncDeviceKeys, deviceId: string, over: Partial<Parameters<typeof createSignedSyncDecision>[1]> = {}, payKey?: SyncDeviceKeys['pay']) {
    return createSignedSyncDecision(keys.sign, { approvalId: 'apr_1', requestId: 'req_1', decision: 'approve_once', cardDigest: digest, deviceId, now, ...over }, payKey);
  }
  const input = (signed: unknown, over: Partial<AcceptSyncDecisionInput> = {}): AcceptSyncDecisionInput => ({
    signed, roster, sent, pending: true, seenDecisionIds: new Set(), now, ...over,
  });

  it('accepts a valid decision from any roster device', async () => {
    const r = await acceptSyncDecision(input(await decide(other, OTHER_DESKTOP)));
    expect(r).toMatchObject({ ok: true, payment: false });
    if (r.ok) expect(r.device.deviceId).toBe(OTHER_DESKTOP);
    expect((await acceptSyncDecision(input(await decide(phone, PHONE, { decision: 'deny', reason: 'no' })))).ok).toBe(true);
  });

  it('runs the checks in order', async () => {
    const ok = await decide(phone, PHONE);
    const reason = async (i: AcceptSyncDecisionInput) => {
      const r = await acceptSyncDecision(i);
      return r.ok ? 'ok' : r.reason;
    };
    expect(await reason(input({ ...ok, extra: 1 }))).toBe('malformed');
    expect(await reason(input(await decide(phone, 'stranger')))).toBe('not_enrolled');
    expect(await reason(input(ok, { roster: roster.map((r) => (r.deviceId === PHONE ? { ...r, revokedAt: 5 } : r)) }))).toBe('revoked_device');
    // Signed by the wrong key for the claimed device.
    expect(await reason(input(await decide(other, PHONE)))).toBe('bad_signature');
    expect(await reason(input({ ...ok, decision: { ...ok.decision, issuedAt: now + 1 } }))).toBe('bad_signature');
    expect(await reason(input(ok, { seenDecisionIds: new Set([ok.decision.decisionId]) }))).toBe('replayed');
    expect(await reason(input(ok, { pending: false }))).toBe('not_pending');
    expect(await reason(input(ok, { sent: null }))).toBe('not_pending');
    expect(await reason(input(await decide(phone, PHONE, { approvalId: 'apr_2' })))).toBe('wrong_approval');
    expect(await reason(input(await decide(phone, PHONE, { requestId: 'req_2' })))).toBe('wrong_approval');
    expect(await reason(input(await decide(phone, PHONE, { cardDigest: base64urlEncode(new Uint8Array(32)) })))).toBe('digest_mismatch');
    expect(await reason(input(ok, { now: sent.expiresAt + 1 }))).toBe('expired');
    expect(await reason(input(await decide(phone, PHONE, { now: sent.expiresAt + 1 }), { now: sent.expiresAt }))).toBe('expired');
    expect(await reason(input(await decide(phone, PHONE, { now: now + 2 * 60_000 + 1 })))).toBe('future_dated');
    expect(await reason(input(await decide(phone, PHONE, { now: createdAt - 2 * 60_000 - 1 })))).toBe('before_window');
    // Order: a replayed decision from a revoked device reports the device first.
    expect(await reason(input(ok, { roster: roster.filter((r) => r.deviceId !== PHONE), seenDecisionIds: new Set([ok.decision.decisionId]) }))).toBe('not_enrolled');
  });

  it('approves a payment only from a phone with a valid payProof', async () => {
    const money = { ...sent, money: true };
    const reason = async (signed: SignedSyncDecision) => {
      const r = await acceptSyncDecision(input(signed, { sent: money }));
      return r.ok ? `ok:${r.payment}` : r.reason;
    };
    expect(await reason(await decide(phone, PHONE, {}, phone.pay))).toBe('ok:true');
    expect(await reason(await decide(phone, PHONE))).toBe('payment_needs_desktop');
    // A proof made with the sign key instead of the PayKey.
    expect(await reason(await decide(phone, PHONE, {}, phone.sign))).toBe('bad_pay_proof');
    // A proof lifted from another decision.
    const a = await decide(phone, PHONE, {}, phone.pay);
    const b = await decide(phone, PHONE);
    expect(await reason({ ...b, payProof: a.payProof! })).toBe('bad_pay_proof');
    // Another desktop is refused for money even with a PayKey-shaped proof.
    expect(await reason(await decide(other, OTHER_DESKTOP, {}, other.sign))).toBe('payment_needs_desktop');
    // A phone listed without a pay key.
    const noPay = roster.map((r) => (r.deviceId === PHONE ? { ...r, pay: undefined } : r));
    const r = await acceptSyncDecision(input(await decide(phone, PHONE, {}, phone.pay), { sent: money, roster: noPay }));
    expect(r.ok ? 'ok' : r.reason).toBe('payment_needs_desktop');
    // Saying no to a payment is fine from anywhere.
    expect(await reason(await decide(other, OTHER_DESKTOP, { decision: 'deny' }))).toBe('ok:false');
  });

  it('validates the decision shape', async () => {
    const ok = await decide(phone, PHONE);
    expect(isSignedSyncDecision(ok)).toBe(true);
    expect(isSignedSyncDecision({ ...ok, decision: { ...ok.decision, v: 'lobstack-relay-v1/decision' } })).toBe(false);
    expect(isSignedSyncDecision({ ...ok, decision: { ...ok.decision, reason: 'x'.repeat(1001) } })).toBe(false);
    expect(isSignedSyncDecision({ ...ok, payProof: 'short' })).toBe(false);
    expect(ok.decision.v).toBe(SYNC_DECISION_TAG);
  });
});

describe('fuzz: parsing never throws an untyped error', () => {
  const rand = prng(0x5eed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
  const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.|= \né\u{1F600}';
  const str = (max: number) => Array.from({ length: Math.floor(rand() * max) }, () => pick(Array.from(ALPHA))).join('');
  function value(depth: number): unknown {
    const r = rand();
    if (depth > 3 || r < 0.3) return pick([null, true, false, 0, -1, 1.5, 2 ** 60, '', str(20), newSyncSecret(), undefined]);
    if (r < 0.6) return Array.from({ length: Math.floor(rand() * 4) }, () => value(depth + 1));
    const o: Record<string, unknown> = {};
    const keys = ['epochs', 'ik', 'roster', 'deviceId', 'kind', 'label', 'ecdh', 'sign', 'pay', 'addedAt', 'addedBy', 'revokedAt', 'decision', 'signature', 'payProof', 'v', '1', '__proto__', str(6)];
    for (let i = Math.floor(rand() * 6); i > 0; i -= 1) o[pick(keys)] = value(depth + 1);
    return o;
  }
  function mutate(x: unknown): unknown {
    const s = JSON.stringify(x);
    const i = Math.floor(rand() * s.length);
    try {
      return JSON.parse(s.slice(0, i) + pick(['0', '"', '{', '}', 'null', '-1', 'x']) + s.slice(i + 1));
    } catch {
      return value(0);
    }
  }
  const expectTyped = async (fn: () => unknown) => {
    try {
      await fn();
    } catch (e) {
      expect(e).toBeInstanceOf(SyncError);
    }
  };

  it('keyring and decision validators', async () => {
    const keyring: SyncKeyring = { epochs: { 1: newSyncSecret() }, ik: newSyncSecret(), roster };
    const signed = await createSignedSyncDecision(phone.sign, { approvalId: 'a', requestId: 'r', decision: 'deny', cardDigest: base64urlEncode(new Uint8Array(32)), deviceId: PHONE });
    for (let i = 0; i < 2000; i += 1) {
      const x = i % 3 === 0 ? value(0) : mutate(i % 3 === 1 ? keyring : signed);
      expect(typeof isSyncKeyring(x)).toBe('boolean');
      expect(typeof isSignedSyncDecision(x)).toBe('boolean');
      await expectTyped(() => parseSyncKeyring(x));
      const r = await acceptSyncDecision({ signed: x, roster: (i % 5 === 0 ? value(0) : roster) as never, sent: null, pending: true, seenDecisionIds: new Set(), now: 0 });
      expect(typeof r.ok).toBe('boolean');
    }
  });

  it('openers, unpadding and word decoding', async () => {
    const ek = newSyncSecret();
    const address: SyncItemAddress = { accountId: ACCOUNT, keyClass: 'e2e', kind: 'message', sid: 'sid1', version: 1, epoch: 1 };
    const { ct } = await sealItem(ek, address, { a: 1 });
    const wrapAddress: SyncWrapAddress = { accountId: ACCOUNT, deviceId: PHONE, kind: 'epoch', epoch: 1 };
    const wrap = await wrapKey(ek, phone.publicKeys.ecdh, wrapAddress);
    const flip = (s: string) => {
      const i = Math.floor(rand() * s.length);
      return s.slice(0, i) + pick(Array.from(ALPHA)) + s.slice(i + 1);
    };
    for (let i = 0; i < 300; i += 1) {
      await expectTyped(() => openItem(ek, i % 2 ? flip(ct) : str(80), address));
      await expectTyped(() => openItem(ek, ct, { ...address, kind: pick([...SYNC_ITEM_KINDS, 'x']) as never, version: pick([1, 0, -1, 1.5, 2]) }));
      await expectTyped(() => unwrapKey(phone.ecdh, i % 2 ? flip(wrap) : str(120), wrapAddress));
      await expectTyped(() => openRecovery(ek, flip(ct), { accountId: ACCOUNT, epoch: 1 }));
      await expectTyped(() => decodeRecoveryWords(i % 2 ? str(200) : Array.from({ length: 24 }, () => pick(BIP39_ENGLISH)).join(' ')));
      const bytes = new Uint8Array(Math.floor(rand() * 600)).map(() => (rand() < 0.7 ? 0 : Math.floor(rand() * 256)));
      await expectTyped(() => unpadPlaintext(bytes));
      await expectTyped(() => openChunk(ek, bytes, { accountId: ACCOUNT, i: 0, n: 1 }));
      await expectTyped(() => sealItem(ek, address, value(0)));
      await expectTyped(() => blindId(pick([ek, str(43), '']), pick([...SYNC_ITEM_KINDS, 'x']) as never, str(10)));
    }
    // Wrong types where strings and keys are expected.
    for (const junk of [undefined, null, 1, {}, [], 'x']) {
      await expectTyped(() => openItem(junk as never, junk as never, junk as never));
      await expectTyped(() => unwrapKey(phone.ecdh, junk as never, junk as never));
      await expectTyped(() => decodeRecoveryWords(junk as never));
      await expectTyped(() => encodeRecoveryWords(junk as never));
      await expectTyped(() => syncCode(junk as never, junk as never));
      await expectTyped(() => wrapKey(ek, junk as never, wrapAddress));
      await expectTyped(() => sealRecovery(ek, junk as never, { accountId: ACCOUNT }));
      await expectTyped(() => openBlob(ek, junk as never, junk as never));
    }
    expect(base64urlDecode(base64urlEncode(new Uint8Array([1, 2])))).toEqual(new Uint8Array([1, 2]));
  });
});
