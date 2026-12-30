import { mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyBefore, migrate, type Migration } from './schema.js';

const step = (version: number, sql: string): Migration => ({ version, name: `v${version}`, up: (db) => void db.exec(sql) });
const OLD = [step(1, 'CREATE TABLE note (text TEXT)')];
const NEW = [...OLD, step(2, 'ALTER TABLE note ADD COLUMN mood TEXT')];

describe('the copy made before an upgrade', () => {
  let dir: string;
  let db: Database.Database;
  const copies = (): string[] => readdirSync(dir).filter((f) => f.includes('.before-'));
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'copy-before-'));
    db = new Database(join(dir, 'harness.db'));
    db.pragma('journal_mode = WAL');
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('is not made for a new file, or when nothing changes', () => {
    expect(copyBefore(db, db.name, NEW)).toBeNull();
    migrate(db, NEW);
    expect(copyBefore(db, db.name, NEW)).toBeNull();
    expect(copies()).toEqual([]);
  });

  it('has everything there was, as the version before had it, and goes after a week', () => {
    migrate(db, OLD);
    db.prepare('INSERT INTO note VALUES (?)').run('hello');
    const at = copyBefore(db, db.name, NEW)!;
    migrate(db, NEW);
    const old = new Database(at, { readonly: true });
    expect(old.prepare('SELECT * FROM note').all()).toEqual([{ text: 'hello' }]);
    old.close();
    expect(copies()).toEqual(['harness.db.before-2']);
    const past = new Date(Date.now() - 8 * 86_400_000);
    utimesSync(at, past, past);
    copyBefore(db, db.name, NEW);
    expect(copies()).toEqual([]);
  });
});
