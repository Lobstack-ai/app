import { describe, expect, it } from 'vitest';
import { failureLine } from './browserEngine.js';

/**
 * The one message the browser install produces when it goes wrong.
 *
 * WHAT WENT WRONG, AND WHY A TEST IS WORTH IT
 *
 * `run()` took the last non-empty line of a failed command's output, under a
 * comment saying the useful sentence is always at the end. It is not: when the
 * failing tool throws, the end of its output is a stack trace and the last line
 * is a frame.
 *
 * Running the install for real behind a proxy that blocks cdn.playwright.dev
 * produced this, and nothing else:
 *
 *     Could not download Chromium:     at ChildProcess._handle.onexit
 *     (node:internal/child_process:293:12)
 *
 * Four lines above it, Playwright had said exactly what happened. Somebody
 * shown the 403 checks their network or their proxy; somebody shown a Node
 * internal frame has nowhere to go, and this connector's whole reason for
 * having an install step is that it can be slow and can fail.
 *
 * The fixture below is the real output, trimmed. Nothing here is invented.
 */

const PLAYWRIGHT_403 = `
Downloading Chrome for Testing 153.0.8010.12 (playwright chromium v1243)\u001b[2m from https://cdn.playwright.dev/builds/cft/153.0.8010.12/linux64/chrome-linux64.zip\u001b[22m
Error: Download failed: server returned code 403 body 'request blocked: no rule or allowlist entry allows host "cdn.playwright.dev"'. URL: https://cdn.playwright.dev/builds/cft/153.0.8010.12/linux64/chrome-linux64.zip
    at IncomingMessage.handleError (/engine/node_modules/playwright-core/lib/coreBundle.js:32551:23)
    at IncomingMessage.emit (node:events:531:35)
    at endReadableNT (node:internal/streams/readable:1698:12)
    at process.processTicksAndRejections (node:internal/process/task_queues:89:21)
Failed to install browsers
Error: Failed to download Chrome for Testing 153.0.8010.12 (playwright chromium v1243), caused by
Error: Download failure, code=1
    at ChildProcess.<anonymous> (/engine/node_modules/playwright-core/lib/coreBundle.js:32428:32)
    at ChildProcess.emit (node:events:519:28)
    at ChildProcess._handle.onexit (node:internal/child_process:293:12)
`;

describe('explaining a failed browser-engine install', () => {
  it('does not hand back a stack frame', () => {
    const line = failureLine(PLAYWRIGHT_403, 1);
    expect(line).not.toMatch(/^\s*at\s/);
    expect(line).not.toContain('node:internal');
  });

  /*
   * The CAUSE, not the summary. Dropping frames alone was not enough: the
   * last error line here is "Error: Download failure, code=1", which is true,
   * tidy and says nothing. Playwright prints what went wrong and then
   * summarises it, so the first error line is the one to keep.
   */
  it('keeps the reason rather than the summary of it', () => {
    const line = failureLine(PLAYWRIGHT_403, 1);
    expect(line).toContain('403');
    expect(line).toContain('cdn.playwright.dev');
    expect(line).not.toBe('Error: Download failure, code=1');
  });

  it('takes the ANSI off, because it arrives mid-sentence', () => {
    const line = failureLine(
      'Downloading \u001b[2mfrom somewhere\u001b[22m\nError: it went \u001b[31mwrong\u001b[39m\n',
      1,
    );
    expect(line).not.toContain('\u001b');
    expect(line).toBe('Error: it went wrong');
  });

  it('drops npm chatter, which is never the reason', () => {
    const line = failureLine(
      'npm warn deprecated uuid@9.0.1: no longer supported\nError: ENOSPC: no space left on device\nnpm notice\n',
      1,
    );
    expect(line).toBe('Error: ENOSPC: no space left on device');
  });

  /*
   * The first line is a fragment ONLY when the buffer overflowed. On a short
   * output it is whole, and on a one-line output it is the only thing there
   * is — dropping it unconditionally turned "ENOSPC" into "exit 1".
   */
  it('keeps the first line when nothing was cut off', () => {
    expect(failureLine('Error: ENOSPC: no space left on device\n', 1, false)).toBe(
      'Error: ENOSPC: no space left on device',
    );
  });

  it('drops a truncated first line when the buffer overflowed', () => {
    const line = failureLine('t allows host "cdn"\nError: the real reason\n', 1, true);
    expect(line).toBe('Error: the real reason');
  });

  it('falls back to the exit code rather than to nothing', () => {
    expect(failureLine('    at somewhere (x.js:1:1)\n', 7)).toBe('exit 7');
    expect(failureLine('', null)).toBe('exit ?');
  });

  it('does not return something too long to read in a status line', () => {
    expect(failureLine(`Error: ${'x'.repeat(2000)}`, 1).length).toBeLessThanOrEqual(300);
  });
});

describe('the browser download', () => {
  /*
   * The one spawn site that passed the daemon's whole environment on. With the
   * vault key in that environment, Playwright's installer -- and anything it
   * ran -- could read it. Asserted on what the child actually sees.
   */
  it('runs with a clean environment: no daemon secrets, and what it was given', async () => {
    const { run } = await import('./browserEngine.js');
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'browser-env-'));
    process.env.HARNESS_VAULT_KEY = 'vault-key-must-not-leak';
    process.env.SOME_API_KEY = 'api-key-must-not-leak';
    try {
      const out = join(dir, 'env.json');
      const result = await run(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.env))`], {
        cwd: dir,
        env: { PLAYWRIGHT_BROWSERS_PATH: '/somewhere' },
        timeoutMs: 10_000,
      });
      expect(result.ok).toBe(true);
      const seen = JSON.parse(readFileSync(out, 'utf8')) as Record<string, string>;
      expect(seen.HARNESS_VAULT_KEY).toBeUndefined();
      expect(seen.SOME_API_KEY).toBeUndefined();
      expect(seen.PLAYWRIGHT_BROWSERS_PATH).toBe('/somewhere');
      expect(seen.PATH).toBeTruthy();
    } finally {
      delete process.env.HARNESS_VAULT_KEY;
      delete process.env.SOME_API_KEY;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
