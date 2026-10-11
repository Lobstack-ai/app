import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorCodes } from '@harness/core';
import {
  findGit,
  git,
  gitInstallUrl,
  gitMissingMessage,
  GitMissingError,
  probeRemote,
  resetGitCache,
  windowsGitCandidates,
} from './git.js';

/*
 * #166: a Windows machine with no git said "Not found" about a repository it
 * never asked, then printed `spawn git ENOENT`. These pin the one error that
 * replaced it.
 */

describe('finding git', () => {
  it('uses git on PATH when it runs', async () => {
    const bin = await findGit({ platform: 'linux', env: {}, works: async (b) => b === 'git' });
    expect(bin).toBe('git');
  });

  it('finds Git for Windows where its installer puts it, for a daemon started before the install', async () => {
    const env = { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\b\\AppData\\Local' };
    const user = 'C:\\Users\\b\\AppData\\Local\\Programs\\Git\\cmd\\git.exe';
    const bin = await findGit({
      platform: 'win32',
      env,
      exists: (p) => p === user,
      works: async (b) => b === user,
    });
    expect(bin).toBe(user);
    expect(windowsGitCandidates(env)).toContain('C:\\Program Files\\Git\\cmd\\git.exe');
  });

  it('answers null when there is none, and never looks in Windows paths elsewhere', async () => {
    const asked: string[] = [];
    const bin = await findGit({
      platform: 'darwin',
      env: { ProgramFiles: 'C:\\Program Files' },
      exists: () => true,
      works: async (b) => {
        asked.push(b);
        return false;
      },
    });
    expect(bin).toBeNull();
    expect(asked).toEqual(['git']);
  });
});

describe('when git is missing', () => {
  // Everywhere findGit looks: PATH, and on Windows where Git for Windows installs.
  const LOOKED = ['PATH', 'ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)', 'LOCALAPPDATA'] as const;
  const saved = Object.fromEntries(LOOKED.map((k) => [k, process.env[k]]));
  afterEach(() => {
    for (const k of LOOKED) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    resetGitCache();
  });

  function withoutGit(): void {
    process.env.PATH = '';
    // A runner with Git installed is a machine that has it; point the Windows look-ups nowhere.
    for (const k of LOOKED.slice(1)) process.env[k] = join(tmpdir(), 'no-git-here');
    resetGitCache();
  }

  it('every git call throws one typed error that says what to do', async () => {
    withoutGit();
    const err = await git(['--version']).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitMissingError);
    expect((err as GitMissingError).code).toBe(ErrorCodes.GIT_MISSING);
    expect((err as GitMissingError).message).toMatch(/Git isn’t installed on this computer/);
    expect((err as GitMissingError).message).not.toMatch(/ENOENT|spawn/);
  });

  it('a repository check says git is needed, not that the repository was not found', async () => {
    withoutGit();
    const probe = await probeRemote('https://github.com/Lobstack-ai/lob-bot', null);
    expect(probe).toMatchObject({ reachable: false, needsAuth: false, gitMissing: true });
    expect(probe.helpUrl).toMatch(/^https:\/\/git-scm\.com\/download\//);
    expect(probe.message).not.toMatch(/not found|ENOENT/i);
  });

  it('a later install is picked up without a restart', async () => {
    withoutGit();
    await expect(git(['--version'])).rejects.toBeInstanceOf(GitMissingError);
    process.env.PATH = saved.PATH;
    const res = await git(['--version']);
    expect(res.ok).toBe(true);
  });

  it('tells each platform its own way to install', () => {
    expect(gitMissingMessage('win32')).toMatch(/Git for Windows/);
    expect(gitMissingMessage('darwin')).toMatch(/xcode-select --install/);
    expect(gitMissingMessage('linux')).toMatch(/package manager/);
    expect(gitInstallUrl('win32')).toBe('https://git-scm.com/download/win');
  });
});
