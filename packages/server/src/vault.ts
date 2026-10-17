import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';

/**
 * Secret storage.
 *
 * Connector credentials never touch the database. The database stores a
 * `credentialRef`; the secret itself lives here, encrypted at rest with a key
 * held in a separate 0600 file. A synced or leaked database is then not a
 * breach of the user's API keys.
 *
 * This is the honest local-first version, not the final one. The production
 * path is the OS keychain -- Credential Manager on Windows, Keychain on macOS,
 * libsecret on Linux -- reached through the desktop shell rather than Node, so
 * the daemon has no native dependency. `SecretVault` is the seam that swap
 * happens behind: implement it against the shell's keychain bridge in P3 and
 * nothing above this file changes.
 */
export interface SecretVault {
  /** Store a set of secrets under a reference. Overwrites. */
  put(ref: string, secrets: Record<string, string>): void;
  /** Read secrets back. Returns an empty object when the ref is unknown. */
  get(ref: string): Record<string, string>;
  /** Forget a reference entirely. */
  remove(ref: string): void;
  has(ref: string): boolean;
}

interface VaultFile {
  version: 1;
  /** ref -> { iv, tag, data } all base64 */
  entries: Record<string, { iv: string; tag: string; data: string }>;
}

const ALGO = 'aes-256-gcm';

/**
 * The key that encrypts this vault.
 *
 * Three sources, in order of how well the key is protected:
 *
 *   1. A key handed to us by the desktop shell on stdin (see
 *      launchSecrets.ts), which got it from the operating system's
 *      credential store -- or `HARNESS_VAULT_KEY`, still honoured and deleted
 *      from the environment at startup. This is the one that makes a copied
 *      home directory, a backup or a synced folder useless to an attacker --
 *      the encrypted vault travels, the key does not.
 *   2. The key file beside the vault, which is where the key lived before and
 *      still lives in the container and under `pnpm dev`. Same directory,
 *      owner-only, and therefore readable by anything that can read the vault.
 *   3. A new random key, written to that file, on first run.
 *
 * The shell adopts an existing key file rather than replacing it, so moving to
 * the credential store does not strand credentials somebody has already
 * configured. This function does not need to know that happened.
 */
function loadKey(keyFile: string, given?: Buffer): Buffer {
  if (given) return given;
  const supplied = process.env.HARNESS_VAULT_KEY?.trim();
  if (supplied) {
    const key = Buffer.from(supplied, 'base64');
    if (key.length === 32) return key;
    // Wrong length here means the shell handed us something that is not our
    // key. Carrying on with a file key would decrypt nothing and then silently
    // re-encrypt everything under the wrong one.
    throw new Error(
      `HARNESS_VAULT_KEY is ${key.length} bytes, expected 32. Refusing to open the vault.`,
    );
  }

  if (existsSync(keyFile)) {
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
  const key = randomBytes(32);
  mkdirSync(dirname(keyFile), { recursive: true });
  writeFileSync(keyFile, key.toString('base64'), { mode: 0o600 });
  try {
    chmodSync(keyFile, 0o600);
  } catch {
    // Windows ignores POSIX modes; ACLs on the user profile directory apply.
  }
  return key;
}

function loadFile(path: string): VaultFile {
  if (!existsSync(path)) return { version: 1, entries: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as VaultFile;
    if (parsed && parsed.version === 1 && typeof parsed.entries === 'object') return parsed;
  } catch {
    // fall through
  }
  return { version: 1, entries: {} };
}

export function openFileVault(vaultFile: string, opts: { key?: Buffer } = {}): SecretVault {
  const keyFile = join(dirname(vaultFile), 'vault.key');
  const key = loadKey(keyFile, opts.key);
  let file = loadFile(vaultFile);

  const persist = (): void => {
    mkdirSync(dirname(vaultFile), { recursive: true });
    writeFileSync(vaultFile, JSON.stringify(file, null, 2), { mode: 0o600 });
  };

  return {
    put(ref, secrets) {
      // Every stored value becomes redactable. This is the only place secrets
      // enter the process from the outside, so it is the only place that has
      // to remember them.
      for (const value of Object.values(secrets)) rememberSecretForRedaction(value);
      const iv = randomBytes(12);
      const cipher = createCipheriv(ALGO, key, iv);
      const data = Buffer.concat([
        cipher.update(JSON.stringify(secrets), 'utf8'),
        cipher.final(),
      ]);
      file.entries[ref] = {
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        data: data.toString('base64'),
      };
      persist();
    },

    get(ref) {
      const entry = file.entries[ref];
      if (!entry) return {};
      try {
        const decipher = createDecipheriv(ALGO, key, Buffer.from(entry.iv, 'base64'));
        decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
        const out = Buffer.concat([
          decipher.update(Buffer.from(entry.data, 'base64')),
          decipher.final(),
        ]);
        const parsed: unknown = JSON.parse(out.toString('utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          // Secrets stored by a previous run of the daemon are read back here
          // rather than written, so this is where they become redactable.
          const record = parsed as Record<string, string>;
          for (const value of Object.values(record)) rememberSecretForRedaction(value);
          return record;
        }
        return {};
      } catch {
        // A failed auth tag means the file was tampered with or the key
        // changed. Returning {} lets the connector report "unconfigured"
        // rather than crashing the daemon on boot.
        return {};
      }
    },

    remove(ref) {
      delete file.entries[ref];
      persist();
    },

    has(ref) {
      return Object.prototype.hasOwnProperty.call(file.entries, ref);
    },
  };
}

/** Non-persistent vault for tests. */
export function memoryVault(): SecretVault {
  const map = new Map<string, Record<string, string>>();
  return {
    put: (ref, s) => {
      for (const value of Object.values(s)) rememberSecretForRedaction(value);
      map.set(ref, { ...s });
    },
    get: (ref) => ({ ...(map.get(ref) ?? {}) }),
    remove: (ref) => void map.delete(ref),
    has: (ref) => map.has(ref),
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

/** Only for tests: nothing in the daemon ever needs to forget one. */
export function forgetSecretsForRedaction(): void {
  KNOWN_SECRETS.clear();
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
  return out;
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
