import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openStore } from '@harness/store';
import { folderNow, OLD_NAME, settleFolder } from './dataFolder.js';

/* A build machine's Windows disk can take seconds over a new database. */
vi.setConfig({ testTimeout: 30_000 });

/* Lobstack's folder gets the name people know, whole or not at all. */

let root: string;
const NAME = 'LobstackOS';
const at = (...p: string[]): string => join(root, ...p);
const old = (): void => {
  mkdirSync(at(OLD_NAME, 'workspaces', 'one'), { recursive: true });
  writeFileSync(at(OLD_NAME, 'vault.json'), 'secret');
};
beforeEach(() => void (root = realpathSync(mkdtempSync(join(tmpdir(), 'lob-folder-')))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the data folder', () => {
  it('is LobstackOS on a new computer, and nothing is made', () => {
    expect(settleFolder(root, NAME)).toBe(NAME);
    expect(existsSync(at(NAME))).toBe(false);
  });
  it('moves whole, and the old name still leads to it', () => {
    old();
    expect(folderNow(root, NAME)).toBe(OLD_NAME);
    expect(settleFolder(root, NAME)).toBe(NAME);
    expect(readFileSync(at(NAME, 'vault.json'), 'utf8')).toBe('secret');
    expect(lstatSync(at(OLD_NAME)).isSymbolicLink()).toBe(true);
    writeFileSync(at(OLD_NAME, 'later.txt'), 'an old path');
    expect(readFileSync(at(NAME, 'later.txt'), 'utf8')).toBe('an old path');
    // And the next start does nothing.
    expect(settleFolder(root, NAME, { rename: () => expect.fail('moved twice'), link: () => expect.fail('linked twice') })).toBe(NAME);
  });
  it('takes the place of a folder with only logs in it, never of one in use', () => {
    old();
    mkdirSync(at(NAME, 'logs'), { recursive: true });
    expect(settleFolder(root, NAME)).toBe(NAME);
    expect(existsSync(at(NAME, 'vault.json'))).toBe(true);
    rmSync(root, { recursive: true });
    old();
    mkdirSync(at(NAME, 'workspaces'), { recursive: true });
    expect(settleFolder(root, NAME)).toBe(NAME);
    expect(existsSync(at(OLD_NAME, 'vault.json'))).toBe(true);
    expect(existsSync(at(NAME, 'vault.json'))).toBe(false);
  });
  it('stays where it is when it can’t be moved, and goes back when it can’t be linked', () => {
    old();
    const no = (): never => {
      throw new Error('EPERM');
    };
    expect(settleFolder(root, NAME, { rename: no, link: no })).toBe(OLD_NAME);
    expect(existsSync(at(OLD_NAME, 'vault.json'))).toBe(true);
    const moved: string[] = [];
    expect(settleFolder(root, NAME, { rename: (a, b) => void moved.push(`${a.slice(root.length + 1)}>${b.slice(root.length + 1)}`), link: no })).toBe(OLD_NAME);
    expect(moved).toEqual([`${OLD_NAME}>${NAME}`, `${NAME}>${OLD_NAME}`]);
  });
  it('writes the paths in the database the new way, and only its own', () => {
    const file = at('w.db');
    const s = openStore({ file, workspaceName: 'T' });
    const add = (remoteUrl: string): string => s.repos.create({ name: remoteUrl.slice(-12), remoteUrl, defaultBranch: 'main', kind: 'local' }).id;
    const [mine, other] = [add(at(OLD_NAME, 'code', 'p')), add(at(`${OLD_NAME}-notes`, 'p'))];
    s.close();
    const again = openStore({ file, workspaceName: 'T', moved: { from: at(OLD_NAME), to: at(NAME) } });
    expect(again.repos.get(mine)!.remoteUrl).toBe(at(NAME, 'code', 'p'));
    expect(again.repos.get(other)!.remoteUrl).toBe(at(`${OLD_NAME}-notes`, 'p'));
    again.close();
  });
});
