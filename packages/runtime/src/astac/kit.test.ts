import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
// @ts-expect-error -- plain JavaScript, copied from Lobstack-ai/astac by scripts/sync-astac.mjs
import { runAll } from '../__fixtures__/astac-kit/run.mjs';

/**
 * LobstackOS keeps the promises any app that runs Astac has to keep (HOSTS.md
 * in Lobstack-ai/astac). The kit starts the real engine in a process of its
 * own, plays the person and the outside, and closes it without warning.
 */
it('LobstackOS passes the Astac test kit', { timeout: 240_000 }, async () => {
  const host = fileURLToPath(new URL('../__fixtures__/astac-kit/host.ts', import.meta.url));
  const all = (await runAll([process.execPath, '--import', 'tsx', host])) as Array<{ name: string; wrong: string[] }>;
  expect(all.length).toBeGreaterThanOrEqual(28);
  expect(all.filter((r) => r.wrong.length)).toEqual([]);
});
