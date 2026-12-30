import { PassThrough } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseLaunchLine, readLaunchSecrets, takeEnv, watchForShellExit } from './launchSecrets.js';

const TOKEN = randomBytes(32).toString('base64url');
const KEY = randomBytes(32).toString('base64');

describe('what the shell hands the daemon', () => {
  /*
   * The point of the channel. Anything left in `process.env` is inherited by
   * every child the daemon spawns that forgets `cleanEnv()` -- the browser
   * installer did -- and is readable in /proc for the life of the process.
   */
  it('reads the legacy variables and leaves none of them in the environment', async () => {
    const env: NodeJS.ProcessEnv = { HARNESS_VAULT_KEY: KEY, HARNESS_TOKEN: TOKEN, PATH: '/usr/bin' };
    const got = await readLaunchSecrets(env, new PassThrough(), 50);
    expect(got.token).toBe(TOKEN);
    expect(got.vaultKeys.map((k) => k.key.toString('base64'))).toEqual([KEY]);
    expect(got.fromShell).toBe(false);
    expect(env).toEqual({ PATH: '/usr/bin' });
  });

  it('reads one line from stdin when the shell says one is coming', async () => {
    const env: NodeJS.ProcessEnv = { HARNESS_SECRETS: 'stdin' };
    const input = new PassThrough();
    input.write(`${JSON.stringify({ v: 1, token: TOKEN, vaultKeys: [{ key: KEY, from: 'keychain' }] })}\n`);
    const got = await readLaunchSecrets(env, input, 1000);
    expect(got).toMatchObject({ token: TOKEN, fromShell: true });
    expect(got.vaultKeys).toHaveLength(1);
    expect(got.vaultKeys[0]?.source).toBe('keychain');
    expect(env.HARNESS_SECRETS).toBeUndefined();
  });

  it('a shell that never sends its line is an error that says what to do, not a hang', async () => {
    await expect(readLaunchSecrets({ HARNESS_SECRETS: 'stdin' }, new PassThrough(), 30)).rejects.toThrow(/Quit the app/);
  });

  it('refuses a short token and a key of the wrong length, without echoing either', () => {
    expect(() => parseLaunchLine(JSON.stringify({ v: 1, token: 'short' }))).toThrow(/too short/);
    let message = '';
    try {
      parseLaunchLine(JSON.stringify({ v: 1, vaultKeys: [{ key: 'c2VjcmV0LXZhbHVl', from: 'keychain' }] }));
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/expected 32/);
    expect(message).not.toContain('c2VjcmV0LXZhbHVl');
    expect(() => parseLaunchLine('{"v":2}')).toThrow(/Reinstall/);
    // A key that does not say where it came from is never taken for the
    // keychain's: that label is what lets the daemon delete the key file.
    expect(() => parseLaunchLine(JSON.stringify({ v: 1, vaultKeys: [{ key: KEY }] }))).toThrow(/where it came from/);
    expect(parseLaunchLine(JSON.stringify({ v: 1, vaultKeys: [{ key: KEY, from: 'file' }] })).vaultKeys[0]?.source).toBe('file');
  });

  it('takeEnv deletes even what it does not return', () => {
    const env: NodeJS.ProcessEnv = { X: '   ' };
    expect(takeEnv('X', env)).toBeNull();
    expect('X' in env).toBe(false);
  });

  /* The daemon dies with the app because the kernel closes this pipe. */
  it('notices the shell going', async () => {
    const input = new PassThrough();
    let gone = 0;
    watchForShellExit(input, () => gone++);
    input.end();
    await new Promise((r) => setTimeout(r, 10));
    expect(gone).toBe(1);
  });
});
