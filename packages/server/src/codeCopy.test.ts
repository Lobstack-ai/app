import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inOwnCopy } from './codeCopy.js';

let top: string;
let root: string;
beforeEach(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), 'lob-copy-')));
  root = join(top, 'copy');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(top, 'mine'));
  writeFileSync(join(root, 'src/app.ts'), '');
  symlinkSync(join(top, 'mine'), join(root, 'out'));
});
afterEach(() => rmSync(top, { recursive: true, force: true }));
const write = (target: string, more: object = {}): boolean => inOwnCopy(root, { kind: 'write', server: null, target, ...more });

describe('an edit in a coding agent’s own copy', () => {
  it('is one, whether Lobstack’s tool or the agent’s own made it, for a file there or a new one', () => {
    expect(write('src/app.ts')).toBe(true);
    expect(write('src/new/deep.ts')).toBe(true);
    expect(write(join(root, 'src/app.ts'), { server: 'acp:claude-code', origin: 'outside_agent' })).toBe(true);
  });
  it('is not one anywhere else, through a link, in git’s own folder, or when the file can’t be told', () => {
    for (const t of ['../mine/a.ts', join(top, 'mine/a.ts'), 'out/a.ts', '.git/hooks/pre-commit', '', '.', 'edit_file', `src/app.ts, ${join(top, 'mine/a.ts')}`]) expect(write(t), t).toBe(false);
  });
  it('is not a command, a delete, or a connected app’s write', () => {
    expect(write('src/app.ts', { kind: 'shell' })).toBe(false);
    expect(write('src/app.ts', { irreversible: true })).toBe(false);
    expect(write('src/app.ts', { server: 'github' })).toBe(false);
  });
});
