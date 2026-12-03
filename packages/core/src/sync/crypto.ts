/*
 * END-TO-END ENCRYPTED ACCOUNT SYNC -- THE CRYPTOGRAPHY.
 *
 * Every device on a Lobstack account sees the same agents, conversations,
 * approvals and Library, and lobstack.ai stores only ciphertext. This file is
 * everything that has to be the same byte for byte on every device and on the
 * website: device keys, key wraps, sealed items, blinded ids, padding, blob
 * chunks, the recovery words, the enrolment code and signed decisions. The
 * design and the wire contract are docs/specs/account-sync-crypto.md.
 *
 * SAME RULES AS ../relay/protocol.ts, ON PURPOSE. The identical file runs in
 * the daemon (Node 22), in the phone app (a Tauri webview), in a browser, and
 * on the website, which copies it verbatim (with ./wordlist.ts and
 * ./sync-vectors.json). So it imports nothing but the relay protocol (for its
 * strict base64url, canonical JSON and key import) and the word list, and it
 * uses only `globalThis.crypto` (WebCrypto) and plain TypeScript: no Buffer,
 * no node:crypto, no BigInt (the website builds for ES2017).
 *
 * FORMATS, fixed for version 1:
 *   - Binary is base64url without padding. A 32-byte secret (epoch key, index
 *     key, cloud key, recovery key, blob key) is 43 characters.
 *   - Public keys are raw P-256 points, 87 characters, as in the relay.
 *   - Everything signed, MACed or digested is canonical JSON.
 *   - A sealed item is `v1.<nonce>.<ciphertext+tag>` (the relay's format).
 *   - A key wrap is `w1.<ephemeral public key>.<nonce>.<ciphertext+tag>`.
 *   - Times are integer milliseconds since the Unix epoch.
 *
 * Every function that can fail throws a SyncError with a code, never anything
 * else; the checks that answer yes or no (verify*, is*) return false instead.
 * Randomness (nonces, ephemeral keys, decision ids) can be passed in, which is
 * only for the test vectors.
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
/** HKDF info for the key that seals a wrap (from the ECDH secret). */
export const SYNC_INFO_WRAP = 'lobstack-sync-v1/wrap';
/** HKDF info prefix for item keys: `lobstack-sync-v1/item|<kind>|<sid>`. */
export const SYNC_INFO_ITEM = 'lobstack-sync-v1/item';
/** HKDF info for the key that seals the recovery wrap (from the recovery key). */
export const SYNC_INFO_RECOVERY = 'lobstack-sync-v1/recovery';
/** Signed into every decision, so a device signature over anything else is never a decision. */
export const SYNC_DECISION_TAG = 'lobstack-sync-v1/decision' as const;
/** The domain label in the enrolment code's hash, so it never equals a relay pairing code. */
export const SYNC_CODE_TAG = 'lobstack-sync-v1/code' as const;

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
const RAW_POINT_RE = /^[A-Za-z0-9_-]{87}$/;
const SIG_RE = /^[A-Za-z0-9_-]{86}$/;
const DIGEST_RE = /^[A-Za-z0-9_-]{43}$/;

/** A fresh 32-byte secret, base64url: an epoch, index, cloud, recovery or blob key. */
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

function secretBytes(v: unknown, what: string): Bytes {
  if (!isSyncSecret(v)) throw new SyncError('bad_key', `${what} must be 32 bytes of base64url (43 characters).`);
  return base64urlDecode(v);
}

function requireId(v: unknown, what: string): string {
  if (!isRelayId(v)) throw new SyncError('bad_input', `${what} must be 1-64 characters of [A-Za-z0-9_-].`);
  return v;
}

function requirePositive(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new SyncError('bad_input', `${what} must be a positive integer.`);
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

async function aesKey(raw: Bytes): Promise<RelayCryptoKey> {
  return subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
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

/* ------------------------------------------------------------------ */
/* Device keys                                                         */
/* ------------------------------------------------------------------ */

/** A device's public keys, as `devices.public_key` holds them (canonical JSON) and the keyring roster lists them. */
export interface SyncDevicePublicKeys {
  /** ECDH P-256, raw base64url. Wraps are sealed to it. */
  ecdh: string;
  /** ECDSA P-256, raw base64url. Verifies the device's decisions and wraps. */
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

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SHA256 = { name: 'ECDSA', hash: 'SHA-256' } as const;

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

/** True for `{ecdh, sign, pay?}` with each a raw P-256 point string (shape only) and nothing else. */
export function isSyncDevicePublicKeys(x: unknown): x is SyncDevicePublicKeys {
  if (!plainObject(x)) return false;
  const keys = definedKeys(x);
  if (!keys.every((k) => k === 'ecdh' || k === 'sign' || k === 'pay')) return false;
  return typeof x.ecdh === 'string' && RAW_POINT_RE.test(x.ecdh) && typeof x.sign === 'string' && RAW_POINT_RE.test(x.sign) &&
    (x.pay === undefined || (typeof x.pay === 'string' && RAW_POINT_RE.test(x.pay)));
}

function publicKeysObject(k: unknown, what: string): SyncDevicePublicKeys {
  if (!isSyncDevicePublicKeys(k)) throw new SyncError('bad_input', `${what} must be {ecdh, sign, pay?}, each an 87-character base64url point.`);
  const out: SyncDevicePublicKeys = { ecdh: k.ecdh, sign: k.sign };
  if (k.pay !== undefined) out.pay = k.pay;
  return out;
}

/** What `PUT /api/v1/sync/devices/me/keys` stores in `devices.public_key`: canonical JSON of the public keys. */
export function syncPublicKeyJson(keys: SyncDevicePublicKeys): string {
  return guardSync('bad_input', () => canonicalJson(publicKeysObject(keys, 'keys')));
}

/**
 * Fresh device keys for one enrolment: ECDH (opens wraps) and ECDSA (signs
 * decisions and wraps), plus a PayKey (another ECDSA key) when `pay` is set.
 * Non-extractable unless `extractable` (the desktop keeps JWKs in its vault;
 * a phone's real PayKey lives in the Secure Enclave and is not made here).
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
    const imp = async (jwk: RelayPrivateJwk, alg: typeof ECDH | typeof ECDSA, usages: ('deriveBits' | 'sign')[]) => {
      try {
        return await subtle().importKey('jwk', { ...jwk, ext: true }, alg, ext, usages);
      } catch {
        throw new SyncError('bad_key', 'Could not import a device key.');
      }
    };
    const keys: SyncDeviceKeys = {
      ecdh: await imp(ecdhJwk, ECDH, ['deriveBits']),
      sign: await imp(signJwk, ECDSA, ['sign']),
      publicKeys: { ecdh: rawFromJwk(ecdhJwk), sign: rawFromJwk(signJwk) },
    };
    if (jwks.pay !== undefined) {
      const payJwk = checkJwk(jwks.pay, 'pay');
      keys.pay = await imp(payJwk, ECDSA, ['sign']);
      keys.publicKeys.pay = rawFromJwk(payJwk);
    }
    return keys;
  });
}

/* ------------------------------------------------------------------ */
/* Key wraps (ECIES)                                                   */
/* ------------------------------------------------------------------ */

/** Who and what a wrap is for. All four go into its associated data. */
export interface SyncWrapAddress {
  accountId: string;
  /** The device the wrap is sealed to. */
  deviceId: string;
  kind: SyncWrapKind;
  /** The epoch number (for `cloud`, the cloud key's generation). */
  epoch: number;
}

const WRAP_RE = /^w1\.([A-Za-z0-9_-]{87})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,})$/;
const MAX_WRAP_CHARS = 1024;

function checkWrapAddress(a: SyncWrapAddress): SyncWrapAddress {
  if (!a || typeof a !== 'object') throw new SyncError('bad_input', 'A wrap address is {accountId, deviceId, kind, epoch}.');
  return {
    accountId: requireId(a.accountId, 'accountId'),
    deviceId: requireId(a.deviceId, 'deviceId'),
    kind: requireOneOf(a.kind, SYNC_WRAP_KINDS, 'kind'),
    epoch: requirePositive(a.epoch, 'epoch'),
  };
}

/** Associated data for a wrap: `wrap|<accountId>|<deviceId>|<kind>|<e>`. */
export function wrapAad(address: SyncWrapAddress): string {
  return guardSync('bad_input', () => {
    const a = checkWrapAddress(address);
    return `wrap|${a.accountId}|${a.deviceId}|${a.kind}|${a.epoch}`;
  });
}

async function wrapChannelKey(myEcdhPrivate: SyncCryptoKey, theirEcdhPublic: string): Promise<RelayCryptoKey> {
  const pub = await importEcdhPublic(theirEcdhPublic);
  const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: pub }, myEcdhPrivate, 256));
  return hkdfAesKey(shared, SYNC_INFO_WRAP);
}

/**
 * Seal a 32-byte key to one device's ECDH key:
 * `w1.<ephemeral public>.<nonce>.<AES-GCM(HKDF(ECDH(eph, device)), canonical {e, k, kind})>`,
 * with associated data `wrapAad(address)`. A fresh ephemeral key and nonce
 * every call; `ephemeralJwk` and `nonce` are for test vectors only.
 */
export async function wrapKey(
  key: string,
  recipientEcdh: string,
  address: SyncWrapAddress,
  opts: { ephemeralJwk?: RelayPrivateJwk; nonce?: Uint8Array } = {},
): Promise<string> {
  return guard('bad_input', async () => {
    secretBytes(key, 'The wrapped key');
    const a = checkWrapAddress(address);
    const eph = opts.ephemeralJwk ? await importComputerKeys(opts.ephemeralJwk) : await generateComputerKeys();
    const channel = await wrapChannelKey(eph.ecdh, recipientEcdh);
    const iv = nonceOf(opts.nonce);
    const body = canonicalBytes({ e: a.epoch, k: key, kind: a.kind });
    const ct = await gcmEncrypt(channel, iv, utf8(wrapAad(a)), body);
    return `w1.${eph.publicKey}.${base64urlEncode(iv)}.${base64urlEncode(ct)}`;
  });
}

/** Open a wrap sealed to this device. Returns the 32-byte key, base64url. */
export async function unwrapKey(myEcdhPrivate: SyncCryptoKey, wrap: string, address: SyncWrapAddress): Promise<string> {
  return guard('open_failed', async () => {
    const a = checkWrapAddress(address);
    const m = typeof wrap === 'string' && wrap.length <= MAX_WRAP_CHARS ? WRAP_RE.exec(wrap) : null;
    if (!m) throw new SyncError('open_failed', 'Not a w1 wrap.');
    let channel: RelayCryptoKey;
    try {
      channel = await wrapChannelKey(myEcdhPrivate, m[1] as string);
    } catch {
      throw new SyncError('open_failed', 'The wrap has no usable ephemeral key.');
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
  });
}

/** What the wrapping device signs: canonical `{by, deviceId, e, kind, wrap}`. */
export interface SyncWrapStatement {
  wrap: string;
  /** The device the wrap is sealed to. */
  deviceId: string;
  e: number;
  kind: SyncWrapKind;
  /** The device that made and signs the wrap. */
  by: string;
}

function checkWrapStatement(s: SyncWrapStatement): SyncWrapStatement {
  if (!s || typeof s !== 'object') throw new SyncError('bad_input', 'A wrap statement is {wrap, deviceId, e, kind, by}.');
  if (typeof s.wrap !== 'string' || s.wrap.length > MAX_WRAP_CHARS || !WRAP_RE.test(s.wrap)) throw new SyncError('bad_input', 'Not a w1 wrap.');
  return {
    wrap: s.wrap,
    deviceId: requireId(s.deviceId, 'deviceId'),
    e: requirePositive(s.e, 'e'),
    kind: requireOneOf(s.kind, SYNC_WRAP_KINDS, 'kind'),
    by: requireId(s.by, 'by'),
  };
}

/** `wrapSig`: ECDSA P-256 / SHA-256 over the canonical statement, 64 bytes r||s, base64url. */
export async function signWrap(signKey: SyncCryptoKey, statement: SyncWrapStatement): Promise<string> {
  return guard('bad_key', async () => {
    const s = checkWrapStatement(statement);
    return base64urlEncode(new Uint8Array(await subtle().sign(ECDSA_SHA256, signKey, canonicalBytes(s))));
  });
}

/** True only when `wrapSig` verifies against this raw ECDSA public key. False for anything malformed. */
export async function verifyWrap(signPublicKey: string, statement: SyncWrapStatement, wrapSig: string): Promise<boolean> {
  try {
    if (typeof wrapSig !== 'string' || !SIG_RE.test(wrapSig)) return false;
    const s = checkWrapStatement(statement);
    const key = await importSignPublic(signPublicKey);
    return await subtle().verify(ECDSA_SHA256, key, base64urlDecode(wrapSig), canonicalBytes(s));
  } catch {
    return false;
  }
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

/**
 * Seal an item body under the epoch key (`keyClass: 'e2e'`). The plaintext is
 * canonicalJson(body), padded to its bucket. Returns the envelope's `ct` and
 * `size` (the padded length). Throws `too_large` when the sealed string would
 * pass SYNC_MAX_SEALED_CHARS: make it a blob instead.
 *
 * Phase 1 refuses to write `keyClass: 'cloud'` (it is reserved for Phase 3).
 */
export async function sealItem(
  key: string,
  address: SyncItemAddress,
  body: unknown,
  opts: { nonce?: Uint8Array } = {},
): Promise<{ ct: string; size: number }> {
  return guard('bad_input', async () => {
    const a = checkItemAddress(address);
    if (a.keyClass === 'cloud') throw new SyncError('bad_input', "keyClass 'cloud' is reserved until Phase 3.");
    const content = canonicalBytes(body);
    const size = syncPaddedSize(content.length);
    if (sealedChars(size) > SYNC_MAX_SEALED_CHARS) throw new SyncError('too_large', 'The item is too large to seal; store it as a blob.');
    const itemKey = await deriveItemKey(key, a.kind, a.sid);
    return { ct: await sealV1(itemKey, padTo(content, size), itemAad(a), opts.nonce), size };
  });
}

/**
 * Open an item. The address comes from the envelope, and the associated data
 * binds the ciphertext to all of it. Returns the body and its padded size
 * (compare it with the envelope's `size`). Bodies must be canonical JSON.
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

/** Which chunk of which blob. `i` and `n` go into the associated data, so a dropped or reordered chunk is caught. */
export interface SyncChunkAddress {
  accountId: string;
  /** 0-based chunk index. */
  i: number;
  /** The chunk count, from the blobRef. */
  n: number;
}

function checkChunkAddress(a: SyncChunkAddress): SyncChunkAddress {
  if (!a || typeof a !== 'object') throw new SyncError('bad_input', 'A chunk address is {accountId, i, n}.');
  const accountId = requireId(a.accountId, 'accountId');
  const n = requirePositive(a.n, 'n');
  if (n > SYNC_MAX_BLOB_CHUNKS) throw new SyncError('too_large', `A blob has at most ${SYNC_MAX_BLOB_CHUNKS} chunks.`);
  if (typeof a.i !== 'number' || !Number.isSafeInteger(a.i) || a.i < 0 || a.i >= n) throw new SyncError('bad_input', 'i must be an integer in [0, n).');
  return { accountId, i: a.i, n };
}

/** Associated data for a blob chunk: `blob|<accountId>|<i>|<n>`. */
export function chunkAad(address: SyncChunkAddress): string {
  return guardSync('bad_input', () => {
    const a = checkChunkAddress(address);
    return `blob|${a.accountId}|${a.i}|${a.n}`;
  });
}

/** Chunk `i`'s nonce: `i` as 12 bytes, big-endian. Safe because every blob has its own random key. */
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

/**
 * Seal one chunk under the blob key. Every chunk but the last must be exactly
 * SYNC_BLOB_CHUNK_BYTES; the last (at most that) is padded with 0x80 and zeros
 * to a multiple of SYNC_BLOB_TAIL_BYTES. Returns ciphertext+tag bytes.
 */
export async function sealChunk(blobKey: string, plaintext: Uint8Array, address: SyncChunkAddress): Promise<Bytes> {
  return guard('bad_input', async () => {
    const a = checkChunkAddress(address);
    if (!(plaintext instanceof Uint8Array)) throw new SyncError('bad_input', 'A chunk is bytes.');
    const last = a.i === a.n - 1;
    if (!last && plaintext.length !== SYNC_BLOB_CHUNK_BYTES) throw new SyncError('bad_input', 'Every chunk but the last is exactly 1 MiB.');
    if (last && plaintext.length > SYNC_BLOB_CHUNK_BYTES) throw new SyncError('bad_input', 'The last chunk is at most 1 MiB.');
    const body = last ? padTo(plaintext, tailSize(plaintext.length)) : copyBytes(plaintext);
    return gcmEncrypt(await aesKey(secretBytes(blobKey, 'The blob key')), chunkNonce(a.i), utf8(chunkAad(a)), body);
  });
}

/** Open one chunk. The last chunk comes back without its padding. */
export async function openChunk(blobKey: string, ciphertext: Uint8Array, address: SyncChunkAddress): Promise<Bytes> {
  return guard('open_failed', async () => {
    const a = checkChunkAddress(address);
    if (!(ciphertext instanceof Uint8Array)) throw new SyncError('open_failed', 'A chunk is bytes.');
    if (ciphertext.length > SYNC_BLOB_CHUNK_BYTES + SYNC_BLOB_TAIL_BYTES + 16) throw new SyncError('open_failed', 'The chunk is too long.');
    const pt = await gcmDecrypt(await aesKey(secretBytes(blobKey, 'The blob key')), chunkNonce(a.i), utf8(chunkAad(a)), copyBytes(ciphertext), 'chunk');
    if (a.i < a.n - 1) {
      if (pt.length !== SYNC_BLOB_CHUNK_BYTES) throw new SyncError('bad_padding', 'A middle chunk is not 1 MiB.');
      return pt;
    }
    const content = unpad(pt, tailSize);
    if (content.length > SYNC_BLOB_CHUNK_BYTES) throw new SyncError('bad_padding', 'The last chunk holds more than 1 MiB.');
    return content;
  });
}

/** A blob's id: SHA-256 of its chunk ciphertexts, concatenated in order, base64url (43 characters). */
export async function blobId(chunks: readonly Uint8Array[]): Promise<string> {
  return guard('bad_input', async () => {
    if (!Array.isArray(chunks) || chunks.length < 1 || !chunks.every((c) => c instanceof Uint8Array)) throw new SyncError('bad_input', 'A blob is one or more chunks of bytes.');
    return base64urlEncode(await sha256(concat(chunks)));
  });
}

/** What a sealed blob gives the item that references it (add `key` and `mediaType` to make the blobRef). */
export interface SealedBlob {
  chunks: Bytes[];
  id: string;
  n: number;
  bytes: number;
  /** SHA-256 of the plaintext, base64url. Travels only inside the sealed item. */
  sha256Plain: string;
}

/** Split, pad and seal a whole blob in memory. For streaming, call sealChunk per chunk. */
export async function sealBlob(blobKey: string, data: Uint8Array, opts: { accountId: string }): Promise<SealedBlob> {
  return guard('bad_input', async () => {
    if (!(data instanceof Uint8Array)) throw new SyncError('bad_input', 'A blob is bytes.');
    const n = blobChunkCount(data.length);
    if (n > SYNC_MAX_BLOB_CHUNKS) throw new SyncError('too_large', 'The blob is too large.');
    const chunks: Bytes[] = [];
    for (let i = 0; i < n; i += 1) {
      const part = data.subarray(i * SYNC_BLOB_CHUNK_BYTES, Math.min(data.length, (i + 1) * SYNC_BLOB_CHUNK_BYTES));
      chunks.push(await sealChunk(blobKey, part, { accountId: opts.accountId, i, n }));
    }
    return { chunks, id: await blobId(chunks), n, bytes: data.length, sha256Plain: base64urlEncode(await sha256(copyBytes(data))) };
  });
}

/**
 * Open a whole blob and check it against its reference: exactly `n` chunks
 * (truncation fails), the right total length, the plaintext hash and, when
 * given, the id.
 */
export async function openBlob(
  blobKey: string,
  chunks: readonly Uint8Array[],
  ref: { accountId: string; n: number; bytes: number; sha256Plain: string; id?: string },
): Promise<Bytes> {
  return guard('open_failed', async () => {
    if (!ref || typeof ref !== 'object') throw new SyncError('bad_input', 'A blob reference is {accountId, n, bytes, sha256Plain, id?}.');
    if (!Array.isArray(chunks) || chunks.length !== ref.n) throw new SyncError('open_failed', 'The blob does not have the chunk count its reference names.');
    if (ref.id !== undefined && (await blobId(chunks)) !== ref.id) throw new SyncError('open_failed', 'The blob is not the one its reference names.');
    const parts: Bytes[] = [];
    for (let i = 0; i < chunks.length; i += 1) parts.push(await openChunk(blobKey, chunks[i] as Uint8Array, { accountId: ref.accountId, i, n: ref.n }));
    const data = concat(parts);
    if (data.length !== ref.bytes) throw new SyncError('open_failed', 'The blob is not the length its reference names.');
    if (base64urlEncode(await sha256(data)) !== ref.sha256Plain) throw new SyncError('open_failed', 'The blob does not match its plaintext hash.');
    return data;
  });
}

/* ------------------------------------------------------------------ */
/* Recovery key                                                        */
/* ------------------------------------------------------------------ */

/** A fresh recovery key: 32 random bytes, base64url. Shown once as 24 words; never sent anywhere. */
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
 * The 24 words for a recovery key: the 32 bytes and one checksum byte (the
 * first byte of their SHA-256), 264 bits, read 11 at a time, most significant
 * first, as indexes into the BIP-39 English list. This is exactly a BIP-39
 * 24-word mnemonic of the key (the key is used directly, never stretched).
 */
export async function encodeRecoveryWords(recoveryKey: string): Promise<string[]> {
  return guard('bad_key', async () => {
    const rk = secretBytes(recoveryKey, 'The recovery key');
    const all = concat([rk, (await sha256(rk)).subarray(0, 1)]);
    const out: string[] = [];
    let acc = 0;
    let bits = 0;
    for (const byte of all) {
      acc = ((acc << 8) | byte) & 0xfffff;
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
    let acc = 0;
    let bits = 0;
    let o = 0;
    for (const idx of indexes) {
      acc = ((acc << 11) | idx) & 0x7ffff;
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

/** What the recovery wrap holds: the current epoch, its key and the index key. */
export interface SyncRecoveryBody {
  e: number;
  ek: string;
  ik: string;
}

/** Associated data for the recovery wrap: `recovery|<accountId>|<e>`. */
export function recoveryAad(accountId: string, epoch: number): string {
  return guardSync('bad_input', () => `recovery|${requireId(accountId, 'accountId')}|${requirePositive(epoch, 'epoch')}`);
}

/**
 * `recoveryWrap`: seal canonical {e, ek, ik} under HKDF(RK, info
 * "lobstack-sync-v1/recovery"), associated data recoveryAad(accountId, e).
 * Older epoch keys are in the keyring, which ek opens.
 */
export async function sealRecovery(
  recoveryKey: string,
  body: SyncRecoveryBody,
  opts: { accountId: string; nonce?: Uint8Array },
): Promise<string> {
  return guard('bad_input', async () => {
    if (!body || typeof body !== 'object') throw new SyncError('bad_input', 'A recovery body is {e, ek, ik}.');
    const e = requirePositive(body.e, 'e');
    secretBytes(body.ek, 'ek');
    secretBytes(body.ik, 'ik');
    const key = await hkdfAesKey(secretBytes(recoveryKey, 'The recovery key'), SYNC_INFO_RECOVERY);
    return sealV1(key, canonicalBytes({ e, ek: body.ek, ik: body.ik }), recoveryAad(opts.accountId, e), opts.nonce);
  });
}

/** Open the recovery wrap. `epoch` is the server's `account_recovery.epoch`; the body must say the same. */
export async function openRecovery(recoveryKey: string, sealed: string, opts: { accountId: string; epoch: number }): Promise<SyncRecoveryBody> {
  return guard('open_failed', async () => {
    const key = await hkdfAesKey(secretBytes(recoveryKey, 'The recovery key'), SYNC_INFO_RECOVERY);
    const body = parseCanonical(await openV1(key, sealed, recoveryAad(opts.accountId, opts.epoch), 'recovery wrap'), 'recovery wrap');
    if (!plainObject(body) || Object.keys(body).sort().join(',') !== 'e,ek,ik' || body.e !== opts.epoch || !isSyncSecret(body.ek) || !isSyncSecret(body.ik)) {
      throw new SyncError('bad_body', 'The recovery wrap opened but is not {e, ek, ik} for this epoch.');
    }
    return { e: body.e as number, ek: body.ek, ik: body.ik };
  });
}

/* ------------------------------------------------------------------ */
/* Enrolment code                                                      */
/* ------------------------------------------------------------------ */

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * The six characters both screens show while a new device is enrolled, as
 * `XXX-XXX`. SHA-256 of canonical {approver, newcomer, v: "lobstack-sync-v1/code"},
 * each side's {ecdh, sign, pay?}; the first 30 bits as Crockford base32, as in
 * pairingCode. Every public key goes in, so a key the server swapped on either
 * side shows a different code.
 */
export async function syncCode(approver: SyncDevicePublicKeys, newcomer: SyncDevicePublicKeys): Promise<string> {
  return guard('bad_input', async () => {
    const h = await sha256(canonicalBytes({
      approver: publicKeysObject(approver, 'approver'),
      newcomer: publicKeysObject(newcomer, 'newcomer'),
      v: SYNC_CODE_TAG,
    }));
    const n = (((h[0] as number) << 24) | ((h[1] as number) << 16) | ((h[2] as number) << 8) | (h[3] as number)) >>> 2;
    let s = '';
    for (let i = 5; i >= 0; i -= 1) s += CROCKFORD[(n >>> (i * 5)) & 31];
    return `${s.slice(0, 3)}-${s.slice(3)}`;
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
  /** The device that enrolled this one (itself, for the first device and for recovery). */
  addedBy: string;
  revokedAt?: number;
}

/** The keyring item's body (spec §2.5), sealed under the current epoch key at sid SYNC_KEYRING_SID. */
export interface SyncKeyring {
  /** Every epoch key so far, by epoch number as a decimal string. */
  epochs: Record<string, string>;
  ik: string;
  roster: SyncRosterEntry[];
}

/** Longest device label, in characters. */
export const SYNC_MAX_LABEL_CHARS = 256;
/** Most devices a roster holds (revoked ones included). */
export const SYNC_MAX_ROSTER = 1000;
const EPOCH_KEY_RE = /^[1-9][0-9]{0,8}$/;
const ROSTER_KEYS = ['addedAt', 'addedBy', 'deviceId', 'ecdh', 'kind', 'label', 'pay', 'revokedAt', 'sign'];

function isTime(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

function rosterProblem(x: unknown): string | null {
  if (!plainObject(x)) return 'not an object';
  const keys = definedKeys(x);
  if (!keys.every((k) => ROSTER_KEYS.includes(k))) return 'an unknown field';
  if (!isRelayId(x.deviceId)) return 'deviceId';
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
  if (Object.keys(x).sort().join(',') !== 'epochs,ik,roster') return 'The keyring must have exactly epochs, ik and roster.';
  if (!plainObject(x.epochs)) return 'epochs must be an object.';
  const epochKeys = Object.keys(x.epochs);
  if (epochKeys.length < 1) return 'epochs must hold at least one key.';
  for (const k of epochKeys) {
    if (!EPOCH_KEY_RE.test(k) || !isSyncSecret(x.epochs[k])) return `epochs["${k.slice(0, 16)}"] is not an epoch number and a 32-byte key.`;
  }
  if (!isSyncSecret(x.ik)) return 'ik must be a 32-byte key.';
  if (!Array.isArray(x.roster) || x.roster.length < 1 || x.roster.length > SYNC_MAX_ROSTER) return `roster must list 1-${SYNC_MAX_ROSTER} devices.`;
  const seen = new Set<string>();
  for (let i = 0; i < x.roster.length; i += 1) {
    const p = rosterProblem(x.roster[i]);
    if (p) return `roster[${i}]: ${p}.`;
    const id = (x.roster[i] as SyncRosterEntry).deviceId;
    if (seen.has(id)) return `roster[${i}]: deviceId listed twice.`;
    seen.add(id);
  }
  return null;
}

/** Exactly a v1 keyring body: right fields, types and sizes, unique device ids, nothing extra. */
export function isSyncKeyring(x: unknown): x is SyncKeyring {
  try {
    return keyringProblem(x) === null;
  } catch {
    return false;
  }
}

/** isSyncKeyring that says why: throws `bad_body` with the first problem. */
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

/* ------------------------------------------------------------------ */
/* Decisions (any enrolled device to the runner, signed)               */
/* ------------------------------------------------------------------ */

export type SyncDecisionValue = 'approve_once' | 'deny';

/** RelayDecision with the sync tag and `deviceId`. The whole decision item is sealed, so the reason travels as plain text inside it. */
export interface SyncDecision {
  v: typeof SYNC_DECISION_TAG;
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
  /** The same, made with the device's PayKey (Face ID). Needed to approve a payment from a phone. */
  payProof?: string;
}

const SYNC_DECISION_KEYS = ['approvalId', 'cardDigest', 'decision', 'decisionId', 'deviceId', 'issuedAt', 'reason', 'requestId', 'v'];

/** Exactly a v1 sync decision: every required field, right types and sizes, nothing extra. */
export function isSyncDecision(x: unknown): x is SyncDecision {
  if (!plainObject(x)) return false;
  const keys = definedKeys(x);
  if (!keys.every((k) => SYNC_DECISION_KEYS.includes(k))) return false;
  if (x.reason !== undefined && (typeof x.reason !== 'string' || x.reason.length > RELAY_MAX_REASON_CHARS)) return false;
  return x.v === SYNC_DECISION_TAG &&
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
    const bytes = canonicalBytes(decision);
    const out: SignedSyncDecision = {
      decision,
      signature: base64urlEncode(new Uint8Array(await subtle().sign(ECDSA_SHA256, signKey, bytes))),
    };
    if (payKey) out.payProof = base64urlEncode(new Uint8Array(await subtle().sign(ECDSA_SHA256, payKey, bytes)));
    return out;
  });
}

/** Build and sign a decision: fills in the tag, a fresh decisionId and issuedAt. */
export async function createSignedSyncDecision(
  signKey: SyncCryptoKey,
  fields: {
    approvalId: string;
    requestId: string;
    decision: SyncDecisionValue;
    cardDigest: string;
    deviceId: string;
    reason?: string;
    now?: number;
    /** For test vectors only. */
    decisionId?: string;
  },
  payKey?: SyncCryptoKey,
): Promise<SignedSyncDecision> {
  const decision: SyncDecision = {
    v: SYNC_DECISION_TAG,
    approvalId: fields.approvalId,
    requestId: fields.requestId,
    decision: fields.decision,
    cardDigest: fields.cardDigest,
    deviceId: fields.deviceId,
    decisionId: fields.decisionId ?? base64urlEncode(randomBytes(16)),
    issuedAt: fields.now ?? Date.now(),
  };
  if (fields.reason !== undefined) decision.reason = fields.reason;
  return signSyncDecision(signKey, decision, payKey);
}

async function verifyOver(publicKey: string, sig: string, decision: SyncDecision): Promise<boolean> {
  try {
    const key = await importSignPublic(publicKey);
    return await subtle().verify(ECDSA_SHA256, key, base64urlDecode(sig), canonicalBytes(decision));
  } catch {
    return false;
  }
}

/** True only for a well-formed signed decision whose `signature` verifies against this raw ECDSA public key. */
export async function verifySyncDecisionSignature(signPublicKey: string, signed: SignedSyncDecision): Promise<boolean> {
  if (!isSignedSyncDecision(signed)) return false;
  return verifyOver(signPublicKey, signed.signature, signed.decision);
}

/** True only when `payProof` is present and verifies against this raw PayKey. */
export async function verifyPayProof(payPublicKey: string, signed: SignedSyncDecision): Promise<boolean> {
  if (!isSignedSyncDecision(signed) || signed.payProof === undefined) return false;
  return verifyOver(payPublicKey, signed.payProof, signed.decision);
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
  /** The roster from the current keyring (never the server's devices table). */
  roster: readonly SyncRosterEntry[];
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
  | 'payment_needs_desktop'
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
 *   1. well-formed                                       malformed
 *   2. the device is in the roster, and not revoked      not_enrolled / revoked_device
 *   3. the signature verifies with its roster key        bad_signature
 *   4. the decisionId is new                             replayed
 *   5. the approval is still pending                     not_pending
 *   6. it names the approval and request                 wrong_approval
 *   7. (relay: "sealed for this phone") -- any roster device may answer, so check 2 covers it
 *   8. cardDigest is exactly what was written            digest_mismatch
 *   9. the approval's window is still open               expired
 *  10. issuedAt is at most 2 minutes ahead of now        future_dated
 *  11. issuedAt is not before the approval (2 min slack) before_window
 *  12. approving a payment needs a phone's PayKey:       payment_needs_desktop
 *      a payProof that verifies against that roster      (bad_pay_proof when a phone
 *      entry's `pay` key. Another desktop (or a browser   sent a proof that fails)
 *      or the cloud) can never approve one in Phase 1.
 *
 * A deny is accepted from any roster device: saying no from anywhere is safe.
 */
export async function acceptSyncDecision(input: AcceptSyncDecisionInput): Promise<AcceptSyncDecisionResult> {
  const no = (reason: SyncDecisionRejection): AcceptSyncDecisionResult => ({ ok: false, reason });
  if (!isSignedSyncDecision(input.signed)) return no('malformed');
  const signed = input.signed;
  const d = signed.decision;

  const listed = Array.isArray(input.roster) ? input.roster.find((r) => r && r.deviceId === d.deviceId) : undefined;
  if (!listed || rosterProblem(listed) !== null) return no('not_enrolled');
  if (listed.revokedAt !== undefined) return no('revoked_device');
  const device = listed;
  if (!(await verifyOver(device.sign, signed.signature, d))) return no('bad_signature');
  if (input.seenDecisionIds.has(d.decisionId)) return no('replayed');

  const sent = input.sent;
  if (!input.pending || !sent) return no('not_pending');
  if (sent.approvalId !== d.approvalId || sent.requestId !== d.requestId) return no('wrong_approval');
  if (sent.digest !== d.cardDigest) return no('digest_mismatch');

  if (input.now > sent.expiresAt || d.issuedAt > sent.expiresAt) return no('expired');
  if (d.issuedAt > input.now + RELAY_CLOCK_SKEW_MS) return no('future_dated');
  if (d.issuedAt < sent.createdAt - RELAY_CLOCK_SKEW_MS) return no('before_window');

  const payment = d.decision === 'approve_once' && sent.money;
  if (payment) {
    if (device.kind !== 'phone' || device.pay === undefined || signed.payProof === undefined) return no('payment_needs_desktop');
    if (!(await verifyOver(device.pay, signed.payProof, d))) return no('bad_pay_proof');
  }

  return { ok: true, decision: d, device, payment };
}
