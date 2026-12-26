import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diskStats, folderSize, MachineWatch, macNet, macProcs, netDev, procStat, programs, windowsSeen, type Proc } from './load.js';

const proc = (pid: number, name: string, more: Partial<Proc> = {}): Proc => ({ pid, parent: 1, name, cpu: 1, memory: 100, gpu: null, disk: null, system: false, ...more });

describe('what is running', () => {
  it('counts processes of one name as one program, and our own tree as Lobstack Core', () => {
    const got = programs([proc(10, 'chrome.exe'), proc(11, 'chrome#1'), proc(20, 'node'), proc(21, 'node', { parent: 20 }), proc(30, 'llama-server'), proc(40, 'svchost', { system: true })], 20);
    expect(got.map((x) => [x.name, x.kind, x.pids])).toEqual([
      ['chrome', 'app', [10, 11]],
      ['Lobstack Core', 'lobstack', [20, 21]],
      ['llama-server', 'model', [30]],
      ['svchost', 'system', [40]],
    ]);
    expect(got[0]).toMatchObject({ cpu: 2, memory: 200 });
  });

  it('reads Linux: a name with brackets in it, whole disks, no loopback', () => {
    expect(procStat('42 (tmux: (a) b) S 7 42 42 0 -1 4194560 1 0 0 0 30 12 0 0 20 0 1 0 99 1000 250 184467')).toEqual({ name: 'tmux: (a) b', parent: 7, ticks: 42, pages: 250 });
    expect(diskStats('   8 0 sda 1 0 10 0 1 0 20 0\n   8 1 sda1 1 0 10 0 1 0 20 0')).toEqual({ read: 5120, write: 10240 });
    expect(netDev('Inter-|\n face |\n lo: 9 0 0 0 0 0 0 0 9 0\n wlan0: 100 0 0 0 0 0 0 0 50 0\n veth1: 7 0 0 0 0 0 0 0 7 0')).toEqual({ down: 100, up: 50, name: 'wlan0' });
  });

  it('reads a Mac: a helper is its app', () => {
    const [chrome, sys] = macProcs('  501     1   501  40.0 204800 /Applications/Google Chrome.app/Contents/Frameworks/Helper (Renderer)\n   88     1     0   2.0  1024 /usr/libexec/logd', 8);
    expect(chrome).toMatchObject({ name: 'Google Chrome', cpu: 5, memory: 204800 * 1024, system: false });
    expect(sys).toMatchObject({ name: 'logd', system: true });
    expect(macNet('en0 1500 <Link#6> a0:b1 10 0 1000 20 0 500 0\nen0 1500 192.168.1 192.168.1.5 10 - 1000 20 - 500 -')).toEqual({ down: 1000, up: 500, name: 'en0' });
  });

  it('reads Windows: shares are of the whole computer', () => {
    const got = windowsSeen('{"p":[{"i":9,"p":1,"n":"Spotify","c":160,"m":5,"d":7,"g":12,"s":false}],"d":{"r":1,"w":2},"n":{"u":3,"d":4,"n":"Wi-Fi"},"v":"Radeon"}\r\n', 16);
    expect(got.procs[0]).toMatchObject({ name: 'Spotify', cpu: 10, gpu: 12, disk: 7 });
    expect(got).toMatchObject({ gpu: { percent: 12, name: 'Radeon' }, disk: { read: 1, write: 2 }, net: { up: 3, down: 4, name: 'Wi-Fi' } });
  });

  it('looks at this computer, and will not end the computer’s own programs', async () => {
    const w = new MachineWatch({ models: '/nowhere', agents: '/nowhere', trash: '/nowhere' });
    const now = await w.load();
    expect(now.memory.total).toBeGreaterThan(0);
    expect(now.programs.some((x) => x.kind === 'lobstack')).toBe(true);
    await expect(w.end('Lobstack Core')).rejects.toThrow(/needs that one/);
    await expect(w.end('Nothing by this name')).rejects.toThrow(/isn’t running/);
  });

  it('adds up a folder without following links, and leaves out what is counted elsewhere', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'size-'));
    mkdirSync(join(dir, 'a', 'b'), { recursive: true });
    mkdirSync(join(dir, 'models'));
    writeFileSync(join(dir, 'a', 'b', 'x'), 'x'.repeat(100));
    writeFileSync(join(dir, 'models', 'm'), 'x'.repeat(1000));
    symlinkSync(dir, join(dir, 'a', 'loop'));
    expect(await folderSize(dir, [join(dir, 'models')])).toBe(100);
  });
});
