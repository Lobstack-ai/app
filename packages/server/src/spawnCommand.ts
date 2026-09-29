/**
 * Spawning a command that might be a Windows batch file.
 *
 * WHY THIS EXISTS
 *
 * `npm`, `npx` and every other Node CLI on Windows is a `.cmd` shim, and since
 * the April 2024 security release (CVE-2024-27980) Node refuses to spawn a
 * `.cmd` or `.bat` without a shell: `spawn('npm.cmd', [...])` fails with
 * `EINVAL` before anything runs. The app ships Node 22, so on every Windows
 * machine the browser engine install died with `spawn EINVAL` and nothing
 * else — the error Brandon hit.
 *
 * `shell: true` would make it run, and would also hand every argument to
 * `cmd.exe` to re-parse, which is the injection the security release exists to
 * stop. So this does what cross-spawn (the MCP SDK's spawner) does: run the
 * batch file through `cmd.exe /d /s /c "<line>"` with every piece quoted and
 * every cmd metacharacter escaped, and pass that line verbatim.
 *
 *   /d  skip AutoRun, so a user's cmd profile cannot inject anything
 *   /s  strip exactly the outer quotes and keep the rest as written
 *   /c  run the line and exit
 *
 * Anything that is not a batch file — an `.exe`, a bare name on POSIX — is
 * spawned directly, exactly as before.
 */

import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';

export interface SpawnPlan {
  file: string;
  args: string[];
  /** True when `args` is a pre-quoted cmd.exe line and must reach it as written. */
  windowsVerbatimArguments: boolean;
}

/** cmd.exe's metacharacters, escaped with `^` once an argument is quoted. */
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/**
 * Quote one argument for the C runtime's parser, then escape it for cmd.exe.
 *
 * Two parsers see it, in this order: cmd.exe reads the line (and would act on
 * `&`, `|`, `%` ...), then the program's own runtime splits it into argv. The
 * backslash-and-quote rules are the runtime's; the carets are cmd's.
 */
export function quoteCmdArg(arg: string): string {
  // Backslashes before a quote are doubled, and the quote escaped.
  let out = arg.replace(/(\\*)"/g, '$1$1\\"');
  // Trailing backslashes are doubled so they do not escape our closing quote.
  out = out.replace(/(\\*)$/, '$1$1');
  out = `"${out}"`;
  return out.replace(CMD_META, '^$1');
}

/** The command itself: quoted only for cmd, since the runtime never parses argv[0]'s quotes. */
function quoteCmdFile(file: string): string {
  return file.replace(CMD_META, '^$1');
}

/**
 * What to actually spawn for `command args`, on this platform.
 *
 * Pure, and `platform`/`comspec` are parameters, so a test on Linux can assert
 * exactly what Windows would run.
 */
export function planSpawn(
  command: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  comspec: string | undefined = process.env.ComSpec ?? process.env.COMSPEC,
): SpawnPlan {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(command)) {
    return { file: command, args: [...args], windowsVerbatimArguments: false };
  }
  const line = [quoteCmdFile(command), ...args.map(quoteCmdArg)].join(' ');
  return {
    file: comspec || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    windowsVerbatimArguments: true,
  };
}

/**
 * `spawn`, except a `.cmd`/`.bat` on Windows runs through cmd.exe safely.
 *
 * Use this anywhere the command could be a batch file — which on Windows is
 * any Node CLI. `shell` is refused: the point is never to need one.
 */
export function spawnCommand(
  command: string,
  args: readonly string[],
  options: Omit<SpawnOptions, 'shell' | 'windowsVerbatimArguments'> = {},
): ChildProcess {
  const plan = planSpawn(command, args);
  return spawn(plan.file, plan.args, {
    ...options,
    ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
  });
}
