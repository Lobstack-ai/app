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
  encodeRecoveryWords,
  exportSyncDeviceKeys,
  generateSyncDeviceKeys,
  importSyncDeviceKeys,
  itemAad,
  itemKeyInfo,
  recoveryAad,
  sealBlob,
  sealItem,
  sealRecovery,
  signSyncDecision,
  signWrap,
  syncCode,
  syncPaddedSize,
  syncPublicKeyJson,
  verifyPayProof,
  verifySyncDecisionSignature,
  verifyWrap,
  wrapAad,
  wrapKey,
  type SyncDecision,
  type SyncDeviceJwks,
  type SyncItemAddress,
  type SyncKeyring,
  type SyncWrapAddress,
  type SyncWrapStatement,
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

async function keepOrSign(oldSig: string | undefined, verify: (sig: string) => Promise<boolean>, sign: () => Promise<string>): Promise<string> {
  if (!NEW_KEYS && oldSig && (await verify(oldSig))) return oldSig;
  return sign();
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

async function main(): Promise<void> {
  const accountId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const desktopId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
  const phoneId = '9a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

  const desktopJwks: SyncDeviceJwks = !NEW_KEYS && old ? old.keys.desktop.jwks : await freshJwks(false);
  const phoneJwks: SyncDeviceJwks = !NEW_KEYS && old ? old.keys.phone.jwks : await freshJwks(true);
  const ephemeralJwk: RelayPrivateJwk = !NEW_KEYS && old ? old.keys.ephemeral.jwk : await freshEphemeral();
  const desktop = await importSyncDeviceKeys(desktopJwks);
  const phone = await importSyncDeviceKeys(phoneJwks);
  const ephemeral = await importSyncDeviceKeys({ ecdh: ephemeralJwk, sign: desktopJwks.sign });

  const secrets = {
    ek1: patternSecret(0x10, 1),
    ek2: patternSecret(0x40, 3),
    ik: patternSecret(0xa0, 5),
    ck: patternSecret(0x31, 7),
    rk: patternSecret(0xc3, 11),
    blobKey: patternSecret(0x07, 13),
  };

  // ── Wraps ──
  const wrapCases: { name: string; key: string; to: 'desktop' | 'phone'; by: 'desktop' | 'phone'; address: SyncWrapAddress; nonce: string }[] = [
    { name: 'epoch 2 to the phone, by the desktop', key: secrets.ek2, to: 'phone', by: 'desktop', address: { accountId, deviceId: phoneId, kind: 'epoch', epoch: 2 }, nonce: patternNonce(0x20) },
    { name: 'epoch 1 to the desktop, by itself', key: secrets.ek1, to: 'desktop', by: 'desktop', address: { accountId, deviceId: desktopId, kind: 'epoch', epoch: 1 }, nonce: patternNonce(0x30) },
    { name: 'cloud key to the desktop, by the phone', key: secrets.ck, to: 'desktop', by: 'phone', address: { accountId, deviceId: desktopId, kind: 'cloud', epoch: 1 }, nonce: patternNonce(0x40) },
  ];
  const keysOf = { desktop, phone };
  const ids = { desktop: desktopId, phone: phoneId };
  const wraps = [];
  for (const [i, c] of wrapCases.entries()) {
    const recipient = keysOf[c.to].publicKeys.ecdh;
    const wrap = await wrapKey(c.key, recipient, c.address, { ephemeralJwk, nonce: base64urlDecode(c.nonce) });
    const pub = await crypto.subtle.importKey('raw', base64urlDecode(recipient), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, ephemeral.ecdh, 256));
    const statement: SyncWrapStatement = { wrap, deviceId: c.address.deviceId, e: c.address.epoch, kind: c.address.kind, by: ids[c.by] };
    const signer = keysOf[c.by];
    const wrapSig = await keepOrSign(
      old?.wraps?.[i]?.wrapSig,
      (sig) => verifyWrap(signer.publicKeys.sign, statement, sig),
      () => signWrap(signer.sign, statement),
    );
    wraps.push({
      name: c.name,
      key: c.key,
      to: c.to,
      by: c.by,
      address: c.address,
      aad: wrapAad(c.address),
      plaintext: canonicalJson({ e: c.address.epoch, k: c.key, kind: c.address.kind }),
      nonce: c.nonce,
      sharedSecret: base64urlEncode(shared),
      wrapKey: await hkdfBytes(shared, SYNC_INFO_WRAP),
      wrap,
      statement,
      statementCanonical: canonicalJson(statement),
      wrapSig,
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
  const threadGrp = blind.groups[0]!.grp;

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

  // ── Keyring ──
  const keyring: SyncKeyring = {
    epochs: { 1: secrets.ek1, 2: secrets.ek2 },
    ik: secrets.ik,
    roster: [
      { deviceId: desktopId, kind: 'desktop', label: 'MacBook Pro', ...desktop.publicKeys, addedAt: 1_790_000_000_000, addedBy: desktopId },
      { deviceId: phoneId, kind: 'phone', label: 'iPhone', ...phone.publicKeys, addedAt: 1_790_000_600_000, addedBy: desktopId },
      {
        deviceId: 'd6e1f0a2-5b3c-4d7e-8f9a-0b1c2d3e4f5a', kind: 'desktop', label: 'Old laptop',
        ecdh: desktop.publicKeys.ecdh, sign: desktop.publicKeys.sign, addedAt: 1_789_000_000_000, addedBy: desktopId, revokedAt: 1_790_000_300_000,
      },
    ],
  };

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
      name: 'the keyring',
      address: { accountId, keyClass: 'e2e', kind: 'keyring', sid: SYNC_KEYRING_SID, version: 5, epoch: 2 },
      body: keyring,
      nonce: patternNonce(0x80),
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
    const sealed = await sealItem(secrets[keyName], c.address, c.body, { nonce: base64urlDecode(c.nonce) });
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

  // ── Blobs ──
  const blobs = [];
  for (const bytes of [0, 100, 1024 * 1024, 1024 * 1024 + 5]) {
    const sealed = await sealBlob(secrets.blobKey, blobPattern(bytes), { accountId });
    blobs.push({
      plaintext: { pattern: '(k * 31 + 7) mod 256', bytes },
      n: sealed.n,
      chunks: await Promise.all(sealed.chunks.map(async (ct, i) => ({
        i,
        aad: chunkAad({ accountId, i, n: sealed.n }),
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
  const recoveryBody = { e: 2, ek: secrets.ek2, ik: secrets.ik };
  const recoveryNonce = patternNonce(0xa0);
  const recovery = {
    rk: secrets.rk,
    checksum,
    words: words.join(' '),
    typed: [
      words.map((w) => w.slice(0, 4)).join(' '),
      `  ${words.map((w) => w.toUpperCase()).join('   ')}\n`,
      words.map((w, i) => (i % 2 ? w : w.slice(0, Math.min(w.length, 5)))).join('\t'),
    ],
    bip39: BIP39_REFERENCE.map(([entropy, w]) => ({ entropy, words: w })),
    seal: {
      accountId,
      body: recoveryBody,
      key: await hkdfBytes(rkBytes, SYNC_INFO_RECOVERY),
      aad: recoveryAad(accountId, recoveryBody.e),
      nonce: recoveryNonce,
      sealed: await sealRecovery(secrets.rk, recoveryBody, { accountId, nonce: base64urlDecode(recoveryNonce) }),
    },
  };

  // ── Enrolment code ──
  const code = {
    approver: desktop.publicKeys,
    newcomer: phone.publicKeys,
    input: canonicalJson({ approver: desktop.publicKeys, newcomer: phone.publicKeys, v: SYNC_CODE_TAG }),
    code: await syncCode(desktop.publicKeys, phone.publicKeys),
    reversed: await syncCode(phone.publicKeys, desktop.publicKeys),
  };

  // ── Decisions ──
  const createdAt = 1_790_000_100_000;
  const decisionCases: { name: string; decision: SyncDecision; by: 'desktop' | 'phone'; pay: boolean }[] = [
    {
      name: 'a deny with a reason, from the desktop',
      by: 'desktop',
      pay: false,
      decision: {
        v: SYNC_DECISION_TAG, approvalId: 'apr_3f9c2a7b1e5d4c8a9b0e', requestId: 'req-42:toolu_01ABC', decision: 'deny',
        reason: 'Not on a Friday — wait for Monday.', cardDigest: 'Q2FyZERpZ2VzdC1mb3ItdmVjdG9ycy0zMi1ieXRlcyE',
        deviceId: desktopId, decisionId: 'dc_Zm9yLXZlY3RvcnMtb25s', issuedAt: createdAt + 5 * 60_000,
      },
    },
    {
      name: 'a payment approval from the phone, with payProof',
      by: 'phone',
      pay: true,
      decision: {
        v: SYNC_DECISION_TAG, approvalId: 'apr_7d1e0f2a3b4c5d6e7f80', requestId: 'req-43:toolu_02PAY', decision: 'approve_once',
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
    _about: 'Test vectors for end-to-end encrypted account sync, protocol v1. Generated by packages/core/scripts/sync-vectors.ts; checked by src/sync/sync-vectors.test.ts here and by the copy on lobstack.ai. Every output must match byte for byte, except ECDSA signatures (wrapSig, signature, payProof), which must verify. These keys and secrets are public test values: never use them for anything real.',
    version: SYNC_PROTOCOL_VERSION,
    constants: {
      hkdfSalt: SYNC_HKDF_SALT, infoWrap: SYNC_INFO_WRAP, infoItem: SYNC_INFO_ITEM, infoRecovery: SYNC_INFO_RECOVERY,
      decisionTag: SYNC_DECISION_TAG, codeTag: SYNC_CODE_TAG, keyringSid: SYNC_KEYRING_SID,
    },
    accountId,
    keys: {
      desktop: { deviceId: desktopId, jwks: desktopJwks, publicKeys: desktop.publicKeys, publicKeyJson: syncPublicKeyJson(desktop.publicKeys) },
      phone: { deviceId: phoneId, jwks: phoneJwks, publicKeys: phone.publicKeys, publicKeyJson: syncPublicKeyJson(phone.publicKeys) },
      ephemeral: { jwk: ephemeralJwk, publicKey: ephemeral.publicKeys.ecdh },
    },
    secrets,
    wraps,
    blind,
    padding,
    itemKeys,
    keyring,
    items,
    blobs,
    recovery,
    syncCode: code,
    decisions,
  };
  writeFileSync(FILE, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`wrote ${FILE}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
