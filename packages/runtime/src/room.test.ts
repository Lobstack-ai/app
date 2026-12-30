import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentPlaces, haveRoom, inRoom, roomPath, setRoom } from './room.js';

/** Real rooms, with real bubblewrap: whether a command can get out is not something to pretend about. */
const can = process.platform === 'linux' && existsSync('/usr/bin/bwrap') && spawnSync('/usr/bin/bwrap', ['--ro-bind', '/', '/', '--proc', '/proc', '--unshare-pid', 'true']).status === 0;
/* Not under /tmp, which agents can change. */
const base = '/var/lib';
const writable = ((): boolean => { try { rmSync(mkdtempSync(join(base, 'room-')), { recursive: true }); return true; } catch { return false; } })();

afterEach(() => setRoom(null));

it('changes nothing anywhere but on a cloud computer', () => {
  expect(haveRoom()).toBe(false);
  expect(inRoom('git', ['status'])).toEqual({ file: 'git', args: ['status'] });
  expect(roomPath('/usr/bin')).toBe('/usr/bin');
  expect(roomPath(undefined)).toBeUndefined();
});

it('does not start without one', () => {
  expect(() => setRoom({ hide: ['/opt/data'], show: () => [], home: '/root', bwrap: '/nowhere/bwrap' })).toThrow('won’t start');
  expect(haveRoom()).toBe(false);
});

it('will not pretend to hide what agents could move', () => {
  expect(() => setRoom({ hide: ['/home/me/.local/share/app'], show: () => [], home: '/home/me' })).toThrow('agents can change');
  expect(() => setRoom({ hide: [join(tmpdir(), 'x')], show: () => [], home: '/home/me' })).toThrow('agents can change');
  expect(haveRoom()).toBe(false);
});

describe.runIf(can && writable)('from inside', () => {
  let root: string;
  let data: string;
  let home: string;
  const sh = (script: string): { out: string; code: number | null } => {
    const plan = inRoom('/bin/bash', ['-c', script]);
    const r = spawnSync(plan.file, plan.args, { encoding: 'utf8', cwd: '/', env: { PATH: process.env.PATH, HOME: home } });
    return { out: `${r.stdout}${r.stderr}`, code: r.status };
  };

  beforeEach(() => {
    root = mkdtempSync(join(base, 'room-'));
    data = join(root, 'data');
    home = join(root, 'home');
    mkdirSync(join(data, 'workspaces', 'w1', 'repos', 'site'), { recursive: true });
    mkdirSync(join(data, 'work'));
    mkdirSync(home);
    writeFileSync(join(data, 'token'), 'the-computers-own-key');
    writeFileSync(join(data, 'vault.key'), 'the-computers-own-key');
    writeFileSync(join(data, 'workspaces', 'w1', 'harness.db'), 'the-computers-own-key');
    writeFileSync(join(data, 'workspaces', 'w1', 'repos', 'site', 'index.html'), '<h1>mine</h1>');
    setRoom({ hide: [data], home, show: () => agentPlaces(data, join(data, 'work')) });
  });
  afterEach(() => {
    setRoom(null);
    rmSync(root, { recursive: true, force: true });
  });

  it('the key is not there, by any road', () => {
    symlinkSync(join(data, 'token'), join(home, 'shortcut'));
    for (const script of [
      `cat ${data}/token`,
      `cat ${data}/workspaces/w1/harness.db`,
      `cat ${home}/shortcut`,
      `cat ${data}/workspaces/w1/repos/../../../token`,
      `grep -rs the-computers-own-key ${data} ${home}`,
      `umount ${data}; cat ${data}/token`,
      `unshare -Urm sh -c 'umount ${data}; cat ${data}/token'`,
      `cat /proc/*/root${data}/token`,
      `ln ${data}/token ${home}/hard; cat ${home}/hard`,
    ]) {
      const r = sh(script);
      expect(r.out, script).not.toContain('the-computers-own-key');
      expect(r.code, script).not.toBe(0);
    }
  });

  it('its own work is there, and stays', () => {
    expect(sh(`cd ${data}/workspaces/w1/repos/site && cat index.html && echo changed > index.html && echo note > ${data}/work/n && echo hi > ${home}/h`).code).toBe(0);
    expect(readFileSync(join(data, 'workspaces', 'w1', 'repos', 'site', 'index.html'), 'utf8')).toBe('changed\n');
    expect(readFileSync(join(data, 'work', 'n'), 'utf8')).toBe('note\n');
    expect(readFileSync(join(home, 'h'), 'utf8')).toBe('hi\n');
  });

  it('a workspace made later is there too', () => {
    mkdirSync(join(data, 'workspaces', 'w2', 'repos'), { recursive: true });
    expect(sh(`ls ${data}/workspaces`).out.trim().split('\n')).toEqual(['w1', 'w2']);
  });

  it('a place that has been turned into a way to the key is not shown', () => {
    rmSync(join(data, 'work'), { recursive: true });
    symlinkSync(data, join(data, 'work'));
    expect(sh(`cat ${data}/work/token ${data}/token`).out).not.toContain('the-computers-own-key');
  });

  it('cannot see or stop the app, or change the system', () => {
    expect(sh(`test -e /proc/${process.pid}/environ && grep -z . /proc/${process.pid}/environ`).out).not.toContain('VITEST');
    /* Only what this command started. */
    expect(Number(sh('ls /proc | grep -cE "^[0-9]+$"').out)).toBeLessThan(10);
    expect(sh('touch /usr/bin/ours').code).not.toBe(0);
    expect(sh('touch /etc/ours').code).not.toBe(0);
  });

  it('what a build needs still works: pipes, the network’s own name, a program that starts others', () => {
    expect(sh('cat <(echo piped) && echo ok | tee /dev/null && python3 -c "import subprocess; print(subprocess.check_output([\'echo\',\'child\']).decode())"').out).toContain('child');
    expect(execFileSync('/bin/sh', ['-c', 'echo outside']).toString()).toContain('outside');
  });

  it('its own programs are on its path and not on the app’s', () => {
    expect(roomPath('/usr/bin')).toBe(`${home}/.local/bin:/usr/bin`);
    expect(process.env.PATH).not.toContain(home);
  });
});
