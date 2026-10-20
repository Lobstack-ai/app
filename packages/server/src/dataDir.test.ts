import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

/*
 * Every conversation, the vault and the browser profiles live under the data
 * directory. At the umask's 0755, every other account on a shared machine
 * could read the databases.
 */
describe.skipIf(process.platform === 'win32')('the data directory is owner-only', () => {
  it('is created 0700, and an existing 0755 one is tightened on start', () => {
    const root = mkdtempSync(join(tmpdir(), 'datadir-'));
    try {
      const fresh = join(root, 'fresh');
      loadConfig([`--data-dir=${fresh}`, '--engine=mock']);
      expect(statSync(fresh).mode & 0o777).toBe(0o700);

      const old = join(root, 'old');
      mkdirSync(old);
      chmodSync(old, 0o755);
      loadConfig([`--data-dir=${old}`, '--engine=mock']);
      expect(statSync(old).mode & 0o777).toBe(0o700);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not change the umask that bots’ commands inherit', () => {
    const before = process.umask();
    loadConfig([`--data-dir=${mkdtempSync(join(tmpdir(), 'datadir-'))}`, '--engine=mock']);
    expect(process.umask()).toBe(before);
  });
});
