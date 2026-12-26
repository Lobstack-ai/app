import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

/*
 * The schedule library, loaded the way the daemon loads it.
 *
 * cron-parser 5 changed what its default import is. Under vitest it still
 * worked; under the daemon's own loader every schedule came back null, and a
 * null is swallowed as "never". So this asks a real Node, not vitest.
 */
it('a schedule has a next run in a real Node process, not only under vitest', () => {
  const routines = new URL('./routines.ts', import.meta.url).href;
  const code = `const { nextRunAt } = await import(${JSON.stringify(routines)}); console.log(nextRunAt('0 9 * * *', new Date('2026-12-26T12:00:00Z'), 'America/Chicago'));`;
  const out = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) });
  expect(out.stderr).toBe('');
  expect(out.stdout.trim()).toBe('2026-12-26T15:00:00.000Z');
});
