import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process';
import { homedir } from 'node:os';
import { quoteWindowsArg } from '@harness/runtime';

/**
 * A terminal sign-in in a console window of its own, for a build whose
 * terminal panel can't run one (its pseudo-terminal didn't load). Without it
 * the press ended in "needs you to sign in" and nothing to sign in with.
 *
 * Windows only: `cmd /c start` opens a new console window running the
 * program, and returns at once. The line is built here from the catalogue's
 * own program and arguments (never from the agent), and refused when any
 * part holds something cmd.exe would read even inside quotes (`%`, `!`, `^`,
 * `"`), as `terminalSignInFor` refuses an untypeable command (safety review,
 * round 4, F5). Elsewhere there is no one window to open, so it says no and
 * the row gives the command to copy.
 */
export function signInWindowCommand(
  command: string,
  args: readonly string[],
  title: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): { command: string; args: string[] } | null {
  if (platform !== 'win32') return null;
  const parts = [command, ...args];
  if (parts.some((p) => /[%!^"\r\n]/.test(p))) return null;
  const safeTitle = title.replace(/[^A-Za-z0-9 .\-]/g, '').trim() || 'Sign in';
  const line = `start "${safeTitle}" ${parts.map(quoteWindowsArg).join(' ')}`;
  return { command: env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`] };
}

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => { unref(): void; on(event: 'error', fn: (err: Error) => void): unknown };

/** Open it; false when there is no window to open here, or it couldn't start. */
export async function openSignInWindow(
  command: string,
  args: readonly string[],
  title: string,
  deps: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; spawn?: SpawnFn } = {},
): Promise<boolean> {
  const cmd = signInWindowCommand(command, args, title, deps.platform, deps.env);
  if (!cmd) return false;
  const spawn = deps.spawn ?? (nodeSpawn as unknown as SpawnFn);
  return new Promise<boolean>((resolve) => {
    try {
      const child = spawn(cmd.command, cmd.args, { cwd: homedir(), detached: true, stdio: 'ignore', windowsVerbatimArguments: true, windowsHide: false });
      child.on('error', () => resolve(false));
      child.unref();
      // `start` either opened the window or failed to spawn: a spawn error arrives on the next tick.
      setTimeout(() => resolve(true), 50);
    } catch {
      resolve(false);
    }
  });
}
