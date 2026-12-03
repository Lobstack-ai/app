/*
 * Regenerate packages/core/src/sync/sync-vectors.json.
 *
 *   pnpm --filter @harness/core sync:vectors             recompute every output from the pinned inputs
 *   pnpm --filter @harness/core sync:vectors --new-keys  also mint fresh device and ephemeral keys (breaks
 *                                                        the website's copy until it takes the new file)
 *
 * The inputs -- keys, ids, secrets, nonces, bodies, times -- are pinned in the
 * script or in the file, so running this twice changes nothing. Every output
 * is deterministic except ECDSA signatures (ECDSA signs with a random k): an
 * existing signature is kept while it still verifies, and replaced only when
 * what it signs has changed.
 *
 * The website copies crypto.ts, wordlist.ts and this JSON and runs the same
 * checks (src/sync/sync-vectors.test.ts on this side). Every sealed string,
 * wrap, digest, id, word and code must match exactly; signatures must verify.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base64urlDecode, base64urlEncode, canonicalJson, utf8, type RelayPrivateJwk } from '../src/relay/protocol.js';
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
  SYNC_RECOVERY_SIGNER,
  SYNC_WRAP_SIG_TAG,
  blindGroup,
  blindId,
  blobKeyInfo,
  chunkAad,
  chunkNonce,
  __vectors,
  openItem,
  planRecoveryRotation,
  planRotation,
  encodeRecoveryWords,
  enrolCommit,
  exportSyncDeviceKeys,
  generateSyncDeviceKeys,
  importSyncDeviceKeys,
  itemAad,
  itemKeyInfo,
  keyringStatement,
  openKeyring,
  recoveryEnvelopeAad,
  recoveryWrapAddress,
  signSyncDecision,
  syncCode,
  syncPaddedSize,
  syncPublicKeyJson,
  verifyPayProof,
  verifySyncDecisionSignature,
  verifyWrap,
  wrapAad,
  wrapKeyInfo,
  wrapStatement,
  type SyncDecision,
  type SyncDeviceJwks,
  type SyncEnrolParty,
  type SyncItemAddress,
  type SyncKeyring,
  type SyncKeyringAddress,
  type SyncWrapAddress,
} from '../src/sync/crypto.js';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '../src/sync/sync-vectors.json');
const NEW_KEYS = process.argv.includes('--new-keys');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const old: any = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null;

/** 32 bytes `start, start+step, ...` (mod 256), base64url. Pinned, readable stand-ins for random secrets. */
function patternSecret(start: number, step: number): string {
  const b = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) b[i] = (start + i * step) & 255;
  return base64urlEncode(b);
}

/** 12 bytes `start, start+1, ...`, base64url. */
function patternNonce(start: number): string {
  const b = new Uint8Array(12);
  for (let i = 0; i < 12; i += 1) b[i] = (start + i) & 255;
  return base64urlEncode(b);
}

/** The blob plaintext pattern: byte k is (k * 31 + 7) mod 256. */
function blobPattern(bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  for (let k = 0; k < bytes; k += 1) out[k] = (k * 31 + 7) & 255;
  return out;
}

async function sha256b64(bytes: Uint8Array): Promise<string> {
  return base64urlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))));
}

async function hkdfBytes(ikm: Uint8Array<ArrayBuffer>, info: string): Promise<string> {
  const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(SYNC_HKDF_SALT), info: utf8(info) }, base, 256);
  return base64urlEncode(new Uint8Array(bits));
}

async function freshJwks(pay: boolean): Promise<SyncDeviceJwks> {
  return exportSyncDeviceKeys(await generateSyncDeviceKeys({ extractable: true, pay }));
}

async function freshEphemeral(): Promise<RelayPrivateJwk> {
  return (await freshJwks(false)).ecdh;
}

/** Official BIP-39 24-word vectors (trezor/python-mnemonic vectors.json, English), entropy as base64url. */
const BIP39_REFERENCE = [
  ['AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art'],
  ['f39_f39_f39_f39_f39_f39_f39_f39_f39_f39_f38', 'legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title'],
  ['gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIA', 'letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless'],
  ['__________________________________________8', 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo vote'],
  ['aKeerKIySHPqzFDLnG7KjMaOpdk2-YeHxgx-vHTmznw', 'hamster diagram private dutch cause delay private meat slide toddler razor book happy fancy gospel tennis maple dilemma loan word shrug inflict delay length'],
  ['n2ooeLJSB5mkTvGLx985TnBhoiTSwzzQFbFX10aGmGM', 'panda eyebrow bullet gorilla call smoke muffin taste mesh discover soft ostrich alcohol speed nation flash devote level hobby quick inner drive ghost inside'],
  ['Bm3KGiu36KHbKDIUjOmTPuoPOslUjXkxEtmpXJQH760', 'all hour make first leader extend hole alien behind guard gospel lava path output census museum junior mass reopen famous sing advance salt reform'],
  ['9YXBGuxSDbV901PGlVSyGomyD7BlCWb6Cp1vdP2YnY8', 'void come effort suffer camp survey warrior heavy shoot primary clutch crush open amazing screen patrol group space point ten exist slush involve unfold'],
] as const;

/** The blob format, built from WebCrypto directly (not from sealBlob, which makes its own key), so the vectors pin it independently. */
async function referenceBlob(key: string, salt: string, accountId: string, data: Uint8Array) {
  const base = await crypto.subtle.importKey('raw', base64urlDecode(key), 'HKDF', false, ['deriveKey']);
  const ck = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: utf8(SYNC_HKDF_SALT), info: utf8(blobKeyInfo(salt)) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const MiB = 1024 * 1024;
  const n = Math.max(1, Math.ceil(data.length / MiB));
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < n; i += 1) {
    let part = data.slice(i * MiB, (i + 1) * MiB);
    if (i === n - 1) {
      const padded = new Uint8Array(Math.ceil((part.length + 1) / 65536) * 65536);
      padded.set(part);
      padded[part.length] = 0x80;
      part = padded;
    }
    chunks.push(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: chunkNonce(i), additionalData: utf8(chunkAad(accountId, salt, i, n)), tagLength: 128 }, ck, new Uint8Array(part))));
  }
  const all = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  return { n, chunks, id: await sha256b64(all), sha256Plain: await sha256b64(data) };
}

async function main(): Promise<void> {
  const accountId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const desktopId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
  const phoneId = '9a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const oldLaptopId = 'd6e1f0a2-5b3c-4d7e-8f9a-0b1c2d3e4f5a';

  const desktopJwks: SyncDeviceJwks = !NEW_KEYS && old ? old.keys.desktop.jwks : await freshJwks(false);
  const phoneJwks: SyncDeviceJwks = !NEW_KEYS && old ? old.keys.phone.jwks : await freshJwks(true);
  const ephemeralJwk: RelayPrivateJwk = !NEW_KEYS && old ? old.keys.ephemeral.jwk : await freshEphemeral();
  const desktop = await importSyncDeviceKeys(desktopJwks);
  const phone = await importSyncDeviceKeys(phoneJwks);
  const ephemeral = await importSyncDeviceKeys({ ecdh: ephemeralJwk, sign: desktopJwks.sign });
  const restoredJwks: SyncDeviceJwks = !NEW_KEYS && old?.keys?.restored ? old.keys.restored.jwks : await freshJwks(false);
  const restored = await importSyncDeviceKeys(restoredJwks);
  const restoredId = '5e8f1c2a-7b3d-4e9f-a0b1-c2d3e4f5a6b7';
  // The account's recovery identity (signing + ECDH), and a second one for the "new recovery words" vector.
  const pinnedRecovery = async (slot: string): Promise<SyncDeviceJwks> => (!NEW_KEYS && old?.keys?.[slot]?.jwks ? old.keys[slot].jwks : freshJwks(false));
  const recoveryJwks = await pinnedRecovery('recovery');
  const recovery2Jwks = await pinnedRecovery('recovery2');

  const recoverySigner = await importSyncDeviceKeys(recoveryJwks);
  const recovery2 = await importSyncDeviceKeys(recovery2Jwks);
  const recoveryPublic = recoverySigner.publicKeys.sign;
  const recoveryEcdhPublic = recoverySigner.publicKeys.ecdh;

  const secrets = {
    ek1: patternSecret(0x10, 1),
    ek2: patternSecret(0x40, 3),
    ek3: patternSecret(0x55, 9),
    ek4: patternSecret(0x23, 29),
    ek5: patternSecret(0x3b, 31),
    ik: patternSecret(0xa0, 5),
    ck: patternSecret(0x31, 7),
    rk: patternSecret(0xc3, 11),
    blobKey: patternSecret(0x07, 13),
    nA: patternSecret(0x61, 17),
    nN: patternSecret(0x7a, 19),
  };
  const keysOf = { desktop, phone };

  // ── Enrolment: commit, reveal, code (the sessions make nonces inside; the vectors pin them) ──
  const approver: SyncEnrolParty = { deviceId: desktopId, keys: desktop.publicKeys, kind: 'desktop', label: 'MacBook Pro', nonce: secrets.nA };
  const newcomer: SyncEnrolParty = { deviceId: phoneId, keys: phone.publicKeys, kind: 'phone', label: 'iPhone', nonce: secrets.nN };
  const enrolment = {
    accountId,
    approver,
    newcomer,
    commitInput: canonicalJson({ accountId, deviceId: newcomer.deviceId, keys: newcomer.keys, kind: newcomer.kind, label: newcomer.label, nN: newcomer.nonce, v: SYNC_ENROL_COMMIT_TAG }),
    commit: await enrolCommit(accountId, newcomer),
    codeInput: canonicalJson({
      accountId,
      approver: { deviceId: approver.deviceId, keys: approver.keys, kind: approver.kind, label: approver.label, nA: approver.nonce },
      newcomer: { deviceId: newcomer.deviceId, keys: newcomer.keys, kind: newcomer.kind, label: newcomer.label, nN: newcomer.nonce },
      v: SYNC_CODE_TAG,
    }),
    code: await syncCode({ accountId, approver, newcomer }),
  };

  // ── Wraps ──
  const wrapCases: { name: string; key: string; to: 'desktop' | 'phone' | 'recovery'; address: SyncWrapAddress; nonce: string }[] = [
    { name: 'epoch 2 to the phone, by the desktop (enrolment)', key: secrets.ek2, to: 'phone', address: { accountId, deviceId: phoneId, kind: 'epoch', epoch: 2, by: desktopId }, nonce: patternNonce(0x20) },
    { name: 'epoch 1 to the desktop, by itself (first device)', key: secrets.ek1, to: 'desktop', address: { accountId, deviceId: desktopId, kind: 'epoch', epoch: 1, by: desktopId }, nonce: patternNonce(0x30) },
    { name: 'cloud key to the desktop, by the phone', key: secrets.ck, to: 'desktop', address: { accountId, deviceId: desktopId, kind: 'cloud', epoch: 1, by: phoneId }, nonce: patternNonce(0x40) },
    { name: 'the recovery wrap for epoch 3, to the recovery ECDH key, by the desktop', key: secrets.ek3, to: 'recovery', address: recoveryWrapAddress(accountId, 3, desktopId), nonce: patternNonce(0x44) },
    { name: 'epoch 4 to the desktop, by the recovery signer (a restore)', key: secrets.ek4, to: 'desktop', address: { accountId, deviceId: desktopId, kind: 'epoch', epoch: 4, by: SYNC_RECOVERY_SIGNER }, nonce: patternNonce(0x48) },
  ];
  const wraps = [];
  for (const [i, c] of wrapCases.entries()) {
    const recipient = c.to === 'recovery' ? recoveryEcdhPublic : keysOf[c.to].publicKeys.ecdh;
    const signer = c.address.by === desktopId ? desktop : c.address.by === phoneId ? phone : recoverySigner;
    const made = await __vectors.createSignedWrap(signer.sign, c.key, recipient, c.address, ephemeralJwk, base64urlDecode(c.nonce));
    const oldSig: string | undefined = old?.wraps?.[i]?.wrapSig;
    const keep = !NEW_KEYS && oldSig ? await verifyWrap(signer.publicKeys.sign, made.wrap, c.address, oldSig) : false;
    const pub = await crypto.subtle.importKey('raw', base64urlDecode(recipient), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, ephemeral.ecdh, 256));
    const info = wrapKeyInfo(ephemeral.publicKeys.ecdh, recipient);
    wraps.push({
      name: c.name,
      key: c.key,
      to: c.to,
      address: c.address,
      aad: wrapAad(c.address),
      plaintext: canonicalJson({ e: c.address.epoch, k: c.key, kind: c.address.kind }),
      nonce: c.nonce,
      sharedSecret: base64urlEncode(shared),
      info,
      wrapKey: await hkdfBytes(shared, info),
      wrap: made.wrap,
      statementCanonical: canonicalJson(wrapStatement(made.wrap, c.address)),
      wrapSig: keep && oldSig ? oldSig : made.wrapSig,
    });
  }

  // ── Blinded ids ──
  const blindIds = [
    { kind: 'message' as const, localId: 'msg_01J9Z3K4M5N6P7Q8R9S0T1V2W3' },
    { kind: 'thread' as const, localId: 'thr_01J9Z3K4M5N6P7Q8R9S0T1V2W3' },
    { kind: 'agent' as const, localId: 'bot_coder' },
    { kind: 'decision' as const, localId: 'apr_3f9c2a7b1e5d4c8a9b0e|dc_Zm9yLXZlY3RvcnMtb25s' },
    { kind: 'lease' as const, localId: 'thr_01J9Z3K4M5N6P7Q8R9S0T1V2W3' },
    { kind: 'memory' as const, localId: 'café|\u{1F600} not an ascii id' },
  ];
  const blind = {
    ids: await Promise.all(blindIds.map(async (b) => ({ ...b, input: `id|${b.kind}|${b.localId}`, sid: await blindId(secrets.ik, b.kind, b.localId) }))),
    groups: await Promise.all(['thr_01J9Z3K4M5N6P7Q8R9S0T1V2W3', 'bot_coder'].map(async (g) => ({ groupId: g, input: `grp|${g}`, grp: await blindGroup(secrets.ik, g) }))),
  };
  const messageSid = blind.ids[0]!.sid;
  const threadSid = blind.ids[1]!.sid;

  // ── Padding ──
  const padding = [0, 1, 254, 255, 256, 1023, 1024, 2047, 4095, 65535, 65536, 131071, 200000].map((content) => ({ content, padded: syncPaddedSize(content) }));

  // ── Item keys ──
  const itemKeys = await Promise.all([
    { epochKey: 'ek2', kind: 'message' as const, sid: messageSid },
    { epochKey: 'ek2', kind: 'thread' as const, sid: threadSid },
    { epochKey: 'ek2', kind: 'keyring' as const, sid: SYNC_KEYRING_SID },
    { epochKey: 'ek1', kind: 'message' as const, sid: messageSid },
  ].map(async (c) => ({
    ...c,
    info: itemKeyInfo(c.kind, c.sid),
    key: await hkdfBytes(base64urlDecode(secrets[c.epochKey as 'ek1' | 'ek2']), itemKeyInfo(c.kind, c.sid)),
  })));

  // ── Items ──
  const itemCases: { name: string; address: SyncItemAddress; body: unknown; nonce: string; full: boolean }[] = [
    {
      name: 'a message (256-byte bucket)',
      address: { accountId, keyClass: 'e2e', kind: 'message', sid: messageSid, version: 3, epoch: 2 },
      body: { workspaceId: 'ws_default', threadId: 'thr_01J9Z3K4M5N6P7Q8R9S0T1V2W3', author: 'user', body_md: 'Ship the sync crypto. café \u{1F600}', createdAt: 1_790_000_100_000 },
      nonce: patternNonce(0x50),
      full: true,
    },
    {
      name: 'a thread (1 KiB bucket)',
      address: { accountId, keyClass: 'e2e', kind: 'thread', sid: threadSid, version: 1, epoch: 2 },
      body: { workspaceId: 'ws_default', title: 'Release notes for 0.12, a title long enough to pass the first bucket', status: 'open', bot_id: 'bot_coder', channel_id: 'ch_general', cleared_at: null, fv: { title: [1_790_000_100_000, desktopId], status: [1_790_000_100_000, desktopId] }, notes: 'x'.repeat(120) },
      nonce: patternNonce(0x60),
      full: true,
    },
    {
      name: 'a tombstone',
      address: { accountId, keyClass: 'e2e', kind: 'message', sid: messageSid, version: 4, epoch: 2 },
      body: { deleted: true },
      nonce: patternNonce(0x70),
      full: true,
    },
    {
      name: 'a long message (128 KiB bucket; ct pinned by hash)',
      address: { accountId, keyClass: 'e2e', kind: 'message', sid: messageSid, version: 1, epoch: 1 },
      body: { body_md: 'long line\n'.repeat(7000) },
      nonce: patternNonce(0x90),
      full: false,
    },
  ];
  const items = [];
  for (const c of itemCases) {
    const keyName = c.address.epoch === 1 ? 'ek1' : 'ek2';
    const sealed = await __vectors.sealItem(secrets[keyName], c.address, c.body, base64urlDecode(c.nonce));
    items.push({
      name: c.name,
      epochKey: keyName,
      address: c.address,
      aad: itemAad(c.address),
      body: c.body,
      canonicalBytes: utf8(canonicalJson(c.body)).length,
      nonce: c.nonce,
      size: sealed.size,
      ...(c.full ? { ct: sealed.ct } : { ctLength: sealed.ct.length, ctSha256: await sha256b64(utf8(sealed.ct)) }),
    });
  }

  // ── Keyrings: epoch 2; its successor (epoch 3, the phone revoked); then a restore (epoch 4, signed by the recovery signer) ──
  const keyring: SyncKeyring = {
    epochs: { 1: secrets.ek1, 2: secrets.ek2 },
    ik: secrets.ik,
    recovery: recoveryPublic,
    recoveryEcdh: recoveryEcdhPublic,
    recoveryBy: desktopId,
    roster: [
      { deviceId: desktopId, kind: 'desktop', label: 'MacBook Pro', ...desktop.publicKeys, addedAt: 1_790_000_000_000, addedBy: desktopId },
      { deviceId: phoneId, kind: 'phone', label: 'iPhone', ...phone.publicKeys, addedAt: 1_790_000_600_000, addedBy: desktopId },
      {
        deviceId: oldLaptopId, kind: 'desktop', label: 'Old laptop',
        ecdh: desktop.publicKeys.ecdh, sign: desktop.publicKeys.sign, addedAt: 1_789_000_000_000, addedBy: desktopId, revokedAt: 1_790_000_300_000,
      },
    ],
  };
  const next: SyncKeyring = {
    epochs: { ...keyring.epochs, 3: secrets.ek3 },
    ik: secrets.ik,
    recovery: recoveryPublic,
    recoveryEcdh: recoveryEcdhPublic,
    recoveryBy: desktopId,
    roster: keyring.roster.map((r) => (r.deviceId === phoneId ? { ...r, revokedAt: 1_790_001_000_000 } : r)),
  };
  const restoredEntry = { deviceId: restoredId, kind: 'desktop' as const, label: 'Restored laptop', ...restored.publicKeys, addedAt: 1_790_002_000_000, addedBy: SYNC_RECOVERY_SIGNER };
  const plan = planRecoveryRotation(next, { self: restoredEntry, keep: [desktopId], newEk: secrets.ek4, now: 1_790_002_000_000 });
  // Right after the restore, the restored laptop makes new recovery words (recovery2) and holds them.
  const renewed: SyncKeyring = planRotation(plan.next, { by: restoredId, newEk: secrets.ek5, now: 1_790_002_000_001, newRecovery: { recovery: recovery2.publicKeys.sign, recoveryEcdh: recovery2.publicKeys.ecdh } });

  const signerOf = { desktop: { id: desktopId, keys: desktop }, recovery: { id: SYNC_RECOVERY_SIGNER, keys: recoverySigner }, restored: { id: restoredId, keys: restored } };
  const keyringCases: { name: string; keyring: SyncKeyring; address: SyncKeyringAddress; by: 'desktop' | 'recovery' | 'restored'; epochKey: 'ek2' | 'ek3' | 'ek4' | 'ek5'; nonce: string }[] = [
    { name: 'the keyring at epoch 2, written by the desktop', keyring, address: { accountId, version: 5, epoch: 2 }, by: 'desktop', epochKey: 'ek2', nonce: patternNonce(0x80) },
    { name: 'its successor: epoch 3, the phone revoked', keyring: next, address: { accountId, version: 6, epoch: 3 }, by: 'desktop', epochKey: 'ek3', nonce: patternNonce(0xb0) },
    { name: 'a restore: epoch 4, the restored laptop added and only the desktop kept, signed by the recovery signer', keyring: plan.next, address: { accountId, version: 7, epoch: 4 }, by: 'recovery', epochKey: 'ek4', nonce: patternNonce(0xc0) },
    { name: 'new recovery words right after the restore: epoch 5, recovery keys replaced, signed and held by the restored laptop', keyring: renewed, address: { accountId, version: 8, epoch: 5 }, by: 'restored', epochKey: 'ek5', nonce: patternNonce(0xd0) },
  ];
  const keyrings = [];
  let prevKeyring: SyncKeyring | null = null;
  for (const [i, c] of keyringCases.entries()) {
    const signer = signerOf[c.by];
    const statement = await keyringStatement(c.keyring, c.address, signer.id);
    const oldSig: string | undefined = !NEW_KEYS ? old?.keyrings?.[i]?.keyringSig : undefined;
    let sealed: { ct: string; size: number };
    try {
      sealed = await __vectors.sealKeyring(c.keyring, c.address, { deviceId: signer.id, sign: signer.keys.sign }, base64urlDecode(c.nonce), oldSig);
    } catch {
      sealed = await __vectors.sealKeyring(c.keyring, c.address, { deviceId: signer.id, sign: signer.keys.sign }, base64urlDecode(c.nonce));
    }
    const opened = await openKeyring(secrets[c.epochKey], sealed.ct, c.address, prevKeyring);
    prevKeyring = opened.keyring;
    const item = await openItem(secrets[c.epochKey], sealed.ct, { accountId, keyClass: 'e2e', kind: 'keyring', sid: SYNC_KEYRING_SID, version: c.address.version, epoch: c.address.epoch });
    keyrings.push({
      name: c.name,
      epochKey: c.epochKey,
      address: c.address,
      by: signer.id,
      keyring: opened.keyring,
      statementCanonical: canonicalJson(statement),
      keyringSig: (item.body as { keyringSig: string }).keyringSig,
      nonce: c.nonce,
      size: sealed.size,
      ct: sealed.ct,
    });
  }

  // ── Blobs (reference construction; sealBlob makes its own key) ──
  const blobSalt = base64urlEncode(new Uint8Array([0x5a, 0x11, 0x7e, 0x03, 0x99, 0x42, 0xc8, 0x1d, 0x60, 0xfe, 0x2b, 0x37, 0x84, 0x0a, 0xd5, 0x6f]));
  const blobs = [];
  for (const bytes of [0, 100, 1024 * 1024, 1024 * 1024 + 5]) {
    const sealed = await referenceBlob(secrets.blobKey, blobSalt, accountId, blobPattern(bytes));
    blobs.push({
      plaintext: { pattern: '(k * 31 + 7) mod 256', bytes },
      key: secrets.blobKey,
      salt: blobSalt,
      info: blobKeyInfo(blobSalt),
      chunkKey: await hkdfBytes(base64urlDecode(secrets.blobKey), blobKeyInfo(blobSalt)),
      n: sealed.n,
      chunks: await Promise.all(sealed.chunks.map(async (ct, i) => ({
        i,
        aad: chunkAad(accountId, blobSalt, i, sealed.n),
        nonce: base64urlEncode(chunkNonce(i)),
        ctBytes: ct.length,
        ctSha256: await sha256b64(ct),
      }))),
      id: sealed.id,
      sha256Plain: sealed.sha256Plain,
    });
  }

  // ── Recovery ──
  const words = await encodeRecoveryWords(secrets.rk);
  const rkBytes = base64urlDecode(secrets.rk);
  const checksum = new Uint8Array(await crypto.subtle.digest('SHA-256', rkBytes))[0]!;
  const envelopeBody = { rsk: recoveryJwks.sign, recoveryEcdh: recoveryJwks.ecdh };
  const envelopeNonce = patternNonce(0xa0);
  const recovery = {
    rk: secrets.rk,
    checksum,
    words: words.join(' '),
    warning: RECOVERY_WARNING,
    typed: [
      words.map((w) => w.slice(0, 4)).join(' '),
      `  ${words.map((w) => w.toUpperCase()).join('   ')}\n`,
      words.map((w, i) => (i % 2 ? w : w.slice(0, Math.min(w.length, 5)))).join('\t'),
    ],
    bip39: BIP39_REFERENCE.map(([entropy, w]) => ({ entropy, words: w })),
    envelope: {
      accountId,
      body: envelopeBody,
      key: await hkdfBytes(rkBytes, SYNC_INFO_RECOVERY),
      aad: recoveryEnvelopeAad(accountId),
      nonce: envelopeNonce,
      sealed: await __vectors.sealRecoveryEnvelope(secrets.rk, envelopeBody, accountId, base64urlDecode(envelopeNonce)),
      recovery: recoveryPublic,
      recoveryEcdh: recoveryEcdhPublic,
    },
    /** The restore replays wraps[3] (the epoch-3 recovery wrap) with keyrings[1], then plans keyrings[2]. */
    restore: { wrapIndex: 3, keyringIndex: 1, resultIndex: 2 },
  };

  // ── Decisions ──
  const createdAt = 1_790_000_100_000;
  const decisionCases: { name: string; decision: SyncDecision; by: 'desktop' | 'phone'; pay: boolean }[] = [
    {
      name: 'a deny with a reason, from the desktop',
      by: 'desktop',
      pay: false,
      decision: {
        v: SYNC_DECISION_TAG, accountId, approvalId: 'apr_3f9c2a7b1e5d4c8a9b0e', requestId: 'req-42:toolu_01ABC', decision: 'deny',
        reason: 'Not on a Friday — wait for Monday.', cardDigest: 'Q2FyZERpZ2VzdC1mb3ItdmVjdG9ycy0zMi1ieXRlcyE',
        deviceId: desktopId, decisionId: 'dc_Zm9yLXZlY3RvcnMtb25s', issuedAt: createdAt + 5 * 60_000,
      },
    },
    {
      name: 'a payment approval from the phone, with payProof',
      by: 'phone',
      pay: true,
      decision: {
        v: SYNC_DECISION_TAG, accountId, approvalId: 'apr_7d1e0f2a3b4c5d6e7f80', requestId: 'req-43:toolu_02PAY', decision: 'approve_once',
        cardDigest: 'UGF5bWVudENhcmREaWdlc3QtZm9yLXZlY3RvcnMtMzI', deviceId: phoneId, decisionId: 'dc_cGF5LXZlY3Rvci1vbmx5', issuedAt: createdAt + 60_000,
      },
    },
  ];
  const decisions = [];
  for (const [i, c] of decisionCases.entries()) {
    const k = keysOf[c.by];
    const prev = old?.decisions?.[i]?.signed;
    const fresh = NEW_KEYS || !prev || canonicalJson(prev.decision) !== canonicalJson(c.decision);
    let signed = fresh ? null : prev;
    if (signed) {
      const okSig = await verifySyncDecisionSignature(k.publicKeys.sign, signed);
      const okPay = !c.pay || (k.publicKeys.pay !== undefined && (await verifyPayProof(k.publicKeys.pay, signed)));
      if (!okSig || !okPay) signed = null;
    }
    if (!signed) signed = await signSyncDecision(k.sign, c.decision, c.pay ? k.pay : undefined);
    decisions.push({ name: c.name, by: c.by, canonical: canonicalJson(c.decision), signed });
  }

  const out = {
    _about: 'Test vectors for end-to-end encrypted account sync, protocol v1. Generated by packages/core/scripts/sync-vectors.ts; checked by src/sync/sync-vectors.test.ts here and by the copy on lobstack.ai. Every output must match byte for byte, except ECDSA signatures (wrapSig, keyringSig, signature, payProof), which must verify. These keys and secrets are public test values: never use them for anything real.',
    version: SYNC_PROTOCOL_VERSION,
    constants: {
      hkdfSalt: SYNC_HKDF_SALT, infoWrap: SYNC_INFO_WRAP, infoItem: SYNC_INFO_ITEM, infoRecovery: SYNC_INFO_RECOVERY, infoBlob: SYNC_INFO_BLOB,
      decisionTag: SYNC_DECISION_TAG, wrapSigTag: SYNC_WRAP_SIG_TAG, keyringSigTag: SYNC_KEYRING_SIG_TAG,
      enrolCommitTag: SYNC_ENROL_COMMIT_TAG, codeTag: SYNC_CODE_TAG, keyringSid: SYNC_KEYRING_SID, recoverySigner: SYNC_RECOVERY_SIGNER,
    },
    accountId,
    keys: {
      desktop: { deviceId: desktopId, jwks: desktopJwks, publicKeys: desktop.publicKeys, publicKeyJson: await syncPublicKeyJson(desktop.publicKeys) },
      phone: { deviceId: phoneId, jwks: phoneJwks, publicKeys: phone.publicKeys, publicKeyJson: await syncPublicKeyJson(phone.publicKeys) },
      ephemeral: { jwk: ephemeralJwk, publicKey: ephemeral.publicKeys.ecdh },
      restored: { deviceId: restoredId, jwks: restoredJwks, publicKeys: restored.publicKeys },
      recovery: { jwks: recoveryJwks, publicKeys: recoverySigner.publicKeys },
      recovery2: { jwks: recovery2Jwks, publicKeys: recovery2.publicKeys },
    },
    secrets,
    enrolment,
    wraps,
    blind,
    padding,
    itemKeys,
    items,
    keyrings,
    blobs,
    recovery,
    decisions,
  };
  writeFileSync(FILE, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`wrote ${FILE}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
