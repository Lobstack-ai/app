import { describe, expect, it } from 'vitest';

import { OUTSIDE_AGENTS, agentSearchPath, findOnPath, knownBinDirs, launchEnvFor, pathValue, windowsGitBash, withPath } from './acpAgents.js';
import { resolveCopilotCli } from './copilot.js';

/**
 * Finding agent programs on Windows (Brandon, 0.11.30: "none of the runtimes
 * actually work"), tested on any computer by handing the platform, the
 * environment and the disk in.
 */

const WIN_ENV: NodeJS.ProcessEnv = {
  // What a desktop app started before the person installed anything has: no npm, no winget links.
  Path: 'C:\\Windows\\system32;C:\\Windows',
  // Lower case so the paths read as written; Windows itself doesn't mind which.
  PATHEXT: '.com;.exe;.bat;.cmd;.vbs;.vbe;.js;.jse;.wsf;.wsh;.msc',
  APPDATA: 'C:\\Users\\b\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\b\\AppData\\Local',
  USERPROFILE: 'C:\\Users\\b',
  ProgramFiles: 'C:\\Program Files',
};

/** A disk that has exactly these files. */
const disk = (...files: string[]) => {
  const set = new Set(files.map((f) => f.toLowerCase()));
  return { isProgram: async (p: string) => set.has(p.toLowerCase()), exists: (p: string) => set.has(p.toLowerCase()) };
};

describe('finding a program on Windows', () => {
  it('reads PATH under its Windows spelling, `Path`', async () => {
    const d = disk('C:\\Windows\\system32\\where.exe');
    expect(await findOnPath('where', WIN_ENV, 'win32', d)).toBe('C:\\Windows\\system32\\where.exe');
  });

  it('finds npm’s .cmd shim, never the .ps1 beside it or a .js PATHEXT would hand to another program', async () => {
    const env = { ...WIN_ENV, Path: 'C:\\Users\\b\\AppData\\Roaming\\npm' };
    expect(await findOnPath('gemini', env, 'win32', disk('C:\\Users\\b\\AppData\\Roaming\\npm\\gemini.ps1'))).toBeNull();
    expect(await findOnPath('gemini', env, 'win32', disk('C:\\Users\\b\\AppData\\Roaming\\npm\\gemini.js'))).toBeNull();
    expect(await findOnPath('gemini', env, 'win32', disk('C:\\Users\\b\\AppData\\Roaming\\npm\\gemini.cmd'))).toBe('C:\\Users\\b\\AppData\\Roaming\\npm\\gemini.cmd');
  });

  it('takes a quoted PATH entry', async () => {
    const env = { ...WIN_ENV, Path: '"C:\\Program Files\\OpenCode";C:\\Windows' };
    expect(await findOnPath('opencode', env, 'win32', disk('C:\\Program Files\\OpenCode\\opencode.exe'))).toBe('C:\\Program Files\\OpenCode\\opencode.exe');
  });

  it('ROOT CAUSE: a program installed after the app started is not on the app’s PATH -- the installers’ own folders are searched too', async () => {
    const installed = disk(
      'C:\\Users\\b\\AppData\\Roaming\\npm\\opencode.cmd',
      'C:\\Users\\b\\AppData\\Local\\Microsoft\\WinGet\\Links\\copilot.exe',
      'C:\\Users\\b\\AppData\\Local\\hermes\\bin\\hermes-acp.exe',
      'C:\\Users\\b\\AppData\\Local\\cursor-agent\\cursor-agent.cmd',
    );
    // Before: the app's own PATH only.
    expect(await findOnPath('opencode', WIN_ENV, 'win32', installed)).toBeNull();
    // After: the same PATH, then the installers' folders.
    const env = agentSearchPath(WIN_ENV, 'win32');
    expect(await findOnPath('opencode', env, 'win32', installed)).toBe('C:\\Users\\b\\AppData\\Roaming\\npm\\opencode.cmd');
    expect(await findOnPath('copilot', env, 'win32', installed)).toBe('C:\\Users\\b\\AppData\\Local\\Microsoft\\WinGet\\Links\\copilot.exe');
    // Hermes Agent's own Windows installer puts it in %LOCALAPPDATA%\hermes\bin.
    expect(await findOnPath('hermes-acp', env, 'win32', installed)).toBe('C:\\Users\\b\\AppData\\Local\\hermes\\bin\\hermes-acp.exe');
    expect(await findOnPath('cursor-agent', env, 'win32', installed)).toBe('C:\\Users\\b\\AppData\\Local\\cursor-agent\\cursor-agent.cmd');
  });

  it('keeps the person’s order first, adds each folder once, and leaves one PATH key', () => {
    const env = agentSearchPath({ ...WIN_ENV, Path: 'C:\\Users\\b\\AppData\\Roaming\\npm\\;C:\\Windows' }, 'win32');
    expect(Object.keys(env).filter((k) => k.toUpperCase() === 'PATH')).toEqual(['PATH']);
    const dirs = pathValue(env).split(';');
    expect(dirs.slice(0, 2)).toEqual(['C:\\Users\\b\\AppData\\Roaming\\npm\\', 'C:\\Windows']);
    expect(dirs.filter((d) => /Roaming\\npm/i.test(d))).toHaveLength(1);
    expect(dirs).toContain('C:\\Users\\b\\AppData\\Local\\Microsoft\\WinGet\\Links');
  });

  it('a copy of the Windows environment with a new PATH has one key, so the child sees that one', () => {
    const env = withPath({ Path: 'old', Other: 'x' }, 'new');
    expect(env).toEqual({ Other: 'x', PATH: 'new' });
  });
});

describe('finding a program on a Mac', () => {
  it('ROOT CAUSE: an app gets /usr/bin:/bin only -- Homebrew and npm’s folders are searched too', async () => {
    const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: '/Users/b' };
    expect(knownBinDirs(env, 'darwin')).toEqual(expect.arrayContaining(['/opt/homebrew/bin', '/usr/local/bin', '/Users/b/.local/bin', '/Users/b/.npm-global/bin']));
    const d = disk('/opt/homebrew/bin/opencode');
    expect(await findOnPath('opencode', env, 'darwin', d)).toBeNull();
    expect(await findOnPath('opencode', agentSearchPath(env, 'darwin'), 'darwin', d)).toBe('/opt/homebrew/bin/opencode');
  });
});

describe('Claude Code on Windows needs Git Bash', () => {
  const claude = OUTSIDE_AGENTS.find((a) => a.id === 'claude-code')!;

  it('lets the person’s own CLAUDE_CODE_GIT_BASH_PATH through to it', () => {
    expect(claude.envKeys).toContain('CLAUDE_CODE_GIT_BASH_PATH');
  });

  it('points it at Git for Windows’ bash.exe when the person hasn’t, even with Git off the app’s PATH', () => {
    const d = disk('C:\\Program Files\\Git\\bin\\bash.exe');
    expect(launchEnvFor(claude, WIN_ENV, 'win32', d.exists)).toEqual({ CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Program Files\\Git\\bin\\bash.exe' });
    // Their own setting wins, and nothing is set off Windows or for another agent.
    expect(launchEnvFor(claude, { ...WIN_ENV, CLAUDE_CODE_GIT_BASH_PATH: 'D:\\git\\bin\\bash.exe' }, 'win32', d.exists)).toBeUndefined();
    expect(launchEnvFor(claude, WIN_ENV, 'darwin', d.exists)).toBeUndefined();
    expect(launchEnvFor(OUTSIDE_AGENTS.find((a) => a.id === 'codex')!, WIN_ENV, 'win32', d.exists)).toBeUndefined();
  });

  it('finds bash.exe beside a git.exe on PATH installed somewhere else, and says nothing when there is no Git', () => {
    const env = { ...WIN_ENV, Path: 'D:\\tools\\Git\\cmd' };
    expect(windowsGitBash(env, disk('D:\\tools\\Git\\cmd\\git.exe', 'D:\\tools\\Git\\bin\\bash.exe').exists)).toBe('D:\\tools\\Git\\bin\\bash.exe');
    expect(windowsGitBash(WIN_ENV, disk().exists)).toBeNull();
  });
});

describe('one GitHub Copilot: the account runtime finds the copy Lobstack installed', () => {
  it('ROOT CAUSE: "Use as default" for GitHub Copilot failed on a computer whose only Copilot is the one Settings installed', () => {
    const pkgExe = `C:\\data\\sessions\\acp-adapters\\copilot-1.0.114\\node_modules\\@github\\copilot-win32-${process.arch}\\copilot.exe`;
    const d = disk(pkgExe);
    expect(resolveCopilotCli(WIN_ENV, undefined, 'win32', d.exists)).toBeUndefined();
    expect(resolveCopilotCli(WIN_ENV, 'C:\\data\\sessions', 'win32', d.exists)).toBe(pkgExe);
  });

  it('and a winget install that came after the app started', () => {
    const d = disk('C:\\Users\\b\\AppData\\Local\\Microsoft\\WinGet\\Links\\copilot.exe');
    expect(resolveCopilotCli(WIN_ENV, undefined, 'win32', d.exists)).toBe('C:\\Users\\b\\AppData\\Local\\Microsoft\\WinGet\\Links\\copilot.exe');
  });
});
