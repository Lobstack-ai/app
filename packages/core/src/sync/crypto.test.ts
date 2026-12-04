import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { base64urlDecode, base64urlEncode, canonicalJson, utf8 } from '../relay/protocol';
import { BIP39_ENGLISH } from './wordlist';
import * as syncIndex from './index';
import * as cryptoModule from './crypto';
import {
  RECOVERY_WARNING,
  SYNC_BLOB_CHUNK_BYTES,
  SYNC_DECISION_TAG,
  SYNC_ITEM_KINDS,
  SYNC_KEYRING_SID,
  SYNC_MAX_SEALED_CHARS,
  SYNC_RECOVERY_SIGNER,
  SyncError,
  acceptEnrolment,
  acceptRecovery,
  acceptSyncDecision,
  activeRosterDevice,
  blindGroup,
  blindId,
  blobChunkCount,
  checkKeyringSuccessor,
  checkSyncPublicKeys,
  createSignedSyncDecision,
  createSignedWrap,
  decodeRecoveryWords,
  deriveItemKey,
  detectKeyringFork,
  encodeRecoveryWords,
  enrolCommit,
  enrolmentRosterEntry,
  exportSyncDeviceKeys,
  newRecoverySetup,
  needsNewRecoveryWords,
  planRotation,
  openRecoveryEnvelope,
  createRecoveryWrap,
  recoveryWrapAddress,
  acceptRestore,
  generateSyncDeviceKeys,
  importSyncDeviceKeys,
  isSignedSyncDecision,
  isSyncBlobRef,
  isSyncKeyring,
  itemAad,
  keyringChanges,
  keyringEpoch,
  minAcceptableEpoch,
  newRecoveryKey,
  newSyncSecret,
  normalizeSyncCode,
  openBlob,
  openChunk,
  openEnrolmentWrap,
  openItem,
  openKeyring,
  openOwnWrap,
  openSignedWrap,
  padPlaintext,
  parseSyncKeyring,
  planRecoveryRotation,
  sealBlob,
  sealItem,
  sealKeyring,
  startApproverEnrolment,
  startNewcomerEnrolment,
  syncCode,
  syncPublicKeyJson,
  unpadPlaintext,
  verifyEnrolCommit,
  verifyEnrolTranscript,
  verifyWrap,
  type AcceptSyncDecisionInput,
  type SignedSyncDecision,
  type SyncDeviceKeys,
  type SyncEnrolParty,
  type SyncEnrolSelf,
  type SyncEnrolTranscript,
  type SyncItemAddress,
  type SyncKeyring,
  type SyncKeyringAddress,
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
let keyring: SyncKeyring;
let recSetup: Awaited<ReturnType<typeof newRecoverySetup>>;

beforeAll(async () => {
  desktop = await generateSyncDeviceKeys({ extractable: true });
  phone = await generateSyncDeviceKeys({ pay: true });
  other = await generateSyncDeviceKeys();
  recSetup = await newRecoverySetup(ACCOUNT);
  roster = [
    { deviceId: DESKTOP, kind: 'desktop', label: 'MacBook', ...desktop.publicKeys, addedAt: 1, addedBy: DESKTOP },
    { deviceId: PHONE, kind: 'phone', label: 'iPhone', ...phone.publicKeys, addedAt: 2, addedBy: DESKTOP },
    { deviceId: OTHER_DESKTOP, kind: 'desktop', label: 'Studio', ...other.publicKeys, addedAt: 3, addedBy: DESKTOP },
  ];
  keyring = { epochs: { 1: newSyncSecret(), 2: newSyncSecret() }, ik: newSyncSecret(), recovery: recSetup.recovery, recoveryEcdh: recSetup.recoveryEcdh, recoveryBy: DESKTOP, roster };
});

/** Every .ts/.tsx file under `dir`, skipping node_modules and build output. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

/** Every import specifier in a source text: single, double or backtick quotes; static, re-export or dynamic. */
function specifiers(text: string): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const re = /\b(?:from|import)\s*\(?\s*(['"`])([^'"`]+)\1/g;
  return Array.from(code.matchAll(re), (m) => m[2] as string);
}

describe('the copy rule', () => {
  const here = fileURLToPath(new URL('.', import.meta.url));

  it('finds imports in every quoting style', () => {
    expect(specifiers(`import a from 'x';\nimport { b } from "y";\nconst c = await import(\`z\`);\nexport * from './w';\n// from 'commented'\n/* import "also" */`)).toEqual(['x', 'y', 'z', './w']);
  });

  it('crypto.ts imports only the relay protocol and the word list, and the word list imports nothing', () => {
    // The website copies these files verbatim (docs/specs/account-sync-crypto.md), so they must stay self-contained.
    expect(specifiers(readFileSync(join(here, 'crypto.ts'), 'utf8'))).toEqual(['../relay/protocol', './wordlist']);
    expect(specifiers(readFileSync(join(here, 'wordlist.ts'), 'utf8'))).toEqual([]);
  });

  it('exports no unsigned unwrap, no caller blob key, and no pinned-nonce hook outside __vectors', () => {
    for (const name of ['unwrapKey', 'wrapKey', 'sealChunk', 'unwrapVerified']) expect(name in cryptoModule).toBe(false);
    expect(sealBlob.length).toBe(2);
    expect(createSignedWrap.length).toBe(4);
    expect(sealItem.length).toBe(3);
    expect(sealKeyring.length).toBe(3);
    for (const name of ['sealRecovery', 'openRecovery', 'generateRecoverySigner', 'sealRecoveryEnvelope']) expect(name in cryptoModule).toBe(false);
    expect(newRecoverySetup.length).toBe(1);
  });

  it('the package index re-exports everything but __vectors', () => {
    const fromCrypto = Object.keys(cryptoModule).filter((k) => k !== '__vectors').sort();
    expect('__vectors' in syncIndex).toBe(false);
    expect(Object.keys(syncIndex).filter((k) => k !== 'BIP39_ENGLISH').sort()).toEqual(fromCrypto);
  });

  it('nothing but the vectors script and tests names __vectors', () => {
    const repo = fileURLToPath(new URL('../../../../', import.meta.url));
    const allowed = (p: string) => p.endsWith('/sync/crypto.ts') || p.endsWith('.test.ts') || p.endsWith('/scripts/sync-vectors.ts');
    const offenders: string[] = [];
    for (const root of ['packages', 'apps']) {
      for (const f of sourceFiles(join(repo, root))) {
        if (!allowed(f) && readFileSync(f, 'utf8').includes('__vectors')) offenders.push(f);
      }
    }
    expect(offenders).toEqual([]);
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

  it('imports every public key as a real curve point', async () => {
    expect(await checkSyncPublicKeys(phone.publicKeys)).toEqual(phone.publicKeys);
    const notAPoint = base64urlEncode(new Uint8Array([4, ...new Uint8Array(64).fill(7)]));
    await expectSyncError(checkSyncPublicKeys({ ...phone.publicKeys, pay: notAPoint }), 'bad_key');
    await expectSyncError(checkSyncPublicKeys({ ...phone.publicKeys, sign: notAPoint }), 'bad_key');
    await expectSyncError(syncPublicKeyJson({ ecdh: notAPoint, sign: phone.publicKeys.sign }), 'bad_key');
  });
});

/** Run a whole honest enrolment of `newcomerKeys` approved by the desktop, through the one-shot sessions. */
async function enrol(newcomerKeys: SyncDeviceKeys, newcomerId: string, opts: { kind?: SyncEnrolSelf['kind'] } = {}) {
  const nSelf: SyncEnrolSelf = { deviceId: newcomerId, keys: newcomerKeys.publicKeys, kind: opts.kind ?? 'phone', label: 'New phone' };
  const aSelf: SyncEnrolSelf = { deviceId: DESKTOP, keys: desktop.publicKeys, kind: 'desktop', label: 'MacBook' };
  const newcomer = await startNewcomerEnrolment(ACCOUNT, nSelf);
  const approver = await startApproverEnrolment(ACCOUNT, aSelf, newcomer.commit);
  const { reveal, code: newcomerCode } = await newcomer.receiveApprover(approver.party);
  const { code: approverCode } = await approver.receiveReveal(reveal);
  return { newcomer, approver, newcomerCode, approverCode };
}

describe('enrolment: one-shot sessions, commit, reveal, both people confirm', () => {
  const party = (id: string, keys: SyncDeviceKeys, kind: SyncEnrolParty['kind'], label: string): SyncEnrolParty => ({ deviceId: id, keys: keys.publicKeys, kind, label, nonce: newSyncSecret() });

  it('an honest enrolment shows the same code on both screens, and each side confirms', async () => {
    const { newcomer, approver, newcomerCode, approverCode } = await enrol(phone, 'dev-phone-9');
    expect(newcomerCode).toBe(approverCode);
    expect(newcomerCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{3}-[0-9A-HJKMNP-TV-Z]{3}$/);
    const tn = newcomer.confirm(newcomerCode.toLowerCase().replace('-', ' '));
    const ta = approver.confirm(approverCode);
    expect(tn).toEqual(ta);
    expect(await verifyEnrolTranscript(tn)).toBe(true);
    expect((await enrolmentRosterEntry(ta, 5)).deviceId).toBe('dev-phone-9');
    expect(normalizeSyncCode('abc-dO1')).toBe('ABC-D01');
  });

  it('each session is one shot: no second counter-message, no second confirm (finding 2)', async () => {
    const { newcomer, approver, newcomerCode } = await enrol(phone, 'dev-phone-9');
    await expectSyncError(newcomer.receiveApprover(approver.party), 'session_used');
    await expectSyncError(approver.receiveReveal(party('dev-phone-9', phone, 'phone', 'x')), 'session_used');
    newcomer.confirm(newcomerCode);
    await expectSyncError(() => newcomer.confirm(newcomerCode), 'session_used');
    // A wrong code burns the session: retrying needs a new enrolment (new nonce, new commitment).
    const second = await enrol(phone, 'dev-phone-9');
    await expectSyncError(() => second.approver.confirm('000-000'), 'bad_code');
    await expectSyncError(() => second.approver.confirm(second.approverCode), 'session_used');
    // The nonces are made inside, fresh each time.
    const a = await startNewcomerEnrolment(ACCOUNT, { deviceId: 'd1', keys: phone.publicKeys, kind: 'phone', label: 'x' });
    const b = await startNewcomerEnrolment(ACCOUNT, { deviceId: 'd1', keys: phone.publicKeys, kind: 'phone', label: 'x' });
    expect(a.commit).not.toBe(b.commit);
  });

  it('the approver refuses a reveal that differs from the commitment', async () => {
    const n = await startNewcomerEnrolment(ACCOUNT, { deviceId: 'dev-n', keys: phone.publicKeys, kind: 'phone', label: 'iPhone' });
    const a = await startApproverEnrolment(ACCOUNT, { deviceId: DESKTOP, keys: desktop.publicKeys, kind: 'desktop', label: 'MacBook' }, n.commit);
    const { reveal } = await n.receiveApprover(a.party);
    await expectSyncError(a.receiveReveal({ ...reveal, nonce: newSyncSecret() }), 'bad_code');
    await expectSyncError(a.receiveReveal(reveal), 'session_used');
  });

  it('binds the account, device id, keys, kind, label and nonce (finding 8)', async () => {
    const n = party('dev-n', phone, 'phone', 'iPhone');
    const c = await enrolCommit(ACCOUNT, n);
    expect(await verifyEnrolCommit(c, ACCOUNT, n)).toBe(true);
    for (const [acct, changed] of [
      ['another-account', n],
      [ACCOUNT, { ...n, nonce: newSyncSecret() }],
      [ACCOUNT, { ...n, label: 'iPhone 2' }],
      [ACCOUNT, { ...n, kind: 'desktop' as const }],
      [ACCOUNT, { ...n, deviceId: 'dev-m' }],
      [ACCOUNT, { ...n, keys: { ...n.keys, pay: other.publicKeys.sign } }],
    ] as const) {
      expect(await verifyEnrolCommit(c, acct, changed)).toBe(false);
    }
    const a = party(DESKTOP, desktop, 'desktop', 'MacBook');
    const code = await syncCode({ accountId: ACCOUNT, approver: a, newcomer: n });
    expect(await syncCode({ accountId: 'another-account', approver: a, newcomer: n })).not.toBe(code);
    expect(await syncCode({ accountId: ACCOUNT, approver: { ...a, deviceId: 'dev-x' }, newcomer: n })).not.toBe(code);
  });

  it('refuses keys that are not curve points, and reserved ids', async () => {
    const notAPoint = base64urlEncode(new Uint8Array([4, ...new Uint8Array(64).fill(1)]));
    await expectSyncError(startNewcomerEnrolment(ACCOUNT, { deviceId: 'd', keys: { ...phone.publicKeys, pay: notAPoint }, kind: 'phone', label: 'x' }), 'bad_key');
    await expectSyncError(startNewcomerEnrolment(ACCOUNT, { deviceId: SYNC_RECOVERY_SIGNER, keys: phone.publicKeys, kind: 'phone', label: 'x' }), 'bad_input');
    await expectSyncError(startNewcomerEnrolment(ACCOUNT, { deviceId: 'd', keys: phone.publicKeys, kind: 'phone', label: 'x'.repeat(300) }), 'bad_input');
  });

  it('a fake approver cannot enrol the newcomer: it opens nothing unless its person confirmed the code (finding 1)', async () => {
    // The real newcomer starts an enrolment; the server answers as an approver of its own (its own account and keys).
    const newcomerKeys = await generateSyncDeviceKeys({ pay: true });
    const nSelf: SyncEnrolSelf = { deviceId: 'dev-new', keys: newcomerKeys.publicKeys, kind: 'phone', label: 'New phone' };
    const session = await startNewcomerEnrolment(ACCOUNT, nSelf);
    const server = await generateSyncDeviceKeys();
    const fakeApprover = await startApproverEnrolment(ACCOUNT, { deviceId: DESKTOP, keys: server.publicKeys, kind: 'desktop', label: 'MacBook' }, session.commit);
    const { reveal, code } = await session.receiveApprover(fakeApprover.party);
    await fakeApprover.receiveReveal(reveal);
    // The server writes a keyring of its own and wraps its key to the newcomer.
    const ek = newSyncSecret();
    const fakeRing: SyncKeyring = {
      epochs: { 1: ek }, ik: newSyncSecret(), recovery: recSetup.recovery, recoveryEcdh: recSetup.recoveryEcdh, recoveryBy: DESKTOP,
      roster: [
        { deviceId: DESKTOP, kind: 'desktop', label: 'MacBook', ...server.publicKeys, addedAt: 1, addedBy: DESKTOP },
        { deviceId: 'dev-new', kind: 'phone', label: 'New phone', ...newcomerKeys.publicKeys, addedAt: 2, addedBy: DESKTOP },
      ],
    };
    const keyringAddress = { accountId: ACCOUNT, version: 1, epoch: 1 };
    const { ct: keyringCt } = await sealKeyring(fakeRing, keyringAddress, { deviceId: DESKTOP, sign: server.sign });
    const w = await createSignedWrap(server.sign, ek, newcomerKeys.publicKeys.ecdh, { accountId: ACCOUNT, deviceId: 'dev-new', kind: 'epoch', epoch: 1, by: DESKTOP });
    // The person compares with the code their real MacBook shows, which differs, so they never confirm:
    // without a confirmed transcript there is nothing to open with.
    const realDeviceCode = await syncCode({ accountId: ACCOUNT, approver: { deviceId: DESKTOP, keys: desktop.publicKeys, kind: 'desktop', label: 'MacBook', nonce: newSyncSecret() }, newcomer: reveal });
    await expectSyncError(() => session.confirm(realDeviceCode === code ? '000-000' : realDeviceCode), 'bad_code');
    const unconfirmed: SyncEnrolTranscript = { accountId: ACCOUNT, approver: fakeApprover.party, newcomer: reveal, confirmedCode: realDeviceCode };
    await expectSyncError(acceptEnrolment(newcomerKeys, unconfirmed, { wrap: w.wrap, wrapSig: w.wrapSig, keyringCt, keyringAddress }), 'bad_code');
    await expectSyncError(openEnrolmentWrap(newcomerKeys, w.wrap, w.wrapSig, { kind: 'epoch', epoch: 1 }, unconfirmed), 'bad_code');
  });

  it('acceptEnrolment pins the keyring signer to the approver key and checks this device is listed with its own keys', async () => {
    const newcomerKeys = await generateSyncDeviceKeys({ pay: true });
    const { newcomer, approver, newcomerCode, approverCode } = await enrol(newcomerKeys, 'dev-new');
    const tn = newcomer.confirm(newcomerCode);
    const ta = approver.confirm(approverCode);
    const ek = keyring.epochs['2']!;
    const withNew: SyncKeyring = { ...keyring, roster: [...roster, await enrolmentRosterEntry(ta, 9)] };
    const keyringAddress = { accountId: ACCOUNT, version: 3, epoch: 2 };
    const w = await createSignedWrap(desktop.sign, ek, newcomerKeys.publicKeys.ecdh, { accountId: ACCOUNT, deviceId: 'dev-new', kind: 'epoch', epoch: 2, by: DESKTOP });
    const good = await sealKeyring(withNew, keyringAddress, { deviceId: DESKTOP, sign: desktop.sign });
    expect(await acceptEnrolment(newcomerKeys, tn, { wrap: w.wrap, wrapSig: w.wrapSig, keyringCt: good.ct, keyringAddress })).toEqual({ ek, keyring: withNew });
    // Signed by another device in the roster: refused, though it is active.
    const byOther = await sealKeyring(withNew, keyringAddress, { deviceId: OTHER_DESKTOP, sign: other.sign });
    await expectSyncError(acceptEnrolment(newcomerKeys, tn, { wrap: w.wrap, wrapSig: w.wrapSig, keyringCt: byOther.ct, keyringAddress }), 'bad_signature');
    // A roster that lists the approver id with another sign key, signed by that key: refused (key, not id).
    const impostor = await generateSyncDeviceKeys();
    const swapped: SyncKeyring = { ...withNew, roster: withNew.roster.map((r) => (r.deviceId === DESKTOP ? { ...r, sign: impostor.publicKeys.sign } : r)) };
    const bySwapped = await sealKeyring(swapped, keyringAddress, { deviceId: DESKTOP, sign: impostor.sign });
    await expectSyncError(acceptEnrolment(newcomerKeys, tn, { wrap: w.wrap, wrapSig: w.wrapSig, keyringCt: bySwapped.ct, keyringAddress }), 'bad_signature');
    // This device listed with another label, or not at all.
    const relabelled: SyncKeyring = { ...withNew, roster: withNew.roster.map((r) => (r.deviceId === 'dev-new' ? { ...r, label: 'Attacker' } : r)) };
    const r1 = await sealKeyring(relabelled, keyringAddress, { deviceId: DESKTOP, sign: desktop.sign });
    await expectSyncError(acceptEnrolment(newcomerKeys, tn, { wrap: w.wrap, wrapSig: w.wrapSig, keyringCt: r1.ct, keyringAddress }), 'bad_keyring');
    const without = await sealKeyring(keyring, keyringAddress, { deviceId: DESKTOP, sign: desktop.sign });
    await expectSyncError(acceptEnrolment(newcomerKeys, tn, { wrap: w.wrap, wrapSig: w.wrapSig, keyringCt: without.ct, keyringAddress }), 'bad_keyring');
    // Another device cannot use this transcript.
    await expectSyncError(acceptEnrolment(other, tn, { wrap: w.wrap, wrapSig: w.wrapSig, keyringCt: good.ct, keyringAddress }), 'bad_key');
  });
});

describe('wraps', () => {
  const address: SyncWrapAddress = { accountId: ACCOUNT, deviceId: PHONE, kind: 'epoch', epoch: 3, by: DESKTOP };

  it('opens only through a verified signer, for the addressed device, kind, epoch, account and signer', async () => {
    const ek = newSyncSecret();
    const { wrap, wrapSig } = await createSignedWrap(desktop.sign, ek, phone.publicKeys.ecdh, address);
    expect(wrap).toMatch(/^w1\.[A-Za-z0-9_-]{87}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
    expect(await openSignedWrap(phone, wrap, wrapSig, address, keyring, 2)).toBe(ek);
    for (const moved of [
      { ...address, epoch: 4 },
      { ...address, kind: 'cloud' as const },
      { ...address, deviceId: DESKTOP },
      { ...address, accountId: 'another-account' },
      { ...address, by: OTHER_DESKTOP },
    ]) {
      await expectSyncError(openSignedWrap(phone, wrap, wrapSig, moved, keyring, 2), 'bad_signature');
    }
  });

  it('refuses a wrap below the epoch floor (finding 7)', async () => {
    const old = await createSignedWrap(desktop.sign, newSyncSecret(), phone.publicKeys.ecdh, { ...address, epoch: 1 });
    await expectSyncError(openSignedWrap(phone, old.wrap, old.wrapSig, { ...address, epoch: 1 }, keyring, 2), 'stale_epoch');
    await expectSyncError((openSignedWrap as (...a: unknown[]) => Promise<string>)(phone, old.wrap, old.wrapSig, { ...address, epoch: 1 }, keyring), 'bad_input');
  });

  it('makes a fresh ephemeral key and nonce every time; no option pins them (finding 5)', async () => {
    const jwk = (await exportSyncDeviceKeys(await generateSyncDeviceKeys({ extractable: true }))).ecdh;
    const call = createSignedWrap as (...a: unknown[]) => Promise<{ wrap: string }>;
    const a = await call(desktop.sign, newSyncSecret(), phone.publicKeys.ecdh, address, { ephemeralJwk: jwk, nonce: new Uint8Array(12) });
    const b = await call(desktop.sign, newSyncSecret(), phone.publicKeys.ecdh, address, { ephemeralJwk: jwk, nonce: new Uint8Array(12) });
    const [, ea, na] = a.wrap.split('.');
    const [, eb, nb] = b.wrap.split('.');
    expect(ea).not.toBe(eb);
    expect(na).not.toBe(nb);
    expect(na).not.toBe(base64urlEncode(new Uint8Array(12)));
  });

  it('refuses a wrap the server made of its own key (fake rotation), and revoked or unknown signers', async () => {
    const serverKeys = await generateSyncDeviceKeys();
    const fake = await createSignedWrap(serverKeys.sign, newSyncSecret(), phone.publicKeys.ecdh, address);
    await expectSyncError(openSignedWrap(phone, fake.wrap, fake.wrapSig, address, keyring, 2), 'bad_signature');
    const real = await createSignedWrap(desktop.sign, newSyncSecret(), phone.publicKeys.ecdh, address);
    await expectSyncError(openSignedWrap(phone, fake.wrap, real.wrapSig, address, keyring, 2), 'bad_signature');
    const revoked = { ...keyring, recoveryBy: PHONE, roster: roster.map((r) => (r.deviceId === DESKTOP ? { ...r, revokedAt: 9 } : r)) };
    await expectSyncError(openSignedWrap(phone, real.wrap, real.wrapSig, address, revoked, 2), 'bad_signature');
    // Signed as the recovery signer with a key that is not the account's.
    const fakeRecovery = await createSignedWrap(serverKeys.sign, newSyncSecret(), phone.publicKeys.ecdh, { ...address, by: SYNC_RECOVERY_SIGNER });
    await expectSyncError(openSignedWrap(phone, fakeRecovery.wrap, fakeRecovery.wrapSig, { ...address, by: SYNC_RECOVERY_SIGNER }, keyring, 2), 'bad_signature');
    expect(await verifyWrap(desktop.publicKeys.sign, real.wrap, address, 'not-a-signature')).toBe(false);
  });

  it('a device reads back its own wrap', async () => {
    const own: SyncWrapAddress = { accountId: ACCOUNT, deviceId: DESKTOP, kind: 'epoch', epoch: 1, by: DESKTOP };
    const ek = newSyncSecret();
    const w = await createSignedWrap(desktop.sign, ek, desktop.publicKeys.ecdh, own);
    expect(await openOwnWrap(desktop, w.wrap, w.wrapSig, own, 1)).toBe(ek);
    // The floor (Q5): an epoch-1 wrap read back while the device is at epoch 3.
    await expectSyncError(openOwnWrap(desktop, w.wrap, w.wrapSig, own, 3), 'stale_epoch');
    await expectSyncError((openOwnWrap as (...a: unknown[]) => Promise<string>)(desktop, w.wrap, w.wrapSig, own), 'bad_input');
    const byOther = await createSignedWrap(other.sign, ek, desktop.publicKeys.ecdh, own);
    await expectSyncError(openOwnWrap(desktop, byOther.wrap, byOther.wrapSig, own, 1), 'bad_signature');
    await expectSyncError(openOwnWrap(desktop, w.wrap, w.wrapSig, { ...own, by: OTHER_DESKTOP }, 1), 'bad_signature');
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
    await expectSyncError(openItem(ek, await sealRaw(content.slice()), address), 'bad_padding');
    await expectSyncError(openItem(ek, await sealRaw(padPlaintext(utf8('{"n":1, "body_md":"hello"}'))), address), 'bad_body');
    await expectSyncError(openItem(ek, await sealRaw(padPlaintext(new Uint8Array([0xff, 0xfe]))), address), 'bad_body');
  });

  it('pads and unpads at every bucket edge', () => {
    for (const n of [0, 1, 254, 255, 256, 1023, 1024, 65535, 65536, 70000]) {
      const c = new Uint8Array(n).fill(0x41);
      expect(sameBytes(unpadPlaintext(padPlaintext(c)), c)).toBe(true);
    }
    expect(() => unpadPlaintext(new Uint8Array(256))).toThrow(SyncError);
  });

  it("refuses to write keyClass 'cloud' in Phase 1, the keyring without a signature, and anything too large", async () => {
    await expectSyncError(sealItem(newSyncSecret(), { ...address, keyClass: 'cloud' }, body), 'bad_input');
    await expectSyncError(sealItem(newSyncSecret(), { ...address, kind: 'keyring', sid: SYNC_KEYRING_SID }, body), 'bad_input');
    await expectSyncError(sealItem(newSyncSecret(), address, { s: 'x'.repeat(SYNC_MAX_SEALED_CHARS) }), 'too_large');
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

describe('the keyring', () => {
  const at = (version: number, epoch: number): SyncKeyringAddress => ({ accountId: ACCOUNT, version, epoch });
  const signer = () => ({ deviceId: DESKTOP, sign: desktop.sign });

  it('validates the body shape', () => {
    expect(isSyncKeyring(keyring)).toBe(true);
    expect(parseSyncKeyring(keyring)).toBe(keyring);
    for (const bad of [
      { ...keyring, extra: 1 },
      { ...keyring, recovery: undefined },
      { ...keyring, recoveryEcdh: undefined },
      { ...keyring, epochs: { 1: newSyncSecret(), 3: newSyncSecret() } },
      { ...keyring, epochs: {} },
      { ...keyring, epochs: { 0: newSyncSecret() } },
      { ...keyring, epochs: { '01': newSyncSecret() } },
      { ...keyring, ik: 'short' },
      { ...keyring, roster: [] },
      { ...keyring, roster: [roster[0], roster[0]] },
      { ...keyring, roster: [{ ...roster[0], kind: 'toaster' }] },
      { ...keyring, roster: [{ ...roster[0], deviceId: SYNC_RECOVERY_SIGNER }] },
      { ...keyring, roster: [{ ...roster[0], sign: 'x' }] },
      { ...keyring, roster: [{ ...roster[0], revokedAt: -1 }] },
      { ...keyring, roster: [{ ...roster[0], extra: true }] },
      [],
      null,
    ]) {
      expect(isSyncKeyring(bad)).toBe(false);
      expect(() => parseSyncKeyring(bad)).toThrow(SyncError);
    }
  });

  it('is signed by an active device and opens only with the key it lists', async () => {
    const { ct } = await sealKeyring(keyring, at(4, 2), signer());
    expect(await openKeyring(keyring.epochs['2']!, ct, at(4, 2), null)).toMatchObject({ keyring, by: DESKTOP, signerSign: desktop.publicKeys.sign, recovered: false });
    await expectSyncError(openKeyring(newSyncSecret(), ct, at(4, 2), null), 'open_failed');
    await expectSyncError(openKeyring(keyring.epochs['2']!, ct, at(5, 2), null), 'open_failed');
    await expectSyncError(openKeyring(keyring.epochs['2']!, ct, { ...at(4, 2), accountId: 'other' }, null), 'open_failed');
    await expectSyncError(sealKeyring(keyring, at(4, 1), signer()), 'bad_keyring');
    await expectSyncError(sealKeyring(keyring, at(4, 2), { deviceId: 'stranger', sign: desktop.sign }), 'bad_keyring');
  });

  it('prev is required: no silent self-certifying open (finding 6)', async () => {
    const { ct } = await sealKeyring(keyring, at(4, 2), signer());
    await expectSyncError((openKeyring as (...a: unknown[]) => Promise<unknown>)(keyring.epochs['2']!, ct, at(4, 2)), 'bad_input');
  });

  it('refuses an unsigned or wrongly signed keyring sealed under the real key (a revoked device with the old key)', async () => {
    const ek = keyring.epochs['2']!;
    const address: SyncItemAddress = { accountId: ACCOUNT, keyClass: 'e2e', kind: 'keyring', sid: SYNC_KEYRING_SID, version: 4, epoch: 2 };
    const raw = async (body: unknown) => {
      const key = await deriveItemKey(ek, 'keyring', SYNC_KEYRING_SID);
      const iv = new Uint8Array(12);
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(itemAad(address)), tagLength: 128 }, key, padPlaintext(utf8(canonicalJson(body)))));
      return `v1.${base64urlEncode(iv)}.${base64urlEncode(ct)}`;
    };
    await expectSyncError(openKeyring(ek, await raw(keyring), at(4, 2), null), 'bad_body');
    const withRevoked = { ...keyring, roster: roster.map((r) => (r.deviceId === OTHER_DESKTOP ? { ...r, revokedAt: 5 } : r)) };
    const good = await sealKeyring(keyring, at(4, 2), signer());
    const body = (await openItem(ek, good.ct, address)).body as { keyringSig: string };
    await expectSyncError(openKeyring(ek, await raw({ by: OTHER_DESKTOP, keyring: withRevoked, keyringSig: body.keyringSig }), at(4, 2), null), 'bad_signature');
    await expectSyncError(openKeyring(ek, await raw({ by: DESKTOP, keyring: withRevoked, keyringSig: body.keyringSig }), at(4, 2), null), 'bad_signature');
  });

  it('checks succession: rotation, revocation and rollback', async () => {
    const k2 = keyring;
    const ek3 = newSyncSecret();
    const rotated: SyncKeyring = { ...k2, epochs: { ...k2.epochs, 3: ek3 }, roster: roster.map((r) => (r.deviceId === OTHER_DESKTOP ? { ...r, revokedAt: 10 } : r)) };
    expect(() => checkKeyringSuccessor(k2, rotated, DESKTOP)).not.toThrow();
    const grown: SyncKeyring = { ...k2, roster: [...roster, { ...roster[2]!, deviceId: 'dev-new', addedAt: 9, addedBy: DESKTOP }] };
    expect(() => checkKeyringSuccessor(k2, grown, DESKTOP)).not.toThrow();
    const bad: [string, SyncKeyring, string][] = [
      ['rollback', { ...k2, epochs: { 1: k2.epochs['1']! } }, DESKTOP],
      ['skips an epoch', { ...k2, epochs: { ...k2.epochs, 4: ek3 } }, DESKTOP],
      ['changes an old epoch', { ...k2, epochs: { ...k2.epochs, 1: newSyncSecret() } }, DESKTOP],
      ['changes ik', { ...k2, ik: newSyncSecret() }, DESKTOP],
      ['changes the recovery signer', { ...k2, recovery: other.publicKeys.sign }, DESKTOP],
      ['drops a device', { ...k2, roster: roster.slice(0, 2) }, DESKTOP],
      ['changes a key', { ...k2, roster: roster.map((r) => (r.deviceId === PHONE ? { ...r, sign: other.publicKeys.sign } : r)) }, DESKTOP],
      ['revokes without rotating', { ...k2, roster: roster.map((r) => (r.deviceId === PHONE ? { ...r, revokedAt: 10 } : r)) }, DESKTOP],
      ['adds a device it says someone else added', { ...k2, roster: [...roster, { ...roster[2]!, deviceId: 'dev-new', addedBy: PHONE }] }, DESKTOP],
      ['signed by a device that revokes itself', { ...rotated, roster: roster.map((r) => (r.deviceId === DESKTOP ? { ...r, revokedAt: 10 } : r)) }, DESKTOP],
    ];
    for (const [why, next, by] of bad) expect(() => checkKeyringSuccessor(k2, next, by), why).toThrow(SyncError);
    expect(() => checkKeyringSuccessor(rotated, { ...rotated, roster }, DESKTOP), 'un-revokes').toThrow(SyncError);
    const sealed = await sealKeyring(rotated, at(5, 3), signer());
    expect((await openKeyring(ek3, sealed.ct, at(5, 3), k2)).keyring).toEqual(rotated);
    const rollback = await sealKeyring(k2, at(6, 2), signer());
    await expectSyncError(openKeyring(k2.epochs['2']!, rollback.ct, at(6, 2), rotated), 'bad_keyring');
    const newKeys = await generateSyncDeviceKeys();
    const byNewcomer: SyncKeyring = { ...k2, epochs: { ...k2.epochs, 3: ek3 }, roster: [...roster, { deviceId: 'dev-new', kind: 'desktop', label: 'New', ...newKeys.publicKeys, addedAt: 9, addedBy: 'dev-new' }] };
    const sealedByNew = await sealKeyring(byNewcomer, at(5, 3), { deviceId: 'dev-new', sign: newKeys.sign });
    await expectSyncError(openKeyring(ek3, sealedByNew.ct, at(5, 3), k2), 'bad_signature');
    expect(keyringEpoch(rotated)).toBe(3);
    expect(minAcceptableEpoch(rotated, 2)).toBe(3);
    expect(minAcceptableEpoch(k2, 7)).toBe(7);
    expect(minAcceptableEpoch(null)).toBe(0);
    expect(keyringChanges(k2, rotated, DESKTOP)).toEqual([{ type: 'revoked', deviceId: OTHER_DESKTOP, by: DESKTOP }, { type: 'rotated', epoch: 3, by: DESKTOP }]);
  });

  it('a revoked device and the server can fork an offline device; detectKeyringFork reports it (finding 4)', async () => {
    // Before: X, D and R active at epoch 1. X revokes R at epoch 2 while D is offline.
    const X = desktop;
    const R = other;
    const k1: SyncKeyring = { ...keyring, epochs: { 1: keyring.epochs['1']! }, roster };
    const real: SyncKeyring = { ...k1, epochs: { ...k1.epochs, 2: newSyncSecret() }, roster: roster.map((r) => (r.deviceId === OTHER_DESKTOP ? { ...r, revokedAt: 5 } : r)) };
    // R, with the server, shows offline D a fork: R revokes X at an epoch R knows. Taken alone it is a valid successor.
    const ekR = newSyncSecret();
    const rWords = await newRecoverySetup(ACCOUNT);
    const fork: SyncKeyring = planRotation(k1, { by: OTHER_DESKTOP, newEk: ekR, now: 5, revoke: [DESKTOP], newRecovery: { recovery: rWords.recovery, recoveryEcdh: rWords.recoveryEcdh } });
    const forkCt = await sealKeyring(fork, at(2, 2), { deviceId: OTHER_DESKTOP, sign: R.sign });
    expect((await openKeyring(ekR, forkCt.ct, at(2, 2), k1)).keyring).toEqual(fork);
    // When D later sees the real keyring at the same epoch, the two cannot both be true.
    expect(detectKeyringFork(fork, real)).toMatchObject({ fork: true });
    expect(detectKeyringFork(real, fork)).toMatchObject({ fork: true });
    // An honest later keyring, or the same one, is not a fork; an older one is left to the epoch floor.
    const later: SyncKeyring = { ...real, epochs: { ...real.epochs, 3: newSyncSecret() } };
    expect(detectKeyringFork(real, later)).toEqual({ fork: false });
    expect(detectKeyringFork(real, real)).toEqual({ fork: false });
    expect(detectKeyringFork(later, real)).toEqual({ fork: false });
    // And D is told who revoked whom.
    expect(keyringChanges(k1, fork, OTHER_DESKTOP)).toContainEqual({ type: 'revoked', deviceId: DESKTOP, by: OTHER_DESKTOP });
    void X;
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

  it('round-trip, with a fresh key and salt every time', async () => {
    expect(blobChunkCount(0)).toBe(1);
    expect(blobChunkCount(SYNC_BLOB_CHUNK_BYTES)).toBe(1);
    expect(blobChunkCount(SYNC_BLOB_CHUNK_BYTES + 1)).toBe(2);
    const a = await sealBlob(data, { accountId: ACCOUNT, mediaType: 'image/png' });
    expect(a.ref.n).toBe(3);
    expect(isSyncBlobRef(a.ref)).toBe(true);
    expect(sameBytes(await openBlob(a.chunks, a.ref, { accountId: ACCOUNT }), data)).toBe(true);
    const b = await sealBlob(data, { accountId: ACCOUNT });
    expect(b.ref.key).not.toBe(a.ref.key);
    expect(b.ref.salt).not.toBe(a.ref.salt);
    expect(b.ref.id).not.toBe(a.ref.id);
  });

  it('detects truncation, reordering, a moved chunk and a wrong reference (tamper)', async () => {
    const { chunks, ref } = await sealBlob(data, { accountId: ACCOUNT });
    const opts = { accountId: ACCOUNT };
    await expectSyncError(openBlob(chunks.slice(0, 2), ref, opts), 'open_failed');
    // Dropping the last chunk and claiming n = 2: chunk 1 does not open as the last of 2.
    await expectSyncError(openChunk({ ...ref, n: 2, bytes: SYNC_BLOB_CHUNK_BYTES * 2 }, chunks[1]!, { accountId: ACCOUNT, i: 1 }), 'open_failed');
    await expectSyncError(openBlob([chunks[1]!, chunks[0]!, chunks[2]!], ref, opts), 'open_failed');
    await expectSyncError(openChunk(ref, chunks[2]!.slice(0, 100), { accountId: ACCOUNT, i: 2 }), 'open_failed');
    await expectSyncError(openBlob(chunks, { ...ref, id: base64urlEncode(new Uint8Array(32)) }, opts), 'open_failed');
    await expectSyncError(openBlob(chunks, { ...ref, sha256Plain: base64urlEncode(new Uint8Array(32)) }, opts), 'open_failed');
    await expectSyncError(openBlob(chunks, ref, { accountId: 'another-account' }), 'open_failed');
    // The salt is in the key and the associated data: another salt does not open.
    await expectSyncError(openChunk({ ...ref, salt: base64urlEncode(new Uint8Array(16)) }, chunks[0]!, { accountId: ACCOUNT, i: 0 }), 'open_failed');
    // A chunk from another blob, even of the same file.
    const other = await sealBlob(data, { accountId: ACCOUNT });
    await expectSyncError(openChunk(ref, other.chunks[0]!, { accountId: ACCOUNT, i: 0 }), 'open_failed');
    await expectSyncError(openBlob(chunks, { ...ref, bytes: ref.bytes - 1 }, opts), 'open_failed');
  });
});

describe('recovery key', () => {
  it('round-trips 24 words and accepts typed variants', async () => {
    const rk = newRecoveryKey();
    const words = await encodeRecoveryWords(rk);
    expect(words).toHaveLength(24);
    expect(await decodeRecoveryWords(words)).toBe(rk);
    expect(await decodeRecoveryWords(words.map((w) => w.slice(0, 4).toUpperCase()).join('\n'))).toBe(rk);
    expect(RECOVERY_WARNING).toMatch(/not a crypto wallet seed/);
  });

  it('says which word is wrong, and catches a typo by checksum', async () => {
    const words = 'abandon '.repeat(23).split(' ').filter(Boolean).concat('art');
    expect(await decodeRecoveryWords(words)).toBe(base64urlEncode(new Uint8Array(32)));
    const unknown = [...words];
    unknown[5] = 'qqqq';
    expect((await expectSyncError(decodeRecoveryWords(unknown), 'bad_words')).index).toBe(5);
    const wrongTail = [...words];
    wrongTail[0] = 'abanxyz';
    expect((await expectSyncError(decodeRecoveryWords(wrongTail), 'bad_words')).index).toBe(0);
    const short = [...words];
    short[0] = 'aba';
    await expectSyncError(decodeRecoveryWords(short), 'bad_words');
    await expectSyncError(decodeRecoveryWords(words.slice(0, 23)), 'bad_words');
    await expectSyncError(decodeRecoveryWords([...words, 'art']), 'bad_words');
    const typo = [...words];
    typo[23] = 'zoo';
    await expectSyncError(decodeRecoveryWords(typo), 'bad_checksum');
  });

});

describe('recovery: asymmetric, and no device keeps the recovery key (round 3)', () => {
  const at = (version: number, epoch: number): SyncKeyringAddress => ({ accountId: ACCOUNT, version, epoch });
  type Rotation = { keyring: SyncKeyring; ct: string; address: SyncKeyringAddress; recoveryWrap: { wrap: string; wrapSig: string; epoch: number; by: string } };

  /** The desktop rotates `prev` to the next epoch (revoking `revoke`), seals the keyring and writes the recovery wrap, as A4 will. */
  async function rotate(prev: SyncKeyring, version: number, revoke: string[] = [], replace?: { recovery: string; recoveryEcdh: string }): Promise<Rotation> {
    const e = keyringEpoch(prev) + 1;
    const keyringNext: SyncKeyring = {
      ...prev,
      epochs: { ...prev.epochs, [String(e)]: newSyncSecret() },
      roster: prev.roster.map((r) => (revoke.includes(r.deviceId) && r.revokedAt === undefined ? { ...r, revokedAt: 50 + e } : r)),
      ...(replace ? { ...replace, recoveryBy: DESKTOP } : {}),
    };
    const address = at(version, e);
    const { ct } = await sealKeyring(keyringNext, address, { deviceId: DESKTOP, sign: desktop.sign });
    const w = await createRecoveryWrap(desktop.sign, keyringNext.epochs[String(e)]!, keyringNext, { accountId: ACCOUNT, epoch: e, by: DESKTOP });
    return { keyring: keyringNext, ct, address, recoveryWrap: { ...w, epoch: e, by: DESKTOP } };
  }

  async function restore(rk: string, envelope: string, from: Rotation, keep: string[]) {
    const rec = await acceptRecovery(rk, envelope, from.recoveryWrap, from.ct, from.address);
    const N = await generateSyncDeviceKeys();
    const self: SyncRosterEntry = { deviceId: 'dev-restored', kind: 'desktop', label: 'Restored', ...N.publicKeys, addedAt: 100, addedBy: SYNC_RECOVERY_SIGNER };
    const newEk = newSyncSecret();
    const plan = planRecoveryRotation(rec.keyring, { self, keep, newEk, now: 100 });
    const e = keyringEpoch(plan.next);
    const sealed = await sealKeyring(plan.next, at(from.address.version + 1, e), { deviceId: SYNC_RECOVERY_SIGNER, sign: rec.recoverySigner });
    return { rec, plan, sealed, newEk, N, address: at(from.address.version + 1, e) };
  }

  it('setup returns the envelope and public keys only; the envelope opens only with the recovery key', async () => {
    const s = await newRecoverySetup(ACCOUNT);
    expect(Object.keys(s).sort()).toEqual(['envelope', 'recovery', 'recoveryEcdh', 'recoveryKey']);
    const env = await openRecoveryEnvelope(s.recoveryKey, s.envelope, { accountId: ACCOUNT });
    expect(env).toMatchObject({ recovery: s.recovery, recoveryEcdhPublic: s.recoveryEcdh });
    await expectSyncError(openRecoveryEnvelope(newRecoveryKey(), s.envelope, { accountId: ACCOUNT }), 'open_failed');
    await expectSyncError(openRecoveryEnvelope(s.recoveryKey, s.envelope, { accountId: 'other' }), 'open_failed');
    await expectSyncError(createRecoveryWrap(desktop.sign, newSyncSecret(), keyring, { accountId: ACCOUNT, epoch: 2, by: SYNC_RECOVERY_SIGNER }), 'bad_input');
  });

  it('a device that never held the recovery key cannot open the recovery wrap or sign as recovery (Q2a, Q2b, Q4)', async () => {
    const r3 = await rotate(keyring, 3);
    // The wrap is to the recovery ECDH key: no device key opens it, even with a valid signer.
    await expectSyncError(openSignedWrap(other, r3.recoveryWrap.wrap, r3.recoveryWrap.wrapSig, recoveryWrapAddress(ACCOUNT, 3, DESKTOP), r3.keyring, 3), 'open_failed');
    // Without RK there is no envelope to open, so no restore.
    await expectSyncError(acceptRecovery(newRecoveryKey(), recSetup.envelope, r3.recoveryWrap, r3.ct, r3.address), 'open_failed');
    // A revoked device signing a "restore" with a key of its own: refused by every device that trusts the keyring.
    const r4 = await rotate(r3.keyring, 4, [OTHER_DESKTOP]);
    const forged = planRecoveryRotation(r3.keyring, { self: { ...roster[2]!, deviceId: 'dev-r2', addedBy: SYNC_RECOVERY_SIGNER }, keep: [OTHER_DESKTOP], newEk: newSyncSecret(), now: 1 });
    const forgedCt = await sealKeyring(forged.next, at(9, 4), { deviceId: SYNC_RECOVERY_SIGNER, sign: other.sign });
    await expectSyncError(openKeyring(forged.next.epochs['4']!, forgedCt.ct, at(9, 4), r3.keyring), 'bad_signature');
    void r4;
  });

  it('restore works after several rotations, with the same recovery words', async () => {
    let r = await rotate(keyring, 3);
    r = await rotate(r.keyring, 4, [OTHER_DESKTOP]);
    r = await rotate(r.keyring, 5);
    const { rec, plan, sealed, newEk, address } = await restore(recSetup.recoveryKey, recSetup.envelope, r, [DESKTOP, PHONE]);
    expect(keyringEpoch(rec.keyring)).toBe(5);
    expect(rec.ek).toBe(r.keyring.epochs['5']);
    // Existing devices take it through acceptRestore: the restore keyring and its recovery-signed wrap together.
    const waddr: SyncWrapAddress = { accountId: ACCOUNT, deviceId: DESKTOP, kind: 'epoch', epoch: 6, by: SYNC_RECOVERY_SIGNER };
    const w = await createSignedWrap(rec.recoverySigner, newEk, desktop.publicKeys.ecdh, waddr);
    const got = await acceptRestore(desktop, { wrap: w.wrap, wrapSig: w.wrapSig, address: waddr, keyringCt: sealed.ct, keyringAddress: address }, r.keyring, 5);
    expect(got).toEqual({ ek: newEk, keyring: plan.next });
    expect(keyringChanges(r.keyring, plan.next, SYNC_RECOVERY_SIGNER)).toContainEqual({ type: 'recovered', deviceId: 'dev-restored' });
  });

  it('a recovery-signed wrap opens only with its restore keyring (Q2c, round-3 item 3)', async () => {
    const r3 = await rotate(keyring, 3);
    const { rec, sealed, newEk, address } = await restore(recSetup.recoveryKey, recSetup.envelope, r3, [DESKTOP]);
    const waddr: SyncWrapAddress = { accountId: ACCOUNT, deviceId: DESKTOP, kind: 'epoch', epoch: 4, by: SYNC_RECOVERY_SIGNER };
    const w = await createSignedWrap(rec.recoverySigner, newEk, desktop.publicKeys.ecdh, waddr);
    await expectSyncError(openSignedWrap(desktop, w.wrap, w.wrapSig, waddr, r3.keyring, 3), 'bad_signature');
    // A recovery-signed wrap for an epoch with no restore keyring behind it.
    const lone = await createSignedWrap(rec.recoverySigner, newSyncSecret(), desktop.publicKeys.ecdh, { ...waddr, epoch: 7 });
    await expectSyncError(acceptRestore(desktop, { wrap: lone.wrap, wrapSig: lone.wrapSig, address: { ...waddr, epoch: 7 }, keyringCt: sealed.ct, keyringAddress: address }, r3.keyring, 3), 'bad_keyring');
    // With a device-signed keyring instead of a restore.
    const r4 = await rotate(r3.keyring, 4);
    const w4 = await createSignedWrap(rec.recoverySigner, r4.keyring.epochs['4']!, desktop.publicKeys.ecdh, waddr);
    await expectSyncError(acceptRestore(desktop, { wrap: w4.wrap, wrapSig: w4.wrapSig, address: waddr, keyringCt: r4.ct, keyringAddress: r4.address }, r3.keyring, 3), 'bad_keyring');
    // Below the floor, or to a device the keyring does not list.
    await expectSyncError(acceptRestore(desktop, { wrap: w.wrap, wrapSig: w.wrapSig, address: waddr, keyringCt: sealed.ct, keyringAddress: address }, r3.keyring, 5), 'stale_epoch');
    await expectSyncError(acceptRestore(other, { wrap: w.wrap, wrapSig: w.wrapSig, address: waddr, keyringCt: sealed.ct, keyringAddress: address }, r3.keyring, 3), 'bad_key');
    expect((await acceptRestore(desktop, { wrap: w.wrap, wrapSig: w.wrapSig, address: waddr, keyringCt: sealed.ct, keyringAddress: address }, r3.keyring, 3)).ek).toBe(newEk);
  });

  it('new recovery words replace the recovery keys and lock the old words out of future epochs', async () => {
    const r3 = await rotate(keyring, 3);
    const fresh = await newRecoverySetup(ACCOUNT);
    const r4 = await rotate(r3.keyring, 4, [], { recovery: fresh.recovery, recoveryEcdh: fresh.recoveryEcdh });
    expect((await openKeyring(r4.keyring.epochs['4']!, r4.ct, r4.address, r3.keyring)).keyring).toEqual(r4.keyring);
    expect(keyringChanges(r3.keyring, r4.keyring, DESKTOP)).toContainEqual({ type: 'recoveryReplaced', by: DESKTOP, recoveryBy: DESKTOP });
    // The new words restore; the old ones cannot open the new recovery wrap.
    expect((await acceptRecovery(fresh.recoveryKey, fresh.envelope, r4.recoveryWrap, r4.ct, r4.address)).ek).toBe(r4.keyring.epochs['4']);
    await expectSyncError(acceptRecovery(recSetup.recoveryKey, recSetup.envelope, r4.recoveryWrap, r4.ct, r4.address), 'open_failed');
    // A restore signed with the old recovery key is refused by a device that trusts the new keyring.
    const old = await acceptRecovery(recSetup.recoveryKey, recSetup.envelope, r3.recoveryWrap, r3.ct, r3.address);
    const plan = planRecoveryRotation(r4.keyring, { self: { ...roster[2]!, deviceId: 'dev-x', addedBy: SYNC_RECOVERY_SIGNER }, keep: [], newEk: newSyncSecret(), now: 1 });
    const stale = await sealKeyring(plan.next, at(9, 5), { deviceId: SYNC_RECOVERY_SIGNER, sign: old.recoverySigner });
    await expectSyncError(openKeyring(plan.next.epochs['5']!, stale.ct, at(9, 5), r4.keyring), 'bad_signature');
    // The replacement rules.
    const swap = { recovery: fresh.recovery, recoveryEcdh: fresh.recoveryEcdh, recoveryBy: DESKTOP };
    const next4 = { ...r3.keyring, epochs: { ...r3.keyring.epochs, 4: newSyncSecret() } };
    expect(() => checkKeyringSuccessor(r3.keyring, { ...r3.keyring, ...swap }, DESKTOP), 'without rotating').toThrow(SyncError);
    expect(() => checkKeyringSuccessor(r3.keyring, { ...next4, recovery: fresh.recovery }, DESKTOP), 'one key only').toThrow(SyncError);
    expect(() => checkKeyringSuccessor(r3.keyring, { ...next4, ...swap, recoveryBy: PHONE }, DESKTOP), 'held by someone else').toThrow(SyncError);
    expect(() => checkKeyringSuccessor(r3.keyring, { ...next4, ...swap }, SYNC_RECOVERY_SIGNER), 'by a restore').toThrow(SyncError);
  });

  it('a replayed old recovery wrap: nothing ticked by default, and the result is a fork for current devices (Q3a, Q3b)', async () => {
    const r3 = await rotate(keyring, 3);
    const r4 = await rotate(r3.keyring, 4, [OTHER_DESKTOP]);
    const r5 = await rotate(r4.keyring, 5);
    // The server replays the epoch-3 wrap and keyring, where OTHER_DESKTOP was still active.
    const { plan } = await restore(recSetup.recoveryKey, recSetup.envelope, r3, []);
    expect(plan.wrapTo).toEqual([]);
    expect(plan.next.roster.find((r) => r.deviceId === OTHER_DESKTOP)?.revokedAt).toBe(100);
    // Current devices see a restore at epoch 4 that does not match their epoch-4 key: a fork, two epochs back.
    expect(detectKeyringFork(r5.keyring, plan.next)).toMatchObject({ fork: true });
    expect(detectKeyringFork(r4.keyring, plan.next)).toMatchObject({ fork: true });
  });

  it('detectKeyringFork compares shared epochs even when the seen keyring is older (round-3 item 2)', async () => {
    const r3 = await rotate(keyring, 3);
    const r4 = await rotate(r3.keyring, 4);
    expect(detectKeyringFork(r4.keyring, r3.keyring)).toEqual({ fork: false });
    expect(detectKeyringFork(r4.keyring, keyring)).toEqual({ fork: false });
    const forgedOld: SyncKeyring = { ...r3.keyring, epochs: { ...r3.keyring.epochs, 3: newSyncSecret() } };
    expect(detectKeyringFork(r4.keyring, forgedOld)).toMatchObject({ fork: true });
    const forgedOlder: SyncKeyring = { ...keyring, epochs: { 1: keyring.epochs['1']!, 2: newSyncSecret() } };
    expect(detectKeyringFork(r4.keyring, forgedOlder)).toMatchObject({ fork: true });
  });

  it('refuses a restore keyring that does not follow the rules', async () => {
    const r3 = await rotate(keyring, 3);
    const { plan } = await restore(recSetup.recoveryKey, recSetup.envelope, r3, [DESKTOP]);
    const twoAdded: SyncKeyring = { ...plan.next, roster: [...plan.next.roster, { ...roster[0]!, deviceId: 'dev-extra', addedBy: SYNC_RECOVERY_SIGNER }] };
    expect(() => checkKeyringSuccessor(r3.keyring, twoAdded, SYNC_RECOVERY_SIGNER)).toThrow(SyncError);
    const noRotate: SyncKeyring = { ...plan.next, epochs: r3.keyring.epochs };
    expect(() => checkKeyringSuccessor(r3.keyring, noRotate, SYNC_RECOVERY_SIGNER)).toThrow(SyncError);
    // A recovery wrap whose keyring belongs to other recovery words.
    const otherWords = await newRecoverySetup(ACCOUNT);
    await expectSyncError(acceptRecovery(otherWords.recoveryKey, otherWords.envelope, r3.recoveryWrap, r3.ct, r3.address), 'open_failed');
  });
});

describe('who set the recovery words: recoveryBy (round 4)', () => {
  const at = (version: number, epoch: number): SyncKeyringAddress => ({ accountId: ACCOUNT, version, epoch });
  /** X = desktop (set up the words), R = other, Y = phone. */
  const base = (): SyncKeyring => ({ ...keyring, epochs: { 1: keyring.epochs['1']! }, recoveryBy: DESKTOP });

  it('NEW-1a: R swapping the recovery keys must name itself as recoveryBy, and rotate', async () => {
    const k1 = base();
    const evil = await newRecoverySetup(ACCOUNT);
    const ek = newSyncSecret();
    // The reviewer's exact swap, which leaves recoveryBy pointing at X: refused.
    const sneaky: SyncKeyring = { ...k1, epochs: { ...k1.epochs, 2: ek }, recovery: evil.recovery, recoveryEcdh: evil.recoveryEcdh };
    const sneakyCt = await sealKeyring(sneaky, at(2, 2), { deviceId: OTHER_DESKTOP, sign: other.sign });
    await expectSyncError(openKeyring(ek, sneakyCt.ct, at(2, 2), k1), 'bad_keyring');
    // Done openly (any device may make new words), it is accepted and named in the notice.
    const open = planRotation(k1, { by: OTHER_DESKTOP, newEk: ek, now: 2, newRecovery: { recovery: evil.recovery, recoveryEcdh: evil.recoveryEcdh } });
    expect(open.recoveryBy).toBe(OTHER_DESKTOP);
    const openCt = await sealKeyring(open, at(2, 2), { deviceId: OTHER_DESKTOP, sign: other.sign });
    const opened = await openKeyring(ek, openCt.ct, at(2, 2), k1);
    expect(keyringChanges(k1, opened.keyring, OTHER_DESKTOP)).toContainEqual({ type: 'recoveryReplaced', by: OTHER_DESKTOP, recoveryBy: OTHER_DESKTOP });
  });

  it('NEW-1b/c/d: revoking the device that set the words forces new words, so it reads nothing later and cannot forge a restore', async () => {
    const k1 = base();
    const evil = await newRecoverySetup(ACCOUNT);
    const kS = planRotation(k1, { by: OTHER_DESKTOP, newEk: newSyncSecret(), now: 2, newRecovery: { recovery: evil.recovery, recoveryEcdh: evil.recoveryEcdh } });
    // 1b: X revokes R without new words: refused, by the rule and by planRotation.
    expect(needsNewRecoveryWords(kS, [OTHER_DESKTOP])).toBe(true);
    const kT: SyncKeyring = { ...kS, epochs: { ...kS.epochs, 3: newSyncSecret() }, roster: kS.roster.map((r) => (r.deviceId === OTHER_DESKTOP ? { ...r, revokedAt: 5 } : r)) };
    expect(() => checkKeyringSuccessor(kS, kT, DESKTOP)).toThrow(SyncError);
    await expectSyncError(() => planRotation(kS, { by: DESKTOP, newEk: newSyncSecret(), now: 5, revoke: [OTHER_DESKTOP] }), 'bad_keyring');
    // The only way: revoke with new words, which X now holds.
    const mine = await newRecoverySetup(ACCOUNT);
    const k3 = planRotation(kS, { by: DESKTOP, newEk: newSyncSecret(), now: 5, revoke: [OTHER_DESKTOP], newRecovery: { recovery: mine.recovery, recoveryEcdh: mine.recoveryEcdh } });
    expect(k3.recoveryBy).toBe(DESKTOP);
    const k3ct = await sealKeyring(k3, at(3, 3), { deviceId: DESKTOP, sign: desktop.sign });
    const rw3 = await createRecoveryWrap(desktop.sign, k3.epochs['3']!, k3, { accountId: ACCOUNT, epoch: 3, by: DESKTOP });
    // 1c: R's words cannot open the epoch-3 recovery wrap.
    await expectSyncError(acceptRecovery(evil.recoveryKey, evil.envelope, { ...rw3, epoch: 3, by: DESKTOP }, k3ct.ct, at(3, 3)), 'open_failed');
    // 1d: R's old recovery key cannot sign a restore X takes.
    const rr = await acceptRecovery(evil.recoveryKey, evil.envelope,
      { ...(await createRecoveryWrap(other.sign, kS.epochs['2']!, kS, { accountId: ACCOUNT, epoch: 2, by: OTHER_DESKTOP })), epoch: 2, by: OTHER_DESKTOP },
      (await sealKeyring(kS, at(2, 2), { deviceId: OTHER_DESKTOP, sign: other.sign })).ct, at(2, 2));
    const forged = planRecoveryRotation(k3, { self: { ...roster[2]!, deviceId: 'dev-r2', addedBy: SYNC_RECOVERY_SIGNER }, keep: [], newEk: newSyncSecret(), now: 9 });
    const forgedCt = await sealKeyring(forged.next, at(4, 4), { deviceId: SYNC_RECOVERY_SIGNER, sign: rr.recoverySigner });
    const w4: SyncWrapAddress = { accountId: ACCOUNT, deviceId: DESKTOP, kind: 'epoch', epoch: 4, by: SYNC_RECOVERY_SIGNER };
    const w = await createSignedWrap(rr.recoverySigner, forged.next.epochs['4']!, desktop.publicKeys.ecdh, w4);
    await expectSyncError(acceptRestore(desktop, { wrap: w.wrap, wrapSig: w.wrapSig, address: w4, keyringCt: forgedCt.ct, keyringAddress: at(4, 4) }, k3, 3), 'bad_signature');
  });

  it('revoking any other device needs no new words', () => {
    const k1 = base();
    expect(needsNewRecoveryWords(k1, [OTHER_DESKTOP])).toBe(false);
    const k2 = planRotation(k1, { by: DESKTOP, newEk: newSyncSecret(), now: 3, revoke: [OTHER_DESKTOP] });
    expect(k2.recoveryBy).toBe(DESKTOP);
    expect(k2.recovery).toBe(k1.recovery);
    // recoveryBy cannot be moved without new keys, nor point at a revoked device.
    expect(() => checkKeyringSuccessor(k1, { ...k1, recoveryBy: PHONE }, DESKTOP)).toThrow(SyncError);
    expect(isSyncKeyring({ ...k2, recoveryBy: OTHER_DESKTOP })).toBe(false);
    expect(isSyncKeyring({ ...k2, recoveryBy: 'nobody' })).toBe(false);
  });

  it('a restore sets recoveryBy to "recovery"; the next keyring must make new words, and restore works after a swap', async () => {
    // A legitimate swap by the phone, then a restore with the phone's words.
    const k1 = base();
    const words = await newRecoverySetup(ACCOUNT);
    const k2 = planRotation(k1, { by: PHONE, newEk: newSyncSecret(), now: 2, newRecovery: { recovery: words.recovery, recoveryEcdh: words.recoveryEcdh } });
    const k2ct = await sealKeyring(k2, at(2, 2), { deviceId: PHONE, sign: phone.sign });
    const rw2 = await createRecoveryWrap(phone.sign, k2.epochs['2']!, k2, { accountId: ACCOUNT, epoch: 2, by: PHONE });
    const rec = await acceptRecovery(words.recoveryKey, words.envelope, { ...rw2, epoch: 2, by: PHONE }, k2ct.ct, at(2, 2));
    const N = await generateSyncDeviceKeys();
    const self: SyncRosterEntry = { deviceId: 'dev-restored', kind: 'desktop', label: 'Restored', ...N.publicKeys, addedAt: 100, addedBy: SYNC_RECOVERY_SIGNER };
    // The phone (recoveryBy) is not ticked: the restore revokes it without new keys, which only a restore may do.
    const plan = planRecoveryRotation(rec.keyring, { self, keep: [DESKTOP], newEk: newSyncSecret(), now: 100 });
    expect(plan.next.recoveryBy).toBe(SYNC_RECOVERY_SIGNER);
    expect(plan.next.recovery).toBe(words.recovery);
    const k3ct = await sealKeyring(plan.next, at(3, 3), { deviceId: SYNC_RECOVERY_SIGNER, sign: rec.recoverySigner });
    expect((await openKeyring(plan.next.epochs['3']!, k3ct.ct, at(3, 3), k2)).recovered).toBe(true);
    // A restore may not replace the keys itself; the keyring after it must.
    const swapInRestore = { ...plan.next, recovery: recSetup.recovery, recoveryEcdh: recSetup.recoveryEcdh };
    expect(() => checkKeyringSuccessor(k2, swapInRestore, SYNC_RECOVERY_SIGNER)).toThrow(SyncError);
    expect(needsNewRecoveryWords(plan.next, [])).toBe(true);
    await expectSyncError(() => planRotation(plan.next, { by: 'dev-restored', newEk: newSyncSecret(), now: 101 }), 'bad_keyring');
    // The old words' signing key cannot do a second restore on top.
    await expectSyncError(() => planRecoveryRotation(plan.next, { self: { ...self, deviceId: 'dev-again' }, keep: [], newEk: newSyncSecret(), now: 102 }), 'bad_keyring');
    // The restored device makes new words at once, and holds them.
    const fresh = await newRecoverySetup(ACCOUNT);
    const k4 = planRotation(plan.next, { by: 'dev-restored', newEk: newSyncSecret(), now: 101, newRecovery: { recovery: fresh.recovery, recoveryEcdh: fresh.recoveryEcdh } });
    expect(k4.recoveryBy).toBe('dev-restored');
    const k4ct = await sealKeyring(k4, at(4, 4), { deviceId: 'dev-restored', sign: N.sign });
    expect((await openKeyring(k4.epochs['4']!, k4ct.ct, at(4, 4), plan.next)).keyring).toEqual(k4);
    // And a later restore works with those words, from the keyring alone.
    const rw4 = await createRecoveryWrap(N.sign, k4.epochs['4']!, k4, { accountId: ACCOUNT, epoch: 4, by: 'dev-restored' });
    expect((await acceptRecovery(fresh.recoveryKey, fresh.envelope, { ...rw4, epoch: 4, by: 'dev-restored' }, k4ct.ct, at(4, 4))).ek).toBe(k4.epochs['4']);
    // So does a fresh restore whose latest keyring is the restore keyring itself (verifiable alone: it keeps the signing key).
    expect((await openKeyring(plan.next.epochs['3']!, k3ct.ct, at(3, 3), null)).by).toBe(SYNC_RECOVERY_SIGNER);
  });

  it('fork detection carries recoveryBy', () => {
    const k1 = base();
    const k2 = planRotation(k1, { by: DESKTOP, newEk: newSyncSecret(), now: 3 });
    expect(detectKeyringFork(k2, { ...k2, recoveryBy: PHONE })).toMatchObject({ fork: true });
  });
});

describe('acceptSyncDecision', () => {
  const createdAt = 1_790_000_000_000;
  const digest = base64urlEncode(new Uint8Array(32).fill(9));
  const sent: SyncSentApproval = { approvalId: 'apr_1', requestId: 'req_1', digest, createdAt, expiresAt: createdAt + 3_600_000, money: false };
  const now = createdAt + 60_000;

  async function decide(keys: SyncDeviceKeys, deviceId: string, over: Partial<Parameters<typeof createSignedSyncDecision>[1]> = {}, payKey?: SyncDeviceKeys['pay']) {
    return createSignedSyncDecision(keys.sign, { accountId: ACCOUNT, approvalId: 'apr_1', requestId: 'req_1', decision: 'approve_once', cardDigest: digest, deviceId, now, ...over }, payKey);
  }
  const input = (signed: unknown, over: Partial<AcceptSyncDecisionInput> = {}): AcceptSyncDecisionInput => ({
    signed, accountId: ACCOUNT, keyring, sent, pending: true, seenDecisionIds: new Set(), now, ...over,
  });
  const withRoster = (r: SyncRosterEntry[]): SyncKeyring => ({ ...keyring, roster: r });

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
    expect(await reason(input(ok, { keyring: withRoster([roster[1]!, roster[1]!]) }))).toBe('bad_keyring');
    expect(await reason(input({ ...ok, extra: 1 }))).toBe('malformed');
    expect(await reason(input(await decide(phone, 'stranger')))).toBe('not_enrolled');
    expect(await reason(input(ok, { keyring: withRoster(roster.map((r) => (r.deviceId === PHONE ? { ...r, revokedAt: 5 } : r))) }))).toBe('revoked_device');
    expect(await reason(input(await decide(other, PHONE)))).toBe('bad_signature');
    expect(await reason(input({ ...ok, decision: { ...ok.decision, issuedAt: now + 1 } }))).toBe('bad_signature');
    expect(await reason(input(ok, { seenDecisionIds: new Set([ok.decision.decisionId]) }))).toBe('replayed');
    expect(await reason(input(ok, { pending: false }))).toBe('not_pending');
    expect(await reason(input(ok, { sent: null }))).toBe('not_pending');
    expect(await reason(input(await decide(phone, PHONE, { accountId: 'another-account' })))).toBe('wrong_approval');
    expect(await reason(input(await decide(phone, PHONE, { approvalId: 'apr_2' })))).toBe('wrong_approval');
    expect(await reason(input(await decide(phone, PHONE, { requestId: 'req_2' })))).toBe('wrong_approval');
    expect(await reason(input(await decide(phone, PHONE, { cardDigest: base64urlEncode(new Uint8Array(32)) })))).toBe('digest_mismatch');
    expect(await reason(input(ok, { now: sent.expiresAt + 1 }))).toBe('expired');
    expect(await reason(input(await decide(phone, PHONE, { now: sent.expiresAt + 1 }), { now: sent.expiresAt }))).toBe('expired');
    expect(await reason(input(await decide(phone, PHONE, { now: now + 2 * 60_000 + 1 })))).toBe('future_dated');
    expect(await reason(input(await decide(phone, PHONE, { now: createdAt - 2 * 60_000 - 1 })))).toBe('before_window');
    expect(await reason(input(ok, { keyring: withRoster(roster.filter((r) => r.deviceId !== PHONE)), seenDecisionIds: new Set([ok.decision.decisionId]) }))).toBe('not_enrolled');
  });

  it('approves a payment only from a phone with a valid payProof', async () => {
    const money = { ...sent, money: true };
    const reason = async (signed: SignedSyncDecision, kr: SyncKeyring = keyring) => {
      const r = await acceptSyncDecision(input(signed, { sent: money, keyring: kr }));
      return r.ok ? `ok:${r.payment}` : r.reason;
    };
    expect(await reason(await decide(phone, PHONE, {}, phone.pay))).toBe('ok:true');
    expect(await reason(await decide(phone, PHONE))).toBe('payment_needs_pay_key');
    expect(await reason(await decide(phone, PHONE, {}, phone.sign))).toBe('bad_pay_proof');
    const a = await decide(phone, PHONE, {}, phone.pay);
    const b = await decide(phone, PHONE);
    expect(await reason({ ...b, payProof: a.payProof! })).toBe('bad_pay_proof');
    expect(await reason(await decide(other, OTHER_DESKTOP, {}, other.sign))).toBe('payment_needs_pay_key');
    const noPay = withRoster(roster.map((r) => (r.deviceId === PHONE ? { ...r, pay: undefined } : r)));
    expect(await reason(await decide(phone, PHONE, {}, phone.pay), noPay)).toBe('payment_needs_pay_key');
    expect(await reason(await decide(other, OTHER_DESKTOP, { decision: 'deny' }))).toBe('ok:false');
  });

  it('validates the decision shape', async () => {
    const ok = await decide(phone, PHONE);
    expect(isSignedSyncDecision(ok)).toBe(true);
    expect(isSignedSyncDecision({ ...ok, decision: { ...ok.decision, v: 'lobstack-relay-v1/decision' } })).toBe(false);
    expect(isSignedSyncDecision({ ...ok, decision: { ...ok.decision, accountId: undefined } })).toBe(false);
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
    const keys = ['epochs', 'ik', 'recovery', 'roster', 'deviceId', 'kind', 'label', 'ecdh', 'sign', 'pay', 'addedAt', 'addedBy', 'revokedAt', 'decision', 'signature', 'payProof', 'v', '1', 'keys', 'nonce', 'key', 'salt', 'n', 'bytes', 'id', 'accountId', 'approver', 'newcomer', 'confirmedCode', '__proto__', str(6)];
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

  it('keyring, blobRef, enrolment, transcript and decision validators', async () => {
    const signed = await createSignedSyncDecision(phone.sign, { accountId: ACCOUNT, approvalId: 'a', requestId: 'r', decision: 'deny', cardDigest: base64urlEncode(new Uint8Array(32)), deviceId: PHONE });
    const party: SyncEnrolParty = { deviceId: PHONE, keys: phone.publicKeys, kind: 'phone', label: 'x', nonce: newSyncSecret() };
    const transcript = { accountId: ACCOUNT, approver: { ...party, deviceId: DESKTOP, keys: desktop.publicKeys, nonce: newSyncSecret() }, newcomer: party, confirmedCode: 'ABC-DEF' };
    const { ref } = await sealBlob(new Uint8Array(10), { accountId: ACCOUNT });
    for (let i = 0; i < 1500; i += 1) {
      const x = i % 4 === 0 ? value(0) : mutate(pick([keyring, signed, party, ref, transcript]));
      expect(typeof isSyncKeyring(x)).toBe('boolean');
      expect(typeof isSignedSyncDecision(x)).toBe('boolean');
      expect(typeof isSyncBlobRef(x)).toBe('boolean');
      expect(typeof detectKeyringFork(keyring, x as never).fork).toBe('boolean');
      await expectTyped(() => parseSyncKeyring(x));
      await expectTyped(() => checkKeyringSuccessor(keyring, x as never, DESKTOP));
      await expectTyped(() => keyringChanges(keyring, x as never, DESKTOP));
      if (i % 10 === 0) {
        await expectTyped(() => enrolCommit(ACCOUNT, x as never));
        await expectTyped(() => syncCode(x as never));
        await expectTyped(() => planRecoveryRotation(x as never, { self: roster[0]!, keep: [], newEk: newSyncSecret(), now: 1 }));
        expect(typeof (await verifyEnrolCommit('x', ACCOUNT, x as never))).toBe('boolean');
        expect(typeof (await verifyEnrolTranscript(x as never))).toBe('boolean');
        expect(normalizeSyncCode(x) === null || typeof normalizeSyncCode(x) === 'string').toBe(true);
      }
      const r = await acceptSyncDecision({ signed: x, accountId: ACCOUNT, keyring: (i % 5 === 0 ? value(0) : keyring) as never, sent: null, pending: true, seenDecisionIds: new Set(), now: 0 });
      expect(typeof r.ok).toBe('boolean');
    }
  });

  it('openers, sessions, unpadding and word decoding', async () => {
    const ek = newSyncSecret();
    const address: SyncItemAddress = { accountId: ACCOUNT, keyClass: 'e2e', kind: 'message', sid: 'sid1', version: 1, epoch: 1 };
    const { ct } = await sealItem(ek, address, { a: 1 });
    const wrapAddress: SyncWrapAddress = { accountId: ACCOUNT, deviceId: PHONE, kind: 'epoch', epoch: 1, by: DESKTOP };
    const { wrap, wrapSig } = await createSignedWrap(desktop.sign, ek, phone.publicKeys.ecdh, wrapAddress);
    const kr = await sealKeyring(keyring, { accountId: ACCOUNT, version: 1, epoch: 2 }, { deviceId: DESKTOP, sign: desktop.sign });
    const blob = await sealBlob(new Uint8Array(100), { accountId: ACCOUNT });
    const flip = (s: string) => {
      const i = Math.floor(rand() * s.length);
      return s.slice(0, i) + pick(Array.from(ALPHA)) + s.slice(i + 1);
    };
    for (let i = 0; i < 250; i += 1) {
      await expectTyped(() => openItem(ek, i % 2 ? flip(ct) : str(80), address));
      await expectTyped(() => openItem(ek, ct, { ...address, kind: pick([...SYNC_ITEM_KINDS, 'x']) as never, version: pick([1, 0, -1, 1.5, 2]) }));
      await expectTyped(() => openSignedWrap(phone, i % 2 ? flip(wrap) : str(120), wrapSig, wrapAddress, keyring, 1));
      await expectTyped(() => openSignedWrap(phone, wrap, flip(wrapSig), wrapAddress, keyring, pick([0, 1, 2, -1, 1.5])));
      await expectTyped(() => openOwnWrap(phone, flip(wrap), wrapSig, wrapAddress, 1));
      await expectTyped(() => openEnrolmentWrap(phone, flip(wrap), wrapSig, { kind: 'epoch', epoch: 1 }, mutate({ accountId: ACCOUNT }) as never));
      await expectTyped(() => openKeyring(keyring.epochs['2']!, flip(kr.ct), { accountId: ACCOUNT, version: 1, epoch: 2 }, i % 2 ? keyring : null));
      await expectTyped(() => openRecoveryEnvelope(ek, i % 2 ? flip(recSetup.envelope) : flip(ct), { accountId: ACCOUNT }));
      await expectTyped(() => acceptRecovery(recSetup.recoveryKey, recSetup.envelope, { wrap: flip(wrap), wrapSig, epoch: 2, by: DESKTOP }, kr.ct, { accountId: ACCOUNT, version: 1, epoch: 2 }));
      await expectTyped(() => decodeRecoveryWords(i % 2 ? str(200) : Array.from({ length: 24 }, () => pick(BIP39_ENGLISH)).join(' ')));
      const bytes = new Uint8Array(Math.floor(rand() * 600)).map(() => (rand() < 0.7 ? 0 : Math.floor(rand() * 256)));
      await expectTyped(() => unpadPlaintext(bytes));
      await expectTyped(() => openChunk(blob.ref, bytes, { accountId: ACCOUNT, i: 0 }));
      await expectTyped(() => openChunk(mutate(blob.ref) as never, blob.chunks[0]!, { accountId: ACCOUNT, i: 0 }));
      await expectTyped(() => sealItem(ek, address, value(0)));
      await expectTyped(() => blindId(pick([ek, str(43), '']), pick([...SYNC_ITEM_KINDS, 'x']) as never, str(10)));
    }
    for (const junk of [undefined, null, 1, {}, [], 'x']) {
      await expectTyped(() => openItem(junk as never, junk as never, junk as never));
      await expectTyped(() => openSignedWrap(junk as never, junk as never, junk as never, junk as never, junk as never, junk as never));
      await expectTyped(() => openEnrolmentWrap(phone, wrap, wrapSig, junk as never, junk as never));
      await expectTyped(() => acceptEnrolment(phone, junk as never, junk as never));
      await expectTyped(() => acceptRecovery(junk as never, junk as never, junk as never, junk as never, junk as never));
      await expectTyped(() => acceptRestore(phone, junk as never, junk as never, junk as never));
      await expectTyped(() => openRecoveryEnvelope(junk as never, junk as never, junk as never));
      await expectTyped(() => newRecoverySetup(junk as never));
      await expectTyped(() => createRecoveryWrap(desktop.sign, ek, junk as never, junk as never));
      await expectTyped(() => openKeyring(junk as never, junk as never, junk as never, junk as never));
      await expectTyped(() => sealKeyring(junk as never, junk as never, junk as never));
      await expectTyped(() => startNewcomerEnrolment(junk as never, junk as never));
      await expectTyped(() => startApproverEnrolment(ACCOUNT, junk as never, junk as never));
      await expectTyped(() => decodeRecoveryWords(junk as never));
      await expectTyped(() => encodeRecoveryWords(junk as never));
      await expectTyped(() => syncCode(junk as never));
      await expectTyped(() => createSignedWrap(desktop.sign, ek, junk as never, wrapAddress));
      await expectTyped(() => openBlob(junk as never, junk as never, junk as never));
      await expectTyped(() => sealBlob(junk as never, junk as never));
      await expectTyped(() => checkSyncPublicKeys(junk));
      await expectTyped(() => planRecoveryRotation(keyring, junk as never));
    }
    const session = await startNewcomerEnrolment(ACCOUNT, { deviceId: 'd', keys: phone.publicKeys, kind: 'phone', label: 'x' });
    await expectTyped(() => session.receiveApprover(value(0) as never));
    await expectTyped(() => session.receiveApprover(value(0) as never));
    await expectTyped(() => session.confirm(value(0) as never));
    expect(base64urlDecode(base64urlEncode(new Uint8Array([1, 2])))).toEqual(new Uint8Array([1, 2]));
  });
});
