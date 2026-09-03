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

function loadKey(keyFile: string): Buffer {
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

export function openFileVault(vaultFile: string): SecretVault {
  const keyFile = join(dirname(vaultFile), 'vault.key');
  const key = loadKey(keyFile);
  let file = loadFile(vaultFile);

  const persist = (): void => {
    mkdirSync(dirname(vaultFile), { recursive: true });
    writeFileSync(vaultFile, JSON.stringify(file, null, 2), { mode: 0o600 });
  };

  return {
    put(ref, secrets) {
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
          return parsed as Record<string, string>;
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
    put: (ref, s) => void map.set(ref, { ...s }),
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

export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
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
