import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { VaultKeyCandidate } from './launchSecrets.js';
import { log } from './logger.js';
import { serialQueue, type SerialQueue } from './serial.js';

/**
 * Secret storage.
 *
 * Connector credentials never touch the database. The database stores a
 * `credentialRef`; the secret itself lives here, encrypted at rest. A synced or
 * leaked database is then not a breach of the user's API keys.
 *
 * WHERE THE KEY LIVES (2026-10-17)
 *
 * In the desktop app, only in the operating system's credential store. Older
 * builds copied the key there but kept `vault.key` beside the vault "for a
 * downgrade" -- which meant a copied home directory carried both halves, and
 * the keychain protected nothing. Now the shell mints a NEW key that never
 * touches disk, this file re-encrypts every entry under it, and the old key
 * file is overwritten and deleted. If the credential store is unavailable the
 * app still starts, on the key file, and Settings says so (`keySource`).
 *
 * THE ENTRY FORMAT
 *
 *   v1  { iv, tag, data }              AES-256-GCM, no associated data
 *   v2  { v: 2, kid, iv, tag, data }   AES-256-GCM, AAD = `v2|<ref>`
 *
 * The AAD binds a ciphertext to its ref: under v1, anyone able to write the
 * file could move `wallet:A`'s blob to `wallet:B` and it would decrypt. `kid`
 * names the key (a hash, not the key) so an entry can be matched to the right
 * candidate. v1 entries are read, and rewritten as v2 when the vault opens.
 * The FILE's `version` stays 1, deliberately: a build older than this one
 * discards a file whose version it does not know and would then overwrite it
 * on its next write, losing every secret. Kept at 1, an older build merely
 * cannot read v2 entries.
 */
/**
 * Fields of an entry that are kept encrypted but are not secrets to blank out
 * of every log and file: a cardholder's or account holder's name, a SWIFT
 * code. Registering "Dan Fischer" for redaction would rewrite every
 * file that names its author.
 */
export interface VaultFieldOptions {
  plain?: readonly string[];
}

const secretValues = (record: Record<string, string>, opts?: VaultFieldOptions): string[] =>
  Object.entries(record)
    .filter(([k]) => !opts?.plain?.includes(k))
    .map(([, v]) => v);

/**
 * THE INTERFACE IS ASYNCHRONOUS (2026-12-07)
 *
 * Every method returns a promise. Nothing about the file vault needs that: it
 * is here so the vault can later sit behind a broker in the desktop shell
 * (the next step of the vault hardening work), where a read is a round trip to another
 * process and may wait for the person, without touching the callers again.
 *
 * What an implementation must keep, because callers rely on it:
 *
 *  - Calls take effect in the order they were made. A `get` made after a
 *    `put` sees that `put`, whether or not the `put` was awaited first.
 *  - A failed write rejects, and leaves the entry as it was before.
 *  - A `get` never rejects for a missing or undecryptable entry: it resolves
 *    to an empty object.
 *
 * A read-then-write (`get`, change, `put`) is NOT atomic across its awaits.
 * A caller that does one and can be entered twice must keep its own order.
 */
export interface SecretVault {
  /** Store a set of secrets under a reference. Overwrites. */
  put(ref: string, secrets: Record<string, string>, opts?: VaultFieldOptions): Promise<void>;
  /** Read secrets back. Resolves to an empty object when the ref is unknown. */
  get(ref: string, opts?: VaultFieldOptions): Promise<Record<string, string>>;
  /** Forget a reference entirely. */
  remove(ref: string): Promise<void>;
  has(ref: string): Promise<boolean>;
  /**
   * Where the key that encrypts this vault lives, for Settings to state
   * honestly. Absent on an in-memory vault.
   */
  readonly keySource?: VaultKeySource;
  /** Entries no key this daemon holds can open. Zero on a healthy install. */
  readonly unreadable?: number;
}

const updateQueues = new WeakMap<SecretVault, SerialQueue>();

/**
 * Read an entry, decide, and write it back, with no other such update of this
 * vault in between.
 *
 * For the entries more than one thing rewrites in part: a connector's ref
 * holds its token and its sign-in record, and Settings, a finished sign-in and
 * the background token refresh each read it, change their own field and write
 * the whole entry. Before the interface was asynchronous each of those was one
 * uninterrupted step. Run through here they still take turns. A plain `put`
 * that replaces an entry whole does not need this.
 *
 * Not re-entrant: a task must not call `vaultUpdate` on the same vault and
 * wait for it.
 */
export function vaultUpdate<T>(vault: SecretVault, task: () => Promise<T>): Promise<T> {
  let queue = updateQueues.get(vault);
  if (!queue) {
    queue = serialQueue();
    updateQueues.set(vault, queue);
  }
  return queue(task);
}

/**
 * `keychain`: the OS credential store, handed over by the desktop shell.
 * `environment`: `HARNESS_VAULT_KEY`, set by whoever started the daemon.
 * `file`: `vault.key` beside the vault -- the container, `pnpm dev`, or a
 * desktop app whose credential store was unavailable at launch.
 */
export type VaultKeySource = 'keychain' | 'environment' | 'file';

interface EntryV1 {
  iv: string;
  tag: string;
  data: string;
}
interface EntryV2 extends EntryV1 {
  v: 2;
  kid: string;
}
type Entry = EntryV1 | EntryV2;

interface VaultFile {
  version: 1;
  /** ref -> entry, all base64 */
  entries: Record<string, Entry>;
}

const ALGO = 'aes-256-gcm';

/** A short, stable name for a key. Not the key: a 64-bit hash of it. */
export function keyId(key: Buffer): string {
  return createHash('sha256').update('lobstack-vault-kid\0').update(key).digest('hex').slice(0, 16);
}

const aad = (ref: string): Buffer => Buffer.from(`v2|${ref}`, 'utf8');

function isV2(entry: Entry): entry is EntryV2 {
  return (entry as EntryV2).v === 2;
}

function encrypt(ref: string, secrets: Record<string, string>, key: Buffer): EntryV2 {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key, iv);
  cipher.setAAD(aad(ref));
  const data = Buffer.concat([cipher.update(JSON.stringify(secrets), 'utf8'), cipher.final()]);
  return {
    v: 2,
    kid: keyId(key),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

/** The entry's secrets under this key, or null if this key does not open it. */
function tryDecrypt(ref: string, entry: Entry, key: Buffer): Record<string, string> | null {
  try {
    const decipher = createDecipheriv(ALGO, key, Buffer.from(entry.iv, 'base64'));
    if (isV2(entry)) decipher.setAAD(aad(ref));
    decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
    const out = Buffer.concat([decipher.update(Buffer.from(entry.data, 'base64')), decipher.final()]);
    const parsed: unknown = JSON.parse(out.toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : null;
  } catch {
    return null;
  }
}

/**
 * Write a file so that a crash leaves the old one or the new one, never half.
 *
 * Temp file beside it, fsync, rename over. `writeFileSync` in place truncates
 * first, so a crash or a full disk mid-write used to leave an empty or partial
 * vault -- every secret gone, and the next write would have made it final.
 */
export function writeFileAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    const fd = openSync(tmp, 'w', 0o600);
    try {
      writeSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      chmodSync(tmp, 0o600);
    } catch {
      // Windows ignores POSIX modes; the profile directory's ACLs apply.
    }
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  // The rename is durable once the directory entry is. POSIX only.
  if (process.platform !== 'win32') {
    try {
      const dir = openSync(dirname(path), 'r');
      try {
        fsyncSync(dir);
      } finally {
        closeSync(dir);
      }
    } catch {
      // Not every filesystem lets a directory be opened for this.
    }
  }
}

/**
 * Overwrite a key file, then remove it.
 *
 * The overwrite is a best effort and is described as one: on an SSD or a
 * copy-on-write filesystem (APFS, btrfs) the old blocks may survive it, and a
 * backup or a snapshot taken before this ran still has the key. What it does
 * guarantee is that the file is gone from the live home directory.
 */
function shredFile(path: string): void {
  try {
    const size = statSync(path).size;
    const fd = openSync(path, 'r+');
    try {
      writeSync(fd, randomBytes(Math.max(size, 64)), 0, Math.max(size, 64), 0);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Unwritable is not a reason to keep it.
  }
  unlinkSync(path);
}

/** The key in `vault.key`, null if there is none. Throws on a damaged file. */
function readKeyFile(keyFile: string): Buffer | null {
  if (!existsSync(keyFile)) return null;
  const raw = readFileSync(keyFile, 'utf8').trim();
  const key = Buffer.from(raw, 'base64');
  if (key.length === 32) return key;
  // A truncated or corrupt key file cannot be silently regenerated: that
  // would make every stored secret undecryptable without saying so.
  throw new Error(
    `Vault key at ${keyFile} is ${key.length} bytes, expected 32. ` +
      `Delete it to start over -- stored connector secrets will need re-entering.`,
  );
}

function mintKeyFile(keyFile: string): Buffer {
  const key = randomBytes(32);
  writeFileAtomic(keyFile, key.toString('base64'));
  return key;
}

/** `HARNESS_VAULT_KEY`, for a daemon not started by the shell. Main deletes it at startup. */
function envKey(): Buffer | null {
  const supplied = process.env.HARNESS_VAULT_KEY?.trim();
  if (!supplied) return null;
  const key = Buffer.from(supplied, 'base64');
  if (key.length === 32) return key;
  // Wrong length here means we were handed something that is not our key.
  // Carrying on with a file key would decrypt nothing and then silently
  // re-encrypt everything under the wrong one.
  throw new Error(`HARNESS_VAULT_KEY is ${key.length} bytes, expected 32. Refusing to open the vault.`);
}

/**
 * Read the vault file. `damaged` is true when a file is there but cannot be
 * read as a vault (truncated, no permission): the caller must not treat that
 * as an empty vault and delete the old key on the strength of it. A copy is
 * kept beside it first, so nothing that could still be repaired by hand is
 * overwritten.
 */
function loadFile(path: string): { file: VaultFile; damaged: boolean } {
  if (!existsSync(path)) return { file: { version: 1, entries: {} }, damaged: false };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as VaultFile;
    if (parsed && parsed.version === 1 && typeof parsed.entries === 'object') return { file: parsed, damaged: false };
  } catch {
    // fall through
  }
  try {
    const aside = `${path}.corrupt-${Date.now()}`;
    copyFileSync(path, aside);
    chmodSync(aside, 0o600);
    log().error('vault', 'the vault file could not be read; a copy was kept and the key file will not be deleted', {
      copy: basename(aside),
    });
  } catch (err) {
    log().error('vault', 'the vault file could not be read, and could not be copied aside', { err });
  }
  return { file: { version: 1, entries: {} }, damaged: true };
}

export interface OpenVaultOptions {
  /**
   * Keys from the desktop shell, preferred first (launchSecrets.ts). The first
   * is the one everything is encrypted under from now on; the rest exist only
   * so entries still under them can be re-encrypted.
   */
  keys?: VaultKeyCandidate[];
  /** A single key, as tests and older call sites pass it. Source `environment`. */
  key?: Buffer;
}

/**
 * Open the vault, bring every entry it can read up to v2 under the preferred
 * key, and -- when that key lives in the credential store -- delete the key
 * file that would otherwise sit beside the vault it unlocks.
 */
export function openFileVault(vaultFile: string, opts: OpenVaultOptions = {}): SecretVault {
  const keyFile = join(dirname(vaultFile), 'vault.key');

  const given: VaultKeyCandidate[] = opts.keys?.length
    ? opts.keys
    : opts.key
      ? [{ key: opts.key, source: 'env' }]
      : (() => {
          const k = envKey();
          return k ? [{ key: k, source: 'env' as const }] : [];
        })();

  const preferredGiven = given[0];
  // The key file is read even when the shell supplied a key: entries written
  // under it -- by an older build, or by this one on a day the keychain was
  // locked -- are re-encrypted, and then it can go.
  let fileKey: Buffer | null = null;
  try {
    fileKey = readKeyFile(keyFile);
  } catch (err) {
    if (!preferredGiven) throw err;
    log().warn('vault', 'vault.key is damaged and was ignored; the keychain key is in use', { event: 'security' });
  }

  const preferred: Buffer = preferredGiven?.key ?? fileKey ?? mintKeyFile(keyFile);
  const keySource: VaultKeySource =
    !preferredGiven || preferredGiven.source === 'file'
      ? 'file'
      : preferredGiven.source === 'env'
        ? 'environment'
        : 'keychain';
  const preferredKid = keyId(preferred);

  // Every key that might open something, preferred first, deduplicated.
  const candidates: Buffer[] = [];
  for (const k of [preferred, ...given.slice(1).map((c) => c.key), ...(fileKey ? [fileKey] : [])]) {
    if (!candidates.some((c) => c.equals(k))) candidates.push(k);
  }

  const loaded = loadFile(vaultFile);
  let file = loaded.file;
  const persist = (): void => {
    writeFileAtomic(vaultFile, JSON.stringify(file, null, 2));
  };

  /** Logged once per ref per process: `get` is called on every connector start. */
  const reported = new Set<string>();
  const decrypt = (ref: string, entry: Entry): Record<string, string> | null => {
    // A v2 entry names its key; try that one first and the rest after, in
    // case a key was re-derived under a different label.
    const ordered = isV2(entry)
      ? [...candidates.filter((k) => keyId(k) === entry.kid), ...candidates.filter((k) => keyId(k) !== entry.kid)]
      : candidates;
    for (const key of ordered) {
      const out = tryDecrypt(ref, entry, key);
      if (out) return out;
    }
    if (!reported.has(ref)) {
      reported.add(ref);
      // A security event, not noise: a failed tag means the file was edited,
      // an entry was moved to another ref, or this daemon has the wrong key.
      // The ref names a connector or a provider; never a value.
      log().warn('vault', 'an entry could not be decrypted with any key this daemon holds', {
        event: 'security',
        ref,
        format: isV2(entry) ? 2 : 1,
      });
    }
    return null;
  };

  /*
   * Bring everything up to v2 under the preferred key. An entry no key opens
   * is left exactly as it is -- a keychain that is merely locked today must not
   * cost somebody their secrets tomorrow -- and counted.
   */
  let unreadable = 0;
  let changed = false;
  for (const [ref, entry] of Object.entries(file.entries)) {
    if (isV2(entry) && entry.kid === preferredKid && tryDecrypt(ref, entry, preferred)) continue;
    const secrets = decrypt(ref, entry);
    if (!secrets) {
      unreadable += 1;
      continue;
    }
    file.entries[ref] = encrypt(ref, secrets, preferred);
    changed = true;
  }
  let migrated = true;
  if (changed) {
    try {
      persist();
      log().info('vault', 'entries re-encrypted (v2, under the current key)', { keySource });
    } catch (err) {
      migrated = false;
      log().error('vault', 'could not write the re-encrypted vault; the key file is kept', { err });
    }
  }

  /*
   * The key file goes once nothing needs it: the preferred key is the
   * keychain's, everything readable is now under it, and the write landed.
   * Entries the file key could have opened were opened above and re-keyed, so
   * the only entries left that the file key "covers" are ones it cannot open
   * either.
   */
  if (keySource === 'keychain' && fileKey && migrated && !loaded.damaged && existsSync(keyFile)) {
    try {
      shredFile(keyFile);
      log().info('vault', 'deleted vault.key; the key is in the credential store only', { event: 'security' });
    } catch (err) {
      log().warn('vault', 'could not delete vault.key', { err });
    }
  }

  /*
   * ONE WRITER AT A TIME
   *
   * Each method below is an `async` function with no `await` inside it, so its
   * whole body -- change the entry in memory, write the file, roll back if the
   * write failed -- runs to the end inside the call, before the promise is
   * even returned. Two `put`s started together cannot interleave, a `get`
   * cannot see an entry whose write is still in flight, and the file is
   * replaced by rename, so it is the old vault or the new one at every
   * instant. The promise only carries the result (or the error) back.
   *
   * Do not add an `await` to these bodies without adding a queue in front of
   * them: the rollback restores `before`, which is only right while nothing
   * else can write between the change and the failure.
   */
  return {
    keySource,
    get unreadable() {
      return unreadable;
    },

    async put(ref, secrets, opts) {
      // Every stored value becomes redactable. This is the only place secrets
      // enter the process from the outside, so it is the only place that has
      // to remember them.
      for (const value of secretValues(secrets, opts)) rememberSecretForRedaction(value);
      const before = file.entries[ref];
      file.entries[ref] = encrypt(ref, secrets, preferred);
      try {
        persist();
      } catch (err) {
        if (before) file.entries[ref] = before;
        else delete file.entries[ref];
        throw err;
      }
      reported.delete(ref);
    },

    async get(ref, opts) {
      const entry = file.entries[ref];
      if (!entry) return {};
      // A failed tag returns {} rather than throwing, so the connector reports
      // "unconfigured" instead of the daemon failing to boot -- and the
      // failure is logged above, once, as the security event it is.
      const record = decrypt(ref, entry);
      if (!record) return {};
      // Secrets stored by a previous run are read back here rather than
      // written, so this is where they become redactable.
      for (const value of secretValues(record, opts)) rememberSecretForRedaction(value);
      return record;
    },

    async remove(ref) {
      if (!(ref in file.entries)) return;
      const before = file.entries[ref]!;
      delete file.entries[ref];
      try {
        persist();
      } catch (err) {
        file.entries[ref] = before;
        throw err;
      }
    },

    async has(ref) {
      return Object.prototype.hasOwnProperty.call(file.entries, ref);
    },
  };
}

/** Non-persistent vault for tests. */
export function memoryVault(): SecretVault {
  const map = new Map<string, Record<string, string>>();
  // As in the file vault: no `await` inside, so each call is applied when it is made.
  return {
    put: async (ref, s, opts) => {
      for (const value of secretValues(s, opts)) rememberSecretForRedaction(value);
      map.set(ref, { ...s });
    },
    get: async (ref) => ({ ...(map.get(ref) ?? {}) }),
    remove: async (ref) => void map.delete(ref),
    has: async (ref) => map.has(ref),
  };
}

/**
 * Redact anything that looks like a secret before it is written to a
 * transcript. Tool results land in the message log verbatim, and that log is a
 * local SQLite file today and a shared database in P3 -- so redaction happens
 * on write, not on display.
 */
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, 'gh?_[redacted]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, 'github_pat_[redacted]'],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, 'sk-[redacted]'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, 'xox?-[redacted]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AKIA[redacted]'],
  [/\bey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted jwt]'],
  [/("(?:password|passwd|secret|token|api[_-]?key|authorization)"\s*:\s*")([^"]{4,})(")/gi, '$1[redacted]$3'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/g, '$1 [redacted]'],
];

/**
 * The exact secrets this process is holding.
 *
 * The patterns above catch the shapes we know -- a GitHub token, an OpenAI
 * key, a JWT. They cannot catch what has no shape: the password inside a
 * Postgres connection string, an API key from a connector somebody added
 * themselves, anything a future catalogue entry asks for. Those would have
 * gone to the log file in full.
 *
 * So the vault registers every value it stores or reads, and redaction matches
 * them literally as well as by pattern. Nothing is written down: this lives for
 * the life of the process, holding values that are already in memory because
 * the daemon is about to hand them to a subprocess.
 *
 * Short values are ignored. Redacting every occurrence of a four-character
 * secret would blank out ordinary words and make the log worse than useless.
 */
const KNOWN_SECRETS = new Set<string>();
const MIN_TRACKED = 8;

export function rememberSecretForRedaction(value: string): void {
  if (typeof value === 'string' && value.trim().length >= MIN_TRACKED) {
    KNOWN_SECRETS.add(value.trim());
  }
}


/**
 * A saved number -- a card, an account, a routing number, an IBAN -- written
 * the way people and pages write them: in groups, with spaces, no-break
 * spaces, dots, dashes or line breaks. Each is matched character by
 * character with up to three other characters between, as a whole word.
 */
const LOOSE_SECRETS = new Map<string, RegExp>();

/** Up to three characters that are not letters or digits (a line break included) between each character of the value. */
export function looseSecretPattern(value: string): RegExp {
  const chars = [...value].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<![A-Za-z0-9])${chars.join('[^A-Za-z0-9]{0,3}')}(?![A-Za-z0-9])`, 'gi');
}

/** The ways a value is written down when a command passes it on: base64, base64url, hex, URL-encoded. */
export function encodedForms(value: string): string[] {
  const b = Buffer.from(value, 'utf8');
  const b64 = b.toString('base64');
  return [...new Set([b64, b64.replace(/=+$/, ''), b.toString('base64url'), b.toString('hex'), b.toString('hex').toUpperCase(), encodeURIComponent(value)])].filter(
    (f) => f !== value && f.length >= MIN_TRACKED,
  );
}

/**
 * Remember a value the person saved (credentials.ts), as exactly as it can
 * be found: the value itself, its encodings, and -- for a number -- the
 * number written in groups.
 *
 * NOT a short value. "200", "4321", a postcode or a six-character key would
 * be blanked out of every log line, file and tool result for the life of the
 * daemon ("HTTP [redacted] OK"), so a value under eight characters is
 * redacted only where it is known to be: in the output of a command that
 * was given it (shellTool.ts `scrubberFor`). A security code is never
 * registered here at all; the browser masks it during its one fill.
 */
export function rememberExactSecretForRedaction(value: string, opts: { number?: boolean } = {}): void {
  const v = typeof value === 'string' ? value.trim() : '';
  if (v.length >= MIN_TRACKED) {
    KNOWN_SECRETS.add(v);
    for (const f of encodedForms(v)) KNOWN_SECRETS.add(f);
  }
  /* The grouped-number pattern is for card, account, routing and IBAN numbers only: a key like "ab1234" is not one. */
  if (opts.number === true && /^[A-Za-z0-9]{6,34}$/.test(v) && (v.match(/\d/g)?.length ?? 0) >= 4 && !LOOSE_SECRETS.has(v)) LOOSE_SECRETS.set(v, looseSecretPattern(v));
}

/**
 * A short or everyday password ("postgres"), found only where the words around
 * it say that it is one. For what people read -- replies and documents -- and
 * never for a tool's result: an agent has to be able to read a compose file
 * and write it back.
 */
const SAID_SECRETS = new Map<string, RegExp>();
const MAX_SAID = 500;

/** `pattern` keeps its first group and hides the rest. */
export function rememberSaidSecret(key: string, pattern: RegExp): void {
  if (SAID_SECRETS.size < MAX_SAID) SAID_SECRETS.set(key, pattern);
}

/** Only for tests: nothing in the daemon ever needs to forget one. */
export function forgetSecretsForRedaction(): void {
  KNOWN_SECRETS.clear();
  LOOSE_SECRETS.clear();
  SAID_SECRETS.clear();
}

/**
 * A card number anywhere in text: 13 to 19 digits, in groups or not, that
 * pass the Luhn check. The check is what keeps an order number or a phone
 * number from being blanked; a saved card is also redacted literally above.
 */
const CARD_RUN = /(?<![A-Za-z0-9])\d(?:[ \u00a0\u202f.\-\n\r\t]{0,3}\d){12,18}(?![A-Za-z0-9])/g;

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

function redactCardNumbers(text: string): string {
  return text.replace(CARD_RUN, (run) => {
    const digits = run.replace(/\D/g, '');
    /* Card numbers start 2-6 (Mastercard, Amex, Visa, Discover...); a millisecond timestamp starts with 1. */
    if (digits.length < 13 || digits.length > 19 || !/^[2-6]/.test(digits) || !luhn(digits) || /^(\d)\1+$/.test(digits)) return run;
    return `[card ending ${digits.slice(-4)}]`;
  });
}

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  // Literal matches last, so a value that also matched a pattern is already
  // gone and this is only cleaning up what the patterns do not know about.
  for (const secret of KNOWN_SECRETS) {
    if (out.includes(secret)) {
      out = out.replace(new RegExp(escapeForRegExp(secret), 'g'), '[redacted]');
    }
  }
  for (const re of LOOSE_SECRETS.values()) out = out.replace(re, '[redacted]');
  return redactCardNumbers(out);
}

/** `redact` for something people will read on: only the exact values the app holds, and nothing that merely looks like one. */
export function redactKnown(text: string): string {
  let out = text;
  for (const secret of KNOWN_SECRETS) out = out.split(secret).join('[redacted]');
  for (const re of SAID_SECRETS.values()) out = out.replace(re, '$1[redacted]');
  return out;
}

/** For an agent's own words to a person: everything `redact` hides, and everyday passwords said to be one. */
export function redactReply(text: string): string {
  return redactKnown(redact(text));
}

/** Redact inside an arbitrary JSON-serialisable value. */
export function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = /pass|secret|token|key|auth/i.test(k) && typeof v === 'string' ? '[redacted]' : redactValue(v);
    }
    return out;
  }
  return value;
}
