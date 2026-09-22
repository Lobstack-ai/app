import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  it('sends a build without the engine to the Test button, not to a dead end', async () => {
    process.env.HARNESS_RESOURCES = resourcesWith('{"playwright":false}');
    const problem = await validateBrowser({ allow: '*' });
    // The message has to name the ACTION. The previous version said the build
    // could not run a browser and stopped there, which left the reader with
    // nothing to do and a connector they had already added.
    expect(problem).toMatch(/Press Test/i);
    expect(problem).toMatch(/250 MB/);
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

  /*
   * The manifest is a shortcut, not the authority.
   *
   * This used to assert that an unreadable manifest must NOT refuse, because
   * back then the manifest was the only evidence and an unknown had to be
   * treated as permission — refusing wrongly tells somebody their browser is
   * missing while it sits in the app directory.
   *
   * `engineState` checks the directory now, so there is no unknown left to be
   * generous about. A resources directory with no `node_modules/playwright`
   * in it does not have Playwright, whatever its manifest says or fails to
   * say, and the honest answer is the one that offers to fetch it.
   */
  it('falls back to the filesystem when the manifest says nothing', async () => {
    for (const manifest of ['not json at all', '{}']) {
      process.env.HARNESS_RESOURCES = resourcesWith(manifest);
      expect(await validateBrowser({ allow: '*' })).toMatch(/Press Test/i);
    }
  });

  it('accepts a build whose node_modules holds playwright, manifest or not', async () => {
    const dir = resourcesWith('{}');
    mkdirSync(join(dir, 'node_modules', 'playwright'), { recursive: true });
    process.env.HARNESS_RESOURCES = dir;
    expect(await validateBrowser({ allow: '*' })).toBeNull();
  });

  /* The build check must come first. Reporting an empty domain list on a build
     that cannot start a browser is a second, irrelevant error. */
  it('reports the missing engine before the empty domain list', async () => {
    process.env.HARNESS_RESOURCES = resourcesWith('{"playwright":false}');
    expect(await validateBrowser({})).toMatch(/Press Test/i);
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

/**
 * Does the credential reach the server, under the name the server reads?
 *
 * WHAT WENT WRONG, AND WHY THESE ARE WORTH IT
 *
 * The Notion connector passed the integration token as `NOTION_API_KEY` for
 * as long as it has existed. The server reads `NOTION_TOKEN`. Every request it
 * made to Notion went out with no Authorization header at all.
 *
 * Nothing caught it, and the reason is worth stating because it decides what
 * these tests assert. The server builds its tool list from a bundled OpenAPI
 * document, so it needs no credential to start: it started, answered
 * `tools/list` with 24 tools, and `probe` wrote "Connected. 24 tools." against
 * a green row. The comment on `probe` says "a connector that passes here is a
 * connector that will work", and for this one it was not true. The 401 arrived
 * later, inside somebody's bot run, as a tool error.
 *
 * A deep probe cannot close that hole — it would have to call a tool, with a
 * real credential, against somebody's real account. What can be pinned down
 * offline is the SPEC: the exact variable name each server parses, checked
 * against the published package when it was added, and the rule that a secret
 * travels in the environment and never in argv.
 *
 * Every constant below was read out of the package's own dist, and each
 * server was run to confirm it accepted it.
 */
describe('the credential a connector collects reaches the server it runs', () => {
  /** Recipe -> the environment variable that package's own source reads. */
  const CREDENTIAL_ENV: Record<string, { secrets: Record<string, string>; env: string }> = {
    github: { secrets: { token: 'ghp_x' }, env: 'GITHUB_PERSONAL_ACCESS_TOKEN' },
    slack: { secrets: { botToken: 'xoxb-x' }, env: 'SLACK_BOT_TOKEN' },
    linear: { secrets: { apiKey: 'lin_api_x' }, env: 'LINEAR_API_KEY' },
    notion: { secrets: { apiKey: 'ntn_x' }, env: 'NOTION_TOKEN' },
    stripe: { secrets: { apiKey: 'rk_live_x' }, env: 'STRIPE_SECRET_KEY' },
    sentry: { secrets: { accessToken: 'sntryu_x' }, env: 'SENTRY_ACCESS_TOKEN' },
    airtable: { secrets: { apiKey: 'pat_x' }, env: 'AIRTABLE_API_KEY' },
    gitlab: { secrets: { token: 'glpat_x' }, env: 'GITLAB_PERSONAL_ACCESS_TOKEN' },
    mongodb: { secrets: { connectionString: 'mongodb://u:p@h/db' }, env: 'MDB_MCP_CONNECTION_STRING' },
  };

  /** Configuration each of the above needs before `validate` will pass. */
  const CONFIG: Record<string, Record<string, unknown>> = {
    slack: { teamId: 'T01234567' },
  };

  it('puts the secret in the environment under the name the package parses', async () => {
    vi.resetModules();
    const { connectorSpec } = await import('./manager.js');
    for (const [kind, { secrets, env }] of Object.entries(CREDENTIAL_ENV)) {
      const spec = connectorSpec(kind, CONFIG[kind] ?? {}, secrets);
      expect(spec, `${kind} produced no spec`).not.toBeNull();
      const value = Object.values(secrets)[0];
      expect(spec?.env?.[env], `${kind} does not pass its credential as ${env}`).toBe(value);
    }
  });

  /*
   * A failing stdio server echoes its own command line, and anything running
   * as this user can read the process table. `probe` redacts for that reason
   * and `maskArg` exists for the one recipe that cannot avoid it — Postgres,
   * whose server takes the connection string positionally and is excluded
   * here for that reason rather than forgotten.
   */
  it('never puts a secret in argv', async () => {
    vi.resetModules();
    const { connectorSpec } = await import('./manager.js');
    for (const [kind, { secrets }] of Object.entries(CREDENTIAL_ENV)) {
      const spec = connectorSpec(kind, CONFIG[kind] ?? {}, secrets);
      const argv = (spec?.args ?? []).join(' ');
      for (const value of Object.values(secrets)) {
        expect(argv, `${kind} leaks its credential into argv`).not.toContain(value);
      }
    }
  });

  /*
   * Read-only is the default, and it is only worth having because it removes
   * the tools. Observed when these were added: GitLab offers 65 tools under
   * GITLAB_READ_ONLY_MODE=true and 118 without; MongoDB offers 18 under
   * MDB_MCP_READ_ONLY=true and 27 without.
   */
  it('connects read-only until somebody types yes', async () => {
    vi.resetModules();
    const { connectorSpec } = await import('./manager.js');

    const githubRO = connectorSpec('github', {}, { token: 'ghp_x' });
    expect(githubRO?.tools).toBeDefined();
    expect(githubRO?.tools).not.toContain('create_issue');
    expect(githubRO?.tools).not.toContain('merge_pull_request');
    expect(githubRO?.tools).not.toContain('push_files');
    expect(githubRO?.tools).toContain('get_issue');
    expect(githubRO?.tools).toContain('list_pull_requests');
    const gitlabRO = connectorSpec('gitlab', {}, { token: 'glpat_x' });
    expect(gitlabRO?.env?.GITLAB_READ_ONLY_MODE).toBe('true');
    const mongoRO = connectorSpec('mongodb', {}, { connectionString: 'mongodb://h/db' });
    expect(mongoRO?.env?.MDB_MCP_READ_ONLY).toBe('true');
    const supabaseRO = connectorSpec('supabase', { projectRef: 'abcdefghijklmnop' }, { accessToken: 'sbp_x' });
    expect(supabaseRO?.args).toContain('--read-only');

    // Anything that is not an affirmative stays read-only: a blank box, a "no",
    // and the answer somebody types when they mean no.
    for (const writes of ['', 'no', 'nope', 'false', '0']) {
      expect(connectorSpec('github', { writes }, { token: 'ghp_x' })?.tools).toBeDefined();
      expect(connectorSpec('gitlab', { writes }, { token: 'glpat_x' })?.env?.GITLAB_READ_ONLY_MODE).toBe('true');
      expect(
        connectorSpec('mongodb', { writes }, { connectionString: 'mongodb://h/db' })?.env?.MDB_MCP_READ_ONLY,
      ).toBe('true');
    }

    for (const writes of ['yes', 'YES', 'y', 'true', '1']) {
      expect(connectorSpec('github', { writes }, { token: 'ghp_x' })?.tools).toBeUndefined();
      expect(connectorSpec('gitlab', { writes }, { token: 'glpat_x' })?.env?.GITLAB_READ_ONLY_MODE).toBe('false');
      expect(
        connectorSpec('mongodb', { writes }, { connectionString: 'mongodb://h/db' })?.env?.MDB_MCP_READ_ONLY,
      ).toBe('false');
      expect(
        connectorSpec('supabase', { projectRef: 'abcdefghijklmnop', writes }, { accessToken: 'sbp_x' })?.args,
      ).not.toContain('--read-only');
    }
  });

  /*
   * Optional narrowing must stay optional, and must not be sent empty: an
   * empty GITLAB_API_URL would override the default with nothing, which is the
   * bug the Sentry recipe's `host` comment already warns about.
   */
  it('omits the optional fields rather than sending them empty', async () => {
    vi.resetModules();
    const { connectorSpec } = await import('./manager.js');
    const bare = connectorSpec('gitlab', { apiUrl: '  ', projects: ' , ' }, { token: 'glpat_x' });
    expect(bare?.env).not.toHaveProperty('GITLAB_API_URL');
    expect(bare?.env).not.toHaveProperty('GITLAB_ALLOWED_PROJECT_IDS');

    const scoped = connectorSpec(
      'gitlab',
      { apiUrl: 'https://gitlab.example.com/api/v4 ', projects: '42, my-group/my-repo ,' },
      { token: 'glpat_x' },
    );
    expect(scoped?.env?.GITLAB_API_URL).toBe('https://gitlab.example.com/api/v4');
    expect(scoped?.env?.GITLAB_ALLOWED_PROJECT_IDS).toBe('42,my-group/my-repo');
  });
});

/**
 * A withdrawn connector has to say so itself.
 *
 * Google Drive is gone from the catalogue because it never worked: the recipe
 * handed the pasted OAuth JSON over as `GOOGLE_CREDENTIALS_JSON`, which the
 * server does not read, and the server will not start at all without a token
 * file that only its own interactive sign-in writes.
 *
 * Deleting the recipe along with the entry would have answered an existing row
 * with "No recipe for connector kind google" — true, and no use to the person
 * looking at it. So the recipe survives its catalogue entry, and this pins the
 * two halves of that: it is not offered, and it explains itself.
 */
describe('Google Drive, withdrawn', () => {
  it('is not in the catalogue', async () => {
    vi.resetModules();
    const { catalogEntry } = await import('./catalog.js');
    expect(catalogEntry('google')).toBeUndefined();
  });

  it('still answers a stored row with a sentence, not a shrug', async () => {
    vi.resetModules();
    const { validateConnectorConfig } = await import('./manager.js');
    const problem = validateConnectorConfig('google', {}, { credentialsJson: '{}' });
    expect(problem).toMatch(/withdrawn/i);
    // It has to say what to do. "This does not work" leaves the reader holding
    // a connector they already added.
    expect(problem).toMatch(/Remove it/i);
  });

  it('is not suggested by any bot template', async () => {
    vi.resetModules();
    const { BOT_TEMPLATES } = await import('@harness/core');
    for (const template of BOT_TEMPLATES) {
      expect(template.connectorKinds, `${template.id} still suggests Google Drive`).not.toContain('google');
    }
  });
});
