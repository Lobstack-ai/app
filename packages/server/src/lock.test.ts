import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ScreenLock } from './lock.js';

const file = (): string => join(mkdtempSync(join(tmpdir(), 'lock-')), 'lock.json');

describe('the lock screen', () => {
  it('stays locked over a restart, and never keeps the PIN itself', async () => {
    const f = file();
    const a = new ScreenLock(f);
    expect(await a.setPin('483920')).toEqual({ ok: true });
    a.lock();
    expect(readFileSync(f, 'utf8')).not.toContain('483920');
    if (process.platform !== 'win32') expect(statSync(f).mode & 0o077).toBe(0);
    const b = new ScreenLock(f);
    expect([b.hasPin, b.locked]).toEqual([true, true]);
    expect(await b.tryPin('483920')).toEqual({ ok: true });
  });

  it('makes a guesser wait, longer each time, over a restart too', async () => {
    let now = 1_000_000;
    const f = file();
    const l = new ScreenLock(f, () => now);
    await l.setPin('483920');
    /* All at once: they still count one by one. */
    const all = await Promise.all(Array.from({ length: 6 }, () => l.tryPin('111222')));
    expect(all.slice(0, 4).map((t) => !t.ok && t.left)).toEqual([4, 3, 2, 1]);
    expect(all[4]).toMatchObject({ reason: 'wait', waitMs: 30_000 });
    const again = new ScreenLock(f, () => now);
    expect(await again.tryPin('483920')).toMatchObject({ ok: false, reason: 'wait' });
    now += 30_000;
    expect(await again.tryPin('111222')).toMatchObject({ reason: 'wait', waitMs: 60_000 });
    now += 60_000;
    expect(await again.tryPin('483920')).toEqual({ ok: true });
    expect(again.waitMs).toBe(0);
  });

  it('wants six digits, not an easy run, and the old PIN to change or remove it', async () => {
    const l = new ScreenLock(null);
    expect(await l.setPin('12ab')).toMatchObject({ reason: 'digits' });
    expect(await l.setPin('123456')).toMatchObject({ reason: 'weak' });
    expect(await l.setPin('777777')).toMatchObject({ reason: 'weak' });
    await l.setPin('483920');
    expect(await l.setPin('592011')).toMatchObject({ ok: false, reason: 'wrong' });
    expect(await l.setPin(null, '000001')).toMatchObject({ ok: false });
    expect(await l.setPin(null, '483920')).toEqual({ ok: true });
    expect(l.hasPin).toBe(false);
  });
});
