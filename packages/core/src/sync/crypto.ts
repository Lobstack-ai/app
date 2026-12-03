/*
 * END-TO-END ENCRYPTED ACCOUNT SYNC -- THE CRYPTOGRAPHY.
 *
 * Every device on a Lobstack account sees the same agents, conversations,
 * approvals and Library, and lobstack.ai stores only ciphertext. This file is
 * everything that has to be the same byte for byte on every device and on the
 * website: device keys, enrolment, signed key wraps, the signed keyring,
 * recovery, sealed items, blinded ids, padding, blobs and signed decisions.
 * The wire contract is docs/specs/account-sync-crypto.md.
 *
 * SAME RULES AS ../relay/protocol.ts, ON PURPOSE. The identical file runs in
 * the daemon (Node 22), in the phone app (a Tauri webview), in a browser, and
 * on the website, which copies it verbatim (with ./wordlist.ts and
 * ./sync-vectors.json). So it imports nothing but the relay protocol (for its
 * strict base64url, canonical JSON and key import) and the word list, and it
 * uses only `globalThis.crypto` (WebCrypto) and plain TypeScript: no Buffer,
 * no node:crypto, no BigInt (the website builds for ES2017).
 *
 * THE SERVER IS NOT TRUSTED WITH KEYS. It relays every public key, wrap and
 * keyring, so nothing it hands over is used before it is checked:
 *   - enrolment is a one-shot commit-then-reveal exchange whose six-character
 *     code the person confirms on BOTH screens; the newcomer opens nothing
 *     until its person has confirmed (startNewcomerEnrolment, acceptEnrolment);
 *   - a wrap opens only after its signature verifies against a device active
 *     in the keyring this device trusts, the account's recovery signer, the
 *     approver the confirmed code pinned, or this device itself;
 *   - a keyring is signed, and must be a valid successor of the last one this
 *     device trusted, or be pinned by enrolment or the recovery key;
 *   - recovery is asymmetric: no device keeps the recovery key (RK). Devices
 *     wrap each new epoch key to the account's recovery ECDH public key; only
 *     the RK holder can open the static envelope that holds its private half;
 *   - detectKeyringFork reports two keyrings that cannot both be true.
 *
 * FORMATS, fixed for version 1:
 *   - Binary is base64url without padding. A 32-byte secret (epoch key, index
 *     key, cloud key, recovery key, blob key, enrolment nonce) is 43 characters.
 *   - Public keys are raw P-256 points, 87 characters, as in the relay.
 *   - Everything signed, MACed or digested is canonical JSON, and every signed
 *     object carries its own `v` tag, so one signature is never another.
 *   - A sealed item is `v1.<nonce>.<ciphertext+tag>` (the relay's format).
 *   - A key wrap is `w1.<ephemeral public key>.<nonce>.<ciphertext+tag>`.
 *   - Times are integer milliseconds since the Unix epoch.
 *
 * Every function that can fail throws a SyncError with a code, never anything
 * else; the checks that answer yes or no (verify*, is*) return false instead.
 * No public function takes a nonce, an ephemeral key or a blob key: they are
 * made fresh inside. The test vectors pin them through `__vectors`, which only
 * the vectors script and tests may import (a test enforces it).
 */
import {
  RELAY_CLOCK_SKEW_MS,
  RELAY_MAX_REASON_CHARS,
  RELAY_PAIRING_TTL_MS,
  RelayError,
  base64urlDecode,
  base64urlEncode,
  canonicalBytes,
  canonicalJson,
  generateComputerKeys,
  importComputerKeys,
  importEcdhPublic,
  importSignPublic,
  isRelayId,
  utf8,
  type RelayCryptoKey,
  type RelayPrivateJwk,
} from '../relay/protocol';
import { BIP39_ENGLISH } from './wordlist';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

export const SYNC_PROTOCOL_VERSION = 1 as const;
/** HKDF salt for every key this file derives. A v2 changes it. */
export const SYNC_HKDF_SALT = 'lobstack-sync-v1';
/** HKDF info prefix for a wrap key: `lobstack-sync-v1/wrap|<ephemeral public>|<recipient public>`. */
export const SYNC_INFO_WRAP = 'lobstack-sync-v1/wrap';
/** HKDF info prefix for item keys: `lobstack-sync-v1/item|<kind>|<sid>`. */
export const SYNC_INFO_ITEM = 'lobstack-sync-v1/item';
/** HKDF info for the key that seals the static recovery envelope (from the recovery key). */
export const SYNC_INFO_RECOVERY = 'lobstack-sync-v1/recovery';
/** HKDF info prefix for a blob's chunk key: `lobstack-sync-v1/blob|<salt>`. */
export const SYNC_INFO_BLOB = 'lobstack-sync-v1/blob';
/** Signed into every decision. */
export const SYNC_DECISION_TAG = 'lobstack-sync-v1/decision' as const;
/** Signed into every wrap statement. */
export const SYNC_WRAP_SIG_TAG = 'lobstack-sync-v1/wrap-sig' as const;
/** Signed into every keyring statement. */
export const SYNC_KEYRING_SIG_TAG = 'lobstack-sync-v1/keyring-sig' as const;
/** Hashed into the newcomer's enrolment commitment. */
export const SYNC_ENROL_COMMIT_TAG = 'lobstack-sync-v1/enrol-commit' as const;
/** Hashed into the enrolment code, so it never equals a relay pairing code. */
export const SYNC_CODE_TAG = 'lobstack-sync-v1/code' as const;
/**
 * The id of the account's recovery identity. As a signer (`by`) it is the
 * recovery signing key, which signs only a restore's keyring and wraps; as a
 * wrap recipient (`deviceId`) it is the recovery ECDH key, to which every
 * epoch key is wrapped. Both private keys exist only inside the static
 * recovery envelope. Reserved: no device may have it as its id.
 */
export const SYNC_RECOVERY_SIGNER = 'recovery' as const;

/** The item kinds the server can see (spec §3.1). Fixed for v1. */
export const SYNC_ITEM_KINDS = [
  'workspace', 'agent', 'channel', 'thread', 'lease', 'message', 'run', 'approval',
  'decision', 'artifact', 'memory', 'routine', 'trigger', 'inbox_message', 'keyring',
] as const;
export type SyncItemKind = (typeof SYNC_ITEM_KINDS)[number];

/** `e2e` items are under the epoch key; `cloud` (Phase 3) under the cloud key. */
export const SYNC_KEY_CLASSES = ['e2e', 'cloud'] as const;
export type SyncKeyClass = (typeof SYNC_KEY_CLASSES)[number];

/** What a wrap carries: an epoch key or (Phase 3) the cloud key. */
export const SYNC_WRAP_KINDS = ['epoch', 'cloud'] as const;
export type SyncWrapKind = (typeof SYNC_WRAP_KINDS)[number];

/** The `devices.kind` values (Phase 0). */
export const SYNC_DEVICE_KINDS = ['desktop', 'phone', 'cloud', 'browser'] as const;
export type SyncDeviceKind = (typeof SYNC_DEVICE_KINDS)[number];

/** The keyring item's fixed sid (spec §2.5). */
export const SYNC_KEYRING_SID = 'keyring';
/** Longest sealed item string the server stores; anything larger becomes a blob. */
export const SYNC_MAX_SEALED_CHARS = 1024 * 1024;
/** Padding buckets for item plaintext, in bytes; above the last, multiples of it. */
export const SYNC_PAD_BUCKETS: readonly number[] = [256, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
/** Every blob chunk but the last is exactly this many plaintext bytes. */
export const SYNC_BLOB_CHUNK_BYTES = 1024 * 1024;
/** The last chunk is padded up to a multiple of this. */
export const SYNC_BLOB_TAIL_BYTES = 64 * 1024;
/** The most chunks one blob may have (1 GiB; the largest plan allows 500 MB). */
export const SYNC_MAX_BLOB_CHUNKS = 1024;
/** How long an enrolment request waits for approval (the relay's pairing window). */
export const SYNC_ENROL_TTL_MS = RELAY_PAIRING_TTL_MS;
/** Words in a recovery key. */
export const SYNC_RECOVERY_WORDS = 24;
/** Longest device label, in characters. */
export const SYNC_MAX_LABEL_CHARS = 256;
/** Most devices a roster holds (revoked ones included). */
export const SYNC_MAX_ROSTER = 1000;

/**
 * What the app shows beside the recovery words. They use the BIP-39 word
 * list, so a crypto wallet would accept them; they are not a wallet seed.
 */
export const RECOVERY_WARNING =
  'These 24 words unlock your synced Lobstack data. They are not a crypto wallet seed: never type them into a wallet, an exchange or any website. Lobstack will never ask you for them.';

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export type SyncErrorCode =
  | 'bad_input'
  | 'bad_encoding'
  | 'bad_key'
  | 'open_failed'
  | 'bad_padding'
  | 'bad_body'
  | 'bad_signature'
  | 'bad_keyring'
  | 'stale_epoch'
  | 'bad_code'
  | 'session_used'
  | 'too_large'
  | 'bad_words'
  | 'bad_checksum';

export class SyncError extends Error {
  readonly code: SyncErrorCode;
  /** For bad_words: the 0-based position of the first word that is not on the list. */
  readonly index?: number;
  constructor(code: SyncErrorCode, message: string, index?: number) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
    if (index !== undefined) this.index = index;
  }
}

/** Run `fn`, turning anything it throws into a SyncError (a RelayError keeps its code). */
async function guard<T>(fallback: SyncErrorCode, fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toSyncError(e, fallback);
  }
}

function guardSync<T>(fallback: SyncErrorCode, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw toSyncError(e, fallback);
  }
}

function toSyncError(e: unknown, fallback: SyncErrorCode): SyncError {
  if (e instanceof SyncError) return e;
  if (e instanceof RelayError) {
    const code: SyncErrorCode = e.code === 'bad_card' ? 'bad_body' : e.code;
    return new SyncError(code, e.message);
  }
  return new SyncError(fallback, e instanceof Error ? e.message : 'Unexpected failure.');
}

/* ------------------------------------------------------------------ */
/* Bytes                                                               */
/* ------------------------------------------------------------------ */

type Bytes = Uint8Array<ArrayBuffer>;
export type SyncCryptoKey = RelayCryptoKey;

function subtle(): typeof globalThis.crypto.subtle {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new SyncError('bad_input', 'WebCrypto is not available here (a secure context is required).');
  return c.subtle;
}

function copyBytes(src: ArrayLike<number>): Bytes {
  if (src instanceof Uint8Array) return new Uint8Array(src);
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i += 1) out[i] = src[i] as number;
  return out;
}

function randomBytes(n: number): Bytes {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

async function sha256(bytes: Bytes): Promise<Bytes> {
  return new Uint8Array(await subtle().digest('SHA-256', bytes));
}

function concat(parts: readonly Uint8Array[]): Bytes {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function b64Length(bytes: number): number {
  return Math.ceil((bytes * 4) / 3);
}

const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const SALT_RE = /^[A-Za-z0-9_-]{22}$/;
const RAW_POINT_RE = /^[A-Za-z0-9_-]{87}$/;
const SIG_RE = /^[A-Za-z0-9_-]{86}$/;
const DIGEST_RE = /^[A-Za-z0-9_-]{43}$/;

/** A fresh 32-byte secret, base64url: an epoch, index, cloud or recovery key. */
export function newSyncSecret(): string {
  return base64urlEncode(randomBytes(32));
}

/** True for a 43-character base64url string that decodes to exactly 32 bytes. */
export function isSyncSecret(v: unknown): v is string {
  if (typeof v !== 'string' || !SECRET_RE.test(v)) return false;
  try {
    return base64urlDecode(v).length === 32;
  } catch {
    return false;
  }
}

function isSalt(v: unknown): v is string {
  if (typeof v !== 'string' || !SALT_RE.test(v)) return false;
  try {
    return base64urlDecode(v).length === 16;
  } catch {
    return false;
  }
}

function secretBytes(v: unknown, what: string): Bytes {
  if (!isSyncSecret(v)) throw new SyncError('bad_key', `${what} must be 32 bytes of base64url (43 characters).`);
  return base64urlDecode(v);
}

function requireId(v: unknown, what: string): string {
  if (!isRelayId(v)) throw new SyncError('bad_input', `${what} must be 1-64 characters of [A-Za-z0-9_-].`);
  return v;
}

function requireDeviceId(v: unknown, what: string): string {
  const id = requireId(v, what);
  if (id === SYNC_RECOVERY_SIGNER) throw new SyncError('bad_input', `${what} may not be "${SYNC_RECOVERY_SIGNER}".`);
  return id;
}

function requirePositive(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new SyncError('bad_input', `${what} must be a positive integer.`);
  return v;
}

function requireNonNegative(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new SyncError('bad_input', `${what} must be a non-negative integer.`);
  return v;
}

function requirePoint(v: unknown, what: string): string {
  if (typeof v !== 'string' || !RAW_POINT_RE.test(v)) throw new SyncError('bad_input', `${what} must be an 87-character public key.`);
  return v;
}

function requireOneOf<T extends string>(v: unknown, list: readonly T[], what: string): T {
  if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) throw new SyncError('bad_input', `${what} must be one of ${list.join(', ')}.`);
  return v as T;
}

function nonceOf(nonce: Uint8Array | undefined): Bytes {
  const iv = nonce ? copyBytes(nonce) : randomBytes(12);
  if (iv.length !== 12) throw new SyncError('bad_input', 'A nonce is 12 bytes.');
  return iv;
}

async function hkdfAesKey(ikm: Bytes, info: string): Promise<RelayCryptoKey> {
  const base = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8(SYNC_HKDF_SALT), info: utf8(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function gcmEncrypt(key: RelayCryptoKey, iv: Bytes, aad: Bytes, plaintext: Bytes): Promise<Bytes> {
  return new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, key, plaintext));
}

async function gcmDecrypt(key: RelayCryptoKey, iv: Bytes, aad: Bytes, ct: Bytes, what: string): Promise<Bytes> {
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, key, ct));
  } catch {
    throw new SyncError('open_failed', `The ${what} did not open: wrong key, wrong address, or altered.`);
  }
}

const SEALED_RE = /^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,})$/;

async function sealV1(key: RelayCryptoKey, plaintext: Bytes, aad: string, nonce?: Uint8Array): Promise<string> {
  const iv = nonceOf(nonce);
  const ct = await gcmEncrypt(key, iv, utf8(aad), plaintext);
  return `v1.${base64urlEncode(iv)}.${base64urlEncode(ct)}`;
}

async function openV1(key: RelayCryptoKey, sealed: unknown, aad: string, what: string): Promise<Bytes> {
  const m = typeof sealed === 'string' && sealed.length <= SYNC_MAX_SEALED_CHARS ? SEALED_RE.exec(sealed) : null;
  if (!m) throw new SyncError('open_failed', `Not a sealed v1 ${what}.`);
  let iv: Bytes;
  let ct: Bytes;
  try {
    iv = base64urlDecode(m[1] as string);
    ct = base64urlDecode(m[2] as string);
  } catch {
    throw new SyncError('open_failed', `Not a sealed v1 ${what}.`);
  }
  return gcmDecrypt(key, iv, utf8(aad), ct, what);
}

/** Parse strict canonical JSON: valid UTF-8, valid JSON, and re-encodes to exactly the same text. */
function parseCanonical(bytes: Bytes, what: string): unknown {
  let text: string;
  let value: unknown;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    value = JSON.parse(text);
  } catch {
    throw new SyncError('bad_body', `The ${what} opened but is not JSON.`);
  }
  let again: string;
  try {
    again = canonicalJson(value);
  } catch {
    throw new SyncError('bad_body', `The ${what} opened but is not canonical JSON.`);
  }
  if (again !== text) throw new SyncError('bad_body', `The ${what} opened but is not canonical JSON.`);
  return value;
}

function plainObject(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x) && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
}

function definedKeys(o: Record<string, unknown>): string[] {
  return Object.keys(o).filter((k) => o[k] !== undefined);
}

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SHA256 = { name: 'ECDSA', hash: 'SHA-256' } as const;

async function signCanonical(signKey: SyncCryptoKey, value: unknown): Promise<string> {
  return base64urlEncode(new Uint8Array(await subtle().sign(ECDSA_SHA256, signKey, canonicalBytes(value))));
}

/** False for anything malformed: a bad key, a bad signature string, or a value canonical JSON cannot encode. */
async function verifyCanonical(signPublicKey: string, sig: unknown, value: unknown): Promise<boolean> {
  try {
    if (typeof sig !== 'string' || !SIG_RE.test(sig)) return false;
    const key = await importSignPublic(signPublicKey);
    return await subtle().verify(ECDSA_SHA256, key, base64urlDecode(sig), canonicalBytes(value));
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Device keys                                                         */
/* ------------------------------------------------------------------ */

/** A device's public keys, as `devices.public_key` holds them (canonical JSON) and the keyring roster lists them. */
export interface SyncDevicePublicKeys {
  /** ECDH P-256, raw base64url. Wraps are sealed to it. */
  ecdh: string;
  /** ECDSA P-256, raw base64url. Verifies the device's decisions, wraps and keyrings. */
  sign: string;
  /** ECDSA P-256, raw base64url. A phone's PayKey: needs Face ID or a fingerprint for every use. */
  pay?: string;
}

export interface SyncDeviceKeys {
  ecdh: SyncCryptoKey;
  sign: SyncCryptoKey;
  pay?: SyncCryptoKey;
  publicKeys: SyncDevicePublicKeys;
}

export interface SyncDeviceJwks {
  ecdh: RelayPrivateJwk;
  sign: RelayPrivateJwk;
  pay?: RelayPrivateJwk;
}

async function exportRaw(key: SyncCryptoKey): Promise<string> {
  return base64urlEncode(new Uint8Array(await subtle().exportKey('raw', key)));
}

function rawFromJwk(jwk: RelayPrivateJwk): string {
  const x = base64urlDecode(jwk.x);
  const y = base64urlDecode(jwk.y);
  if (x.length !== 32 || y.length !== 32) throw new SyncError('bad_key', 'Not a P-256 JWK.');
  const raw = new Uint8Array(65);
  raw[0] = 4;
  raw.set(x, 1);
  raw.set(y, 33);
  return base64urlEncode(raw);
}

function checkJwk(jwk: unknown, what: string): RelayPrivateJwk {
  const j = jwk as Partial<RelayPrivateJwk> | null;
  if (!j || typeof j !== 'object' || j.kty !== 'EC' || j.crv !== 'P-256' || typeof j.x !== 'string' || typeof j.y !== 'string' || typeof j.d !== 'string') {
    throw new SyncError('bad_key', `${what} must be a P-256 private JWK.`);
  }
  return { kty: 'EC', crv: 'P-256', x: j.x, y: j.y, d: j.d };
}

async function exportJwk(key: SyncCryptoKey): Promise<RelayPrivateJwk> {
  return checkJwk(await subtle().exportKey('jwk', key), 'The exported key');
}

async function importSignJwk(jwk: RelayPrivateJwk, extractable: boolean): Promise<SyncCryptoKey> {
  try {
    return await subtle().importKey('jwk', { ...jwk, ext: true }, ECDSA, extractable, ['sign']);
  } catch {
    throw new SyncError('bad_key', 'Could not import a signing key.');
  }
}

/** True for `{ecdh, sign, pay?}` with each an 87-character string, and nothing else. Shape only: see checkSyncPublicKeys. */
export function isSyncDevicePublicKeys(x: unknown): x is SyncDevicePublicKeys {
  if (!plainObject(x)) return false;
  const keys = definedKeys(x);
  if (!keys.every((k) => k === 'ecdh' || k === 'sign' || k === 'pay')) return false;
  return typeof x.ecdh === 'string' && RAW_POINT_RE.test(x.ecdh) && typeof x.sign === 'string' && RAW_POINT_RE.test(x.sign) &&
    (x.pay === undefined || (typeof x.pay === 'string' && RAW_POINT_RE.test(x.pay)));
}

/**
 * The public keys, each imported as a real point on P-256 (so a string that is
 * not a key cannot be ground for a collision). Returns a clean copy. Throws
 * `bad_key`.
 */
export async function checkSyncPublicKeys(k: unknown): Promise<SyncDevicePublicKeys> {
  return guard('bad_key', async () => {
    if (!isSyncDevicePublicKeys(k)) throw new SyncError('bad_key', 'Public keys are {ecdh, sign, pay?}, each an 87-character base64url point.');
    await importEcdhPublic(k.ecdh);
    await importSignPublic(k.sign);
    const out: SyncDevicePublicKeys = { ecdh: k.ecdh, sign: k.sign };
    if (k.pay !== undefined) {
      await importSignPublic(k.pay);
      out.pay = k.pay;
    }
    return out;
  });
}

/** What `PUT /api/v1/sync/devices/me/keys` stores in `devices.public_key`: canonical JSON of the checked public keys. */
export async function syncPublicKeyJson(keys: SyncDevicePublicKeys): Promise<string> {
  return guard('bad_key', async () => canonicalJson(await checkSyncPublicKeys(keys)));
}

/**
 * Fresh device keys for one enrolment: ECDH (opens wraps) and ECDSA (signs
 * decisions, wraps and keyrings), plus a PayKey (another ECDSA key) when `pay`
 * is set. Non-extractable unless `extractable` (the desktop keeps JWKs in its
 * vault; a phone's real PayKey lives in the Secure Enclave and is not made here).
 */
export async function generateSyncDeviceKeys(opts: { extractable?: boolean; pay?: boolean } = {}): Promise<SyncDeviceKeys> {
  return guard('bad_key', async () => {
    const ext = opts.extractable === true;
    type Pair = { privateKey: SyncCryptoKey; publicKey: SyncCryptoKey };
    const e = (await subtle().generateKey(ECDH, ext, ['deriveBits'])) as Pair;
    const s = (await subtle().generateKey(ECDSA, ext, ['sign', 'verify'])) as Pair;
    const keys: SyncDeviceKeys = {
      ecdh: e.privateKey,
      sign: s.privateKey,
      publicKeys: { ecdh: await exportRaw(e.publicKey), sign: await exportRaw(s.publicKey) },
    };
    if (opts.pay) {
      const p = (await subtle().generateKey(ECDSA, ext, ['sign', 'verify'])) as Pair;
      keys.pay = p.privateKey;
      keys.publicKeys.pay = await exportRaw(p.publicKey);
    }
    return keys;
  });
}

/** The private halves as JWKs, for the vault entry `sync:device`. Needs keys made extractable. */
export async function exportSyncDeviceKeys(keys: SyncDeviceKeys): Promise<SyncDeviceJwks> {
  return guard('bad_key', async () => {
    const out: SyncDeviceJwks = { ecdh: await exportJwk(keys.ecdh), sign: await exportJwk(keys.sign) };
    if (keys.pay) out.pay = await exportJwk(keys.pay);
    return out;
  });
}

export async function importSyncDeviceKeys(jwks: SyncDeviceJwks, opts: { extractable?: boolean } = {}): Promise<SyncDeviceKeys> {
  return guard('bad_key', async () => {
    if (!jwks || typeof jwks !== 'object') throw new SyncError('bad_key', 'Expected {ecdh, sign, pay?} JWKs.');
    const ext = opts.extractable === true;
    const ecdhJwk = checkJwk(jwks.ecdh, 'ecdh');
    const signJwk = checkJwk(jwks.sign, 'sign');
    let ecdh: SyncCryptoKey;
    try {
      ecdh = await subtle().importKey('jwk', { ...ecdhJwk, ext: true }, ECDH, ext, ['deriveBits']);
    } catch {
      throw new SyncError('bad_key', 'Could not import a device key.');
    }
    const keys: SyncDeviceKeys = {
      ecdh,
      sign: await importSignJwk(signJwk, ext),
      publicKeys: { ecdh: rawFromJwk(ecdhJwk), sign: rawFromJwk(signJwk) },
    };
    if (jwks.pay !== undefined) {
      const payJwk = checkJwk(jwks.pay, 'pay');
      keys.pay = await importSignJwk(payJwk, ext);
      keys.publicKeys.pay = rawFromJwk(payJwk);
    }
    return keys;
  });
}

/* ------------------------------------------------------------------ */
/* Enrolment: commit, reveal, both people confirm the code             */
/* ------------------------------------------------------------------ */

/** A device as it enrols: its id, public keys, and the kind and label that go into the roster. */
export interface SyncEnrolSelf {
  deviceId: string;
  keys: SyncDevicePublicKeys;
  kind: SyncDeviceKind;
  label: string;
}

/** One side of an enrolment: the device plus a 32-byte nonce made inside an enrolment session, used once. */
export interface SyncEnrolParty extends SyncEnrolSelf {
  nonce: string;
}

/**
 * What both sides hold once their person has tapped "codes match":
 * the account, both parties, and the code that was confirmed.
 */
export interface SyncEnrolTranscript {
  accountId: string;
  approver: SyncEnrolParty;
  newcomer: SyncEnrolParty;
  confirmedCode: string;
}

async function checkSelf(p: unknown, what: string): Promise<SyncEnrolSelf> {
  if (!plainObject(p)) throw new SyncError('bad_input', `${what} is {deviceId, keys, kind, label}.`);
  const deviceId = requireDeviceId(p.deviceId, `${what}.deviceId`);
  const keys = await checkSyncPublicKeys(p.keys);
  const kind = requireOneOf(p.kind, SYNC_DEVICE_KINDS, `${what}.kind`);
  if (typeof p.label !== 'string' || p.label.length > SYNC_MAX_LABEL_CHARS) throw new SyncError('bad_input', `${what}.label must be at most ${SYNC_MAX_LABEL_CHARS} characters.`);
  return { deviceId, keys, kind, label: p.label };
}

async function checkParty(p: unknown, what: string): Promise<SyncEnrolParty> {
  const self = await checkSelf(p, what);
  const nonce = (p as Record<string, unknown>).nonce;
  if (!isSyncSecret(nonce)) throw new SyncError('bad_input', `${what}.nonce must be 32 bytes of base64url.`);
  return { ...self, nonce };
}

/**
 * The newcomer's commitment (message 1):
 * SHA-256(canonical {accountId, deviceId, keys, kind, label, nN, v: "lobstack-sync-v1/enrol-commit"}),
 * base64url. It binds the newcomer to everything it will reveal before it sees
 * anything from the approver.
 */
export async function enrolCommit(accountId: string, newcomer: SyncEnrolParty): Promise<string> {
  return guard('bad_input', async () => {
    const acct = requireId(accountId, 'accountId');
    const p = await checkParty(newcomer, 'newcomer');
    return base64urlEncode(await sha256(canonicalBytes({
      accountId: acct, deviceId: p.deviceId, keys: p.keys, kind: p.kind, label: p.label, nN: p.nonce, v: SYNC_ENROL_COMMIT_TAG,
    })));
  });
}

/** The approver's check of message 3: the revealed newcomer matches the commitment it received first. False for anything malformed. */
export async function verifyEnrolCommit(commit: string, accountId: string, newcomer: SyncEnrolParty): Promise<boolean> {
  try {
    if (typeof commit !== 'string' || !DIGEST_RE.test(commit)) return false;
    return (await enrolCommit(accountId, newcomer)) === commit;
  } catch {
    return false;
  }
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * The six characters both screens show, as `XXX-XXX`:
 * SHA-256(canonical {accountId, approver: {deviceId, keys, kind, label, nA},
 * newcomer: {deviceId, keys, kind, label, nN}, v: "lobstack-sync-v1/code"});
 * bits 0-29 of the digest (the first four bytes, shifted right by two), five
 * at a time, as Crockford base32. Every key is imported as a real point first.
 *
 * Use the enrolment sessions rather than calling this with nonces of your own:
 * they make each nonce inside and refuse to use it twice.
 */
export async function syncCode(enrolment: { accountId: string; approver: SyncEnrolParty; newcomer: SyncEnrolParty }): Promise<string> {
  return guard('bad_input', async () => {
    if (!plainObject(enrolment)) throw new SyncError('bad_input', 'An enrolment is {accountId, approver, newcomer}.');
    const acct = requireId(enrolment.accountId, 'accountId');
    const a = await checkParty(enrolment.approver, 'approver');
    const n = await checkParty(enrolment.newcomer, 'newcomer');
    if (a.deviceId === n.deviceId) throw new SyncError('bad_input', 'A device cannot enrol itself.');
    if (a.nonce === n.nonce) throw new SyncError('bad_input', 'The two nonces must differ.');
    const h = await sha256(canonicalBytes({
      accountId: acct,
      approver: { deviceId: a.deviceId, keys: a.keys, kind: a.kind, label: a.label, nA: a.nonce },
      newcomer: { deviceId: n.deviceId, keys: n.keys, kind: n.kind, label: n.label, nN: n.nonce },
      v: SYNC_CODE_TAG,
    }));
    const top30 = (((h[0] as number) << 24) | ((h[1] as number) << 16) | ((h[2] as number) << 8) | (h[3] as number)) >>> 2;
    let s = '';
    for (let i = 5; i >= 0; i -= 1) s += CROCKFORD[(top30 >>> (i * 5)) & 31];
    return `${s.slice(0, 3)}-${s.slice(3)}`;
  });
}

/** A code as `XXX-XXX`, read with Crockford's rules (case, spaces and dashes ignored; O is 0, I and L are 1), or null. */
export function normalizeSyncCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 32) return null;
  const s = input.toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{6}$/.test(s) ? `${s.slice(0, 3)}-${s.slice(3)}` : null;
}

/** True only when the transcript is well-formed and its confirmed code is the code its parties give. */
export async function verifyEnrolTranscript(t: SyncEnrolTranscript): Promise<boolean> {
  try {
    if (!plainObject(t)) return false;
    const confirmed = normalizeSyncCode(t.confirmedCode);
    return confirmed !== null && (await syncCode(t)) === confirmed;
  } catch {
    return false;
  }
}

/** The newcomer's side of one enrolment. Every step runs once; to retry, start a new session (new nonce, new commitment). */
export interface SyncNewcomerSession {
  /** Message 1: post this, and nothing else, with the enrolment request. */
  readonly commit: string;
  /** Message 2 arrives: the approver's party. Returns message 3 (this device's reveal) and the code to show. */
  receiveApprover(approver: SyncEnrolParty): Promise<{ reveal: SyncEnrolParty; code: string }>;
  /** The person tapped "codes match" for `code`. Returns the transcript acceptEnrolment needs. */
  confirm(code: string): SyncEnrolTranscript;
}

/** The approver's side of one enrolment, started from the newcomer's commitment. One shot, like the newcomer's. */
export interface SyncApproverSession {
  /** Message 2: send this to the newcomer. */
  readonly party: SyncEnrolParty;
  /** Message 3 arrives: the newcomer's reveal. Checks it against the commitment and returns the code to show. */
  receiveReveal(newcomer: SyncEnrolParty): Promise<{ code: string }>;
  /** The person tapped "codes match" for `code`. Returns the transcript to enrol the newcomer from. */
  confirm(code: string): SyncEnrolTranscript;
}

function oneShot(): { use: (step: string) => void; burn: () => void } {
  const used = new Set<string>();
  let burned = false;
  return {
    use(step: string) {
      if (burned || used.has(step)) throw new SyncError('session_used', 'This enrolment has already been used. Start a new one, with a new nonce and commitment.');
      used.add(step);
    },
    burn() {
      burned = true;
    },
  };
}

function confirmWith(state: ReturnType<typeof oneShot>, code: string | null, t: Omit<SyncEnrolTranscript, 'confirmedCode'> | null, typed: string): SyncEnrolTranscript {
  state.use('confirm');
  if (!code || !t) {
    state.burn();
    throw new SyncError('bad_input', 'Nothing to confirm yet.');
  }
  if (normalizeSyncCode(typed) !== code) {
    state.burn();
    throw new SyncError('bad_code', 'The codes do not match. Start a new enrolment.');
  }
  return { ...t, confirmedCode: code };
}

/**
 * Start enrolling this device (the newcomer). Makes the nonce `nN` inside and
 * returns the commitment to post. Then, once: receiveApprover, show the code,
 * and confirm when the person taps "codes match". The newcomer opens nothing
 * until then (acceptEnrolment takes the confirmed transcript).
 */
export async function startNewcomerEnrolment(accountId: string, self: SyncEnrolSelf): Promise<SyncNewcomerSession> {
  return guard('bad_input', async () => {
    const acct = requireId(accountId, 'accountId');
    const me: SyncEnrolParty = { ...(await checkSelf(self, 'newcomer')), nonce: newSyncSecret() };
    const commit = await enrolCommit(acct, me);
    const state = oneShot();
    let code: string | null = null;
    let partial: Omit<SyncEnrolTranscript, 'confirmedCode'> | null = null;
    return {
      commit,
      async receiveApprover(approverIn: SyncEnrolParty) {
        state.use('receive');
        return guard('bad_input', async () => {
          try {
            const approver = await checkParty(approverIn, 'approver');
            partial = { accountId: acct, approver, newcomer: me };
            code = await syncCode(partial);
            return { reveal: me, code };
          } catch (e) {
            state.burn();
            throw e;
          }
        });
      },
      confirm(typed: string) {
        return confirmWith(state, code, partial, typed);
      },
    };
  });
}

/**
 * Answer an enrolment request (the approver), from the newcomer's commitment.
 * Makes the nonce `nA` inside. Then, once: receiveReveal (checked against the
 * commitment), show the code, and confirm when the person taps "codes match".
 */
export async function startApproverEnrolment(accountId: string, self: SyncEnrolSelf, commit: string): Promise<SyncApproverSession> {
  return guard('bad_input', async () => {
    const acct = requireId(accountId, 'accountId');
    if (typeof commit !== 'string' || !DIGEST_RE.test(commit)) throw new SyncError('bad_input', 'A commitment is 43 base64url characters.');
    const party: SyncEnrolParty = { ...(await checkSelf(self, 'approver')), nonce: newSyncSecret() };
    const state = oneShot();
    let code: string | null = null;
    let partial: Omit<SyncEnrolTranscript, 'confirmedCode'> | null = null;
    return {
      party,
      async receiveReveal(newcomerIn: SyncEnrolParty) {
        state.use('receive');
        return guard('bad_input', async () => {
          try {
            const newcomer = await checkParty(newcomerIn, 'newcomer');
            if (!(await verifyEnrolCommit(commit, acct, newcomer))) throw new SyncError('bad_code', 'The newcomer revealed something other than what it committed to.');
            partial = { accountId: acct, approver: party, newcomer };
            code = await syncCode(partial);
            return { code };
          } catch (e) {
            state.burn();
            throw e;
          }
        });
      },
      confirm(typed: string) {
        return confirmWith(state, code, partial, typed);
      },
    };
  });
}

/** The roster entry the approver adds for the newcomer of a confirmed transcript. */
export async function enrolmentRosterEntry(t: SyncEnrolTranscript, addedAt: number): Promise<SyncRosterEntry> {
  return guard('bad_input', async () => {
    if (!(await verifyEnrolTranscript(t))) throw new SyncError('bad_code', 'The transcript does not carry a confirmed code.');
    const n = t.newcomer;
    const entry: SyncRosterEntry = {
      deviceId: n.deviceId, kind: n.kind, label: n.label, ecdh: n.keys.ecdh, sign: n.keys.sign,
      addedAt: requireNonNegative(addedAt, 'addedAt'), addedBy: t.approver.deviceId,
    };
    if (n.keys.pay !== undefined) entry.pay = n.keys.pay;
    return entry;
  });
}

/* ------------------------------------------------------------------ */
/* Key wraps (ECIES), always signed                                    */
/* ------------------------------------------------------------------ */

/** Who and what a wrap is for, and who made it. All of it goes into the associated data and the signature. */
export interface SyncWrapAddress {
  accountId: string;
  /** The device the wrap is sealed to, or SYNC_RECOVERY_SIGNER for a recovery wrap (to the recovery ECDH key). */
  deviceId: string;
  kind: SyncWrapKind;
  /** The epoch number (for `cloud`, the cloud key's generation). */
  epoch: number;
  /** The device that made and signs the wrap, or SYNC_RECOVERY_SIGNER (a restore). */
  by: string;
}

const WRAP_RE = /^w1\.([A-Za-z0-9_-]{87})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,})$/;
const MAX_WRAP_CHARS = 1024;

function checkWrapAddress(a: SyncWrapAddress): SyncWrapAddress {
  if (!a || typeof a !== 'object') throw new SyncError('bad_input', 'A wrap address is {accountId, deviceId, kind, epoch, by}.');
  return {
    accountId: requireId(a.accountId, 'accountId'),
    deviceId: requireId(a.deviceId, 'deviceId'),
    kind: requireOneOf(a.kind, SYNC_WRAP_KINDS, 'kind'),
    epoch: requirePositive(a.epoch, 'epoch'),
    by: requireId(a.by, 'by'),
  };
}

function checkWrapString(wrap: unknown): RegExpExecArray {
  const m = typeof wrap === 'string' && wrap.length <= MAX_WRAP_CHARS ? WRAP_RE.exec(wrap) : null;
  if (!m) throw new SyncError('open_failed', 'Not a w1 wrap.');
  return m;
}

/** Associated data for a wrap: `wrap|<accountId>|<deviceId>|<kind>|<e>|<by>`. */
export function wrapAad(address: SyncWrapAddress): string {
  return guardSync('bad_input', () => {
    const a = checkWrapAddress(address);
    return `wrap|${a.accountId}|${a.deviceId}|${a.kind}|${a.epoch}|${a.by}`;
  });
}

/** HKDF info for a wrap key: `lobstack-sync-v1/wrap|<ephemeral public>|<recipient public>`, binding both public keys. */
export function wrapKeyInfo(ephemeralPublic: string, recipientPublic: string): string {
  if (!RAW_POINT_RE.test(ephemeralPublic) || !RAW_POINT_RE.test(recipientPublic)) throw new SyncError('bad_key', 'Public keys are 87 base64url characters.');
  return `${SYNC_INFO_WRAP}|${ephemeralPublic}|${recipientPublic}`;
}

async function wrapChannelKey(myEcdhPrivate: SyncCryptoKey, peerPublic: string, ephemeralPublic: string, recipientPublic: string): Promise<RelayCryptoKey> {
  const pub = await importEcdhPublic(peerPublic);
  const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: pub }, myEcdhPrivate, 256));
  return hkdfAesKey(shared, wrapKeyInfo(ephemeralPublic, recipientPublic));
}

/** What the wrapping signer signs: canonical {accountId, by, deviceId, e, kind, v: "lobstack-sync-v1/wrap-sig", wrap}. */
export function wrapStatement(wrap: string, address: SyncWrapAddress): Record<string, unknown> {
  return guardSync('bad_input', () => {
    checkWrapString(wrap);
    const a = checkWrapAddress(address);
    return { v: SYNC_WRAP_SIG_TAG, accountId: a.accountId, wrap, deviceId: a.deviceId, e: a.epoch, kind: a.kind, by: a.by };
  });
}

async function createSignedWrapWith(
  signKey: SyncCryptoKey,
  key: string,
  recipientEcdh: string,
  address: SyncWrapAddress,
  ephemeralJwk?: RelayPrivateJwk,
  nonce?: Uint8Array,
): Promise<{ wrap: string; wrapSig: string }> {
  return guard('bad_input', async () => {
    secretBytes(key, 'The wrapped key');
    const a = checkWrapAddress(address);
    await importEcdhPublic(recipientEcdh);
    const eph = ephemeralJwk ? await importComputerKeys(ephemeralJwk) : await generateComputerKeys();
    const channel = await wrapChannelKey(eph.ecdh, recipientEcdh, eph.publicKey, recipientEcdh);
    const iv = nonceOf(nonce);
    const ct = await gcmEncrypt(channel, iv, utf8(wrapAad(a)), canonicalBytes({ e: a.epoch, k: key, kind: a.kind }));
    const wrap = `w1.${eph.publicKey}.${base64urlEncode(iv)}.${base64urlEncode(ct)}`;
    return { wrap, wrapSig: await signCanonical(signKey, wrapStatement(wrap, a)) };
  });
}

/**
 * Seal a 32-byte key to one device and sign it:
 * `w1.<ephemeral public>.<nonce>.<AES-GCM(HKDF(ECDH(eph, recipient)), canonical {e, k, kind})>`,
 * with associated data wrapAad(address), plus `wrapSig` over wrapStatement.
 * A fresh ephemeral key and nonce every call.
 */
export async function createSignedWrap(
  signKey: SyncCryptoKey,
  key: string,
  recipientEcdh: string,
  address: SyncWrapAddress,
): Promise<{ wrap: string; wrapSig: string }> {
  return createSignedWrapWith(signKey, key, recipientEcdh, address);
}

/** True only when `wrapSig` verifies against this raw ECDSA public key for this wrap and address. False for anything malformed. */
export async function verifyWrap(signPublicKey: string, wrap: string, address: SyncWrapAddress, wrapSig: string): Promise<boolean> {
  let statement: Record<string, unknown>;
  try {
    statement = wrapStatement(wrap, address);
  } catch {
    return false;
  }
  return verifyCanonical(signPublicKey, wrapSig, statement);
}

/** This device: its ECDH private key and its own public keys (the wrap key binds the recipient's public key). */
export interface SyncWrapRecipient {
  ecdh: SyncCryptoKey;
  publicKeys: Pick<SyncDevicePublicKeys, 'ecdh' | 'sign'>;
}

/** Decrypt a wrap. Not exported: every caller checks wrapSig first. */
async function unwrapVerified(me: SyncWrapRecipient, wrap: string, a: SyncWrapAddress): Promise<string> {
  const m = checkWrapString(wrap);
  if (!me || typeof me !== 'object' || !me.publicKeys) throw new SyncError('bad_key', 'Pass this device keys.');
  let channel: RelayCryptoKey;
  try {
    channel = await wrapChannelKey(me.ecdh, m[1] as string, m[1] as string, me.publicKeys.ecdh);
  } catch {
    throw new SyncError('open_failed', 'The wrap has no usable ephemeral key, or this is not the recipient.');
  }
  let iv: Bytes;
  let ct: Bytes;
  try {
    iv = base64urlDecode(m[2] as string);
    ct = base64urlDecode(m[3] as string);
  } catch {
    throw new SyncError('open_failed', 'Not a w1 wrap.');
  }
  const body = parseCanonical(await gcmDecrypt(channel, iv, utf8(wrapAad(a)), ct, 'wrap'), 'wrap');
  if (!plainObject(body) || Object.keys(body).sort().join(',') !== 'e,k,kind' || body.e !== a.epoch || body.kind !== a.kind || !isSyncSecret(body.k)) {
    throw new SyncError('bad_body', 'The wrap opened but does not carry the key it is addressed as.');
  }
  return body.k;
}

/** The sign key `by` speaks with in a keyring: an active roster device, or the account's recovery signer. Null if neither. */
function trustedSigner(trusted: SyncKeyring, by: string): string | null {
  if (by === SYNC_RECOVERY_SIGNER) return trusted.recovery;
  return activeRosterDevice(trusted.roster, by)?.sign ?? null;
}

/**
 * Open a wrap from a device this device already trusts: a rotation or a cloud
 * key. In order:
 *   1. the epoch is at least `minEpoch` (the highest this device has trusted,
 *      from minAcceptableEpoch), or `stale_epoch`;
 *   2. `address.by` is a device active in `trusted` (the keyring this device
 *      last accepted). A wrap signed by SYNC_RECOVERY_SIGNER is refused here:
 *      it opens only with the restore keyring it belongs to, through
 *      acceptRestore;
 *   3. `wrapSig` verifies with that device's key, or `bad_signature`;
 * and only then is anything decrypted. Returns the key.
 */
export async function openSignedWrap(
  me: SyncWrapRecipient,
  wrap: string,
  wrapSig: string,
  address: SyncWrapAddress,
  trusted: SyncKeyring,
  minEpoch: number,
): Promise<string> {
  return guard('open_failed', async () => {
    const a = checkWrapAddress(address);
    checkFloor(a.epoch, minEpoch);
    if (a.by === SYNC_RECOVERY_SIGNER) throw new SyncError('bad_signature', 'A recovery-signed wrap opens only with its restore keyring (acceptRestore).');
    const k = parseSyncKeyring(trusted);
    const signer = activeRosterDevice(k.roster, a.by)?.sign;
    if (!signer) throw new SyncError('bad_signature', 'The wrap was made by a device that is not active in the trusted keyring.');
    if (!(await verifyWrap(signer, wrap, a, wrapSig))) throw new SyncError('bad_signature', 'The wrap signature does not verify.');
    return unwrapVerified(me, wrap, a);
  });
}

function checkFloor(epoch: number, minEpoch: unknown): void {
  const floor = requireNonNegative(minEpoch, 'minEpoch');
  if (epoch < floor) throw new SyncError('stale_epoch', `The wrap is for epoch ${epoch}, older than ${floor}.`);
}

/**
 * Open a wrap this device made for itself (the first device's own wrap, read
 * back). It must be signed with this device's key and be at least `minEpoch`.
 */
export async function openOwnWrap(me: SyncWrapRecipient, wrap: string, wrapSig: string, address: SyncWrapAddress, minEpoch: number): Promise<string> {
  return guard('open_failed', async () => {
    const a = checkWrapAddress(address);
    checkFloor(a.epoch, minEpoch);
    if (a.by !== a.deviceId) throw new SyncError('bad_signature', 'Not a wrap this device made for itself.');
    if (!(await verifyWrap(me.publicKeys.sign, wrap, a, wrapSig))) throw new SyncError('bad_signature', 'The wrap signature does not verify.');
    return unwrapVerified(me, wrap, a);
  });
}

/**
 * Open the wrap a newcomer receives when it is enrolled. Takes the confirmed
 * transcript, not a key: the code is recomputed and must equal the code the
 * person confirmed, the wrap must be addressed from the approver to this
 * newcomer in this account, this device must be the newcomer, and `wrapSig`
 * must verify with the approver's sign key from the transcript.
 */
export async function openEnrolmentWrap(
  me: SyncWrapRecipient,
  wrap: string,
  wrapSig: string,
  key: { kind: SyncWrapKind; epoch: number },
  transcript: SyncEnrolTranscript,
): Promise<string> {
  return guard('open_failed', async () => {
    if (!(await verifyEnrolTranscript(transcript))) throw new SyncError('bad_code', 'The transcript does not carry the code its parties give.');
    if (!me || !me.publicKeys || me.publicKeys.ecdh !== transcript.newcomer.keys.ecdh || me.publicKeys.sign !== transcript.newcomer.keys.sign) {
      throw new SyncError('bad_key', 'This device is not the newcomer of the transcript.');
    }
    const a = checkWrapAddress({ accountId: transcript.accountId, deviceId: transcript.newcomer.deviceId, kind: key?.kind, epoch: key?.epoch, by: transcript.approver.deviceId });
    if (!(await verifyWrap(transcript.approver.keys.sign, wrap, a, wrapSig))) throw new SyncError('bad_signature', 'The wrap signature does not verify against the approver.');
    return unwrapVerified(me, wrap, a);
  });
}

/* ------------------------------------------------------------------ */
/* Padding                                                             */
/* ------------------------------------------------------------------ */

function bucketFor(needed: number): number {
  for (const b of SYNC_PAD_BUCKETS) if (needed <= b) return b;
  const top = SYNC_PAD_BUCKETS[SYNC_PAD_BUCKETS.length - 1] as number;
  return Math.ceil(needed / top) * top;
}

/** The padded size of `contentBytes` of plaintext: the content, the 0x80 marker, then zeros up to the bucket. */
export function syncPaddedSize(contentBytes: number): number {
  if (!Number.isSafeInteger(contentBytes) || contentBytes < 0) throw new SyncError('bad_input', 'A length is a non-negative integer.');
  return bucketFor(contentBytes + 1);
}

function padTo(content: Uint8Array, size: number): Bytes {
  const out = new Uint8Array(size);
  out.set(content, 0);
  out[content.length] = 0x80;
  return out;
}

/** Content, then 0x80, then zeros, to the bucket size. */
export function padPlaintext(content: Uint8Array): Bytes {
  if (!(content instanceof Uint8Array)) throw new SyncError('bad_input', 'Pad bytes.');
  return padTo(content, syncPaddedSize(content.length));
}

/** Strip the marker and zeros. Refuses a missing marker or a length that is not exactly `expectedSize(content)`. */
function unpad(padded: Uint8Array, expectedSize: (contentBytes: number) => number): Bytes {
  if (!(padded instanceof Uint8Array)) throw new SyncError('bad_padding', 'Unpad bytes.');
  let i = padded.length - 1;
  while (i >= 0 && padded[i] === 0) i -= 1;
  if (i < 0 || padded[i] !== 0x80) throw new SyncError('bad_padding', 'The padding has no 0x80 marker.');
  if (expectedSize(i) !== padded.length) throw new SyncError('bad_padding', 'The padding is not the size its content calls for.');
  return copyBytes(padded.subarray(0, i));
}

/** The inverse of padPlaintext. Throws `bad_padding` for anything padPlaintext could not have made. */
export function unpadPlaintext(padded: Uint8Array): Bytes {
  return unpad(padded, syncPaddedSize);
}

/* ------------------------------------------------------------------ */
/* Items                                                               */
/* ------------------------------------------------------------------ */

/** Where an item lives. All of it goes into the associated data, so a ciphertext moved anywhere else does not open. */
export interface SyncItemAddress {
  accountId: string;
  keyClass: SyncKeyClass;
  kind: SyncItemKind;
  /** The blinded id (blindId), or SYNC_KEYRING_SID. */
  sid: string;
  /** baseVersion + 1: the version this write will have. */
  version: number;
  epoch: number;
}

function checkItemAddress(a: SyncItemAddress): SyncItemAddress {
  if (!a || typeof a !== 'object') throw new SyncError('bad_input', 'An item address is {accountId, keyClass, kind, sid, version, epoch}.');
  return {
    accountId: requireId(a.accountId, 'accountId'),
    keyClass: requireOneOf(a.keyClass, SYNC_KEY_CLASSES, 'keyClass'),
    kind: requireOneOf(a.kind, SYNC_ITEM_KINDS, 'kind'),
    sid: requireId(a.sid, 'sid'),
    version: requirePositive(a.version, 'version'),
    epoch: requirePositive(a.epoch, 'epoch'),
  };
}

/** Associated data for an item: `item|<accountId>|<keyClass>|<kind>|<sid>|<version>|<epoch>`. */
export function itemAad(address: SyncItemAddress): string {
  return guardSync('bad_input', () => {
    const a = checkItemAddress(address);
    return `item|${a.accountId}|${a.keyClass}|${a.kind}|${a.sid}|${a.version}|${a.epoch}`;
  });
}

/** HKDF info for an item key: `lobstack-sync-v1/item|<kind>|<sid>`. */
export function itemKeyInfo(kind: SyncItemKind, sid: string): string {
  return guardSync('bad_input', () => `${SYNC_INFO_ITEM}|${requireOneOf(kind, SYNC_ITEM_KINDS, 'kind')}|${requireId(sid, 'sid')}`);
}

/**
 * The AES-256-GCM key for one item: HKDF(EK_e or CK, salt "lobstack-sync-v1",
 * info "lobstack-sync-v1/item|<kind>|<sid>"). Derived, never stored, and
 * different for every item, so random nonces never come near GCM's limit.
 */
export async function deriveItemKey(key: string, kind: SyncItemKind, sid: string): Promise<SyncCryptoKey> {
  return guard('bad_key', async () => hkdfAesKey(secretBytes(key, 'The epoch key'), itemKeyInfo(kind, sid)));
}

/** Sealed length of a padded plaintext of `size` bytes. */
function sealedChars(size: number): number {
  return 'v1.'.length + 16 + 1 + b64Length(size + 16);
}

async function sealItemWith(key: string, address: SyncItemAddress, body: unknown, nonce?: Uint8Array): Promise<{ ct: string; size: number }> {
  return guard('bad_input', async () => {
    const a = checkItemAddress(address);
    if (a.kind === 'keyring') throw new SyncError('bad_input', 'Write the keyring with sealKeyring.');
    return sealItemUnchecked(key, a, body, nonce);
  });
}

async function sealItemUnchecked(key: string, a: SyncItemAddress, body: unknown, nonce?: Uint8Array): Promise<{ ct: string; size: number }> {
  if (a.keyClass === 'cloud') throw new SyncError('bad_input', "keyClass 'cloud' is reserved until Phase 3.");
  const content = canonicalBytes(body);
  const size = syncPaddedSize(content.length);
  if (sealedChars(size) > SYNC_MAX_SEALED_CHARS) throw new SyncError('too_large', 'The item is too large to seal; store it as a blob.');
  const itemKey = await deriveItemKey(key, a.kind, a.sid);
  return { ct: await sealV1(itemKey, padTo(content, size), itemAad(a), nonce), size };
}

/**
 * Seal an item body under the epoch key (`keyClass: 'e2e'`). The plaintext is
 * canonicalJson(body), padded to its bucket. Returns the envelope's `ct` and
 * `size` (the padded length). Throws `too_large` when the sealed string would
 * pass SYNC_MAX_SEALED_CHARS: make it a blob instead.
 *
 * Phase 1 refuses to write `keyClass: 'cloud'` (it is reserved for Phase 3).
 * The keyring is written with sealKeyring, which signs it.
 */
export async function sealItem(key: string, address: SyncItemAddress, body: unknown): Promise<{ ct: string; size: number }> {
  return sealItemWith(key, address, body);
}

/**
 * Open an item. The address comes from the envelope, and the associated data
 * binds the ciphertext to all of it. Returns the body and its padded size
 * (compare it with the envelope's `size`). Bodies must be canonical JSON.
 * Open the keyring with openKeyring, which also checks its signature.
 */
export async function openItem(key: string, ct: string, address: SyncItemAddress): Promise<{ body: unknown; size: number }> {
  return guard('open_failed', async () => {
    const a = checkItemAddress(address);
    if (typeof ct === 'string' && ct.length > SYNC_MAX_SEALED_CHARS) throw new SyncError('too_large', 'The sealed item is longer than the limit.');
    const itemKey = await deriveItemKey(key, a.kind, a.sid);
    const padded = await openV1(itemKey, ct, itemAad(a), 'item');
    return { body: parseCanonical(unpadPlaintext(padded), 'item'), size: padded.length };
  });
}

/* ------------------------------------------------------------------ */
/* The keyring                                                         */
/* ------------------------------------------------------------------ */

/** One device in the keyring roster. The roster, not the server's devices table, is the trust list. */
export interface SyncRosterEntry {
  deviceId: string;
  kind: SyncDeviceKind;
  label: string;
  ecdh: string;
  sign: string;
  pay?: string;
  addedAt: number;
  /** The device that enrolled this one: itself for the first device, SYNC_RECOVERY_SIGNER for a restore. */
  addedBy: string;
  revokedAt?: number;
}

/** The keyring (spec §2.5). Sealed under the current epoch key at sid SYNC_KEYRING_SID, signed (sealKeyring). */
export interface SyncKeyring {
  /** Every epoch key so far, by epoch number as a decimal string. */
  epochs: Record<string, string>;
  ik: string;
  /** The account's recovery signing public key. Its private half is only in the static recovery envelope. */
  recovery: string;
  /** The account's recovery ECDH public key. Every epoch key is wrapped to it; its private half is only in the envelope. */
  recoveryEcdh: string;
  /**
   * Who last held the recovery key in memory, and so could have kept it: the
   * first device (setup) or the device that made new recovery words; it must
   * be active, and revoking it requires new recovery words in the same
   * successor. After a restore it is SYNC_RECOVERY_SIGNER ("recovery"): the
   * words were typed on a device the restore cannot vouch for, so the very
   * next keyring must replace them.
   */
  recoveryBy: string;
  roster: SyncRosterEntry[];
}

/** Where a keyring is written: its item version and epoch. The epoch is the keyring's newest. */
export interface SyncKeyringAddress {
  accountId: string;
  version: number;
  epoch: number;
}

const EPOCH_KEY_RE = /^[1-9][0-9]{0,8}$/;
const ROSTER_KEYS = ['addedAt', 'addedBy', 'deviceId', 'ecdh', 'kind', 'label', 'pay', 'revokedAt', 'sign'];

function isTime(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

function rosterProblem(x: unknown): string | null {
  if (!plainObject(x)) return 'not an object';
  const keys = definedKeys(x);
  if (!keys.every((k) => ROSTER_KEYS.includes(k))) return 'an unknown field';
  if (!isRelayId(x.deviceId) || x.deviceId === SYNC_RECOVERY_SIGNER) return 'deviceId';
  if (typeof x.kind !== 'string' || !(SYNC_DEVICE_KINDS as readonly string[]).includes(x.kind)) return 'kind';
  if (typeof x.label !== 'string' || x.label.length > SYNC_MAX_LABEL_CHARS) return 'label';
  if (typeof x.ecdh !== 'string' || !RAW_POINT_RE.test(x.ecdh)) return 'ecdh';
  if (typeof x.sign !== 'string' || !RAW_POINT_RE.test(x.sign)) return 'sign';
  if (x.pay !== undefined && (typeof x.pay !== 'string' || !RAW_POINT_RE.test(x.pay))) return 'pay';
  if (!isTime(x.addedAt)) return 'addedAt';
  if (!isRelayId(x.addedBy)) return 'addedBy';
  if (x.revokedAt !== undefined && !isTime(x.revokedAt)) return 'revokedAt';
  return null;
}

function keyringProblem(x: unknown): string | null {
  if (!plainObject(x)) return 'The keyring is not an object.';
  if (Object.keys(x).sort().join(',') !== 'epochs,ik,recovery,recoveryBy,recoveryEcdh,roster') return 'The keyring must have exactly epochs, ik, recovery, recoveryBy, recoveryEcdh and roster.';
  if (!plainObject(x.epochs)) return 'epochs must be an object.';
  const epochKeys = Object.keys(x.epochs);
  if (epochKeys.length < 1) return 'epochs must hold at least one key.';
  for (const k of epochKeys) {
    if (!EPOCH_KEY_RE.test(k) || !isSyncSecret(x.epochs[k])) return `epochs["${k.slice(0, 16)}"] is not an epoch number and a 32-byte key.`;
  }
  const nums = epochKeys.map(Number).sort((a, b) => a - b);
  if (nums.some((n, i) => n !== i + 1)) return 'epochs must run 1, 2, 3, ... with none missing.';
  if (!isSyncSecret(x.ik)) return 'ik must be a 32-byte key.';
  if (typeof x.recovery !== 'string' || !RAW_POINT_RE.test(x.recovery)) return 'recovery must be a public key.';
  if (typeof x.recoveryEcdh !== 'string' || !RAW_POINT_RE.test(x.recoveryEcdh)) return 'recoveryEcdh must be a public key.';
  if (!Array.isArray(x.roster) || x.roster.length < 1 || x.roster.length > SYNC_MAX_ROSTER) return `roster must list 1-${SYNC_MAX_ROSTER} devices.`;
  const seen = new Set<string>();
  for (let i = 0; i < x.roster.length; i += 1) {
    const p = rosterProblem(x.roster[i]);
    if (p) return `roster[${i}]: ${p}.`;
    const id = (x.roster[i] as SyncRosterEntry).deviceId;
    if (seen.has(id)) return `roster[${i}]: deviceId listed twice.`;
    seen.add(id);
  }
  if (x.recoveryBy !== SYNC_RECOVERY_SIGNER) {
    const holder = (x.roster as SyncRosterEntry[]).find((r) => r.deviceId === x.recoveryBy);
    if (!holder || holder.revokedAt !== undefined) return 'recoveryBy must name an active device in the roster, or be "recovery".';
  }
  return null;
}

/** Exactly a v1 keyring body (shape only): right fields, types and sizes, unique device ids, nothing extra. */
export function isSyncKeyring(x: unknown): x is SyncKeyring {
  try {
    return keyringProblem(x) === null;
  } catch {
    return false;
  }
}

/**
 * isSyncKeyring that says why: throws `bad_body` with the first problem. Shape
 * only; a keyring that came over the wire is trusted only through openKeyring
 * (against the previous keyring), acceptEnrolment or acceptRecovery.
 */
export function parseSyncKeyring(x: unknown): SyncKeyring {
  let problem: string | null;
  try {
    problem = keyringProblem(x);
  } catch {
    problem = 'The keyring could not be read.';
  }
  if (problem) throw new SyncError('bad_body', problem);
  return x as SyncKeyring;
}

/** The roster entry for `deviceId` when it is listed and not revoked; null otherwise. */
export function activeRosterDevice(roster: readonly SyncRosterEntry[], deviceId: string): SyncRosterEntry | null {
  if (!Array.isArray(roster)) return null;
  const hit = roster.find((r) => r && r.deviceId === deviceId);
  return hit && hit.revokedAt === undefined ? hit : null;
}

/** The keyring's newest epoch number. */
export function keyringEpoch(keyring: SyncKeyring): number {
  return Math.max(...Object.keys(parseSyncKeyring(keyring).epochs).map(Number));
}

/**
 * The lowest epoch this device may accept for a keyring, a wrap, a recovery
 * wrap or a new write: the newest it has trusted. The engine keeps
 * `highestSeen` and passes this to openSignedWrap.
 */
export function minAcceptableEpoch(keyring: SyncKeyring | null, highestSeen = 0): number {
  return Math.max(keyring ? keyringEpoch(keyring) : 0, Number.isSafeInteger(highestSeen) ? highestSeen : 0);
}

function sameEntry(a: SyncRosterEntry, b: SyncRosterEntry): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function withoutRevocation(e: SyncRosterEntry): SyncRosterEntry {
  const { revokedAt: _revoked, ...rest } = e;
  return rest as SyncRosterEntry;
}

/**
 * Whether `next`, signed by `by`, may follow `prev`. Throws `bad_keyring` with
 * the reason. For every signer:
 *   - every earlier epoch key and `ik` are unchanged;
 *   - `recovery` and `recoveryEcdh` are replaced together or not at all, and
 *     replacing them (new recovery words) rotates the epoch;
 *   - `recoveryBy` names who last held the recovery key. It changes only
 *     with the keys (to the device that replaced them) or in a restore (to
 *     "recovery"). Revoking the `recoveryBy` device without replacing the
 *     keys in the same successor is refused: it could have kept the words,
 *     and every later epoch is wrapped to them. After a restore
 *     (`recoveryBy: "recovery"`) the next successor must replace the keys;
 *   - the newest epoch is the same (a roster-only update) or exactly one more,
 *     and that is the only epoch added;
 *   - every earlier roster entry is still there, unchanged, except that an
 *     active device may gain `revokedAt`; a revoked device stays revoked;
 *   - a new revocation comes with a new epoch.
 * Signed by a device: that device is active in both; every new entry has it
 * as `addedBy`; if it replaced the recovery keys, `recoveryBy` is itself.
 * Signed by SYNC_RECOVERY_SIGNER (a restore): the epoch goes up by one,
 * exactly one device is added, with `addedBy: "recovery"`, the recovery keys
 * stay (existing devices check the restore against them), and `recoveryBy`
 * becomes "recovery", so the restoring device's next keyring makes new words.
 *
 * Why not replace the words inside the restore itself: the restore is signed
 * by the old recovery key, and a device seeing it with no earlier keyring (a
 * later restore, an enrolment) must be able to verify it from the keyring
 * alone, so the signing key in it has to be the one that signed.
 *
 * Not refused: one device revoking every other one. It is what a person does
 * after losing their other devices, and a cap would not stop a hostile signer
 * (it could revoke one device per step). Forks are caught by
 * detectKeyringFork instead, and every revocation is shown (keyringChanges).
 */
export function checkKeyringSuccessor(prev: SyncKeyring, next: SyncKeyring, by: string): void {
  guardSync('bad_keyring', () => {
    const p = parseSyncKeyring(prev);
    const n = parseSyncKeyring(next);
    const no = (why: string): never => {
      throw new SyncError('bad_keyring', `The keyring is not a valid successor: ${why}`);
    };
    if (n.ik !== p.ik) no('the index key changed.');
    const pMax = keyringEpoch(p);
    const nMax = keyringEpoch(n);
    const signChanged = n.recovery !== p.recovery;
    const ecdhChanged = n.recoveryEcdh !== p.recoveryEcdh;
    const keysReplaced = signChanged || ecdhChanged;
    if (keysReplaced) {
      if (by === SYNC_RECOVERY_SIGNER) no('a restore keeps the recovery keys; the keyring after it replaces them.');
      if (!signChanged || !ecdhChanged) no('the recovery keys are replaced together or not at all.');
      if (nMax !== pMax + 1) no('replacing the recovery keys must rotate the epoch.');
      if (n.recoveryBy !== by) no('new recovery words are held by the device that made them (recoveryBy).');
    } else {
      if (p.recoveryBy === SYNC_RECOVERY_SIGNER) no('the keyring after a restore must make new recovery words.');
      const expected = by === SYNC_RECOVERY_SIGNER ? SYNC_RECOVERY_SIGNER : p.recoveryBy;
      if (n.recoveryBy !== expected) no(`recoveryBy must be ${expected}.`);
    }
    if (nMax !== pMax && nMax !== pMax + 1) no(`epoch ${nMax} does not follow ${pMax}.`);
    for (const e of Object.keys(p.epochs)) if (n.epochs[e] !== p.epochs[e]) no(`epoch ${e} changed or went missing.`);
    for (const e of Object.keys(n.epochs)) if (p.epochs[e] === undefined && Number(e) !== pMax + 1) no(`epoch ${e} appeared out of order.`);
    let revoked = false;
    for (const old of p.roster) {
      const now = n.roster.find((r) => r.deviceId === old.deviceId);
      if (!now) no(`device ${old.deviceId} was dropped.`);
      const cur = now as SyncRosterEntry;
      if (old.revokedAt !== undefined) {
        if (!sameEntry(old, cur)) no(`revoked device ${old.deviceId} changed.`);
      } else if (cur.revokedAt !== undefined) {
        if (!sameEntry(old, withoutRevocation(cur))) no(`device ${old.deviceId} changed.`);
        revoked = true;
      } else if (!sameEntry(old, cur)) {
        no(`device ${old.deviceId} changed.`);
      }
    }
    if (revoked && nMax === pMax) no('a revocation must rotate the epoch.');
    const holderRevoked = p.roster.some((o) => o.deviceId === p.recoveryBy && o.revokedAt === undefined) &&
      n.roster.some((r) => r.deviceId === p.recoveryBy && r.revokedAt !== undefined);
    if (holderRevoked && !keysReplaced && by !== SYNC_RECOVERY_SIGNER) {
      no(`revoking ${p.recoveryBy}, which set the recovery words, needs new recovery words in the same keyring.`);
    }
    const added = n.roster.filter((r) => !p.roster.some((o) => o.deviceId === r.deviceId));
    if (by === SYNC_RECOVERY_SIGNER) {
      if (nMax !== pMax + 1) no('a restore must rotate the epoch.');
      if (added.length !== 1 || (added[0] as SyncRosterEntry).addedBy !== SYNC_RECOVERY_SIGNER || (added[0] as SyncRosterEntry).revokedAt !== undefined) {
        no('a restore adds exactly one active device, added by "recovery".');
      }
    } else {
      if (!activeRosterDevice(p.roster, by) || !activeRosterDevice(n.roster, by)) no(`signer ${by} is not active before and after.`);
      for (const r of added) if (r.addedBy !== by) no(`device ${r.deviceId} says it was added by ${r.addedBy}, but ${by} signed.`);
    }
  });
}

/** What a keyring change did, for the notices the app must show ("MacBook revoked iPhone"). */
export type SyncKeyringChange =
  | { type: 'added'; deviceId: string; by: string }
  | { type: 'recovered'; deviceId: string }
  | { type: 'revoked'; deviceId: string; by: string }
  | { type: 'rotated'; epoch: number; by: string }
  | { type: 'recoveryReplaced'; by: string; recoveryBy: string };

/** The changes from `prev` to `next` (signed by `by`), in roster order. Shape-checked only; open it first. */
export function keyringChanges(prev: SyncKeyring, next: SyncKeyring, by: string): SyncKeyringChange[] {
  return guardSync('bad_keyring', () => {
    const p = parseSyncKeyring(prev);
    const n = parseSyncKeyring(next);
    const out: SyncKeyringChange[] = [];
    for (const r of n.roster) {
      const old = p.roster.find((o) => o.deviceId === r.deviceId);
      if (!old) out.push(by === SYNC_RECOVERY_SIGNER ? { type: 'recovered', deviceId: r.deviceId } : { type: 'added', deviceId: r.deviceId, by });
      else if (old.revokedAt === undefined && r.revokedAt !== undefined) out.push({ type: 'revoked', deviceId: r.deviceId, by });
    }
    if (keyringEpoch(n) > keyringEpoch(p)) out.push({ type: 'rotated', epoch: keyringEpoch(n), by });
    if (n.recovery !== p.recovery || n.recoveryEcdh !== p.recoveryEcdh) out.push({ type: 'recoveryReplaced', by, recoveryBy: n.recoveryBy });
    return out;
  });
}

/**
 * Whether `known` (the keyring this device trusts) and `seen` (any keyring it
 * is shown: from the feed, or one a restore was built on) cannot both be true.
 * They cannot when:
 *   - any epoch they share has a different key, or an epoch at or below the
 *     older one's newest is missing from either (so a recovery wrap replayed
 *     from any number of epochs back is caught);
 *   - `ik` differs;
 *   - at the same newest epoch, the recovery keys differ;
 *   - when `seen` is at the same or a newer epoch: a device in `known` is
 *     missing or changed, or a revoked device is active again. (An older
 *     `seen` is not compared roster by roster: devices were added since.)
 * The engine must stop syncing and alarm on a fork.
 */
export function detectKeyringFork(known: SyncKeyring, seen: SyncKeyring): { fork: false } | { fork: true; reason: string } {
  try {
    const k = parseSyncKeyring(known);
    const s = parseSyncKeyring(seen);
    if (s.ik !== k.ik) return { fork: true, reason: 'The index key differs.' };
    const kMax = keyringEpoch(k);
    const sMax = keyringEpoch(s);
    const shared = Math.min(kMax, sMax);
    for (let e = 1; e <= shared; e += 1) {
      const a = k.epochs[String(e)];
      const b = s.epochs[String(e)];
      if (a !== b) return { fork: true, reason: `Epoch ${e} has a different key, or is missing.` };
    }
    if (sMax === kMax && (s.recovery !== k.recovery || s.recoveryEcdh !== k.recoveryEcdh || s.recoveryBy !== k.recoveryBy)) return { fork: true, reason: 'The recovery keys differ at the same epoch.' };
    if (sMax >= kMax) {
      for (const old of k.roster) {
        const cur = s.roster.find((r) => r.deviceId === old.deviceId);
        if (!cur) return { fork: true, reason: `Device ${old.deviceId} is missing.` };
        if (old.revokedAt !== undefined && cur.revokedAt !== old.revokedAt) return { fork: true, reason: `Revoked device ${old.deviceId} is active again or changed.` };
        if (!sameEntry(withoutRevocation(old), withoutRevocation(cur))) return { fork: true, reason: `Device ${old.deviceId} changed.` };
      }
    }
    return { fork: false };
  } catch {
    return { fork: true, reason: 'A keyring could not be read.' };
  }
}

/** What the writing signer signs: canonical {accountId, bodyDigest, by, epoch, kind: "keyring", v: "lobstack-sync-v1/keyring-sig", version}. */
export async function keyringStatement(keyring: SyncKeyring, address: SyncKeyringAddress, by: string): Promise<Record<string, unknown>> {
  return guard('bad_input', async () => ({
    v: SYNC_KEYRING_SIG_TAG,
    kind: 'keyring',
    accountId: requireId(address.accountId, 'accountId'),
    version: requirePositive(address.version, 'version'),
    epoch: requirePositive(address.epoch, 'epoch'),
    bodyDigest: base64urlEncode(await sha256(canonicalBytes(parseSyncKeyring(keyring)))),
    by: requireId(by, 'by'),
  }));
}

function keyringItemAddress(a: SyncKeyringAddress): SyncItemAddress {
  return { accountId: a.accountId, keyClass: 'e2e', kind: 'keyring', sid: SYNC_KEYRING_SID, version: a.version, epoch: a.epoch };
}

async function sealKeyringWith(
  keyring: SyncKeyring,
  address: SyncKeyringAddress,
  signer: { deviceId: string; sign: SyncCryptoKey },
  nonce?: Uint8Array,
  givenSig?: string,
): Promise<{ ct: string; size: number }> {
  return guard('bad_input', async () => {
    const k = parseSyncKeyring(keyring);
    if (address.epoch !== keyringEpoch(k)) throw new SyncError('bad_keyring', 'A keyring is written under its newest epoch.');
    const signerSign = trustedSigner(k, signer.deviceId);
    if (!signerSign) throw new SyncError('bad_keyring', 'The signer must be active in the roster, or be the recovery signer.');
    const statement = await keyringStatement(k, address, signer.deviceId);
    if (givenSig !== undefined && !(await verifyCanonical(signerSign, givenSig, statement))) throw new SyncError('bad_signature', 'The given keyringSig does not verify.');
    const keyringSig = givenSig ?? (await signCanonical(signer.sign, statement));
    return sealItemUnchecked(k.epochs[String(address.epoch)] as string, checkItemAddress(keyringItemAddress(address)), { by: signer.deviceId, keyring: k, keyringSig }, nonce);
  });
}

/**
 * Sign and seal the keyring. The sealed body is canonical
 * {by, keyring, keyringSig}. The epoch must be the keyring's newest, the key
 * is that epoch's key from the keyring itself, and the signer must be active
 * in the keyring's roster, or be SYNC_RECOVERY_SIGNER with the recovery
 * signing key.
 */
export async function sealKeyring(
  keyring: SyncKeyring,
  address: SyncKeyringAddress,
  signer: { deviceId: string; sign: SyncCryptoKey },
): Promise<{ ct: string; size: number }> {
  return sealKeyringWith(keyring, address, signer);
}

/** An opened keyring: who signed it, with which key, and whether it was a restore. */
export interface SyncOpenedKeyring {
  keyring: SyncKeyring;
  by: string;
  signerSign: string;
  recovered: boolean;
}

/**
 * Open and check a keyring. `prev` is required: the last keyring this device
 * trusted, or an explicit `null` the first time it sees one. In order:
 *   1. it opens under `ek` at this address, and has the signed shape;
 *   2. the address epoch is the keyring's newest and `ek` is that epoch's key
 *      in it (a key the server made cannot produce this);
 *   3. the signer is active in it (or is its recovery signer) and the
 *      signature verifies;
 *   4. with `prev`: the signer was trusted in `prev` with the same key (a
 *      device active there, or `prev.recovery`), and
 *      checkKeyringSuccessor(prev, next, by) holds.
 * With `prev === null` nothing anchors it: it is only as good as the key that
 * opened it. A newcomer uses acceptEnrolment and a restoring device uses
 * acceptRecovery, which pin the signer; never trust a `null` open otherwise.
 */
export async function openKeyring(ek: string, ct: string, address: SyncKeyringAddress, prev: SyncKeyring | null): Promise<SyncOpenedKeyring> {
  return guard('open_failed', async () => {
    if (prev === undefined) throw new SyncError('bad_input', 'Pass the previous keyring, or null the first time.');
    const { body } = await openItem(ek, ct, keyringItemAddress(address));
    if (!plainObject(body) || Object.keys(body).sort().join(',') !== 'by,keyring,keyringSig' || !isRelayId(body.by)) {
      throw new SyncError('bad_body', 'The keyring item is not {by, keyring, keyringSig}.');
    }
    const keyring = parseSyncKeyring(body.keyring);
    const by = body.by;
    if (address.epoch !== keyringEpoch(keyring) || keyring.epochs[String(address.epoch)] !== ek) {
      throw new SyncError('bad_keyring', 'The keyring does not list the key that opened it as its newest epoch.');
    }
    const signerSign = trustedSigner(keyring, by);
    if (!signerSign) throw new SyncError('bad_signature', 'The keyring was signed by a signer that is not active in it.');
    if (!(await verifyCanonical(signerSign, body.keyringSig, await keyringStatement(keyring, address, by)))) {
      throw new SyncError('bad_signature', 'The keyring signature does not verify.');
    }
    if (prev !== null) {
      const before = trustedSigner(parseSyncKeyring(prev), by);
      if (!before || before !== signerSign) throw new SyncError('bad_signature', 'The keyring was signed by a signer the previous keyring does not trust.');
      checkKeyringSuccessor(prev, keyring, by);
    }
    return { keyring, by, signerSign, recovered: by === SYNC_RECOVERY_SIGNER };
  });
}

/**
 * The newcomer's whole acceptance, after its person confirmed the code: open
 * the epoch-key wrap with the transcript (openEnrolmentWrap), open the keyring
 * with that key, and check that it was signed by the approver's sign key from
 * the transcript (not only its deviceId), that the approver is active, and
 * that this device is listed, active, with exactly its own keys, kind and
 * label. Returns the epoch key and the keyring to trust from now on.
 */
export async function acceptEnrolment(
  me: SyncWrapRecipient,
  transcript: SyncEnrolTranscript,
  received: { wrap: string; wrapSig: string; keyringCt: string; keyringAddress: SyncKeyringAddress },
): Promise<{ ek: string; keyring: SyncKeyring }> {
  return guard('open_failed', async () => {
    if (!received || typeof received !== 'object') throw new SyncError('bad_input', 'Pass the wrap and keyring the approver posted.');
    const addr = received.keyringAddress;
    if (!addr || addr.accountId !== transcript?.accountId) throw new SyncError('bad_input', 'The keyring is for another account.');
    const ek = await openEnrolmentWrap(me, received.wrap, received.wrapSig, { kind: 'epoch', epoch: addr.epoch }, transcript);
    const opened = await openKeyring(ek, received.keyringCt, addr, null);
    const a = transcript.approver;
    const n = transcript.newcomer;
    if (opened.by !== a.deviceId || opened.signerSign !== a.keys.sign) throw new SyncError('bad_signature', 'The keyring was not signed by the approver whose code was confirmed.');
    const approver = activeRosterDevice(opened.keyring.roster, a.deviceId);
    if (!approver || approver.ecdh !== a.keys.ecdh) throw new SyncError('bad_keyring', 'The approver is not listed with its keys.');
    const mine = activeRosterDevice(opened.keyring.roster, n.deviceId);
    if (!mine || mine.ecdh !== n.keys.ecdh || mine.sign !== n.keys.sign || mine.pay !== n.keys.pay || mine.kind !== n.kind || mine.label !== n.label) {
      throw new SyncError('bad_keyring', 'This device is not listed, active, with its own keys, kind and label.');
    }
    return { ek, keyring: opened.keyring };
  });
}

/* ------------------------------------------------------------------ */
/* Blinded ids                                                         */
/* ------------------------------------------------------------------ */

const MAX_LOCAL_ID_CHARS = 1024;

async function blind(ik: string, input: string): Promise<string> {
  const key = await subtle().importKey('raw', secretBytes(ik, 'The index key'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64urlEncode(new Uint8Array(await subtle().sign('HMAC', key, utf8(input)))).slice(0, 22);
}

function requireLocal(v: unknown, what: string): string {
  if (typeof v !== 'string' || v.length < 1 || v.length > MAX_LOCAL_ID_CHARS) throw new SyncError('bad_input', `${what} must be 1-${MAX_LOCAL_ID_CHARS} characters.`);
  return v;
}

/**
 * The server-visible id of an item: base64url(HMAC-SHA256(IK, "id|<kind>|<localId>"))
 * cut to 22 characters (132 bits). Always passes isRelayId.
 *
 * Compound ids are joined with "|" before blinding: a decision is
 * blindId(ik, 'decision', `${approvalId}|${decisionId}`), a lease
 * blindId(ik, 'lease', threadId).
 *
 * IK never rotates (only a full re-encrypt changes it), so a revoked device
 * can still blind ids it knows and follow those items' metadata. Accepted:
 * metadata only, never content.
 */
export async function blindId(ik: string, kind: SyncItemKind, localId: string): Promise<string> {
  return guard('bad_input', async () => blind(ik, `id|${requireOneOf(kind, SYNC_ITEM_KINDS, 'kind')}|${requireLocal(localId, 'localId')}`));
}

/** The server-visible group: the same HMAC over "grp|<threadId>" (or the agent id, for definitions). 22 characters. */
export async function blindGroup(ik: string, groupId: string): Promise<string> {
  return guard('bad_input', async () => blind(ik, `grp|${requireLocal(groupId, 'groupId')}`));
}

/* ------------------------------------------------------------------ */
/* Blobs                                                               */
/* ------------------------------------------------------------------ */

/**
 * What the referencing item carries (sealed) about a blob. `key` is made by
 * sealBlob and used for exactly one blob; `salt` is 16 random bytes that go
 * into both the chunk key and every chunk's associated data.
 */
export interface SyncBlobRef {
  id: string;
  key: string;
  salt: string;
  n: number;
  bytes: number;
  sha256Plain: string;
  mediaType?: string;
}

const BLOB_REF_KEYS = ['bytes', 'id', 'key', 'mediaType', 'n', 'salt', 'sha256Plain'];

/** Exactly a v1 blobRef. */
export function isSyncBlobRef(x: unknown): x is SyncBlobRef {
  if (!plainObject(x)) return false;
  if (!definedKeys(x).every((k) => BLOB_REF_KEYS.includes(k))) return false;
  return typeof x.id === 'string' && DIGEST_RE.test(x.id) && isSyncSecret(x.key) && isSalt(x.salt) &&
    typeof x.n === 'number' && Number.isSafeInteger(x.n) && x.n >= 1 && x.n <= SYNC_MAX_BLOB_CHUNKS &&
    isTime(x.bytes) && x.n === blobChunkCount(x.bytes) &&
    typeof x.sha256Plain === 'string' && DIGEST_RE.test(x.sha256Plain) &&
    (x.mediaType === undefined || (typeof x.mediaType === 'string' && x.mediaType.length <= 255));
}

/** Associated data for a blob chunk: `blob|<accountId>|<salt>|<i>|<n>`. */
export function chunkAad(accountId: string, salt: string, i: number, n: number): string {
  return guardSync('bad_input', () => {
    requireId(accountId, 'accountId');
    if (!isSalt(salt)) throw new SyncError('bad_input', 'salt is 16 bytes of base64url.');
    requirePositive(n, 'n');
    if (n > SYNC_MAX_BLOB_CHUNKS) throw new SyncError('too_large', `A blob has at most ${SYNC_MAX_BLOB_CHUNKS} chunks.`);
    if (typeof i !== 'number' || !Number.isSafeInteger(i) || i < 0 || i >= n) throw new SyncError('bad_input', 'i must be an integer in [0, n).');
    return `blob|${accountId}|${salt}|${i}|${n}`;
  });
}

/** HKDF info for a blob's chunk key: `lobstack-sync-v1/blob|<salt>`. */
export function blobKeyInfo(salt: string): string {
  if (!isSalt(salt)) throw new SyncError('bad_input', 'salt is 16 bytes of base64url.');
  return `${SYNC_INFO_BLOB}|${salt}`;
}

/** Chunk `i`'s nonce: `i` as 12 bytes, big-endian. Safe because every blob has its own key and salt. */
export function chunkNonce(i: number): Bytes {
  if (!Number.isSafeInteger(i) || i < 0) throw new SyncError('bad_input', 'i must be a non-negative integer.');
  const out = new Uint8Array(12);
  let x = i;
  for (let j = 11; j >= 0 && x > 0; j -= 1) {
    out[j] = x % 256;
    x = Math.floor(x / 256);
  }
  return out;
}

/** How many chunks a blob of `bytes` plaintext bytes has (at least one). */
export function blobChunkCount(bytes: number): number {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new SyncError('bad_input', 'A length is a non-negative integer.');
  return Math.max(1, Math.ceil(bytes / SYNC_BLOB_CHUNK_BYTES));
}

function tailSize(contentBytes: number): number {
  return Math.ceil((contentBytes + 1) / SYNC_BLOB_TAIL_BYTES) * SYNC_BLOB_TAIL_BYTES;
}

async function chunkKey(blobKey: string, salt: string): Promise<RelayCryptoKey> {
  return hkdfAesKey(secretBytes(blobKey, 'The blob key'), blobKeyInfo(salt));
}

/** A blob's id: SHA-256 of its chunk ciphertexts, concatenated in order, base64url (43 characters). */
export async function blobId(chunks: readonly Uint8Array[]): Promise<string> {
  return guard('bad_input', async () => {
    if (!Array.isArray(chunks) || chunks.length < 1 || !chunks.every((c) => c instanceof Uint8Array)) throw new SyncError('bad_input', 'A blob is one or more chunks of bytes.');
    return base64urlEncode(await sha256(concat(chunks)));
  });
}

/**
 * Seal a whole blob. Makes a fresh blob key and salt itself (there is no way
 * to pass one in, so a key can never seal two blobs and repeat a nonce),
 * derives the chunk key HKDF(blobKey, info "lobstack-sync-v1/blob|<salt>"),
 * and seals 1 MiB chunks (the last padded with 0x80 and zeros to a multiple
 * of 64 KiB) with nonce = i and associated data chunkAad. Returns the chunk
 * ciphertexts to upload and the blobRef for the referencing item.
 */
export async function sealBlob(data: Uint8Array, opts: { accountId: string; mediaType?: string }): Promise<{ chunks: Bytes[]; ref: SyncBlobRef }> {
  return guard('bad_input', async () => {
    if (!(data instanceof Uint8Array)) throw new SyncError('bad_input', 'A blob is bytes.');
    requireId(opts?.accountId, 'accountId');
    if (opts.mediaType !== undefined && (typeof opts.mediaType !== 'string' || opts.mediaType.length > 255)) throw new SyncError('bad_input', 'mediaType is a short string.');
    const n = blobChunkCount(data.length);
    if (n > SYNC_MAX_BLOB_CHUNKS) throw new SyncError('too_large', 'The blob is too large.');
    const key = newSyncSecret();
    const salt = base64urlEncode(randomBytes(16));
    const ck = await chunkKey(key, salt);
    const chunks: Bytes[] = [];
    for (let i = 0; i < n; i += 1) {
      const part = data.subarray(i * SYNC_BLOB_CHUNK_BYTES, Math.min(data.length, (i + 1) * SYNC_BLOB_CHUNK_BYTES));
      const body = i === n - 1 ? padTo(part, tailSize(part.length)) : copyBytes(part);
      chunks.push(await gcmEncrypt(ck, chunkNonce(i), utf8(chunkAad(opts.accountId, salt, i, n)), body));
    }
    const ref: SyncBlobRef = { id: await blobId(chunks), key, salt, n, bytes: data.length, sha256Plain: base64urlEncode(await sha256(copyBytes(data))) };
    if (opts.mediaType !== undefined) ref.mediaType = opts.mediaType;
    return { chunks, ref };
  });
}

/** Open chunk `i` of the blob `ref` names. The last chunk comes back without its padding. */
export async function openChunk(ref: SyncBlobRef, ciphertext: Uint8Array, opts: { accountId: string; i: number }): Promise<Bytes> {
  return guard('open_failed', async () => {
    if (!isSyncBlobRef(ref)) throw new SyncError('bad_input', 'Not a v1 blobRef.');
    const aad = chunkAad(opts?.accountId, ref.salt, opts.i, ref.n);
    if (!(ciphertext instanceof Uint8Array)) throw new SyncError('open_failed', 'A chunk is bytes.');
    if (ciphertext.length > SYNC_BLOB_CHUNK_BYTES + SYNC_BLOB_TAIL_BYTES + 16) throw new SyncError('open_failed', 'The chunk is too long.');
    const pt = await gcmDecrypt(await chunkKey(ref.key, ref.salt), chunkNonce(opts.i), utf8(aad), copyBytes(ciphertext), 'chunk');
    if (opts.i < ref.n - 1) {
      if (pt.length !== SYNC_BLOB_CHUNK_BYTES) throw new SyncError('bad_padding', 'A middle chunk is not 1 MiB.');
      return pt;
    }
    const content = unpad(pt, tailSize);
    if (content.length > SYNC_BLOB_CHUNK_BYTES) throw new SyncError('bad_padding', 'The last chunk holds more than 1 MiB.');
    return content;
  });
}

/**
 * Open a whole blob and check it against its reference: exactly `n` chunks
 * (truncation fails), the id, the total length and the plaintext hash.
 */
export async function openBlob(chunks: readonly Uint8Array[], ref: SyncBlobRef, opts: { accountId: string }): Promise<Bytes> {
  return guard('open_failed', async () => {
    if (!isSyncBlobRef(ref)) throw new SyncError('bad_input', 'Not a v1 blobRef.');
    if (!Array.isArray(chunks) || chunks.length !== ref.n) throw new SyncError('open_failed', 'The blob does not have the chunk count its reference names.');
    if ((await blobId(chunks)) !== ref.id) throw new SyncError('open_failed', 'The blob is not the one its reference names.');
    const parts: Bytes[] = [];
    for (let i = 0; i < chunks.length; i += 1) parts.push(await openChunk(ref, chunks[i] as Uint8Array, { accountId: opts?.accountId, i }));
    const data = concat(parts);
    if (data.length !== ref.bytes) throw new SyncError('open_failed', 'The blob is not the length its reference names.');
    if (base64urlEncode(await sha256(data)) !== ref.sha256Plain) throw new SyncError('open_failed', 'The blob does not match its plaintext hash.');
    return data;
  });
}

/* ------------------------------------------------------------------ */
/* Recovery                                                            */
/* ------------------------------------------------------------------ */

/** A fresh recovery key: 32 random bytes, base64url. Shown once as 24 words with RECOVERY_WARNING; never sent anywhere. */
export function newRecoveryKey(): string {
  return newSyncSecret();
}

let wordIndex: { exact: Map<string, number>; prefix: Map<string, number> } | null = null;

function words(): { exact: Map<string, number>; prefix: Map<string, number> } {
  if (wordIndex) return wordIndex;
  if (BIP39_ENGLISH.length !== 2048) throw new SyncError('bad_input', 'The word list is not 2,048 words.');
  const exact = new Map<string, number>();
  const prefix = new Map<string, number>();
  BIP39_ENGLISH.forEach((w, i) => {
    exact.set(w, i);
    prefix.set(w.slice(0, 4), i);
  });
  wordIndex = { exact, prefix };
  return wordIndex;
}

/**
 * The 24 words for a recovery key: the 32 bytes followed by one checksum byte
 * (the first byte of their SHA-256) make 33 bytes = 264 bits = 24 groups of
 * 11 bits, read most significant first, each an index into the BIP-39 English
 * list. This is exactly a BIP-39 24-word mnemonic of the key, but the key is
 * used directly (never run through BIP-39's seed derivation) and it is not a
 * wallet seed: show RECOVERY_WARNING with it.
 */
export async function encodeRecoveryWords(recoveryKey: string): Promise<string[]> {
  return guard('bad_key', async () => {
    const rk = secretBytes(recoveryKey, 'The recovery key');
    const all = concat([rk, (await sha256(rk)).subarray(0, 1)]);
    const out: string[] = [];
    // `acc` holds the bits not yet emitted (`bits` of them, never more than 10
    // before a byte is added, so 18 at most); the mask keeps it small.
    let acc = 0;
    let bits = 0;
    for (const byte of all) {
      acc = ((acc << 8) | byte) & 0x3ffff;
      bits += 8;
      if (bits >= 11) {
        bits -= 11;
        out.push(BIP39_ENGLISH[(acc >> bits) & 2047] as string);
      }
    }
    return out;
  });
}

/**
 * Read the words back. Case and spacing do not matter, and each word may be
 * cut to its first four letters (or any longer start of it); a word of three
 * letters must be typed whole. Throws `bad_words` (with `index`) for a wrong
 * count or a word not on the list, and `bad_checksum` when every word is real
 * but the checksum does not match (a word typed wrong, or two swapped).
 */
export async function decodeRecoveryWords(input: string | readonly string[]): Promise<string> {
  return guard('bad_words', async () => {
    const text: unknown = typeof input === 'string' ? input : Array.isArray(input) ? (input as readonly unknown[]).join(' ') : input;
    if (typeof text !== 'string' || text.length > 1024) throw new SyncError('bad_words', 'A recovery key is 24 words.');
    const tokens = text.toLowerCase().trim().split(/\s+/).filter((t) => t.length > 0);
    if (tokens.length !== SYNC_RECOVERY_WORDS) throw new SyncError('bad_words', `A recovery key is 24 words; this is ${tokens.length}.`);
    const { exact, prefix } = words();
    const indexes = tokens.map((t, pos) => {
      const hit = exact.get(t) ?? (t.length >= 4 ? prefix.get(t.slice(0, 4)) : undefined);
      if (hit === undefined || !(BIP39_ENGLISH[hit] as string).startsWith(t)) {
        throw new SyncError('bad_words', `Word ${pos + 1} is not on the list.`, pos);
      }
      return hit;
    });
    const out = new Uint8Array(33);
    // `acc` holds the bits not yet written (`bits` of them: at most 7 before a
    // word is added, so 18 at most); 24 words fill exactly 33 bytes.
    let acc = 0;
    let bits = 0;
    let o = 0;
    for (const idx of indexes) {
      acc = ((acc << 11) | idx) & 0x3ffff;
      bits += 11;
      while (bits >= 8) {
        bits -= 8;
        out[o] = (acc >> bits) & 0xff;
        o += 1;
      }
    }
    const rk = out.slice(0, 32);
    if ((await sha256(rk))[0] !== out[32]) throw new SyncError('bad_checksum', 'The words do not check out. Look for a word typed wrong or two swapped.');
    return base64urlEncode(rk);
  });
}

/** What the static recovery envelope holds: the recovery signing and ECDH private keys. */
export interface SyncRecoveryEnvelopeBody {
  rsk: RelayPrivateJwk;
  recoveryEcdh: RelayPrivateJwk;
}

/** Associated data for the static recovery envelope: `recovery|<accountId>`. */
export function recoveryEnvelopeAad(accountId: string): string {
  return guardSync('bad_input', () => `recovery|${requireId(accountId, 'accountId')}`);
}

async function sealRecoveryEnvelopeWith(recoveryKey: string, body: SyncRecoveryEnvelopeBody, accountId: string, nonce?: Uint8Array): Promise<string> {
  return guard('bad_input', async () => {
    if (!body || typeof body !== 'object') throw new SyncError('bad_input', 'An envelope body is {rsk, recoveryEcdh}.');
    const rsk = checkJwk(body.rsk, 'rsk');
    const ecdh = checkJwk(body.recoveryEcdh, 'recoveryEcdh');
    rawFromJwk(rsk);
    rawFromJwk(ecdh);
    const key = await hkdfAesKey(secretBytes(recoveryKey, 'The recovery key'), SYNC_INFO_RECOVERY);
    return sealV1(key, canonicalBytes({ recoveryEcdh: ecdh, rsk }), recoveryEnvelopeAad(accountId), nonce);
  });
}

/**
 * New recovery words for an account: a fresh recovery key (shown once as 24
 * words, then forgotten), a recovery signing key pair and a recovery ECDH key
 * pair. Returns the static envelope (the two private keys sealed under
 * HKDF(RK, info "lobstack-sync-v1/recovery"), AAD `recovery|<accountId>`)
 * for the server, and the two public keys for the keyring. No private key
 * leaves this call except inside the envelope: no device keeps RK, `rsk` or
 * the recovery ECDH key.
 */
export async function newRecoverySetup(accountId: string): Promise<{ recoveryKey: string; envelope: string; recovery: string; recoveryEcdh: string }> {
  return guard('bad_key', async () => {
    const acct = requireId(accountId, 'accountId');
    const sign = (await subtle().generateKey(ECDSA, true, ['sign', 'verify'])) as { privateKey: SyncCryptoKey; publicKey: SyncCryptoKey };
    const ecdh = await generateComputerKeys();
    const rsk = await exportJwk(sign.privateKey);
    const ecdhJwk = await exportJwk(ecdh.ecdh);
    const recoveryKey = newRecoveryKey();
    return {
      recoveryKey,
      envelope: await sealRecoveryEnvelopeWith(recoveryKey, { rsk, recoveryEcdh: ecdhJwk }, acct),
      recovery: await exportRaw(sign.publicKey),
      recoveryEcdh: ecdh.publicKey,
    };
  });
}

/** Open the static recovery envelope with the recovery key. Returns the two private keys as JWKs and their public halves. */
export async function openRecoveryEnvelope(
  recoveryKey: string,
  envelope: string,
  opts: { accountId: string },
): Promise<SyncRecoveryEnvelopeBody & { recovery: string; recoveryEcdhPublic: string }> {
  return guard('open_failed', async () => {
    const key = await hkdfAesKey(secretBytes(recoveryKey, 'The recovery key'), SYNC_INFO_RECOVERY);
    const body = parseCanonical(await openV1(key, envelope, recoveryEnvelopeAad(opts?.accountId), 'recovery envelope'), 'recovery envelope');
    if (!plainObject(body) || Object.keys(body).sort().join(',') !== 'recoveryEcdh,rsk') throw new SyncError('bad_body', 'The recovery envelope is not {recoveryEcdh, rsk}.');
    const rsk = checkJwk(body.rsk, 'rsk');
    const ecdh = checkJwk(body.recoveryEcdh, 'recoveryEcdh');
    return { rsk, recoveryEcdh: ecdh, recovery: rawFromJwk(rsk), recoveryEcdhPublic: rawFromJwk(ecdh) };
  });
}

/** The address of the recovery wrap for `epoch`, written by `by`: recipient SYNC_RECOVERY_SIGNER, kind `epoch`. */
export function recoveryWrapAddress(accountId: string, epoch: number, by: string): SyncWrapAddress {
  return checkWrapAddressPublic({ accountId, deviceId: SYNC_RECOVERY_SIGNER, kind: 'epoch', epoch, by });
}

function checkWrapAddressPublic(a: SyncWrapAddress): SyncWrapAddress {
  return guardSync('bad_input', () => checkWrapAddress(a));
}

/**
 * The per-epoch recovery wrap: an ordinary signed wrap of the epoch key to the
 * keyring's `recoveryEcdh`, at recoveryWrapAddress. Any active device writes
 * it at every rotation (and the first device at setup); only the holder of the
 * recovery key can open it. `ik` is not in it: it is in the keyring, which the
 * epoch key opens.
 */
export async function createRecoveryWrap(
  signKey: SyncCryptoKey,
  ek: string,
  keyring: SyncKeyring,
  opts: { accountId: string; epoch: number; by: string },
): Promise<{ wrap: string; wrapSig: string }> {
  return guard('bad_input', async () => {
    const k = parseSyncKeyring(keyring);
    if (opts?.by === SYNC_RECOVERY_SIGNER) throw new SyncError('bad_input', 'A device writes the recovery wrap, signed with its own key.');
    return createSignedWrapWith(signKey, ek, k.recoveryEcdh, recoveryWrapAddress(opts.accountId, opts.epoch, opts.by));
  });
}

/** What a restoring device holds after acceptRecovery. Forget all of it once the restore is written. */
export interface SyncRecovered {
  ek: string;
  ik: string;
  keyring: SyncKeyring;
  /** The recovery signing key: signs the restore keyring and the wraps to the devices the person ticks. */
  recoverySigner: SyncCryptoKey;
}

/**
 * A device restoring from the recovery key. On a fresh device nothing is
 * trusted but the recovery key, so in order:
 *   1. RK opens the static envelope (AEAD under HKDF(RK)): the recovery signing
 *      and ECDH keys, and so their public halves, are authentic;
 *   2. the recovery ECDH key opens the latest recovery wrap, giving an epoch key;
 *   3. that key opens the keyring at the wrap's epoch (openKeyring, `prev`
 *      null): it must list the key as its newest, be signed by a device active
 *      in it, and carry exactly the envelope's `recovery` and `recoveryEcdh`;
 *   4. the recovery wrap's signature must verify against a device active in
 *      that keyring.
 * Nothing older can be checked: a server with a device revoked since can serve
 * an older recovery wrap and keyring, or a keyring that device signed. So the
 * device next rotates with planRecoveryRotation, ticking nothing by default,
 * and devices that hold the newer keyring flag the result as a fork.
 */
export async function acceptRecovery(
  recoveryKey: string,
  envelope: string,
  recoveryWrap: { wrap: string; wrapSig: string; epoch: number; by: string },
  keyringCt: string,
  keyringAddress: SyncKeyringAddress,
): Promise<SyncRecovered> {
  return guard('open_failed', async () => {
    const acct = keyringAddress?.accountId;
    const env = await openRecoveryEnvelope(recoveryKey, envelope, { accountId: acct });
    if (!recoveryWrap || typeof recoveryWrap !== 'object') throw new SyncError('bad_input', 'Pass the latest recovery wrap.');
    if (recoveryWrap.epoch !== keyringAddress.epoch) throw new SyncError('bad_keyring', 'The recovery wrap and the keyring are for different epochs.');
    const address = recoveryWrapAddress(acct, recoveryWrap.epoch, recoveryWrap.by);
    const me: SyncWrapRecipient = {
      ecdh: await subtle().importKey('jwk', { ...env.recoveryEcdh, ext: true }, ECDH, false, ['deriveBits']),
      publicKeys: { ecdh: env.recoveryEcdhPublic, sign: env.recovery },
    };
    // The signer is only known once the keyring opens, so the key is held back until every check below passes.
    const ek = await unwrapVerified(me, recoveryWrap.wrap, address);
    const opened = await openKeyring(ek, keyringCt, keyringAddress, null);
    if (opened.keyring.recovery !== env.recovery || opened.keyring.recoveryEcdh !== env.recoveryEcdhPublic) {
      throw new SyncError('bad_keyring', 'The keyring does not belong to these recovery words.');
    }
    const signer = activeRosterDevice(opened.keyring.roster, address.by)?.sign;
    if (!signer || !(await verifyWrap(signer, recoveryWrap.wrap, address, recoveryWrap.wrapSig))) {
      throw new SyncError('bad_signature', 'The recovery wrap was not signed by a device active in the keyring.');
    }
    return { ek, ik: opened.keyring.ik, keyring: opened.keyring, recoverySigner: await importSignJwk(env.rsk, false) };
  });
}

/**
 * The keyring a restoring device writes, signed by SYNC_RECOVERY_SIGNER: a new
 * epoch `newEk`, this device added (`addedBy: "recovery"`), every active
 * device the person did not tick in `keep` revoked at `now`, and `recoveryBy`
 * set to "recovery". Its next keyring must make new recovery words
 * (planRotation with `newRecovery`), and the restore flow writes it at once.
 *
 * Show the whole roster, with added and revoked dates, and tick nothing by
 * default. Say plainly that the list cannot be verified: names and dates can
 * be forged, so tick only devices the person holds and can confirm. Wrap
 * `newEk` (signed as SYNC_RECOVERY_SIGNER) only to the returned `wrapTo` and
 * to this device (no recovery wrap for this epoch: the old words are being
 * retired). Then forget RK and the recovery private keys, and write the new
 * words at once.
 */
export function planRecoveryRotation(
  keyring: SyncKeyring,
  opts: { self: SyncRosterEntry; keep: readonly string[]; newEk: string; now: number },
): { next: SyncKeyring; wrapTo: SyncRosterEntry[] } {
  return guardSync('bad_input', () => {
    const k = parseSyncKeyring(keyring);
    const now = requireNonNegative(opts?.now, 'now');
    if (!isSyncSecret(opts.newEk)) throw new SyncError('bad_key', 'newEk must be a fresh 32-byte key.');
    if (Object.values(k.epochs).includes(opts.newEk)) throw new SyncError('bad_key', 'newEk must be new.');
    const self = { ...opts.self, addedBy: SYNC_RECOVERY_SIGNER, revokedAt: undefined };
    delete (self as Partial<SyncRosterEntry>).revokedAt;
    if (rosterProblem(self)) throw new SyncError('bad_input', 'self is not a roster entry.');
    if (k.roster.some((r) => r.deviceId === self.deviceId)) throw new SyncError('bad_input', 'This device is already in the roster.');
    if (!Array.isArray(opts.keep)) throw new SyncError('bad_input', 'keep is a list of device ids.');
    const roster = k.roster.map((r) => (r.revokedAt === undefined && !opts.keep.includes(r.deviceId) ? { ...r, revokedAt: now } : r));
    const next: SyncKeyring = {
      epochs: { ...k.epochs, [String(keyringEpoch(k) + 1)]: opts.newEk },
      ik: k.ik,
      recovery: k.recovery,
      recoveryEcdh: k.recoveryEcdh,
      recoveryBy: SYNC_RECOVERY_SIGNER,
      roster: [...roster, self as SyncRosterEntry],
    };
    checkKeyringSuccessor(k, next, SYNC_RECOVERY_SIGNER);
    return { next, wrapTo: roster.filter((r) => r.revokedAt === undefined) };
  });
}

/** Whether revoking `revoke` from `keyring` needs new recovery words (the person sees new words as part of revoking). */
export function needsNewRecoveryWords(keyring: SyncKeyring, revoke: readonly string[]): boolean {
  return guardSync('bad_input', () => {
    const k = parseSyncKeyring(keyring);
    if (!Array.isArray(revoke)) throw new SyncError('bad_input', 'revoke is a list of device ids.');
    return k.recoveryBy === SYNC_RECOVERY_SIGNER || revoke.includes(k.recoveryBy);
  });
}

/**
 * The next keyring a device writes when it rotates: a new epoch `newEk`,
 * the devices in `revoke` revoked at `now`, and, when `newRecovery` (the
 * public half of a fresh newRecoverySetup) is given, new recovery words held
 * by `by`. It is checked with checkKeyringSuccessor, so it refuses to revoke
 * the `recoveryBy` device (or to follow a restore) without new words: call
 * needsNewRecoveryWords first and show the person new words as part of the
 * revoke. Write a recovery wrap for the new epoch to `next.recoveryEcdh`.
 */
export function planRotation(
  keyring: SyncKeyring,
  opts: { by: string; newEk: string; now: number; revoke?: readonly string[]; newRecovery?: { recovery: string; recoveryEcdh: string } },
): SyncKeyring {
  return guardSync('bad_input', () => {
    const k = parseSyncKeyring(keyring);
    const now = requireNonNegative(opts?.now, 'now');
    const by = requireDeviceId(opts.by, 'by');
    if (!isSyncSecret(opts.newEk) || Object.values(k.epochs).includes(opts.newEk)) throw new SyncError('bad_key', 'newEk must be a fresh 32-byte key.');
    const revoke = opts.revoke ?? [];
    if (!Array.isArray(revoke)) throw new SyncError('bad_input', 'revoke is a list of device ids.');
    if (!opts.newRecovery && needsNewRecoveryWords(k, revoke)) {
      throw new SyncError('bad_keyring', k.recoveryBy === SYNC_RECOVERY_SIGNER
        ? 'The keyring after a restore must make new recovery words.'
        : `Revoking ${k.recoveryBy}, which set the recovery words, needs new recovery words.`);
    }
    const next: SyncKeyring = {
      epochs: { ...k.epochs, [String(keyringEpoch(k) + 1)]: opts.newEk },
      ik: k.ik,
      recovery: opts.newRecovery ? requirePoint(opts.newRecovery.recovery, 'newRecovery.recovery') : k.recovery,
      recoveryEcdh: opts.newRecovery ? requirePoint(opts.newRecovery.recoveryEcdh, 'newRecovery.recoveryEcdh') : k.recoveryEcdh,
      recoveryBy: opts.newRecovery ? by : k.recoveryBy,
      roster: k.roster.map((r) => (revoke.includes(r.deviceId) && r.revokedAt === undefined ? { ...r, revokedAt: now } : r)),
    };
    checkKeyringSuccessor(k, next, by);
    return next;
  });
}

/**
 * An existing device taking a restore: the new epoch key arrives in a wrap
 * signed by SYNC_RECOVERY_SIGNER, together with the restore keyring it opens.
 * In order: the epoch is at least `minEpoch`; the wrap is addressed to this
 * device as `prev` lists it; its signature verifies with `prev.recovery`; the
 * key it carries opens the keyring at the same epoch; and that keyring is a
 * recovery-signed valid successor of `prev` (openKeyring). Only then is the
 * key returned. Show "New device added with your recovery key", with Revoke.
 */
export async function acceptRestore(
  me: SyncWrapRecipient,
  received: { wrap: string; wrapSig: string; address: SyncWrapAddress; keyringCt: string; keyringAddress: SyncKeyringAddress },
  prev: SyncKeyring,
  minEpoch: number,
): Promise<{ ek: string; keyring: SyncKeyring }> {
  return guard('open_failed', async () => {
    if (!received || typeof received !== 'object') throw new SyncError('bad_input', 'Pass the restore wrap and keyring.');
    const a = checkWrapAddress(received.address);
    checkFloor(a.epoch, minEpoch);
    const p = parseSyncKeyring(prev);
    if (a.by !== SYNC_RECOVERY_SIGNER) throw new SyncError('bad_signature', 'Not a restore wrap.');
    const mine = activeRosterDevice(p.roster, a.deviceId);
    if (!mine || !me?.publicKeys || mine.ecdh !== me.publicKeys.ecdh) throw new SyncError('bad_key', 'The wrap is not addressed to this device.');
    const ka = received.keyringAddress;
    if (!ka || ka.accountId !== a.accountId || ka.epoch !== a.epoch) throw new SyncError('bad_keyring', 'The wrap and the restore keyring are for different epochs.');
    if (!(await verifyWrap(p.recovery, received.wrap, a, received.wrapSig))) throw new SyncError('bad_signature', 'The restore wrap is not signed by the account recovery key.');
    const ek = await unwrapVerified(me, received.wrap, a);
    const opened = await openKeyring(ek, received.keyringCt, ka, p);
    if (!opened.recovered) throw new SyncError('bad_keyring', 'The keyring with a restore wrap must be a restore.');
    return { ek, keyring: opened.keyring };
  });
}

/* ------------------------------------------------------------------ */
/* Decisions (any enrolled device to the runner, signed)               */
/* ------------------------------------------------------------------ */

export type SyncDecisionValue = 'approve_once' | 'deny';

/** RelayDecision with the sync tag, the account and `deviceId`. The decision item is sealed, so the reason travels as plain text inside it. */
export interface SyncDecision {
  v: typeof SYNC_DECISION_TAG;
  accountId: string;
  approvalId: string;
  requestId: string;
  decision: SyncDecisionValue;
  /** Why, for a deny. At most RELAY_MAX_REASON_CHARS characters. Optional. */
  reason?: string;
  /** The digest of the approval card the device showed (the approval item's `cardDigest`). */
  cardDigest: string;
  deviceId: string;
  /** Random, unique per decision; the runner refuses one it has seen. */
  decisionId: string;
  /** The deciding device's clock, integer ms. */
  issuedAt: number;
}

export interface SignedSyncDecision {
  decision: SyncDecision;
  /** ECDSA P-256 / SHA-256 over canonicalJson(decision) with the device's sign key: 64 bytes r||s, base64url. */
  signature: string;
  /** The same, made with the device's PayKey (Face ID). Needed to approve a payment. */
  payProof?: string;
}

const SYNC_DECISION_KEYS = ['accountId', 'approvalId', 'cardDigest', 'decision', 'decisionId', 'deviceId', 'issuedAt', 'reason', 'requestId', 'v'];

/** Exactly a v1 sync decision: every required field, right types and sizes, nothing extra. */
export function isSyncDecision(x: unknown): x is SyncDecision {
  if (!plainObject(x)) return false;
  const keys = definedKeys(x);
  if (!keys.every((k) => SYNC_DECISION_KEYS.includes(k))) return false;
  if (x.reason !== undefined && (typeof x.reason !== 'string' || x.reason.length > RELAY_MAX_REASON_CHARS)) return false;
  return x.v === SYNC_DECISION_TAG &&
    isRelayId(x.accountId) &&
    isRelayId(x.approvalId) &&
    typeof x.requestId === 'string' && x.requestId.length >= 1 && x.requestId.length <= 256 &&
    (x.decision === 'approve_once' || x.decision === 'deny') &&
    typeof x.cardDigest === 'string' && DIGEST_RE.test(x.cardDigest) &&
    isRelayId(x.deviceId) &&
    isRelayId(x.decisionId) &&
    isTime(x.issuedAt);
}

export function isSignedSyncDecision(x: unknown): x is SignedSyncDecision {
  if (!plainObject(x)) return false;
  const keys = definedKeys(x).sort().join(',');
  if (keys !== 'decision,signature' && keys !== 'decision,payProof,signature') return false;
  return isSyncDecision(x.decision) && typeof x.signature === 'string' && SIG_RE.test(x.signature) &&
    (x.payProof === undefined || (typeof x.payProof === 'string' && SIG_RE.test(x.payProof)));
}

/** Sign a decision with the device's ECDSA key, and with its PayKey too when one is given (a phone approving a payment). */
export async function signSyncDecision(signKey: SyncCryptoKey, decision: SyncDecision, payKey?: SyncCryptoKey): Promise<SignedSyncDecision> {
  return guard('bad_key', async () => {
    if (!isSyncDecision(decision)) throw new SyncError('bad_input', 'Not a v1 sync decision.');
    const out: SignedSyncDecision = { decision, signature: await signCanonical(signKey, decision) };
    if (payKey) out.payProof = await signCanonical(payKey, decision);
    return out;
  });
}

/** Build and sign a decision: fills in the tag, a fresh decisionId and issuedAt. */
export async function createSignedSyncDecision(
  signKey: SyncCryptoKey,
  fields: {
    accountId: string;
    approvalId: string;
    requestId: string;
    decision: SyncDecisionValue;
    cardDigest: string;
    deviceId: string;
    reason?: string;
    now?: number;
  },
  payKey?: SyncCryptoKey,
): Promise<SignedSyncDecision> {
  const decision: SyncDecision = {
    v: SYNC_DECISION_TAG,
    accountId: fields.accountId,
    approvalId: fields.approvalId,
    requestId: fields.requestId,
    decision: fields.decision,
    cardDigest: fields.cardDigest,
    deviceId: fields.deviceId,
    decisionId: base64urlEncode(randomBytes(16)),
    issuedAt: fields.now ?? Date.now(),
  };
  if (fields.reason !== undefined) decision.reason = fields.reason;
  return signSyncDecision(signKey, decision, payKey);
}

/** True only for a well-formed signed decision whose `signature` verifies against this raw ECDSA public key. */
export async function verifySyncDecisionSignature(signPublicKey: string, signed: SignedSyncDecision): Promise<boolean> {
  if (!isSignedSyncDecision(signed)) return false;
  return verifyCanonical(signPublicKey, signed.signature, signed.decision);
}

/** True only when `payProof` is present and verifies against this raw PayKey. */
export async function verifyPayProof(payPublicKey: string, signed: SignedSyncDecision): Promise<boolean> {
  if (!isSignedSyncDecision(signed) || signed.payProof === undefined) return false;
  return verifyCanonical(payPublicKey, signed.payProof, signed.decision);
}

/* ------------------------------------------------------------------ */
/* Accepting a decision (the runner)                                   */
/* ------------------------------------------------------------------ */

/** What the runner recorded when it wrote the approval item. */
export interface SyncSentApproval {
  approvalId: string;
  requestId: string;
  /** The card digest in the approval item. */
  digest: string;
  createdAt: number;
  expiresAt: number;
  money: boolean;
}

export interface AcceptSyncDecisionInput {
  /** The decision item's body, as opened. Checked for shape here. */
  signed: unknown;
  /** This account. */
  accountId: string;
  /** The current keyring, from openKeyring (never the server's devices table). */
  keyring: SyncKeyring;
  /** The approval this runner wrote for the decision's approvalId, or null if it has none. */
  sent: SyncSentApproval | null;
  /** Whether the approval row is still pending. */
  pending: boolean;
  /** decisionIds already accepted or refused. The caller adds to it; this function does not. */
  seenDecisionIds: ReadonlySet<string>;
  /** The runner's clock, integer ms. */
  now: number;
}

export type SyncDecisionRejection =
  | 'bad_keyring'
  | 'malformed'
  | 'not_enrolled'
  | 'revoked_device'
  | 'bad_signature'
  | 'replayed'
  | 'not_pending'
  | 'wrong_approval'
  | 'digest_mismatch'
  | 'expired'
  | 'future_dated'
  | 'before_window'
  | 'payment_needs_pay_key'
  | 'bad_pay_proof';

export type AcceptSyncDecisionResult =
  | { ok: true; decision: SyncDecision; device: SyncRosterEntry; payment: boolean }
  | { ok: false; reason: SyncDecisionRejection };

/**
 * Whether the runner may act on a decision from another device. No side
 * effects: the caller records the decisionId as seen and calls decideApproval
 * with `via: { kind: 'device' }`. The checks of acceptDecision (relay), in the
 * same order, with the sync changes:
 *
 *   0. the keyring passed in is a valid keyring          bad_keyring (a caller error)
 *   1. well-formed                                       malformed
 *   2. the device is in the roster, and not revoked      not_enrolled / revoked_device
 *   3. the signature verifies with its roster key        bad_signature
 *   4. the decisionId is new                             replayed
 *   5. the approval is still pending                     not_pending
 *   6. it names this account, the approval and request   wrong_approval
 *   7. (relay: "sealed for this phone") -- any roster device may answer, so check 2 covers it
 *   8. cardDigest is exactly what was written            digest_mismatch
 *   9. the approval's window is still open               expired
 *  10. issuedAt is at most 2 minutes ahead of now        future_dated
 *  11. issuedAt is not before the approval (2 min slack) before_window
 *  12. approving a payment needs a phone's PayKey:       payment_needs_pay_key
 *      a payProof that verifies against that roster      (bad_pay_proof when a phone
 *      entry's `pay` key. Another desktop (or a browser   sent a proof that fails)
 *      or the cloud) can never approve one in Phase 1.
 *
 * A deny is accepted from any roster device: saying no from anywhere is safe.
 */
export async function acceptSyncDecision(input: AcceptSyncDecisionInput): Promise<AcceptSyncDecisionResult> {
  const no = (reason: SyncDecisionRejection): AcceptSyncDecisionResult => ({ ok: false, reason });
  if (!isSyncKeyring(input.keyring)) return no('bad_keyring');
  if (!isSignedSyncDecision(input.signed)) return no('malformed');
  const signed = input.signed;
  const d = signed.decision;

  const listed = input.keyring.roster.find((r) => r.deviceId === d.deviceId);
  if (!listed) return no('not_enrolled');
  if (listed.revokedAt !== undefined) return no('revoked_device');
  const device = listed;
  if (!(await verifyCanonical(device.sign, signed.signature, d))) return no('bad_signature');
  if (input.seenDecisionIds.has(d.decisionId)) return no('replayed');

  const sent = input.sent;
  if (!input.pending || !sent) return no('not_pending');
  if (d.accountId !== input.accountId || sent.approvalId !== d.approvalId || sent.requestId !== d.requestId) return no('wrong_approval');
  if (sent.digest !== d.cardDigest) return no('digest_mismatch');

  if (input.now > sent.expiresAt || d.issuedAt > sent.expiresAt) return no('expired');
  if (d.issuedAt > input.now + RELAY_CLOCK_SKEW_MS) return no('future_dated');
  if (d.issuedAt < sent.createdAt - RELAY_CLOCK_SKEW_MS) return no('before_window');

  const payment = d.decision === 'approve_once' && sent.money;
  if (payment) {
    if (device.kind !== 'phone' || device.pay === undefined || signed.payProof === undefined) return no('payment_needs_pay_key');
    if (!(await verifyCanonical(device.pay, signed.payProof, d))) return no('bad_pay_proof');
  }

  return { ok: true, decision: d, device, payment };
}

/* ------------------------------------------------------------------ */
/* Test-vector hooks                                                   */
/* ------------------------------------------------------------------ */

/**
 * FOR THE TEST VECTORS ONLY. The same operations with the nonce, ephemeral
 * key or signature pinned, so the vectors are byte-for-byte reproducible.
 * Pinning a nonce or ephemeral key twice under one key breaks AES-GCM, so
 * nothing but packages/core/scripts/sync-vectors.ts and *.test.ts files may
 * import this: `sync/index.ts` does not re-export it, and a test fails the
 * build if any other file names it.
 */
export const __vectors = Object.freeze({
  createSignedWrap: createSignedWrapWith,
  sealItem: sealItemWith,
  sealKeyring: sealKeyringWith,
  sealRecoveryEnvelope: sealRecoveryEnvelopeWith,
});
