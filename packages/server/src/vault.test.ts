import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openFileVault } from './vault.js';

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
  it('uses a key file when the shell supplies nothing', () => {
    const vault = openFileVault(vaultFile());
    vault.put('c1', { token: 'abcdefghijklmnop' });
    expect(existsSync(join(dir, 'vault.key'))).toBe(true);
    expect(openFileVault(vaultFile()).get('c1')).toEqual({ token: 'abcdefghijklmnop' });
  });

  /*
   * The point of the whole change.
   *
   * With the key in the credential store, the vault file on disk is inert: a
   * copied home directory, a backup or a synced folder carries the ciphertext
   * and nothing that can open it.
   */
  it('encrypts with the shell-supplied key, and leaves no key on disk', () => {
    const key = randomBytes(32).toString('base64');
    process.env[KEY_ENV] = key;

    const vault = openFileVault(vaultFile());
    vault.put('c1', { token: 'sk-notarealcredential-000' });

    expect(existsSync(join(dir, 'vault.key'))).toBe(false);
    const onDisk = readFileSync(vaultFile(), 'utf8');
    expect(onDisk).not.toContain('notarealcredential');

    // The same key opens it again...
    expect(openFileVault(vaultFile()).get('c1')).toEqual({ token: 'sk-notarealcredential-000' });

    // ...and a different one does not. A failed auth tag returns nothing
    // rather than throwing, so a tampered or foreign vault degrades to empty.
    process.env[KEY_ENV] = randomBytes(32).toString('base64');
    expect(openFileVault(vaultFile()).get('c1')).toEqual({});
  });

  it('refuses a key of the wrong length rather than falling back', () => {
    // Falling back to the key file here would decrypt nothing and then quietly
    // re-encrypt everything under a second key.
    process.env[KEY_ENV] = Buffer.from('too short').toString('base64');
    expect(() => openFileVault(vaultFile())).toThrow(/expected 32/);
  });

  it('reads a vault written before the credential store existed', () => {
    // What an upgrade looks like: a vault and a key file already on disk, and
    // the shell handing back that same key from the keychain it adopted it
    // into.
    const before = openFileVault(vaultFile());
    before.put('c1', { token: 'github_pat_11ABCDEFGHIJKLMNOPQRST' });
    const adopted = readFileSync(join(dir, 'vault.key'), 'utf8').trim();

    process.env[KEY_ENV] = adopted;
    expect(openFileVault(vaultFile()).get('c1')).toEqual({
      token: 'github_pat_11ABCDEFGHIJKLMNOPQRST',
    });
  });
});
