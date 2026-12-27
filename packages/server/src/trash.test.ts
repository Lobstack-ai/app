import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { moveAnywhere, Trash, within } from './trash.js';

const setup = (): { home: string; trash: Trash; root: string } => {
  const home = mkdtempSync(join(tmpdir(), 'trash-'));
  const root = join(home, '.data', 'trash');
  return { home, root, trash: new Trash(root) };
};
const otherDrive = async (): Promise<void> => {
  throw Object.assign(new Error('cross-device'), { code: 'EXDEV' });
};

describe('the Trash', () => {
  it('takes a folder whole, lists it, and puts it back', async () => {
    const { home, trash } = setup();
    mkdirSync(join(home, 'Plans/deep'), { recursive: true });
    writeFileSync(join(home, 'Plans/deep/a.txt'), 'hello');
    await trash.put(join(home, 'Plans'));
    expect(existsSync(join(home, 'Plans'))).toBe(false);
    const [item] = await trash.list();
    expect(item).toMatchObject({ name: 'Plans', from: join(home, 'Plans'), kind: 'folder', size: 5 });
    expect(await trash.restore(item!.id)).toBe(join(home, 'Plans'));
    expect(readFileSync(join(home, 'Plans/deep/a.txt'), 'utf8')).toBe('hello');
    expect(await trash.list()).toEqual([]);
  });

  it('does not write over a name taken since', async () => {
    const { home, trash } = setup();
    writeFileSync(join(home, 'a.txt'), 'old');
    const id = await trash.put(join(home, 'a.txt'));
    writeFileSync(join(home, 'a.txt'), 'new');
    expect(await trash.restore(id)).toBe(join(home, 'a (2).txt'));
    expect(readFileSync(join(home, 'a.txt'), 'utf8')).toBe('new');
  });

  it('empties one or all, and never what a link points at', async () => {
    const { home, root, trash } = setup();
    mkdirSync(join(home, 'keep'));
    writeFileSync(join(home, 'keep/safe.txt'), 'safe');
    symlinkSync(join(home, 'keep'), join(home, 'link'));
    writeFileSync(join(home, 'b.txt'), 'b');
    const link = await trash.put(join(home, 'link'));
    await trash.put(join(home, 'b.txt'));
    expect(await trash.empty([link, '../../keep', '..'])).toBe(1);
    expect((await trash.list()).map((i) => i.name)).toEqual(['b.txt']);
    expect(await trash.empty()).toBe(1);
    expect(readdirSync(root)).toEqual([]);
    expect(readFileSync(join(home, 'keep/safe.txt'), 'utf8')).toBe('safe');
  });

  it('can be looked at while it is in there, and only by its id', async () => {
    const { home, trash } = setup();
    writeFileSync(join(home, 'c.txt'), 'c');
    const id = await trash.put(join(home, 'c.txt'));
    expect(readFileSync((await trash.whereIs(id))!, 'utf8')).toBe('c');
    expect(await trash.whereIs('../../c')).toBeNull();
  });

  it('moves between drives by a whole copy first', async () => {
    const { home } = setup();
    mkdirSync(join(home, 'from'));
    writeFileSync(join(home, 'from/x'), 'x');
    await moveAnywhere(join(home, 'from'), join(home, 'to'), otherDrive);
    expect(readFileSync(join(home, 'to/x'), 'utf8')).toBe('x');
    expect(readdirSync(home).sort()).toEqual(['to']);
    /* The copy can't be made: the original stays. */
    await expect(moveAnywhere(join(home, 'to'), join(home, 'gone/deep/\0'), otherDrive)).rejects.toThrow();
    expect(existsSync(join(home, 'to/x'))).toBe(true);
  });

  it('knows what is inside what', () => {
    expect(within('/a/b', '/a')).toBe(true);
    expect(within('/ab', '/a')).toBe(false);
  });
});
