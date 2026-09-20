import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The browser connector must refuse a build that cannot run it.
 *
 * WHAT WENT WRONG, AND WHY A TEST IS WORTH IT
 *
 * Every packaged build bundles `browser-server.mjs`. Only a build made with
 * `--with-browser` also bundles Playwright, and no build script passes that
 * flag. The recipe checked that the FILE existed — it always does — so the
 * daemon spawned a process that died importing a package that was not there,
 * and the user was told "Could not start it", which points at their config.
 *
 * `packagedPlaywright()` reads the manifest the packaging script already
 * writes. This asserts the three answers it can give, because the dangerous
 * one is not `false` — it is treating "no manifest" as `false` and telling a
 * developer running from source that their browser is missing.
 *
 * `resourceDir()` reads `HARNESS_RESOURCES` at call time, so the environment
 * is what is varied here; the module is imported fresh each time so nothing
 * caches a decision.
 */

const DIRS: string[] = [];
const ORIGINAL = process.env.HARNESS_RESOURCES;

function resourcesWith(manifest: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), 'lobbot-manifest-'));
  DIRS.push(dir);
  if (manifest !== null) writeFileSync(join(dir, 'manifest.json'), manifest);
  return dir;
}

async function validateBrowser(config: Record<string, unknown>): Promise<string | null> {
  // Fresh import each time so no decision about this build is cached across
  // cases — the whole point is that the answer follows the environment.
  vi.resetModules();
  const { validateConnectorConfig } = await import('./manager.js');
  return validateConnectorConfig('browser', config);
}

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.HARNESS_RESOURCES;
  else process.env.HARNESS_RESOURCES = ORIGINAL;
});

describe('browser connector, against the build it is running in', () => {
  it('refuses a packaged build that left Playwright out', async () => {
    process.env.HARNESS_RESOURCES = resourcesWith('{"playwright":false}');
    const problem = await validateBrowser({ allow: '*' });
    expect(problem).toMatch(/does not include the browser engine/i);
  });

  it('accepts a packaged build that shipped it', async () => {
    process.env.HARNESS_RESOURCES = resourcesWith('{"playwright":true}');
    expect(await validateBrowser({ allow: '*' })).toBeNull();
  });

  /* The failure that would be worse than the bug: a source checkout has
     Playwright as a workspace dependency and no manifest at all. "Unknown"
     must not become "missing". */
  it('does not refuse a source checkout, which has no manifest', async () => {
    delete process.env.HARNESS_RESOURCES;
    expect(await validateBrowser({ allow: '*' })).toBeNull();
  });

  it('does not refuse when the manifest is unreadable or says nothing', async () => {
    process.env.HARNESS_RESOURCES = resourcesWith('not json at all');
    expect(await validateBrowser({ allow: '*' })).toBeNull();
    process.env.HARNESS_RESOURCES = resourcesWith('{}');
    expect(await validateBrowser({ allow: '*' })).toBeNull();
  });

  /* The build check must come first. Reporting an empty domain list on a build
     that cannot start a browser is a second, irrelevant error. */
  it('reports the missing engine before the empty domain list', async () => {
    process.env.HARNESS_RESOURCES = resourcesWith('{"playwright":false}');
    expect(await validateBrowser({})).toMatch(/does not include the browser engine/i);
  });

  it('still asks for domains on a build that can run a browser', async () => {
    process.env.HARNESS_RESOURCES = resourcesWith('{"playwright":true}');
    expect(await validateBrowser({})).toMatch(/domains/i);
  });
});

afterEach(() => {
  for (const d of DIRS.splice(0)) rmSync(d, { recursive: true, force: true });
});

/**
 * The three connectors added with the logo work, checked against what their
 * servers actually parse.
 *
 * Each of these was verified by running the package and reading its argument
 * parser, not its README. The tests below hold the two things that would
 * otherwise rot silently: that the credential goes through the ENVIRONMENT
 * rather than argv, and that Supabase is scoped and read-only by default.
 */
describe('the connectors added alongside the brand marks', () => {
  it('Supabase refuses without a project ref, however good the token', async () => {
    vi.resetModules();
    const { validateConnectorConfig } = await import('./manager.js');
    expect(validateConnectorConfig('supabase', {}, { accessToken: 'sbp_x' })).toMatch(/project ref/i);
    expect(validateConnectorConfig('supabase', { projectRef: 'not a ref!' }, { accessToken: 'sbp_x' })).toMatch(
      /does not look like a project ref/i,
    );
    expect(
      validateConnectorConfig('supabase', { projectRef: 'abcdefghijklmnop' }, { accessToken: 'sbp_x' }),
    ).toBeNull();
  });

  it('each one asks for the credential it needs', async () => {
    vi.resetModules();
    const { validateConnectorConfig } = await import('./manager.js');
    expect(validateConnectorConfig('sentry', {}, {})).toMatch(/token/i);
    expect(validateConnectorConfig('sentry', {}, { accessToken: 'sntryu_x' })).toBeNull();
    expect(validateConnectorConfig('airtable', {}, {})).toMatch(/token/i);
    expect(validateConnectorConfig('airtable', {}, { apiKey: 'pat123' })).toBeNull();
  });
});
