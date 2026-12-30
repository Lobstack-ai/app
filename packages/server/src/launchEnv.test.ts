import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';

/**
 * The whole daemon start, in a child process, for the one claim that only a
 * real process can prove: after `readLaunchSecrets`, nothing the daemon
 * spawns can see the vault key or the token -- including a spawn site that
 * passes `process.env` straight through, which is exactly the bug D2 was.
 */
describe('the vault key is not in the environment after startup', () => {
  it('a child spawned with the daemon\u2019s whole environment does not get it', async () => {
    const key = randomBytes(32).toString('base64');
    const script = `
      const { readLaunchSecrets } = await import(${JSON.stringify(new URL('./launchSecrets.ts', import.meta.url).href)});
      const got = await readLaunchSecrets();
      const { execFileSync } = await import('node:child_process');
      // The careless spawn: the daemon's entire environment, passed on.
      const seen = execFileSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.env))'], { env: process.env }).toString();
      process.stdout.write(JSON.stringify({ keys: got.vaultKeys.length, token: Boolean(got.token), child: JSON.parse(seen) }));
    `;
    {
      const out = await new Promise<string>((resolve, reject) => {
        const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
          // The package directory, so `--import tsx` resolves.
          cwd: new URL('..', import.meta.url).pathname,
          env: { ...process.env, HARNESS_SECRETS: 'stdin', HARNESS_VAULT_KEY: key, HARNESS_TOKEN: 'x'.repeat(40) },
          stdio: ['pipe', 'pipe', 'inherit'],
        });
        let text = '';
        child.stdout.on('data', (d) => (text += d));
        child.on('error', reject);
        child.on('close', () => resolve(text));
        child.stdin.end(`${JSON.stringify({ v: 1, token: 'y'.repeat(43), vaultKeys: [{ key, from: 'keychain' }] })}\n`);
      });
      const result = JSON.parse(out) as { keys: number; token: boolean; child: Record<string, string> };
      expect(result.keys).toBe(1);
      expect(result.token).toBe(true);
      expect(result.child.HARNESS_VAULT_KEY).toBeUndefined();
      expect(result.child.HARNESS_TOKEN).toBeUndefined();
      expect(result.child.HARNESS_SECRETS).toBeUndefined();
      expect(JSON.stringify(result.child)).not.toContain(key);
    }
  }, 30_000);
});
