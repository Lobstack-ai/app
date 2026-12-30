import { afterEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ file: string; args: string[]; opts: Record<string, unknown> }> = [];
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>();
  return {
    ...real,
    spawn: (file: string, args: string[], opts: Record<string, unknown>) => {
      calls.push({ file, args, opts });
      return { pid: 1 } as unknown;
    },
  };
});

const { planSpawn, quoteCmdArg, spawnCommand } = await import('./spawnCommand.js');

/*
 * `spawn EINVAL` on every Windows machine: Node 22 refuses to spawn a .cmd
 * without a shell, and npm on Windows is npm.cmd. These pin what Windows is
 * handed, from a Linux box, by faking the platform.
 */
describe('spawning a command that may be a batch file', () => {
  const realPlatform = process.platform;
  const fakePlatform = (p: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value: p });
  afterEach(() => {
    fakePlatform(realPlatform);
    calls.length = 0;
  });

  it('runs a .cmd on Windows through cmd.exe /d /s /c, verbatim, never with shell', () => {
    fakePlatform('win32');
    const prev = process.env.ComSpec;
    process.env.ComSpec = 'C:\\Windows\\system32\\cmd.exe';
    try {
      spawnCommand('C:\\Program Files\\Lobstack\\runtime\\npm.cmd', ['install', 'playwright-core'], { cwd: 'C:\\x' });
    } finally {
      if (prev === undefined) delete process.env.ComSpec;
      else process.env.ComSpec = prev;
    }
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call!.file).toBe('C:\\Windows\\system32\\cmd.exe');
    expect(call!.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    expect(call!.args[3]).toBe('"C:\\Program^ Files\\Lobstack\\runtime\\npm.cmd ^"install^" ^"playwright-core^""');
    expect(call!.opts.windowsVerbatimArguments).toBe(true);
    expect(call!.opts.shell).toBeUndefined();
    expect(call!.opts.cwd).toBe('C:\\x');
  });

  it('spawns an .exe on Windows directly', () => {
    fakePlatform('win32');
    spawnCommand('C:\\runtime\\node.exe', ['server.mjs']);
    expect(calls[0]).toMatchObject({ file: 'C:\\runtime\\node.exe', args: ['server.mjs'] });
    expect(calls[0]!.opts.windowsVerbatimArguments).toBeUndefined();
  });

  it('leaves everything alone off Windows, even a name ending in .cmd', () => {
    fakePlatform('linux');
    spawnCommand('/usr/bin/npm', ['exec', '--', 'x']);
    expect(calls[0]).toMatchObject({ file: '/usr/bin/npm', args: ['exec', '--', 'x'] });
    expect(planSpawn('odd.cmd', ['a'], 'darwin')).toEqual({ file: 'odd.cmd', args: ['a'], windowsVerbatimArguments: false });
  });

  it('matches .bat and any case', () => {
    expect(planSpawn('X.BAT', [], 'win32', undefined).file).toBe('cmd.exe');
    expect(planSpawn('npx.Cmd', [], 'win32', undefined).file).toBe('cmd.exe');
  });

  it('escapes what cmd.exe would otherwise act on', () => {
    // `&` would start a second command; `%` would expand a variable.
    expect(quoteCmdArg('a & del *')).toBe('^"a^ ^&^ del^ ^*^"');
    expect(quoteCmdArg('%PATH%')).toBe('^"^%PATH^%^"');
    // Quotes and trailing backslashes survive the C runtime's parser.
    expect(quoteCmdArg('say "hi"')).toBe('^"say^ \\^"hi\\^"^"');
    expect(quoteCmdArg('C:\\dir\\')).toBe('^"C:\\dir\\\\^"');
  });
});
