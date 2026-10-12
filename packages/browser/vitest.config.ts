import { configDefaults, defineConfig } from 'vitest/config';

/**
 * Every meaningful test in this package launches a real Chromium against a
 * real local HTTP server, because the things worth proving here -- that a
 * login cookie survives a restart, that an off-list redirect is refused --
 * cannot be proven against a mock of the thing being tested.
 *
 * That makes the tests slow rather than flaky, so the timeouts are generous
 * and the suite runs single-file at a time: several persistent contexts over
 * the same profile directory would fight over Chromium's singleton lock.
 */
export default defineConfig({
  test: {
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    /* From src only: a built package has its compiled tests in dist too (see core/vitest.config.ts). */
    exclude: [...configDefaults.exclude, 'dist/**'],
  },
});
