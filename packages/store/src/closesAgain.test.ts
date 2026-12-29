import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openStore, openUserMemory } from './store.js';

/* A database that can't be made ready is closed, so the file can be repaired or replaced (#212). */

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function broken(): string {
  const dir = mkdtempSync(join(tmpdir(), 'closes-'));
  dirs.push(dir);
  const file = join(dir, 'harness.db');
  writeFileSync(file, 'this is not a database, and it is long enough to be read as one'.repeat(40));
  return file;
}

describe('a database that will not open', () => {
  it.each([
    ['a workspace', (file: string) => openStore({ file })],
    ['what is remembered about you', (file: string) => openUserMemory(file)],
  ])('is let go of: %s', (_, open) => {
    const close = vi.spyOn(Database.prototype as { close: () => unknown }, 'close');
    expect(() => open(broken())).toThrow(/not a database/);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
