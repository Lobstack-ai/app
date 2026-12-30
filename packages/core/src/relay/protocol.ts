/*
 * APPROVE FROM YOUR PHONE -- THE CRYPTOGRAPHY.
 *
 * lobstack.ai is a post office for waiting approval cards. The computer seals
 * each card so only a paired phone can open it; the phone signs its answer so
 * only a paired phone can give one. The relay carries both and can read or
 * forge neither. The wire contract (tables, routes, pairing, push) is
 * docs/specs/relay-protocol.md; this file is everything that has to be the
 * same byte for byte on both ends.
 *
 * ONE FILE, NO IMPORTS, ON PURPOSE. The identical file runs in the daemon
 * (Node 22), in the phone page and its service worker (a browser), and on the
 * website's server (Next.js), which copies it verbatim. So it uses only
 * `globalThis.crypto` (WebCrypto), TextEncoder/TextDecoder and plain
 * TypeScript: no Buffer, no node:crypto, no dependencies. Both sides pin the
 * same test vectors (./vectors.json); if either copy drifts, a vector fails.
 *
 * FORMATS, fixed for version 1:
 *   - Binary is base64url without padding, everywhere.
 *   - Public keys are raw uncompressed P-256 points (65 bytes, 0x04 || X || Y),
 *     base64url: 87 characters. Short enough for a QR code, and WebCrypto
 *     imports them directly. Private keys, where they are stored at all, are
 *     JWK (the computer keeps its ECDH key in the vault; the phone keeps
 *     non-extractable CryptoKeys in IndexedDB and never exports them).
 *   - Everything signed, MACed or digested is canonical JSON (below).
 *   - A sealed message is the string `v1.<nonce>.<ciphertext+tag>`.
 *   - Times are integer milliseconds since the Unix epoch.
 */

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

export const RELAY_PROTOCOL_VERSION = 1 as const;
/** HKDF salt. Fixed and versioned: a v2 changes it, and v1 keys cannot open v2 messages. */
export const RELAY_HKDF_SALT = 'lobstack-relay-v1';
/** HKDF info for the key that seals cards (computer to phone). */
export const RELAY_INFO_CARD = 'lobstack-relay-v1/card';
/** HKDF info for the key that seals deny reasons (phone to computer). */
export const RELAY_INFO_REASON = 'lobstack-relay-v1/reason';
/** Signed into every decision, so a phone signature over anything else is never a decision. */
export const RELAY_DECISION_TAG = 'lobstack-relay-v1/decision' as const;

/** Detail (diff or arguments) is capped at this many bytes of its canonical JSON encoding. */
export const RELAY_MAX_DETAIL_BYTES = 64 * 1024;
/** Heading, target and bot name are each capped at this many encoded bytes. */
export const RELAY_MAX_FIELD_BYTES = 4 * 1024;
/** At most this many "what's new" lines, each at most RELAY_MAX_NEW_LINE_BYTES encoded. */
export const RELAY_MAX_NEW_LINES = 8;
export const RELAY_MAX_NEW_LINE_BYTES = 512;
/** Longest sealed card string a relay accepts (the largest capped card is about 110 000). */
export const RELAY_MAX_SEALED_CHARS = 131_072;
/** Longest deny reason, in characters, before sealing. */
export const RELAY_MAX_REASON_CHARS = 1_000;
/** Longest sealed reason string. */
export const RELAY_MAX_SEALED_REASON_CHARS = 8_192;
/** A decision may be dated at most this far ahead of the computer's clock, or behind the card. */
export const RELAY_CLOCK_SKEW_MS = 2 * 60_000;
/** The longest a card may wait on the phone ("until the run ends" is this, and withdrawn sooner). */
export const RELAY_MAX_WINDOW_MS = 24 * 60 * 60_000;

/** What the phone shows when it cannot open a card in time. */
export const LOCK_SCREEN_FALLBACK = 'An agent needs a decision';
export const LOCK_SCREEN_MAX_CHARS = 80;

/** How long a card waits for the phone. Default '1h'. */
export type RelayWindow = '15m' | '1h' | '4h' | 'run';
export const RELAY_WINDOWS: readonly RelayWindow[] = ['15m', '1h', '4h', 'run'];
export const RELAY_DEFAULT_WINDOW: RelayWindow = '1h';

/** When a card sent at `createdAt` stops being answerable from the phone. */
export function relayExpiry(window: RelayWindow, createdAt: number): number {
  const ms = window === '15m' ? 15 * 60_000 : window === '1h' ? 60 * 60_000 : window === '4h' ? 4 * 60 * 60_000 : RELAY_MAX_WINDOW_MS;
  return createdAt + ms;
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export type RelayErrorCode =
  | 'bad_input'
  | 'bad_encoding'
  | 'bad_key'
  | 'open_failed'
  | 'bad_card';

export class RelayError extends Error {
  readonly code: RelayErrorCode;
  constructor(code: RelayErrorCode, message: string) {
    super(message);
    this.name = 'RelayError';
    this.code = code;
  }
}

/* ------------------------------------------------------------------ */
/* Bytes and base64url                                                 */
/* ------------------------------------------------------------------ */

/** ArrayBuffer-backed bytes: what WebCrypto's BufferSource accepts under every lib setting. */
type Bytes = Uint8Array<ArrayBuffer>;
/** A WebCrypto key, typed from the runtime's own `crypto` so this compiles with DOM or Node types. */
export type RelayCryptoKey = Parameters<typeof globalThis.crypto.subtle.sign>[1];

function subtle(): typeof globalThis.crypto.subtle {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new RelayError('bad_input', 'WebCrypto is not available here (a secure context is required).');
  return c.subtle;
}

function copyBytes(src: ArrayLike<number>): Bytes {
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i += 1) out[i] = src[i] as number;
  return out;
}

function randomBytes(n: number): Bytes {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export function utf8(s: string): Bytes {
  return copyBytes(new TextEncoder().encode(s));
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64URL_RE = /^[A-Za-z0-9_-]*$/;

export function base64urlEncode(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = ((bytes[i] as number) << 16) | ((bytes[i + 1] as number) << 8) | (bytes[i + 2] as number);
    out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]! + B64URL[(n >> 6) & 63]! + B64URL[n & 63]!;
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = (bytes[i] as number) << 16;
    out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]!;
  } else if (rest === 2) {
    const n = ((bytes[i] as number) << 16) | ((bytes[i + 1] as number) << 8);
    out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]! + B64URL[(n >> 6) & 63]!;
  }
  return out;
}

/** Strict: no padding, no whitespace, no standard-base64 characters, no stray bits. */
export function base64urlDecode(s: string): Bytes {
  if (typeof s !== 'string' || !B64URL_RE.test(s) || s.length % 4 === 1) {
    throw new RelayError('bad_encoding', 'Not unpadded base64url.');
  }
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i += 1) {
    acc = (acc << 6) | B64URL.indexOf(s[i] as string);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o] = (acc >> bits) & 0xff;
      o += 1;
    }
  }
  if (bits > 0 && (acc & ((1 << bits) - 1)) !== 0) {
    throw new RelayError('bad_encoding', 'Non-canonical base64url (stray bits).');
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Canonical JSON                                                      */
/* ------------------------------------------------------------------ */

/**
 * The one encoding used for everything signed, MACed or digested.
 *
 *   - Object keys sorted by UTF-16 code units (JavaScript's default sort).
 *   - No whitespace.
 *   - Strings as JSON.stringify writes them.
 *   - Numbers must be safe integers (no floats, so no formatting disputes).
 *   - A key whose value is `undefined` is left out, as JSON.stringify does.
 *   - null, booleans, arrays and plain objects as usual. Anything else throws.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new RelayError('bad_input', 'Canonical JSON allows only safe integers.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => {
      if (v === undefined) throw new RelayError('bad_input', 'Canonical JSON arrays cannot hold undefined.');
      return canonicalJson(v);
    }).join(',')}]`;
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new RelayError('bad_input', 'Canonical JSON takes plain objects only.');
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new RelayError('bad_input', `Canonical JSON cannot encode a ${typeof value}.`);
}

export function canonicalBytes(value: unknown): Bytes {
  return utf8(canonicalJson(value));
}

async function sha256(bytes: Bytes): Promise<Bytes> {
  return new Uint8Array(await subtle().digest('SHA-256', bytes));
}

/* ------------------------------------------------------------------ */
/* Keys                                                                */
/* ------------------------------------------------------------------ */

/** A P-256 private key as JWK. Only the fields v1 uses. */
export interface RelayPrivateJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
  d: string;
}

/** The computer's key: ECDH P-256. `publicKey` is raw base64url. */
export interface ComputerKeys {
  ecdh: RelayCryptoKey;
  publicKey: string;
}

/** A phone's public half, as the relay stores it and the computer pins it. */
export interface PhonePublicKeys {
  /** ECDH P-256, raw base64url. The computer seals to it. */
  ecdh: string;
  /** ECDSA P-256, raw base64url. The computer verifies decisions with it. */
  sign: string;
}

/** A phone's keys: ECDH to open cards and seal reasons, ECDSA to sign decisions. */
export interface PhoneKeys {
  ecdh: RelayCryptoKey;
  sign: RelayCryptoKey;
  publicKeys: PhonePublicKeys;
}

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDSA_SHA256 = { name: 'ECDSA', hash: 'SHA-256' } as const;
const RAW_POINT_RE = /^[A-Za-z0-9_-]{87}$/;

async function exportRaw(key: RelayCryptoKey): Promise<string> {
  return base64urlEncode(new Uint8Array(await subtle().exportKey('raw', key)));
}

function rawFromJwk(jwk: RelayPrivateJwk): string {
  const x = base64urlDecode(jwk.x);
  const y = base64urlDecode(jwk.y);
  if (x.length !== 32 || y.length !== 32) throw new RelayError('bad_key', 'Not a P-256 JWK.');
  const raw = new Uint8Array(65);
  raw[0] = 4;
  raw.set(x, 1);
  raw.set(y, 33);
  return base64urlEncode(raw);
}

function checkJwk(jwk: RelayPrivateJwk): void {
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.d !== 'string') {
    throw new RelayError('bad_key', 'Expected a P-256 private JWK.');
  }
}

function pickJwk(j: { kty?: string; crv?: string; x?: string; y?: string; d?: string }): RelayPrivateJwk {
  if (j.kty !== 'EC' || j.crv !== 'P-256' || !j.x || !j.y || !j.d) throw new RelayError('bad_key', 'Export did not give a P-256 private JWK.');
  return { kty: 'EC', crv: 'P-256', x: j.x, y: j.y, d: j.d };
}

/** Import a raw public point for ECDH. Throws `bad_key` for anything that is not a point on P-256. */
export async function importEcdhPublic(raw: string): Promise<RelayCryptoKey> {
  if (!RAW_POINT_RE.test(raw)) throw new RelayError('bad_key', 'A public key is 87 base64url characters.');
  try {
    return await subtle().importKey('raw', base64urlDecode(raw), ECDH, true, []);
  } catch {
    throw new RelayError('bad_key', 'Not a P-256 public key.');
  }
}

/** Import a raw public point for ECDSA verification. */
export async function importSignPublic(raw: string): Promise<RelayCryptoKey> {
  if (!RAW_POINT_RE.test(raw)) throw new RelayError('bad_key', 'A public key is 87 base64url characters.');
  try {
    return await subtle().importKey('raw', base64urlDecode(raw), ECDSA, true, ['verify']);
  } catch {
    throw new RelayError('bad_key', 'Not a P-256 public key.');
  }
}

/** A new computer key. Extractable, because the daemon stores it in the vault (see exportComputerKeys). */
export async function generateComputerKeys(): Promise<ComputerKeys> {
  const pair = (await subtle().generateKey(ECDH, true, ['deriveBits'])) as { privateKey: RelayCryptoKey; publicKey: RelayCryptoKey };
  return { ecdh: pair.privateKey, publicKey: await exportRaw(pair.publicKey) };
}

export async function exportComputerKeys(keys: ComputerKeys): Promise<RelayPrivateJwk> {
  return pickJwk(await subtle().exportKey('jwk', keys.ecdh));
}

export async function importComputerKeys(jwk: RelayPrivateJwk): Promise<ComputerKeys> {
  checkJwk(jwk);
  try {
    const ecdh = await subtle().importKey('jwk', { ...jwk, ext: true }, ECDH, true, ['deriveBits']);
    return { ecdh, publicKey: rawFromJwk(jwk) };
  } catch (e) {
    if (e instanceof RelayError) throw e;
    throw new RelayError('bad_key', 'Could not import the computer key.');
  }
}

/**
 * A new phone key set. Non-extractable by default: the private halves can be
 * used by the page but never read out of it. CryptoKey objects survive
 * IndexedDB's structured clone, which is how the phone keeps them.
 */
export async function generatePhoneKeys(opts: { extractable?: boolean } = {}): Promise<PhoneKeys> {
  const ext = opts.extractable === true;
  const e = (await subtle().generateKey(ECDH, ext, ['deriveBits'])) as { privateKey: RelayCryptoKey; publicKey: RelayCryptoKey };
  const s = (await subtle().generateKey(ECDSA, ext, ['sign', 'verify'])) as { privateKey: RelayCryptoKey; publicKey: RelayCryptoKey };
  return {
    ecdh: e.privateKey,
    sign: s.privateKey,
    publicKeys: { ecdh: await exportRaw(e.publicKey), sign: await exportRaw(s.publicKey) },
  };
}

/** Import a phone key set from JWKs. For tests and vectors; the real phone never exports its keys. */
export async function importPhoneKeys(
  jwks: { ecdh: RelayPrivateJwk; sign: RelayPrivateJwk },
  opts: { extractable?: boolean } = {},
): Promise<PhoneKeys> {
  checkJwk(jwks.ecdh);
  checkJwk(jwks.sign);
  const ext = opts.extractable === true;
  try {
    const ecdh = await subtle().importKey('jwk', { ...jwks.ecdh, ext: true }, ECDH, ext, ['deriveBits']);
    const sign = await subtle().importKey('jwk', { ...jwks.sign, ext: true }, ECDSA, ext, ['sign']);
    return { ecdh, sign, publicKeys: { ecdh: rawFromJwk(jwks.ecdh), sign: rawFromJwk(jwks.sign) } };
  } catch (e) {
    if (e instanceof RelayError) throw e;
    throw new RelayError('bad_key', 'Could not import the phone keys.');
  }
}

/* ------------------------------------------------------------------ */
/* Ids                                                                 */
/* ------------------------------------------------------------------ */

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Approval, phone, pairing, decision and card ids: 1-64 of [A-Za-z0-9_-]. Never contains "|". */
export function isRelayId(v: unknown): v is string {
  return typeof v === 'string' && ID_RE.test(v);
}

function requireId(v: unknown, what: string): string {
  if (!isRelayId(v)) throw new RelayError('bad_input', `${what} must be 1-64 characters of [A-Za-z0-9_-].`);
  return v;
}

/** A fresh random id: 16 bytes, base64url (22 characters). Used for decision ids. */
export function newRelayId(): string {
  return base64urlEncode(randomBytes(16));
}

/* ------------------------------------------------------------------ */
/* Pairing                                                             */
/* ------------------------------------------------------------------ */

const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const MAC_RE = /^[A-Za-z0-9_-]{43}$/;

/** The one-time pairing secret: 32 random bytes, base64url (43 characters). Lives only in the QR fragment. */
export function newPairingSecret(): string {
  return base64urlEncode(randomBytes(32));
}

async function hmacKey(secret: string, usage: 'sign' | 'verify'): Promise<RelayCryptoKey> {
  if (!SECRET_RE.test(secret)) throw new RelayError('bad_input', 'A pairing secret is 43 base64url characters.');
  return subtle().importKey('raw', base64urlDecode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

function phoneKeysObject(k: PhonePublicKeys): PhonePublicKeys {
  if (!k || !RAW_POINT_RE.test(k.ecdh) || !RAW_POINT_RE.test(k.sign)) {
    throw new RelayError('bad_input', 'Phone public keys are two 87-character base64url points.');
  }
  return { ecdh: k.ecdh, sign: k.sign };
}

/**
 * HMAC-SHA256(secret, canonical {ecdh, sign}), base64url.
 *
 * The phone sends this with its public keys. The relay never saw the secret
 * (it rides after the `#`), so it cannot swap in keys of its own.
 */
export async function pairingMac(secret: string, phonePublicKeys: PhonePublicKeys): Promise<string> {
  const key = await hmacKey(secret, 'sign');
  const mac = await subtle().sign('HMAC', key, canonicalBytes(phoneKeysObject(phonePublicKeys)));
  return base64urlEncode(new Uint8Array(mac));
}

/** Constant-time check of a pairing MAC. False for anything malformed. */
export async function verifyPairingMac(secret: string, phonePublicKeys: PhonePublicKeys, mac: string): Promise<boolean> {
  if (typeof mac !== 'string' || !MAC_RE.test(mac)) return false;
  try {
    const key = await hmacKey(secret, 'verify');
    return await subtle().verify('HMAC', key, base64urlDecode(mac), canonicalBytes(phoneKeysObject(phonePublicKeys)));
  } catch {
    return false;
  }
}

/** Crockford base32. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * The six-character code both screens show, as `XXX-XXX`.
 *
 * SHA-256 of canonical {computer, phone: {ecdh, sign}}; the first 30 bits,
 * five at a time, as Crockford base32. Both keys go in, so a swapped key on
 * either side shows a different code.
 */
export async function pairingCode(computerPublicKey: string, phonePublicKeys: PhonePublicKeys): Promise<string> {
  if (!RAW_POINT_RE.test(computerPublicKey)) throw new RelayError('bad_input', 'The computer public key is 87 base64url characters.');
  const h = await sha256(canonicalBytes({ computer: computerPublicKey, phone: phoneKeysObject(phonePublicKeys) }));
  const n = (((h[0] as number) << 24) | ((h[1] as number) << 16) | ((h[2] as number) << 8) | (h[3] as number)) >>> 2;
  let s = '';
  for (let i = 5; i >= 0; i -= 1) s += CROCKFORD[(n >>> (i * 5)) & 31];
  return `${s.slice(0, 3)}-${s.slice(3)}`;
}

export interface PairingInvite {
  pairingId: string;
  secret: string;
  computerPublicKey: string;
}

/** `<base>/approve/pair#p=<id>&s=<secret>&k=<computer key>`. Nothing after `#` reaches a server. */
export function pairingUrl(base: string, invite: PairingInvite): string {
  requireId(invite.pairingId, 'pairingId');
  if (!SECRET_RE.test(invite.secret)) throw new RelayError('bad_input', 'Bad pairing secret.');
  if (!RAW_POINT_RE.test(invite.computerPublicKey)) throw new RelayError('bad_input', 'Bad computer key.');
  return `${base.replace(/\/+$/, '')}/approve/pair#p=${invite.pairingId}&s=${invite.secret}&k=${invite.computerPublicKey}`;
}

/** Read the fragment of a pairing URL (with or without the leading `#`). Null when anything is missing or malformed. */
export function parsePairingFragment(fragment: string): PairingInvite | null {
  const parts = new Map<string, string>();
  for (const kv of fragment.replace(/^#/, '').split('&')) {
    const eq = kv.indexOf('=');
    if (eq > 0) parts.set(kv.slice(0, eq), kv.slice(eq + 1));
  }
  const pairingId = parts.get('p') ?? '';
  const secret = parts.get('s') ?? '';
  const computerPublicKey = parts.get('k') ?? '';
  if (!isRelayId(pairingId) || !SECRET_RE.test(secret) || !RAW_POINT_RE.test(computerPublicKey)) return null;
  return { pairingId, secret, computerPublicKey };
}

/* ------------------------------------------------------------------ */
/* Pairing by typed code                                               */
/* ------------------------------------------------------------------ */

/** How long a pairing slot stays open: long enough to add the page to an iPhone's Home Screen and log in there. */
export const RELAY_PAIRING_TTL_MS = 15 * 60_000;
/** Characters in a typed pairing code, shown as `XXXX-XXXX`. 40 bits. */
export const RELAY_SHORT_CODE_CHARS = 8;
const SHORT_CODE_RE = /^[0-9A-HJKMNP-TV-Z]{8}$/;

/**
 * A code a person can type, for a phone that cannot scan the QR code (the
 * iPhone Home Screen app has no way to receive one). Eight Crockford base32
 * characters from 40 random bits, shown as `XXXX-XXXX`. The relay makes it and
 * keeps only its hash.
 */
export function newPairingShortCode(): string {
  // 40 bits fit a double exactly; no BigInt, so the site's ES2017 build takes this file as it is.
  let n = 0;
  for (const x of randomBytes(5)) n = n * 256 + x;
  let s = '';
  for (let i = 7; i >= 0; i -= 1) s += CROCKFORD[Math.floor(n / 2 ** (i * 5)) % 32];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/**
 * What a person typed, as the eight characters the code was made of, or null.
 * Crockford's reading rules: case, spaces and dashes do not matter; O reads as
 * 0, and I and L read as 1.
 */
export function normalizePairingShortCode(input: string): string | null {
  if (typeof input !== 'string' || input.length > 32) return null;
  const s = input.toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return SHORT_CODE_RE.test(s) ? s : null;
}

/** `XXXX-XXXX` for display. Null when it is not a code. */
export function formatPairingShortCode(input: string): string | null {
  const n = normalizePairingShortCode(input);
  return n ? `${n.slice(0, 4)}-${n.slice(4)}` : null;
}

/**
 * The pairing secret when the phone typed the code instead of scanning:
 * SHA-256(canonical {code, pairingId, v}), base64url. Both sides compute it, and
 * it takes the QR secret's place in `pairingMac`.
 *
 * The relay sees the code when the phone looks it up, so unlike the QR secret
 * this one does not keep the relay out on its own: the six-character code both
 * screens show, confirmed on the computer, is what does.
 */
export async function pairingShortCodeSecret(pairingId: string, code: string): Promise<string> {
  requireId(pairingId, 'pairingId');
  const n = normalizePairingShortCode(code);
  if (!n) throw new RelayError('bad_input', 'A pairing code is eight characters.');
  const h = await sha256(canonicalBytes({ code: n, pairingId, v: 'lobstack-relay-v1/short-code' }));
  return base64urlEncode(h);
}

/* ------------------------------------------------------------------ */
/* The channel: one key pair per computer-phone pair                   */
/* ------------------------------------------------------------------ */

/** The two AES-256-GCM keys a computer and one phone share. Either side derives the same pair. */
export interface RelayChannel {
  card: RelayCryptoKey;
  reason: RelayCryptoKey;
}

/**
 * ECDH(mine, theirs) -> 32-byte shared secret -> HKDF-SHA256(salt
 * "lobstack-relay-v1") twice: info "lobstack-relay-v1/card" for cards,
 * "lobstack-relay-v1/reason" for deny reasons. Distinct keys, so a sealed
 * reason can never be passed off as a card or the reverse.
 */
export async function deriveRelayChannel(myEcdhPrivate: RelayCryptoKey, theirEcdhPublic: string): Promise<RelayChannel> {
  const pub = await importEcdhPublic(theirEcdhPublic);
  const shared = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: pub }, myEcdhPrivate, 256));
  const ikm = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const derive = (info: string) =>
    subtle().deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: utf8(RELAY_HKDF_SALT), info: utf8(info) },
      ikm,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  return { card: await derive(RELAY_INFO_CARD), reason: await derive(RELAY_INFO_REASON) };
}

const SEALED_RE = /^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,})$/;

async function seal(key: RelayCryptoKey, plaintext: Bytes, aad: string, nonce?: Uint8Array): Promise<string> {
  const iv = nonce ? copyBytes(nonce) : randomBytes(12);
  if (iv.length !== 12) throw new RelayError('bad_input', 'A nonce is 12 bytes.');
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: utf8(aad), tagLength: 128 }, key, plaintext);
  return `v1.${base64urlEncode(iv)}.${base64urlEncode(new Uint8Array(ct))}`;
}

async function open(key: RelayCryptoKey, sealed: string, aad: string): Promise<Bytes> {
  const m = typeof sealed === 'string' ? SEALED_RE.exec(sealed) : null;
  if (!m) throw new RelayError('open_failed', 'Not a sealed v1 message.');
  try {
    const pt = await subtle().decrypt(
      { name: 'AES-GCM', iv: base64urlDecode(m[1] as string), additionalData: utf8(aad), tagLength: 128 },
      key,
      base64urlDecode(m[2] as string),
    );
    return new Uint8Array(pt);
  } catch {
    throw new RelayError('open_failed', 'The message did not open: wrong key, wrong card, or altered.');
  }
}

/** Associated data for a card: `approvalId|phoneId`. */
export function cardAad(approvalId: string, phoneId: string): string {
  return `${requireId(approvalId, 'approvalId')}|${requireId(phoneId, 'phoneId')}`;
}

/** Associated data for a deny reason: `reason|approvalId|phoneId`. */
export function reasonAad(approvalId: string, phoneId: string): string {
  return `reason|${requireId(approvalId, 'approvalId')}|${requireId(phoneId, 'phoneId')}`;
}

/* ------------------------------------------------------------------ */
/* Cards                                                               */
/* ------------------------------------------------------------------ */

/** The plaintext of a sealed card. Only a paired phone ever sees this. */
export interface RelayCard {
  v: 1;
  approvalId: string;
  requestId: string;
  runId: string;
  botName: string;
  /** The approval kind: 'shell', 'write', 'mcp', 'url', ... */
  kind: string;
  /** One line, the approval's intention: "Send an email to 3 recipients". */
  heading: string;
  /** The command, path or tool. */
  target: string;
  /** The diff or arguments. Capped; see `truncated`. */
  detail: string;
  /** Short lines saying what differs from calls approved before. */
  whatsNew: string[];
  /** A money connector. The phone shows it and cannot approve it. */
  money: boolean;
  createdAt: number;
  expiresAt: number;
  /** Something was cut to fit. The phone says so and asks for a second tap to approve. */
  truncated: boolean;
  /** 16 random bytes, so the card's digest cannot be used to confirm a guessed card. */
  salt: string;
}

export type RelayCardInput = Omit<RelayCard, 'v' | 'truncated' | 'salt'> & { salt?: string };

function encodedLength(s: string): number {
  return utf8(JSON.stringify(s)).length;
}

/** Cut `s` (at a code point) so its JSON encoding fits in `max` bytes. */
function fit(s: string, max: number): { value: string; cut: boolean } {
  if (encodedLength(s) <= max) return { value: s, cut: false };
  // Every code point costs at least one byte, so at most `max` of them fit:
  // look only at a prefix, dropping its last code point in case the cut split a pair.
  const cps = Array.from(s.slice(0, 2 * max + 2));
  if (s.length > 2 * max + 2) cps.pop();
  let lo = 0;
  let hi = Math.min(cps.length, max);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (encodedLength(cps.slice(0, mid).join('')) <= max) lo = mid;
    else hi = mid - 1;
  }
  return { value: cps.slice(0, lo).join(''), cut: true };
}

function requireString(v: unknown, what: string): string {
  if (typeof v !== 'string') throw new RelayError('bad_input', `${what} must be a string.`);
  return v;
}

function requireTime(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new RelayError('bad_input', `${what} must be integer milliseconds.`);
  return v;
}

/**
 * Cap a card and give it a salt. Call once per approval; seal the result to
 * each phone. The digest is the same for every phone, and it is what the
 * phone's decision must name.
 */
export async function prepareCard(input: RelayCardInput): Promise<{ card: RelayCard; digest: string }> {
  let truncated = false;
  const field = (v: unknown, what: string, max: number): string => {
    const r = fit(requireString(v, what), max);
    truncated ||= r.cut;
    return r.value;
  };
  const requestId = requireString(input.requestId, 'requestId');
  if (requestId.length < 1 || requestId.length > 256) throw new RelayError('bad_input', 'requestId must be 1-256 characters.');
  if (!Array.isArray(input.whatsNew)) throw new RelayError('bad_input', 'whatsNew must be an array of strings.');
  if (input.whatsNew.length > RELAY_MAX_NEW_LINES) truncated = true;
  const whatsNew = input.whatsNew.slice(0, RELAY_MAX_NEW_LINES).map((l, i) => field(l, `whatsNew[${i}]`, RELAY_MAX_NEW_LINE_BYTES));
  if (typeof input.money !== 'boolean') throw new RelayError('bad_input', 'money must be a boolean.');
  const createdAt = requireTime(input.createdAt, 'createdAt');
  const expiresAt = requireTime(input.expiresAt, 'expiresAt');
  if (expiresAt <= createdAt || expiresAt - createdAt > RELAY_MAX_WINDOW_MS) {
    throw new RelayError('bad_input', 'expiresAt must be after createdAt and within 24 hours of it.');
  }
  const salt = input.salt ?? base64urlEncode(randomBytes(16));
  if (!/^[A-Za-z0-9_-]{22}$/.test(salt)) throw new RelayError('bad_input', 'salt is 16 bytes of base64url.');
  const card: RelayCard = {
    v: 1,
    approvalId: requireId(input.approvalId, 'approvalId'),
    requestId,
    runId: requireId(input.runId, 'runId'),
    botName: field(input.botName, 'botName', RELAY_MAX_FIELD_BYTES),
    kind: field(input.kind, 'kind', 64),
    heading: field(input.heading, 'heading', RELAY_MAX_FIELD_BYTES),
    target: field(input.target, 'target', RELAY_MAX_FIELD_BYTES),
    detail: field(input.detail, 'detail', RELAY_MAX_DETAIL_BYTES),
    whatsNew,
    money: input.money,
    createdAt,
    expiresAt,
    truncated,
    salt,
  };
  return { card, digest: await cardDigest(card) };
}

/** SHA-256 of the card's canonical JSON, base64url (43 characters). */
export async function cardDigest(card: RelayCard): Promise<string> {
  return base64urlEncode(await sha256(canonicalBytes(card)));
}

const CARD_KEYS = [
  'approvalId', 'botName', 'createdAt', 'detail', 'expiresAt', 'heading', 'kind', 'money',
  'requestId', 'runId', 'salt', 'target', 'truncated', 'v', 'whatsNew',
].join(',');

/** Exactly a v1 card: every field, the right types, nothing extra. */
export function isRelayCard(x: unknown): x is RelayCard {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const c = x as Record<string, unknown>;
  if (Object.keys(c).sort().join(',') !== CARD_KEYS) return false;
  const str = (k: string) => typeof c[k] === 'string';
  const int = (k: string) => typeof c[k] === 'number' && Number.isSafeInteger(c[k]);
  return c.v === 1 && isRelayId(c.approvalId) && isRelayId(c.runId) && str('requestId') && str('botName') && str('kind') &&
    str('heading') && str('target') && str('detail') && Array.isArray(c.whatsNew) && (c.whatsNew as unknown[]).every((l) => typeof l === 'string') &&
    typeof c.money === 'boolean' && int('createdAt') && int('expiresAt') && typeof c.truncated === 'boolean' && str('salt');
}

/** Seal a prepared card for one phone. A fresh 12-byte nonce every call; `nonce` is for test vectors only. */
export async function sealCard(channel: RelayChannel, card: RelayCard, phoneId: string, nonce?: Uint8Array): Promise<string> {
  if (!isRelayCard(card)) throw new RelayError('bad_card', 'Seal a card from prepareCard.');
  return seal(channel.card, canonicalBytes(card), cardAad(card.approvalId, phoneId), nonce);
}

/**
 * Open a card on the phone. `approvalId` comes from the relay's row, and the
 * associated data binds the card to it and to this phone: a card moved to
 * another approval or another phone does not open. Returns the card and its
 * digest, which the decision must carry.
 */
export async function openCard(
  channel: RelayChannel,
  sealed: string,
  ids: { approvalId: string; phoneId: string },
): Promise<{ card: RelayCard; digest: string }> {
  const bytes = await open(channel.card, sealed, cardAad(ids.approvalId, ids.phoneId));
  let card: unknown;
  try {
    card = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new RelayError('bad_card', 'The card opened but is not JSON.');
  }
  if (!isRelayCard(card) || card.approvalId !== ids.approvalId) throw new RelayError('bad_card', 'The card opened but is not a v1 card for this approval.');
  return { card, digest: await cardDigest(card) };
}

/* ------------------------------------------------------------------ */
/* Deny reasons (phone to computer)                                    */
/* ------------------------------------------------------------------ */

export async function sealReason(
  channel: RelayChannel,
  reason: string,
  ids: { approvalId: string; phoneId: string },
  nonce?: Uint8Array,
): Promise<string> {
  const text = requireString(reason, 'reason');
  if (text.length > RELAY_MAX_REASON_CHARS) throw new RelayError('bad_input', `A reason is at most ${RELAY_MAX_REASON_CHARS} characters.`);
  return seal(channel.reason, utf8(text), reasonAad(ids.approvalId, ids.phoneId), nonce);
}

export async function openReason(channel: RelayChannel, sealed: string, ids: { approvalId: string; phoneId: string }): Promise<string> {
  const bytes = await open(channel.reason, sealed, reasonAad(ids.approvalId, ids.phoneId));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).slice(0, RELAY_MAX_REASON_CHARS);
  } catch {
    throw new RelayError('open_failed', 'The reason is not UTF-8.');
  }
}

/* ------------------------------------------------------------------ */
/* Decisions (phone to computer, signed)                               */
/* ------------------------------------------------------------------ */

export type RelayDecisionValue = 'approve_once' | 'deny';

export interface RelayDecision {
  v: typeof RELAY_DECISION_TAG;
  approvalId: string;
  requestId: string;
  decision: RelayDecisionValue;
  /** A deny reason sealed with sealReason. Optional. */
  reasonSealed?: string;
  /** The digest of the card the phone opened (openCard). */
  cardDigest: string;
  phoneId: string;
  /** Random, unique per decision; the computer refuses one it has seen. */
  decisionId: string;
  /** The phone's clock, integer ms. */
  issuedAt: number;
}

export interface SignedRelayDecision {
  decision: RelayDecision;
  /** ECDSA P-256 / SHA-256 over canonicalJson(decision): 64 bytes r||s (IEEE P1363), base64url. */
  signature: string;
}

const DECISION_KEYS = ['approvalId', 'cardDigest', 'decision', 'decisionId', 'issuedAt', 'phoneId', 'reasonSealed', 'requestId', 'v'];
const DIGEST_RE = /^[A-Za-z0-9_-]{43}$/;
const SIG_RE = /^[A-Za-z0-9_-]{86}$/;
const SEALED_REASON_RE = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;

/** Exactly a v1 decision: every required field, right types and sizes, nothing extra. */
export function isRelayDecision(x: unknown): x is RelayDecision {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const d = x as Record<string, unknown>;
  const keys = Object.keys(d).filter((k) => d[k] !== undefined);
  if (!keys.every((k) => DECISION_KEYS.includes(k))) return false;
  if (d.reasonSealed !== undefined) {
    if (typeof d.reasonSealed !== 'string' || d.reasonSealed.length > RELAY_MAX_SEALED_REASON_CHARS || !SEALED_REASON_RE.test(d.reasonSealed)) return false;
  }
  return d.v === RELAY_DECISION_TAG &&
    isRelayId(d.approvalId) &&
    typeof d.requestId === 'string' && d.requestId.length >= 1 && d.requestId.length <= 256 &&
    (d.decision === 'approve_once' || d.decision === 'deny') &&
    typeof d.cardDigest === 'string' && DIGEST_RE.test(d.cardDigest) &&
    isRelayId(d.phoneId) &&
    isRelayId(d.decisionId) &&
    typeof d.issuedAt === 'number' && Number.isSafeInteger(d.issuedAt) && d.issuedAt >= 0;
}

export function isSignedRelayDecision(x: unknown): x is SignedRelayDecision {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const s = x as Record<string, unknown>;
  return Object.keys(s).sort().join(',') === 'decision,signature' && isRelayDecision(s.decision) &&
    typeof s.signature === 'string' && SIG_RE.test(s.signature);
}

/** Sign a decision with the phone's ECDSA key. */
export async function signDecision(signKey: RelayCryptoKey, decision: RelayDecision): Promise<SignedRelayDecision> {
  if (!isRelayDecision(decision)) throw new RelayError('bad_input', 'Not a v1 decision.');
  const sig = await subtle().sign(ECDSA_SHA256, signKey, canonicalBytes(decision));
  return { decision, signature: base64urlEncode(new Uint8Array(sig)) };
}

/** Build and sign a decision on the phone: fills in the tag, a fresh decisionId and issuedAt. */
export async function createSignedDecision(
  signKey: RelayCryptoKey,
  fields: {
    approvalId: string;
    requestId: string;
    decision: RelayDecisionValue;
    cardDigest: string;
    phoneId: string;
    reasonSealed?: string;
    now?: number;
  },
): Promise<SignedRelayDecision> {
  const decision: RelayDecision = {
    v: RELAY_DECISION_TAG,
    approvalId: fields.approvalId,
    requestId: fields.requestId,
    decision: fields.decision,
    cardDigest: fields.cardDigest,
    phoneId: fields.phoneId,
    decisionId: newRelayId(),
    issuedAt: fields.now ?? Date.now(),
  };
  if (fields.reasonSealed !== undefined) decision.reasonSealed = fields.reasonSealed;
  return signDecision(signKey, decision);
}

/** True only for a well-formed decision whose signature verifies against this raw ECDSA public key. */
export async function verifyDecisionSignature(signPublicKey: string, signed: SignedRelayDecision): Promise<boolean> {
  if (!isSignedRelayDecision(signed)) return false;
  try {
    const key = await importSignPublic(signPublicKey);
    return await subtle().verify(ECDSA_SHA256, key, base64urlDecode(signed.signature), canonicalBytes(signed.decision));
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Accepting a decision (the daemon)                                   */
/* ------------------------------------------------------------------ */

/** A phone paired on THIS computer, as the computer stored it at pairing. */
export interface PairedPhone {
  phoneId: string;
  publicKeys: PhonePublicKeys;
}

/** What the computer recorded when it sealed a card (it keeps this; the relay never sees it). */
export interface SentCard {
  approvalId: string;
  requestId: string;
  /** From prepareCard. */
  digest: string;
  createdAt: number;
  expiresAt: number;
  money: boolean;
  /** The phones this card was sealed for. */
  phoneIds: readonly string[];
}

export interface AcceptDecisionInput {
  /** As received from the relay. Checked for shape here. */
  signed: unknown;
  /** Phones paired on this computer right now. */
  pairedPhones: readonly PairedPhone[];
  /** The card this computer sent for the decision's approvalId, or null if it has none. */
  sent: SentCard | null;
  /** Whether the approval row is still pending. */
  pending: boolean;
  /** decisionIds already accepted or refused. The caller adds to it; this function does not. */
  seenDecisionIds: ReadonlySet<string>;
  /** The computer's clock, integer ms. */
  now: number;
}

export type DecisionRejection =
  | 'malformed'
  | 'unpaired_phone'
  | 'bad_signature'
  | 'replayed'
  | 'not_pending'
  | 'wrong_approval'
  | 'not_sent_to_phone'
  | 'digest_mismatch'
  | 'expired'
  | 'future_dated'
  | 'before_window'
  | 'payment_needs_desktop';

export type AcceptDecisionResult =
  | { ok: true; decision: RelayDecision; phone: PairedPhone }
  | { ok: false; reason: DecisionRejection };

/**
 * Whether the computer may act on a decision from a phone. No side effects:
 * the caller records the decisionId as seen and calls decideApproval.
 *
 * Every check must pass, in this order:
 *   1. well-formed                                   malformed
 *   2. the phone is paired on this computer          unpaired_phone
 *   3. the signature verifies with that phone's key  bad_signature
 *   4. the decisionId is new                         replayed
 *   5. the approval is still pending                 not_pending
 *   6. it names the card's approval and request      wrong_approval
 *   7. the card was sealed for this phone            not_sent_to_phone
 *   8. cardDigest is exactly what was sealed         digest_mismatch
 *   9. the card's window is still open               expired
 *  10. issuedAt is at most 2 minutes ahead of now    future_dated
 *  11. issuedAt is not before the card (2 min slack) before_window
 *  12. no approving payments from the phone          payment_needs_desktop
 *
 * A deny on a payment card is accepted: saying no from anywhere is safe.
 */
export async function acceptDecision(input: AcceptDecisionInput): Promise<AcceptDecisionResult> {
  const no = (reason: DecisionRejection): AcceptDecisionResult => ({ ok: false, reason });
  if (!isSignedRelayDecision(input.signed)) return no('malformed');
  const signed = input.signed;
  const d = signed.decision;

  const phone = input.pairedPhones.find((p) => p.phoneId === d.phoneId);
  if (!phone) return no('unpaired_phone');
  if (!(await verifyDecisionSignature(phone.publicKeys.sign, signed))) return no('bad_signature');
  if (input.seenDecisionIds.has(d.decisionId)) return no('replayed');

  const sent = input.sent;
  if (!input.pending || !sent) return no('not_pending');
  if (sent.approvalId !== d.approvalId || sent.requestId !== d.requestId) return no('wrong_approval');
  if (!sent.phoneIds.includes(d.phoneId)) return no('not_sent_to_phone');
  if (sent.digest !== d.cardDigest) return no('digest_mismatch');

  if (input.now > sent.expiresAt || d.issuedAt > sent.expiresAt) return no('expired');
  if (d.issuedAt > input.now + RELAY_CLOCK_SKEW_MS) return no('future_dated');
  if (d.issuedAt < sent.createdAt - RELAY_CLOCK_SKEW_MS) return no('before_window');

  if (d.decision === 'approve_once' && sent.money) return no('payment_needs_desktop');

  return { ok: true, decision: d, phone };
}

/* ------------------------------------------------------------------ */
/* The lock screen                                                     */
/* ------------------------------------------------------------------ */

function oneLine(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** "Send an email" -> "send an email"; "GitHub: open a PR" and "API call" are left alone. */
function lowerFirstWord(s: string): string {
  const first = s.split(' ')[0] ?? '';
  return /^[A-Z][a-z]+$/.test(first) ? s[0]!.toLowerCase() + s.slice(1) : s;
}

function clip(s: string, max: number): string {
  const cps = Array.from(s);
  return cps.length <= max ? s : `${cps.slice(0, max - 1).join('').trimEnd()}…`;
}

/**
 * The one line a notification shows: "<Bot> wants to <short action>", at most
 * 80 characters. Built from the bot name, the kind, the target (for a shell
 * command) and the heading -- never the detail or diff.
 */
export function lockScreenLine(card: Pick<RelayCard, 'botName' | 'kind' | 'heading' | 'target'>): string {
  const bot = clip(oneLine(card.botName ?? ''), 24) || 'An agent';
  let action: string;
  const target = oneLine(card.target ?? '');
  const heading = oneLine(card.heading ?? '');
  if (card.kind === 'shell' && target) action = `run ${target}`;
  else if (heading) {
    // "GitHub: open a pull request" reads as "open a pull request on GitHub".
    const m = /^([^:]{1,30}):\s+(.+)$/.exec(heading);
    const verb = (s: string) => lowerFirstWord(s).replace(/[.!]+$/, '');
    action = m ? `${verb(m[2] as string)} on ${m[1] as string}` : verb(heading);
  }
  else if (target) action = `use ${target}`;
  else return LOCK_SCREEN_FALLBACK;
  return clip(`${bot} wants to ${action}`, LOCK_SCREEN_MAX_CHARS);
}
