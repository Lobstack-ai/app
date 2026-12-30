import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCipheriv, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { keyId, openFileVault, writeFileAtomic } from './vault.js';
import { setLogger, log, type Logger } from './logger.js';
import type { VaultKeyCandidate } from './launchSecrets.js';

let dir: string;
const KEY_ENV = 'HARNESS_VAULT_KEY';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'harness-vault-'));
  delete process.env[KEY_ENV];
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env[KEY_ENV];
});

const vaultFile = (): string => join(dir, 'vault.json');

describe('the vault key', () => {
  it('uses a key file when the shell supplies nothing', async () => {
    const vault = openFileVault(vaultFile());
    await vault.put('c1', { token: 'abcdefghijklmnop' });
    expect(existsSync(join(dir, 'vault.key'))).toBe(true);
    expect(await openFileVault(vaultFile()).get('c1')).toEqual({ token: 'abcdefghijklmnop' });
  });

  /*
   * The point of the whole change.
   *
   * With the key in the credential store, the vault file on disk is inert: a
   * copied home directory, a backup or a synced folder carries the ciphertext
   * and nothing that can open it.
   */
  it('encrypts with the shell-supplied key, and leaves no key on disk', async () => {
    const key = randomBytes(32).toString('base64');
    process.env[KEY_ENV] = key;

    const vault = openFileVault(vaultFile());
    await vault.put('c1', { token: 'sk-notarealcredential-000' });

    expect(existsSync(join(dir, 'vault.key'))).toBe(false);
    const onDisk = readFileSync(vaultFile(), 'utf8');
    expect(onDisk).not.toContain('notarealcredential');

    // The same key opens it again...
    expect(await openFileVault(vaultFile()).get('c1')).toEqual({ token: 'sk-notarealcredential-000' });

    // ...and a different one does not. A failed auth tag returns nothing
    // rather than throwing, so a tampered or foreign vault degrades to empty.
    process.env[KEY_ENV] = randomBytes(32).toString('base64');
    expect(await openFileVault(vaultFile()).get('c1')).toEqual({});
  });

  it('refuses a key of the wrong length rather than falling back', () => {
    // Falling back to the key file here would decrypt nothing and then quietly
    // re-encrypt everything under a second key.
    process.env[KEY_ENV] = Buffer.from('too short').toString('base64');
    expect(() => openFileVault(vaultFile())).toThrow(/expected 32/);
  });

  it('reads a vault written before the credential store existed', async () => {
    // What an upgrade looks like: a vault and a key file already on disk, and
    // the shell handing back that same key from the keychain it adopted it
    // into.
    const before = openFileVault(vaultFile());
    await before.put('c1', { token: 'github_pat_11ABCDEFGHIJKLMNOPQRST' });
    const adopted = readFileSync(join(dir, 'vault.key'), 'utf8').trim();

    process.env[KEY_ENV] = adopted;
    expect(await openFileVault(vaultFile()).get('c1')).toEqual({
      token: 'github_pat_11ABCDEFGHIJKLMNOPQRST',
    });
  });
});

/* ------------------------------------------------------------------ */
/* 2026-10-17: v2 entries, re-keying, and the key file going away      */
/* ------------------------------------------------------------------ */

/** A v1 entry exactly as builds before 2026-10-17 wrote it: no AAD, no kid. */
function v1Entry(secrets: Record<string, string>, key: Buffer): { iv: string; tag: string; data: string } {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(secrets), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

const onDisk = (): { version: number; entries: Record<string, { v?: number; kid?: string; data: string }> } =>
  JSON.parse(readFileSync(vaultFile(), 'utf8'));

const keychain = (key: Buffer, source: VaultKeyCandidate['source'] = 'keychain'): VaultKeyCandidate => ({ key, source });

/** Capture warnings, for the security events a failed tag must leave. */
function captureLog(): { warnings: Array<{ message: string; fields?: Record<string, unknown> }>; restore: () => void } {
  const previous = log();
  const warnings: Array<{ message: string; fields?: Record<string, unknown> }> = [];
  const capture: Logger = {
    debug: () => undefined,
    info: () => undefined,
    warn: (_scope, message, fields) => void warnings.push({ message, ...(fields ? { fields } : {}) }),
    error: () => undefined,
    dir: null,
    file: null,
  };
  setLogger(capture);
  return { warnings, restore: () => setLogger(previous) };
}

describe('vault entries v2', () => {
  it('writes v2 with a key id and AAD, and keeps the file version an older build understands', async () => {
    const key = randomBytes(32);
    await openFileVault(vaultFile(), { keys: [keychain(key)] }).put('connector:a', { token: 'sk-abcdefghijklmnop' });
    const file = onDisk();
    // 1, not 2: an older build discards a file whose version it does not know,
    // and would then overwrite it on its next write.
    expect(file.version).toBe(1);
    expect(file.entries['connector:a']).toMatchObject({ v: 2, kid: keyId(key) });
    expect(JSON.stringify(file)).not.toContain('abcdefghijklmnop');
  });

  it('migrates v1 entries to v2 when it opens, and they still read', async () => {
    const key = randomBytes(32);
    writeFileSync(
      vaultFile(),
      JSON.stringify({ version: 1, entries: { 'connector:a': v1Entry({ token: 'ghp_v1secretvalue000' }, key) } }),
    );
    const vault = openFileVault(vaultFile(), { keys: [keychain(key)] });
    expect(onDisk().entries['connector:a']).toMatchObject({ v: 2, kid: keyId(key) });
    expect(await vault.get('connector:a')).toEqual({ token: 'ghp_v1secretvalue000' });
    expect(await openFileVault(vaultFile(), { keys: [keychain(key)] }).get('connector:a')).toEqual({ token: 'ghp_v1secretvalue000' });
  });

  /*
   * What the AAD is for. Under v1 a ciphertext decrypted under any ref, so
   * someone able to write the file could move one bot's wallet key under
   * another's ref. Now the move is detected and logged, and nothing is returned.
   */
  it('detects an entry moved to another ref, returns nothing, and logs it as a security event', async () => {
    const key = randomBytes(32);
    const vault = openFileVault(vaultFile(), { keys: [keychain(key)] });
    await vault.put('wallet:A', { privateKey: '0xaaaa' });
    await vault.put('wallet:B', { privateKey: '0xbbbb' });
    const file = onDisk();
    file.entries['wallet:B'] = file.entries['wallet:A']!;
    writeFileSync(vaultFile(), JSON.stringify(file));

    const logs = captureLog();
    try {
      const reopened = openFileVault(vaultFile(), { keys: [keychain(key)] });
      expect(await reopened.get('wallet:B')).toEqual({});
      expect(await reopened.get('wallet:A')).toEqual({ privateKey: '0xaaaa' });
      expect(reopened.unreadable).toBe(1);
      const event = logs.warnings.find((w) => w.fields?.event === 'security');
      expect(event?.fields).toMatchObject({ ref: 'wallet:B', format: 2 });
      // The value never reaches the log.
      expect(JSON.stringify(logs.warnings)).not.toContain('0xaaaa');
    } finally {
      logs.restore();
    }
  });

  it('writes atomically: a write that fails leaves the old file, the old value, and no temp file', async () => {
    const key = randomBytes(32);
    const vault = openFileVault(vaultFile(), { keys: [keychain(key)] });
    await vault.put('c1', { token: 'first-value-000000' });
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);

    // A rename over a non-empty directory fails on every platform, after the
    // temp file is fully written -- the last step, which is the one that must
    // not leave anything half done.
    const target = join(dir, 'occupied');
    mkdirSync(join(target, 'child'), { recursive: true });
    expect(() => writeFileAtomic(target, 'new contents')).toThrow();
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(readdirSync(target)).toEqual(['child']);

    // The vault itself: its file replaced by such a directory, a put throws,
    // and what it had in memory is what it had before.
    const saved = readFileSync(vaultFile(), 'utf8');
    rmSync(vaultFile());
    mkdirSync(join(vaultFile(), 'child'), { recursive: true });
    await expect(vault.put('c1', { token: 'second-value-00000' })).rejects.toThrow();
    await expect(vault.put('c2', { token: 'another-value-0000' })).rejects.toThrow();
    expect(await vault.get('c1')).toEqual({ token: 'first-value-000000' });
    expect(await vault.has('c2')).toBe(false);
    rmSync(vaultFile(), { recursive: true });
    writeFileSync(vaultFile(), saved);
    expect(await openFileVault(vaultFile(), { keys: [keychain(key)] }).get('c1')).toEqual({ token: 'first-value-000000' });
  });

  it('keeps an entry no key opens exactly as it was, rather than losing it', async () => {
    const stranger = randomBytes(32);
    const entry = v1Entry({ token: 'unknown-key-value' }, stranger);
    writeFileSync(vaultFile(), JSON.stringify({ version: 1, entries: { 'connector:x': entry } }));
    const logs = captureLog();
    try {
      const vault = openFileVault(vaultFile(), { keys: [keychain(randomBytes(32))] });
      expect(await vault.get('connector:x')).toEqual({});
      expect(onDisk().entries['connector:x']).toEqual(entry);
      // Once a key that opens it turns up, it is still there to read.
      expect(await openFileVault(vaultFile(), { keys: [keychain(stranger)] }).get('connector:x')).toEqual({ token: 'unknown-key-value' });
    } finally {
      logs.restore();
    }
  });

  /* D4 is deferred, but the format change touches wallets: prove they sign. */
  it('a wallet key stored before the change still signs afterwards', async () => {
    const fileKey = randomBytes(32);
    writeFileSync(join(dir, 'vault.key'), fileKey.toString('base64'));
    const privateKey = generatePrivateKey();
    writeFileSync(
      vaultFile(),
      JSON.stringify({ version: 1, entries: { 'wallet:bot1:10143': v1Entry({ privateKey }, fileKey) } }),
    );
    const vault = openFileVault(vaultFile(), { keys: [keychain(randomBytes(32))] });
    const back = (await vault.get('wallet:bot1:10143')).privateKey as `0x${string}`;
    expect(privateKeyToAccount(back).address).toBe(privateKeyToAccount(privateKey).address);
  });
});

describe('re-keying under the keychain, and the key file going away', () => {
  it('re-encrypts a file-key vault under the keychain key, then deletes vault.key', async () => {
    // An install from before this version: a key file, and v1 entries under it.
    const before = openFileVault(vaultFile());
    await before.put('c1', { token: 'github_pat_11ABCDEFGHIJKLMNOPQRST' });
    const fileKey = Buffer.from(readFileSync(join(dir, 'vault.key'), 'utf8').trim(), 'base64');

    // First launch of this version: a NEW key, from the keychain only, with
    // the old keychain key (the same as the file's, as the old shell adopted
    // it) offered to read from.
    const fresh = randomBytes(32);
    const vault = openFileVault(vaultFile(), { keys: [keychain(fresh), keychain(fileKey, 'keychain-legacy')] });
    expect(vault.keySource).toBe('keychain');
    expect(existsSync(join(dir, 'vault.key'))).toBe(false);
    expect(onDisk().entries.c1).toMatchObject({ v: 2, kid: keyId(fresh) });
    expect(await vault.get('c1')).toEqual({ token: 'github_pat_11ABCDEFGHIJKLMNOPQRST' });

    // The point: what is left on disk opens with neither the old key nor no key.
    expect(await openFileVault(vaultFile(), { key: fileKey }).get('c1')).toEqual({});
    expect(await openFileVault(vaultFile(), { keys: [keychain(fresh)] }).get('c1')).toEqual({ token: 'github_pat_11ABCDEFGHIJKLMNOPQRST' });
  });

  it('deletes the file even when the shell has no old key to offer, since the daemon reads it itself', async () => {
    await openFileVault(vaultFile()).put('c1', { token: 'value-under-the-file-key' });
    const vault = openFileVault(vaultFile(), { keys: [keychain(randomBytes(32))] });
    expect(await vault.get('c1')).toEqual({ token: 'value-under-the-file-key' });
    expect(existsSync(join(dir, 'vault.key'))).toBe(false);
  });

  it('keeps the key file when the credential store is unavailable, and says so', async () => {
    await openFileVault(vaultFile()).put('c1', { token: 'value-under-the-file-key' });
    const vault = openFileVault(vaultFile());
    expect(vault.keySource).toBe('file');
    expect(existsSync(join(dir, 'vault.key'))).toBe(true);
    expect(await vault.get('c1')).toEqual({ token: 'value-under-the-file-key' });
  });

  it('never deletes the key file for a key that is not the keychain\u2019s', async () => {
    await openFileVault(vaultFile()).put('c1', { token: 'value-under-the-file-key' });
    // HARNESS_VAULT_KEY (a container) re-keys, but is not the keychain.
    const vault = openFileVault(vaultFile(), { key: randomBytes(32) });
    expect(vault.keySource).toBe('environment');
    expect(existsSync(join(dir, 'vault.key'))).toBe(true);
    // A shell that found a key file under an old data directory: a file too.
    expect(openFileVault(vaultFile(), { keys: [keychain(randomBytes(32), 'file')] }).keySource).toBe('file');
    expect(existsSync(join(dir, 'vault.key'))).toBe(true);
  });

  it('a fresh install with a keychain key never writes a key file at all', async () => {
    const vault = openFileVault(vaultFile(), { keys: [keychain(randomBytes(32))] });
    await vault.put('c1', { token: 'fresh-install-value' });
    expect(existsSync(join(dir, 'vault.key'))).toBe(false);
  });
});

describe('an unreadable vault file', () => {
  it('is copied aside, and the old key file is not deleted on the strength of it', async () => {
    await openFileVault(vaultFile()).put('c1', { token: 'sk-abcdefghijklmnop' });
    expect(existsSync(join(dir, 'vault.key'))).toBe(true);

    writeFileSync(vaultFile(), '{"version":1,"entr'); // truncated
    openFileVault(vaultFile(), { keys: [keychain(randomBytes(32))] });

    expect(existsSync(join(dir, 'vault.key'))).toBe(true);
    expect(readdirSync(dir).some((n) => n.startsWith('vault.json.corrupt-'))).toBe(true);
  });
});
