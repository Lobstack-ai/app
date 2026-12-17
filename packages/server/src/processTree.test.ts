import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { killProcessTree, parsePs, treeTargets } from './processTree.js';
import { TerminalHub, loadPty } from './terminal.js';

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('a process tree, as `ps` shows it', () => {
  const rows = parsePs(
    [
      `  ${process.pid}  1  ${process.pid}`, // this daemon
      ' 500  ' + process.pid + '  500', // the shell: its own session and group
      ' 501  500  501', // a job the shell put in a group of its own (the login)
      ' 502  501  501', // what the login started
      ' 503  502  503', // a helper that made a group of its own
      ' 600  1  600', // somebody else
      'garbage',
    ].join('\n'),
  );

  it('reads pid, parent and group', () => {
    expect(rows).toHaveLength(6);
    expect(rows[2]).toEqual({ pid: 501, ppid: 500, pgid: 501 });
  });

  it('takes every process under the shell and every group they are in, and nothing else', () => {
    const t = treeTargets(rows, 500);
    expect(t.pids.sort()).toEqual([500, 501, 502, 503]);
    expect(t.groups.sort()).toEqual([500, 501, 503]);
  });

  it('never this process or its group', () => {
    const t = treeTargets([...rows, { pid: 504, ppid: 500, pgid: rows[0]!.pgid }], 500);
    expect(t.pids).not.toContain(process.pid);
    expect(t.groups).not.toContain(rows[0]!.pgid);
  });
});

describe('stopping a tree', () => {
  it('on Windows, is taskkill /T on the shell’s pid', async () => {
    const seen: number[] = [];
    await killProcessTree(4321, { platform: 'win32', taskkill: async (pid) => void seen.push(pid) });
    expect(seen).toEqual([4321]);
  });

  it('elsewhere, hangs up every group in the tree, then kills what is still there', async () => {
    const sent: string[] = [];
    const left = new Set([-501]);
    await killProcessTree(500, {
      platform: 'linux',
      ps: async () => ' 500 1 500\n 501 500 501\n 502 501 501\n',
      signal: (target, sig) => {
        if (sig === 0) return left.has(target);
        sent.push(`${sig} ${target}`);
        return true;
      },
      sleep: async () => undefined,
    });
    expect(sent.filter((s) => s.startsWith('SIGHUP'))).toEqual(['SIGHUP -500', 'SIGHUP -501', 'SIGHUP 500', 'SIGHUP 501', 'SIGHUP 502']);
    expect(sent.filter((s) => s.startsWith('SIGKILL'))).toHaveLength(5);
  });

  it('refuses this process, init and nonsense', async () => {
    const sent: unknown[] = [];
    for (const pid of [process.pid, 1, 0, -5, Number.NaN]) {
      await killProcessTree(pid, { platform: 'linux', ps: async () => '', signal: (t) => (sent.push(t), true), sleep: async () => undefined, taskkill: async () => void sent.push(pid) });
    }
    expect(sent).toEqual([]);
  });
});

/*
 * For real, on a real pseudo-terminal: a login typed into the shell that
 * ignores the hang-up (as one waiting on its browser can) and started a
 * helper that does too. Before, closing the terminal left both running.
 */
describe.skipIf(process.platform === 'win32')('closing a real terminal', () => {
  it('stops the login typed into it, and what the login started', async () => {
    const spawn = await loadPty();
    if (!spawn) return; // no native module in this build: nothing real to test
    const dir = mkdtempSync(join(tmpdir(), 'lobstack-tree-'));
    const out = join(dir, 'pids.json');
    const login = join(dir, 'login.cjs');
    writeFileSync(
      login,
      [
        "process.on('SIGHUP', () => {});",
        "const c = require('node:child_process').spawn(process.execPath, ['-e', \"process.on('SIGHUP', () => {}); setInterval(() => {}, 1000)\"], { stdio: 'ignore' });",
        `require('node:fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify([process.pid, c.pid]));`,
        'setInterval(() => {}, 1000);',
      ].join('\n'),
    );
    const hub = new TerminalHub({ emit: () => undefined }, spawn, { shell: () => ({ file: '/bin/bash', args: ['--norc', '-i'] }) });
    const t = hub.open({ cwd: dir, signIn: true });
    try {
      hub.input(t.terminalId, `'${process.execPath}' '${login}'\r`);
      for (let i = 0; i < 100 && !existsSync(out); i++) await sleep(50);
      const pids = JSON.parse(readFileSync(out, 'utf8')) as number[];
      expect(pids.every(alive)).toBe(true);

      await hub.close(t.terminalId);
      for (let i = 0; i < 40 && pids.some(alive); i++) await sleep(50);
      expect(pids.filter(alive)).toEqual([]);
    } finally {
      await hub.closeAll();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});
