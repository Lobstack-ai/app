import { describe, expect, it } from 'vitest';
import { openSignInWindow, signInWindowCommand } from './signInWindow.js';

/*
 * A build whose terminal panel has no pseudo-terminal still gets a sign-in
 * the person can see: a console window of its own, on Windows. CI's Windows
 * job opens one for real (scripts/diagnose-runtime-signin.mjs --no-pty).
 */

const NODE = 'C:\\Users\\crens\\AppData\\Local\\Lobstack\\daemon\\runtime\\node.exe';
const ENTRY = 'C:\\Users\\crens\\AppData\\Roaming\\agent-harness\\acp-adapters\\claude-code-0.109.1\\node_modules\\@agentclientprotocol\\claude-agent-acp\\dist\\index.js';

describe('a sign-in in a window of its own', () => {
  it('is `cmd /c start` with the catalogue’s own program, quoted for cmd.exe', () => {
    const c = signInWindowCommand(NODE, [ENTRY, '--cli', 'auth', 'login', '--claudeai'], 'Sign in to Claude Code', 'win32', { ComSpec: 'C:\\Windows\\system32\\cmd.exe' });
    expect(c).toEqual({
      command: 'C:\\Windows\\system32\\cmd.exe',
      args: ['/d', '/s', '/c', `"start "Sign in to Claude Code" ${NODE} ${ENTRY} --cli auth login --claudeai"`],
    });
  });

  it('quotes a path with a space', () => {
    const c = signInWindowCommand('C:\\Program Files\\Lobstack\\node.exe', ['x'], 'Sign in', 'win32', {});
    expect(c?.args[3]).toBe('"start "Sign in" "C:\\Program Files\\Lobstack\\node.exe" x"');
  });

  it('refuses anything cmd.exe would read inside quotes, and keeps the title plain', () => {
    expect(signInWindowCommand(NODE, ['%USERPROFILE%'], 'Sign in', 'win32', {})).toBeNull();
    expect(signInWindowCommand(NODE, ['a!b'], 'Sign in', 'win32', {})).toBeNull();
    expect(signInWindowCommand(NODE, ['a"b'], 'Sign in', 'win32', {})).toBeNull();
    expect(signInWindowCommand(NODE, ['x'], 'Sign in to "x" & del', 'win32', {})?.args[3]).toContain('start "Sign in to x  del"');
  });

  it('is Windows only: elsewhere there is no one window to open', async () => {
    expect(signInWindowCommand(NODE, [], 'Sign in', 'darwin', {})).toBeNull();
    expect(await openSignInWindow(NODE, [], 'Sign in', { platform: 'linux' })).toBe(false);
  });

  it('opens detached and visible, and says no when it cannot start', async () => {
    const seen: Array<{ command: string; options: Record<string, unknown> }> = [];
    const ok = await openSignInWindow(NODE, ['x'], 'Sign in', {
      platform: 'win32',
      env: {},
      spawn: (command, _args, options) => (seen.push({ command, options: options as Record<string, unknown> }), { unref: () => undefined, on: () => undefined }),
    });
    expect(ok).toBe(true);
    expect(seen[0]?.options).toMatchObject({ detached: true, windowsHide: false, windowsVerbatimArguments: true, stdio: 'ignore' });
    const failed = await openSignInWindow(NODE, ['x'], 'Sign in', {
      platform: 'win32',
      env: {},
      spawn: () => ({ unref: () => undefined, on: (_e: 'error', fn: (err: Error) => void) => queueMicrotask(() => fn(new Error('ENOENT'))) }),
    });
    expect(failed).toBe(false);
  });
});
