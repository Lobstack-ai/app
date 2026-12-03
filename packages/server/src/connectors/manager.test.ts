import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Which browser a bot gets, against the build and the machine it runs on.
 *
 * WHAT WENT WRONG
 *
 * The browser used to be Playwright plus a downloaded Chromium, installed by
 * spawning `npm.cmd` — which Node 22 refuses on Windows, so nobody on Windows
 * ever got one (`spawn EINVAL`). Now every build ships `playwright-core` and
 * drives the Edge or Chrome already installed; the download is a last resort.
 *
 * `engineState` takes a probe so every platform and every shape of machine can
 * be asserted from this one: Windows with Edge, a Mac with Chrome, a container
 * with an image-supplied Chromium, a machine with nothing.
 */

const DIRS: string[] = [];
const ORIGINAL = { ...process.env };

function tempDir(prefix = 'lobbot-engine-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  DIRS.push(dir);
  return dir;
}

afterEach(() => {
  for (const key of ['HARNESS_RESOURCES', 'PLAYWRIGHT_BROWSERS_PATH', 'HARNESS_BROWSER_EXECUTABLE']) {
    if (ORIGINAL[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL[key];
  }
});

describe('which browser this machine has', () => {
  const none = () => false;

  it('finds Edge on Windows without starting it, so nothing is downloaded', async () => {
    const { engineState } = await import('./browserEngine.js');
    const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    const env = { PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)' };
    expect(engineState({ platform: 'win32', env, exists: (p) => p === edge, driver: true, browsers: '/none' })).toBe('system');
  });

  it('finds Chrome on a Mac, and an explicit HARNESS_BROWSER_EXECUTABLE anywhere', async () => {
    const { engineState } = await import('./browserEngine.js');
    const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    expect(engineState({ platform: 'darwin', env: {}, exists: (p) => p === chrome, driver: true, browsers: '/none' })).toBe('system');
    expect(
      engineState({ platform: 'linux', env: { HARNESS_BROWSER_EXECUTABLE: '/x/chrome' }, exists: (p) => p === '/x/chrome', driver: true, browsers: '/none' }),
    ).toBe('system');
  });

  it('says bundled for a Chromium the environment ships, installed for one downloaded', async () => {
    const { engineState } = await import('./browserEngine.js');
    const shipped = tempDir();
    mkdirSync(join(shipped, 'chromium-1234', 'chrome-linux64'), { recursive: true });
    writeFileSync(join(shipped, 'chromium-1234', 'chrome-linux64', 'chrome'), '');
    // Only the temp directory exists, whatever this machine has installed.
    const exists = (p: string) => p.startsWith(shipped) && existsSync(p);
    expect(engineState({ platform: 'linux', env: { PLAYWRIGHT_BROWSERS_PATH: shipped }, exists, driver: true, browsers: '/none', home: '/none' })).toBe('bundled');
    expect(engineState({ platform: 'linux', env: {}, exists, driver: true, browsers: shipped, home: '/none' })).toBe('installed');
  });

  it('says missing on a machine with nothing, or in a build with no driver', async () => {
    const { engineState } = await import('./browserEngine.js');
    expect(engineState({ platform: 'linux', env: {}, exists: none, driver: true, browsers: '/none', home: '/none' })).toBe('missing');
    const chrome = '/opt/google/chrome/chrome';
    expect(engineState({ platform: 'linux', env: {}, exists: (p) => p === chrome, driver: false })).toBe('missing');
  });

  it('ships the driver in a packaged build, and finds it beside the daemon', async () => {
    vi.resetModules();
    const res = tempDir();
    process.env.HARNESS_RESOURCES = res;
    const { driverDir } = await import('./browserEngine.js');
    expect(driverDir()).toBeNull();
    mkdirSync(join(res, 'node_modules', 'playwright-core'), { recursive: true });
    writeFileSync(join(res, 'node_modules', 'playwright-core', 'package.json'), '{}');
    expect(driverDir()).toBe(join(res, 'node_modules', 'playwright-core'));
    delete process.env.HARNESS_RESOURCES;
    // From source it is the workspace's own.
    expect(driverDir()).toMatch(/playwright-core$/);
  });
});

describe('an old Browser connector row, against the build it runs in', () => {
  async function validateBrowser(config: Record<string, unknown>): Promise<string | null> {
    vi.resetModules();
    const { validateConnectorConfig } = await import('./manager.js');
    return validateConnectorConfig('browser', config);
  }

  it('says the build has no driver, rather than offering a download that cannot help', async () => {
    process.env.HARNESS_RESOURCES = tempDir();
    expect(await validateBrowser({ allow: '*' })).toMatch(/does not include the browser driver/);
  });

  it('still asks for domains on a build that can run a browser', async () => {
    delete process.env.HARNESS_RESOURCES;
    process.env.HARNESS_BROWSER_EXECUTABLE = process.execPath; // any file will do for the check
    expect(await validateBrowser({})).toMatch(/domains/i);
    expect(await validateBrowser({ allow: 'example.com' })).toBeNull();
  });
});

/*
 * EVERY BOT'S WEB ACCESS.
 *
 * Not a connector: the orchestrator adds the browser server to every run.
 * These pin what that server is started with and how a routine's allowlist
 * treats it.
 */
describe('the built-in web tools', () => {
  const flagOf = (spec: { args?: readonly string[] } | null, flag: string): string | undefined =>
    spec?.args?.find((a) => a.startsWith(`${flag}=`))?.slice(flag.length + 1);

  it('is open to every domain, on the profile an old connector row would have used', async () => {
    const { builtinBrowserSpec, connectorSpec } = await import('./manager.js');
    const spec = builtinBrowserSpec('bt_aaaaaaaaaaaaaaaaaaaa');
    expect(spec.name).toBe('browser');
    expect(flagOf(spec, '--allow')).toBe('*');
    // Same profile as a row with no profile name: a sign-in done through the
    // old connector carries over.
    const row = connectorSpec('browser', { allow: 'x.com' }, {}, { botId: 'bt_aaaaaaaaaaaaaaaaaaaa' });
    expect(flagOf(spec, '--profile')).toBe('default--bt_aaaaaaaaaaaaaaaaaaaa');
    expect(flagOf(spec, '--profile')).toBe(flagOf(row, '--profile'));
  });

  it('carries the Gateway search in the environment, never on the command line', async () => {
    const { builtinBrowserSpec } = await import('./manager.js');
    const spec = builtinBrowserSpec('bt_x', { url: 'https://lobstack.ai/api/gateway/v1/search', apiKey: 'lsk_live_secret' });
    expect(spec.env).toMatchObject({ LOBSTACK_SEARCH_URL: 'https://lobstack.ai/api/gateway/v1/search', LOBSTACK_API_KEY: 'lsk_live_secret' });
    expect(JSON.stringify(spec.args)).not.toContain('lsk_live_secret');
    expect(builtinBrowserSpec('bt_x').env).not.toHaveProperty('LOBSTACK_API_KEY');
    // The device line goes with the search, as on every Lobstack call (device.ts); never without it.
    expect(spec.env?.LOBSTACK_DEVICE).toMatch(/^kind=desktop; platform=(macos|windows|linux)/);
    expect(builtinBrowserSpec('bt_x').env).not.toHaveProperty('LOBSTACK_DEVICE');
  });

  it('is added to every run, once, and gives way to a Browser connector row', async () => {
    const { withBuiltinWeb } = await import('./manager.js');
    const github = { name: 'github', transport: 'stdio' as const, command: 'npx' };
    const added = withBuiltinWeb([github], { botId: 'bt_x' });
    expect(added.map((s) => s.name)).toEqual(['github', 'browser']);
    expect(added[1]?.tools).toBeUndefined(); // no routine: every tool

    const row = { name: 'browser', transport: 'stdio' as const, command: 'node', args: ['--allow=x.com'] };
    const [kept] = withBuiltinWeb([row], { botId: 'bt_x' });
    expect(withBuiltinWeb([row], { botId: 'bt_x' })).toHaveLength(1);
    /* The row's own domain list stays; it gains the search order and human checks the built-in has. */
    expect(kept).toMatchObject({ ...row, env: { HARNESS_BOT_ID: 'bt_x' } });
  });

  it('gives the browser its search keys, its run, and room to wait for a human check -- all in the environment', async () => {
    const { withBuiltinWeb, BROWSER_CALL_TIMEOUT_MS } = await import('./manager.js');
    const env = { HARNESS_BRAVE_API_KEY: 'brave-secret', HARNESS_CHECK_SOCKET: '/tmp/lc.sock' };
    const [spec] = withBuiltinWeb([], { botId: 'bt_x', threadId: 'th_1', env, search: { url: 'https://www.lobstack.ai/api/gateway/v1/search', apiKey: 'lsk_x' } });
    expect(spec?.env).toMatchObject({ ...env, HARNESS_BOT_ID: 'bt_x', HARNESS_THREAD_ID: 'th_1', LOBSTACK_API_KEY: 'lsk_x' });
    expect(JSON.stringify(spec?.args)).not.toContain('brave-secret');
    expect(spec?.callTimeoutMs).toBe(BROWSER_CALL_TIMEOUT_MS);
    const row = { name: 'browser', transport: 'stdio' as const, command: 'node', args: ['--allow=x.com'] };
    const [fromRow] = withBuiltinWeb([row], { botId: 'bt_x', threadId: 'th_1', env });
    expect(fromRow?.env).toMatchObject({ ...env, HARNESS_THREAD_ID: 'th_1' });
    expect(fromRow?.callTimeoutMs).toBe(BROWSER_CALL_TIMEOUT_MS);
  });

  it('lets a routine read the web without naming it, and act only on what it names', async () => {
    const { withBuiltinWeb, webToolsFor } = await import('./manager.js');
    const [spec] = withBuiltinWeb([], { botId: 'bt_x', toolAllowlist: ['harness/remember', 'browser/browser_click'] });
    expect(spec?.tools).toEqual(expect.arrayContaining(['web_search', 'web_fetch', 'browser_navigate', 'browser_read', 'browser_click']));
    expect(spec?.tools).not.toContain('browser_type');
    expect(webToolsFor(['github/create_issue'])).not.toContain('browser_click');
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

    // GitHub's own server: its read-only mode, asked for by header, registers no write tool.
    const githubRO = connectorSpec('github', {}, { token: 'ghp_x' });
    expect(githubRO?.headers?.['X-MCP-Readonly']).toBe('true');
    const gitlabRO = connectorSpec('gitlab', {}, { token: 'glpat_x' });
    expect(gitlabRO?.env?.GITLAB_READ_ONLY_MODE).toBe('true');
    const mongoRO = connectorSpec('mongodb', {}, { connectionString: 'mongodb://h/db' });
    expect(mongoRO?.env?.MDB_MCP_READ_ONLY).toBe('true');
    const supabaseRO = connectorSpec('supabase', { projectRef: 'abcdefghijklmnop' }, { accessToken: 'sbp_x' });
    expect(supabaseRO?.args).toContain('--read-only');

    // Anything that is not an affirmative stays read-only: a blank box, a "no",
    // and the answer somebody types when they mean no.
    for (const writes of ['', 'no', 'nope', 'false', '0']) {
      expect(connectorSpec('github', { writes }, { token: 'ghp_x' })?.headers?.['X-MCP-Readonly']).toBe('true');
      expect(connectorSpec('gitlab', { writes }, { token: 'glpat_x' })?.env?.GITLAB_READ_ONLY_MODE).toBe('true');
      expect(
        connectorSpec('mongodb', { writes }, { connectionString: 'mongodb://h/db' })?.env?.MDB_MCP_READ_ONLY,
      ).toBe('true');
    }

    for (const writes of ['yes', 'YES', 'y', 'true', '1']) {
      expect(connectorSpec('github', { writes }, { token: 'ghp_x' })?.headers?.['X-MCP-Readonly']).toBeUndefined();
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

/*
 * ONE BROWSER PER BOT.
 *
 * The profile used to be read off the connector ROW -- `str(c.profile) ||
 * 'default'` -- which meant every bot pointed at one browser connector got the
 * same `userDataDir`. That is three bugs wearing one coat:
 *
 *   1. one cookie jar, so signing in as one account signed in every bot;
 *   2. `launchPersistentContext` takes a singleton lock on that directory, so
 *      the second bot to browse concurrently simply failed;
 *   3. the only workaround was hand-creating N connector rows with N profile
 *      names, which nobody was ever told to do.
 *
 * These are the properties that keep it fixed.
 */
describe('a browser connector gives each bot its own profile', () => {
  const flagOf = (spec: { args?: readonly string[] } | null, flag: string): string | undefined =>
    spec?.args?.find((a) => a.startsWith(`${flag}=`))?.slice(flag.length + 1);

  it('derives a different profile for each bot, from the same row', async () => {
    const { connectorSpec } = await import('./manager.js');
    const config = { allow: 'example.com' };
    const a = connectorSpec('browser', config, {}, { botId: 'bt_aaaaaaaaaaaaaaaaaaaa' });
    const b = connectorSpec('browser', config, {}, { botId: 'bt_bbbbbbbbbbbbbbbbbbbb' });

    const pa = flagOf(a, '--profile');
    const pb = flagOf(b, '--profile');
    expect(pa).toBeTruthy();
    expect(pb).toBeTruthy();
    /* THE BUG. These were the same string. */
    expect(pa).not.toBe(pb);
  });

  it('gives the same bot the same profile every time', async () => {
    const { connectorSpec } = await import('./manager.js');
    const config = { allow: 'example.com' };
    const once = connectorSpec('browser', config, {}, { botId: 'bt_cccccccccccccccccccc' });
    const twice = connectorSpec('browser', config, {}, { botId: 'bt_cccccccccccccccccccc' });
    /* Derived, never stored -- so it has to be a pure function of the inputs.
       A profile that changed between runs is a login that evaporates. */
    expect(flagOf(once, '--profile')).toBe(flagOf(twice, '--profile'));
  });

  it("keeps the row's own profile name as the base, so it still means something", async () => {
    const { connectorSpec } = await import('./manager.js');
    const spec = connectorSpec(
      'browser',
      { allow: 'example.com', profile: 'work' },
      {},
      { botId: 'bt_dddddddddddddddddddd' },
    );
    const profile = flagOf(spec, '--profile') ?? '';
    expect(profile.startsWith('work')).toBe(true);
    expect(profile).not.toBe('work');
  });

  it('falls back to the bare row profile when there is no bot', async () => {
    const { connectorSpec } = await import('./manager.js');
    /* `test()` and `probe()` check a configuration rather than run one, so
       they have no bot and must not invent a per-bot directory. */
    const spec = connectorSpec('browser', { allow: 'example.com', profile: 'work' }, {});
    expect(flagOf(spec, '--profile')).toBe('work');
  });

  it('still refuses a connector with no domain allowlist', async () => {
    const { connectorSpec } = await import('./manager.js');
    /*
     * The guard that must survive this change. "Each bot has its own cookies
     * now" is exactly the argument someone will reach for to relax the domain
     * list -- and per-bot isolation makes a tight allowlist MORE natural, not
     * less, because the blast radius stops being shared. policy.ts calls a
     * cookie-holding browser any page can steer "a credential exfiltration
     * device with a friendly name", and that has not changed.
     */
    expect(connectorSpec('browser', { allow: '' }, {}, { botId: 'bt_eeeeeeeeeeeeeeeeeeee' })).toBe(
      null,
    );
  });
});

/*
 * #167: GitHub runs on GitHub's own hosted server now -- no npx download, no
 * deprecated package, no Node needed on the machine.
 */
describe('the GitHub connector', () => {
  it('reaches GitHub’s hosted server over HTTPS with the same token, sent as a bearer header', async () => {
    vi.resetModules();
    const { connectorSpec, GITHUB_MCP_URL } = await import('./manager.js');
    const spec = connectorSpec('github', {}, { token: ' ghp_abc ' });
    expect(spec).toMatchObject({ name: 'github', transport: 'http', url: 'https://api.githubcopilot.com/mcp/' });
    expect(GITHUB_MCP_URL).toBe(spec?.url);
    expect(spec?.headers?.Authorization).toBe('Bearer ghp_abc');
    expect(spec?.command).toBeUndefined();
    expect(spec?.env).toBeUndefined();
  });

  it('refuses without a token', async () => {
    vi.resetModules();
    const { connectorSpec, validateConnectorConfig } = await import('./manager.js');
    expect(connectorSpec('github', {}, { token: '  ' })).toBeNull();
    expect(validateConnectorConfig('github', {}, {})).toMatch(/personal access token/);
  });
});
