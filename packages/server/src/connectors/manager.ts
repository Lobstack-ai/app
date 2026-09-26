import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Connector, Id, McpServerSpec } from '@harness/core';
import type { Store } from '@harness/store';
import { McpPool } from '@harness/runtime';
import { redact, type SecretVault } from '../vault.js';
import { catalogEntry } from './catalog.js';
import { loadProduct, resourceDir } from '../config.js';
import {
  browsersPath,
  engineState,
  installBrowserEngine,
  installedServerPath,
} from './browserEngine.js';

/**
 * Turns a stored connector row plus its vaulted secrets into the MCP server
 * spec the runtime spawns.
 *
 * The recipes live here rather than in the catalog so the catalog stays a
 * description of what the user sees, and this stays the description of what
 * actually runs.
 */

/**
 * What a recipe knows about WHO is about to use the server.
 *
 * Only the browser recipe reads this, and only for one thing: the profile
 * directory. Every other recipe already ignores parameters it does not use
 * (`toSpec: (name, c) => ...`), so adding a fourth changes nothing for them.
 *
 * Optional here and REQUIRED on `specsFor`, deliberately. `test()` and
 * `probe()` legitimately have no bot -- they are checking a configuration, not
 * running one. The run path always has a bot, and making it optional there is
 * how the shared-profile bug would come back the first time somebody adds a
 * caller.
 */
export interface SpecContext {
  botId?: Id;
}

interface Recipe {
  toSpec(
    name: string,
    config: Record<string, unknown>,
    secrets: Record<string, string>,
    ctx: SpecContext,
  ): McpServerSpec;
  /** A cheap check that the configuration is plausible before we spawn anything. */
  validate?(config: Record<string, unknown>, secrets: Record<string, string>): string | null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Did the person actually ask for writes?
 *
 * One reading for the `writes` field, shared by every connector that has it,
 * so three services cannot drift into three ideas of what "no" means. Anything
 * that is not an affirmative — empty, "no", a typo, a field that was never
 * rendered — is read-only, which is the answer that cannot cost anybody a row.
 */
function allowsWrites(config: Record<string, unknown>): boolean {
  return /^(y|yes|true|1)$/i.test(str(config.writes).trim());
}

/**
 * The read half of `@modelcontextprotocol/server-github`'s fixed tool list,
 * by hand, because the server does not offer a read-only mode to ask for one.
 * Search, get and list; nothing that creates, updates, merges or pushes.
 *
 * Kept in sync with the server's tool list is a real risk of a hand-copied
 * list like this one -- see `tasks/lessons.md` on exactly that failure mode.
 * `manager.test.ts` pins the exact write-tool names this excludes, so a
 * package upgrade that adds a new write tool fails the test rather than
 * silently reaching the wire.
 */
const GITHUB_READ_ONLY_TOOLS = [
  'get_file_contents',
  'search_repositories',
  'search_code',
  'search_issues',
  'search_users',
  'get_issue',
  'list_issues',
  'get_pull_request',
  'list_pull_requests',
  'get_pull_request_files',
  'get_pull_request_status',
  'get_pull_request_comments',
  'get_pull_request_reviews',
  'list_commits',
];

/**
 * How to run the bundled browser server (`@harness/browser`).
 *
 * It is in this repository rather than on npm, so there is no `npx` recipe for
 * it: prefer the compiled entry when the package has been built, and fall back
 * to running the source under tsx, which is how every other process in this
 * repo runs today. Resolved from this module's own location so it works the
 * same whether the daemon was started from the repo root or anywhere else.
 */
function browserServerCommand(): { command: string; args: string[] } {
  /*
   * The INSTALLED copy wins, and it has to.
   *
   * When the engine was downloaded after the fact it lives in the data
   * directory, and `browser-server.mjs` was copied in beside it — because Node
   * resolves a bare `import 'playwright'` by walking up from the importing
   * file, and the bundled copy inside the app has no node_modules above it to
   * find. Spawning the bundled one here would import a package that is
   * installed, just not anywhere it can see.
   */
  if (engineState() === 'installed') {
    return { command: process.execPath, args: [installedServerPath()] };
  }

  // Packaged: one bundled file beside the daemon, run by the same Node that is
  // running us. There is no workspace to walk up to and no tsx to fall back on.
  const packaged = resourceDir();
  if (packaged) {
    const bundled = join(packaged, 'browser-server.mjs');
    if (existsSync(bundled)) return { command: process.execPath, args: [bundled] };
  }
  const packageDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../browser');
  const built = join(packageDir, 'dist', 'server.js');
  if (existsSync(built)) return { command: process.execPath, args: [built] };
  return { command: process.execPath, args: ['--import', 'tsx', join(packageDir, 'src', 'server.ts')] };
}

/**
 * Would this connector's configuration be accepted, without building a spec?
 *
 * The same `validate` that `buildSpec` runs, reachable on its own. The UI has
 * always needed this — it is the difference between showing a problem beside
 * the field and discovering it when a run fails — and a test needs it too,
 * because the alternative is asserting against an error string that has
 * travelled through spec building, a process spawn and redaction.
 */
export function validateConnectorConfig(
  kind: string,
  config: Record<string, unknown>,
  secrets: Record<string, string> = {},
): string | null {
  const recipe = RECIPES[kind];
  if (!recipe) return `No recipe for "${kind}".`;
  return recipe.validate?.(config, secrets) ?? null;
}

/**
 * What would actually be spawned, without a store, a vault or a process.
 *
 * `buildSpec` is the real entry point and it needs a stored row: a workspace
 * database to read the config out of and a vault to fetch the secrets from.
 * That is the right shape for the daemon and the wrong shape for the question
 * this answers — does the credential this connector collects reach the server
 * under the name that server reads, and does it reach it through the
 * environment rather than through argv.
 *
 * Nothing answered that question before, and that is exactly how the Notion
 * connector shipped a token under a variable the server ignores while Test
 * reported 24 tools and a green row.
 *
 * Returns null when `validate` refuses, so a caller cannot mistake a rejected
 * configuration for a spec.
 */
export function connectorSpec(
  kind: string,
  config: Record<string, unknown>,
  secrets: Record<string, string> = {},
  ctx: SpecContext = {},
): McpServerSpec | null {
  const recipe = RECIPES[kind];
  if (!recipe) return null;
  if (recipe.validate?.(config, secrets)) return null;
  return recipe.toSpec(kind, config, secrets, ctx);
}

/** Every kind with a recipe, catalogued or retired. */
export function recipeKinds(): string[] {
  return Object.keys(RECIPES);
}


/**
 * The `npx` that will actually exist on the user's machine.
 *
 * Every catalogue connector is `npx -y <some mcp server>`, which is fine on a
 * developer's machine and an assumption we do not get to make on anybody
 * else's: a packaged app cannot expect Node to be installed. We ship a Node
 * distribution beside the daemon, so we point at that one's npx rather than
 * whatever PATH happens to hold -- or nothing at all.
 *
 * The packages themselves are still fetched on first use, which needs a
 * network. That is the design (a connector can be updated without shipping a
 * new build), but it is a thing the connector UI has to be honest about.
 */
export function npxCommand(): string {
  const packaged = resourceDir();
  if (packaged) {
    const local = join(packaged, 'runtime', process.platform === 'win32' ? 'npx.cmd' : 'bin/npx');
    if (existsSync(local)) return local;
  }
  return 'npx';
}

const RECIPES: Record<string, Recipe> = {
  filesystem: {
    validate: (c) => (str(c.root) ? null : 'Choose a folder first.'),
    toSpec: (name, c) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', '@modelcontextprotocol/server-filesystem', str(c.root)],
    }),
  },
  /*
   * M1.5 asked whether GitHub should stay write-enabled by default now that a
   * bot can also push from a worktree via the `shell` tool -- two write paths
   * to the same repo being one more than needed. This keeps both, but makes
   * GitHub read-only by default like GitLab and MongoDB below.
   *
   * `@modelcontextprotocol/server-github` has no read-only switch of its own
   * -- unlike the GitLab and Mongo servers, it always registers every tool --
   * so the restriction happens here, on `spec.tools`, using the same allowlist
   * mechanism `resolveConnectors` already applies for a routine's tool grants.
   * Read-only means: search, get and list. Write means: create, update,
   * merge, push, fork -- anything that changes something on GitHub.
   */
  github: {
    validate: (_c, s) => (s.token ? null : 'A personal access token is required.'),
    toSpec: (name, c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: s.token ?? '' },
      ...(allowsWrites(c) ? {} : { tools: GITHUB_READ_ONLY_TOOLS }),
    }),
  },
  postgres: {
    validate: (_c, s) =>
      s.connectionString?.startsWith('postgres') ? null : 'A postgres:// connection string is required.',
    toSpec: (name, _c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', '@modelcontextprotocol/server-postgres', s.connectionString ?? ''],
    }),
  },
  slack: {
    validate: (c, s) => {
      if (!s.botToken) return 'A bot token is required.';
      if (!str(c.teamId)) return 'A workspace ID is required.';
      return null;
    },
    toSpec: (name, c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', '@modelcontextprotocol/server-slack'],
      env: { SLACK_BOT_TOKEN: s.botToken ?? '', SLACK_TEAM_ID: str(c.teamId) },
    }),
  },
  /*
   * RETIRED. Kept so an existing row explains itself.
   *
   * This recipe handed the pasted OAuth JSON to the server as
   * `GOOGLE_CREDENTIALS_JSON`, a variable @modelcontextprotocol/server-gdrive
   * has never read. What it reads is `GDRIVE_OAUTH_PATH` and
   * `GDRIVE_CREDENTIALS_PATH`, both paths, the second pointing at a token file
   * that only its own interactive `auth` run can write — so the server exited
   * before the handshake every time and the person who filled the form in was
   * told "Could not start it", which points at their configuration.
   *
   * The catalogue entry is gone (see catalog.ts for why it cannot be repaired
   * here). Deleting this recipe with it would answer an existing row with "No
   * recipe for connector kind google", which is true and tells nobody
   * anything. `validate` runs before `toSpec` in `buildSpec`, so the sentence
   * below is what a stored Google connector now says, on its row and in its
   * bot's skipped list.
   */
  google: {
    validate: () =>
      'Google Drive has been withdrawn: the server behind it needs a browser sign-in this app ' +
      'cannot do, so this connector never worked. Remove it. Files still reaches a synced ' +
      'Drive folder on this machine.',
    toSpec: () => {
      throw new Error('The Google Drive connector has been withdrawn.');
    },
  },
  linear: {
    validate: (_c, s) => (s.apiKey ? null : 'An API key is required.'),
    toSpec: (name, _c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', 'mcp-linear'],
      env: { LINEAR_API_KEY: s.apiKey ?? '' },
    }),
  },
  notion: {
    validate: (_c, s) => (s.apiKey ? null : 'An integration token is required.'),
    toSpec: (name, _c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', '@notionhq/notion-mcp-server'],
      /*
       * NOTION_TOKEN, not NOTION_API_KEY.
       *
       * This said NOTION_API_KEY, which the server does not read. Its
       * `parseHeadersFromEnv` takes OPENAPI_MCP_HEADERS if set and otherwise
       * `process.env.NOTION_TOKEN`, and with neither it returns `{}` — so the
       * token was collected, vaulted, passed to the process and dropped, and
       * every request went to Notion unauthenticated.
       *
       * The reason this survived is the shape of the failure, not its
       * obscurity. The server does not need a credential to start: it builds
       * its tools from a bundled OpenAPI document, so it starts perfectly,
       * answers `tools/list` with all 24 of them, and Test says "Connected. 24
       * tools." The 401 arrives later, in a bot's run, as a tool error.
       *
       * Watched rather than reasoned about: pointed at a local sink through
       * BASE_URL, the request carries `authorization: null` under
       * NOTION_API_KEY and `Bearer <token>` under NOTION_TOKEN.
       */
      env: { NOTION_TOKEN: s.apiKey ?? '' },
    }),
  },
  stripe: {
    validate: (_c, s) => (s.apiKey ? null : 'An API key is required.'),
    toSpec: (name, _c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', '@stripe/mcp', '--tools=all'],
      env: { STRIPE_SECRET_KEY: s.apiKey ?? '' },
    }),
  },
  supabase: {
    validate: (c, sec) => {
      if (!sec.accessToken) return 'A personal access token is required.';
      /*
       * The project ref is required HERE and not by the server.
       *
       * `@supabase/mcp-server-supabase` runs happily without `--project-ref`,
       * and what it gives you then is a bot with reach over every project the
       * token owns. That is a blast radius somebody discovers after the fact,
       * so the narrowing is made a condition of adding the connector at all.
       */
      const ref = str(c.projectRef).trim();
      if (!ref) return 'A project ref is required, so this connector reaches one project and not every project you own.';
      if (!/^[a-z0-9]{16,24}$/i.test(ref)) return 'That does not look like a project ref — it is the id in your project URL.';
      return null;
    },
    toSpec: (name, c, sec) => {
      /*
       * Read-only unless the person typed yes.
       *
       * The flag is spelled out rather than inferred from a checkbox that does
       * not exist in this form. Defaulting the other way would mean a bot that
       * can run a migration because somebody left a field blank.
       */
      const args = ['-y', '@supabase/mcp-server-supabase', `--project-ref=${str(c.projectRef).trim()}`];
      if (!allowsWrites(c)) args.push('--read-only');
      return {
        name,
        transport: 'stdio',
        command: npxCommand(),
        args,
        env: { SUPABASE_ACCESS_TOKEN: sec.accessToken ?? '' },
      };
    },
  },
  sentry: {
    validate: (_c, sec) => (sec.accessToken ? null : 'A user auth token is required.'),
    toSpec: (name, c, sec) => {
      const host = str(c.host).trim();
      return {
        name,
        transport: 'stdio',
        command: npxCommand(),
        args: ['-y', '@sentry/mcp-server'],
        env: {
          SENTRY_ACCESS_TOKEN: sec.accessToken ?? '',
          // Only when self-hosted. Sent empty it would override the default.
          ...(host ? { SENTRY_HOST: host } : {}),
        },
      };
    },
  },
  /*
   * The read-only default, spelled the way each server spells it.
   *
   * Both of these take the same `writes` field the Supabase entry introduced:
   * empty means read-only, and only the literal yes opens it. The value is
   * turned into the server's own switch here rather than in the form, because
   * the form should not have to know that one of them wants an environment
   * variable and the other a flag — and because a connector added by somebody
   * who left a box blank must never be the one that can drop a collection.
   */
  gitlab: {
    validate: (_c, sec) => (sec.token ? null : 'A personal access token is required.'),
    toSpec: (name, c, sec) => {
      const apiUrl = str(c.apiUrl).trim();
      /*
       * The project allowlist is passed through as typed, and it is worth
       * being precise about what is known: the server's `getEffectiveProjectId`
       * throws "Access denied" for a project outside the list, which was read
       * in its source. It was NOT observed against a live GitLab, because the
       * allowlist changes nothing in `tools/list` — it bites at call time. The
       * field's help text therefore claims scoping and not a tool count.
       */
      const projects = str(c.projects)
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      return {
        name,
        transport: 'stdio',
        command: npxCommand(),
        args: ['-y', '@zereight/mcp-gitlab'],
        env: {
          GITLAB_PERSONAL_ACCESS_TOKEN: sec.token ?? '',
          GITLAB_READ_ONLY_MODE: allowsWrites(c) ? 'false' : 'true',
          ...(apiUrl ? { GITLAB_API_URL: apiUrl } : {}),
          ...(projects.length ? { GITLAB_ALLOWED_PROJECT_IDS: projects.join(',') } : {}),
        },
      };
    },
  },
  mongodb: {
    validate: (_c, sec) =>
      sec.connectionString?.startsWith('mongodb')
        ? null
        : 'A mongodb:// or mongodb+srv:// connection string is required.',
    toSpec: (name, c, sec) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', 'mongodb-mcp-server'],
      /*
       * The connection string goes in the ENVIRONMENT, and that is the reason
       * this connector exists in this shape.
       *
       * The Postgres recipe above passes its connection string as a positional
       * argument, which is why `probe` redacts a failing server's command line
       * and why `maskArg` exists at all — a password in argv is readable from
       * the process table by anything running as this user. Mongo's server
       * accepts MDB_MCP_CONNECTION_STRING, so there is nothing to mask.
       *
       * Telemetry is off because this is somebody else's database and a
       * connector should not phone home about it by default.
       */
      env: {
        MDB_MCP_CONNECTION_STRING: sec.connectionString ?? '',
        MDB_MCP_READ_ONLY: allowsWrites(c) ? 'false' : 'true',
        MDB_MCP_TELEMETRY: 'disabled',
      },
    }),
  },
  airtable: {
    validate: (_c, sec) => (sec.apiKey ? null : 'A personal access token is required.'),
    toSpec: (name, _c, sec) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', 'airtable-mcp-server'],
      env: { AIRTABLE_API_KEY: sec.apiKey ?? '' },
    }),
  },
  browser: {
    validate: (c) => {
      /*
       * The build check comes FIRST, and deliberately before the field check.
       *
       * Telling somebody their domain list is empty, and only then failing to
       * start for an unrelated reason, is two errors for one problem and the
       * second one arrives minutes later. If this build cannot run a browser
       * at all, that is the only thing worth saying.
       */
      if (engineState() === 'missing') {
        return (
          'The browser engine is not installed yet. Press Test on this connector to ' +
          'download it — it is about 250 MB, which is why it is not in the installer, ' +
          'and it is a one-time download.'
        );
      }
      return str(c.allow).trim()
        ? null
        : 'List the domains this browser may visit, or "*" to allow any.';
    },
    toSpec: (name, c, _s, ctx) => {
      const { command, args } = browserServerCommand();
      /*
       * ONE BROWSER PER BOT.
       *
       * The profile used to be this row's `profile` field and nothing else, so
       * every bot pointed at one connector got the same `userDataDir`. Three
       * consequences, all of them bad: they shared a cookie jar, so signing in
       * as one account signed in every bot; `signin`'s own warning admits it
       * ("anything you sign into here, every bot with this connector can
       * reach"); and `launchPersistentContext` takes a singleton lock on that
       * directory, so the second bot to browse concurrently simply failed.
       *
       * The profile stays a NAME rather than becoming a directory override,
       * because browser/src/config.ts holds the invariant that the daemon's
       * `--profile` and a human's `signin --profile` must resolve through the
       * same function -- otherwise the human signs in, the bot still sees a
       * login wall, and nobody can tell why. So the bot id is composed INTO
       * the name and `defaultProfileDir` resolves it as it always has.
       *
       * Derived, never stored -- the same rule as `worktreePath(repoId,
       * threadId)` in git.ts. Nothing to migrate and nothing to keep in sync.
       *
       * Per BOT, not per bot-and-thread. A worktree is disposable and a login
       * is not: keying per thread would end lock contention and demand a fresh
       * sign-in for every conversation.
       *
       * None of this widens what a browser may reach. `validate` above still
       * refuses an empty `allow`, and it must keep doing so -- "each bot has
       * its own cookies now" is exactly the argument someone will reach for to
       * relax the domain list, and a browser holding live credentials that any
       * page can steer is what policy.ts calls "a credential exfiltration
       * device with a friendly name".
       */
      const base = str(c.profile).trim() || 'default';
      const profile = ctx.botId ? `${base}--${ctx.botId}` : base;
      return {
        name,
        transport: 'stdio',
        command,
        args: [...args, `--allow=${str(c.allow)}`, `--profile=${profile}`],
        // Passed through rather than inherited wholesale: an image that ships
        // its own Chromium says so this way, and without it Playwright looks
        // for a browser it was never allowed to download.
        env: {
          /*
           * The SAME directory the download went to.
           *
           * Playwright looks a browser up the same way at launch as it does at
           * install, so setting this for one and not the other is a 150MB
           * download into a folder nothing ever reads — followed by "Executable
           * doesn't exist", which is the error this whole path exists to stop.
           *
           * An inherited value still wins: a container that ships its own
           * Chromium (see the Dockerfile) has said where it is, and we are not
           * better informed than it is.
           */
          ...(process.env.PLAYWRIGHT_BROWSERS_PATH
            ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }
            : engineState() === 'installed'
              ? { PLAYWRIGHT_BROWSERS_PATH: browsersPath() }
              : {}),
          ...(process.env.HARNESS_BROWSER_EXECUTABLE
            ? { HARNESS_BROWSER_EXECUTABLE: process.env.HARNESS_BROWSER_EXECUTABLE }
            : {}),
          // The browser server is a separate process and cannot read
          // product.config.json, so it has to be told where our data lives.
          // Without this it fell back to a hardcoded 'agent-harness', and a
          // rename would have stranded every logged-in browser profile in a
          // directory nothing points at any more.
          HARNESS_DATA_DIR_NAME: loadProduct().dataDirName,
        },
      };
    },
  },
  'http-mcp': {
    validate: (c) => (/^https?:\/\//.test(str(c.url)) ? null : 'A http(s) URL is required.'),
    toSpec: (name, c, s) => ({
      name,
      transport: 'http',
      url: str(c.url),
      headers: s.authorization ? { Authorization: s.authorization } : ({} as Record<string, string>),
    }),
  },
  'stdio-mcp': {
    validate: (c) => (str(c.command) ? null : 'A command is required.'),
    toSpec: (name, c) => ({
      name,
      transport: 'stdio',
      command: str(c.command),
      args: str(c.args).split(/\s+/).filter(Boolean),
    }),
  },
};

export class ConnectorManager {
  constructor(
    private store: Store,
    private vault: SecretVault,
  ) {}

  /**
   * Resolve the connectors a bot is allowed to use into runtime specs.
   * Anything unconfigured or unknown is skipped rather than failing the run --
   * a broken connector should not stop a bot that does not need it.
   */
  specsFor(
    connectorIds: readonly Id[],
    opts: {
      toolAllowlist?: readonly string[];
      /*
       * REQUIRED, and not defaulted.
       *
       * The browser profile used to be read off the connector ROW, so every
       * bot selecting one browser connector shared a `userDataDir` -- the same
       * cookie jar, the same logins, and a collision on Chromium's singleton
       * lock the moment two of them browsed at once. The fix is to key it per
       * bot, and the reason this field has no default is that an optional one
       * reintroduces exactly that bug the first time a new caller forgets it.
       * The run path always has a bot.
       */
      profileScope: { botId: Id };
    },
  ): { specs: McpServerSpec[]; skipped: string[] } {
    const specs: McpServerSpec[] = [];
    const skipped: string[] = [];

    for (const id of connectorIds) {
      const connector = this.store.connectors.get(id);
      if (!connector) continue;
      const built = this.buildSpec(connector, { botId: opts.profileScope.botId });
      if (!built.spec) {
        skipped.push(`${connector.label}: ${built.error ?? 'not configured'}`);
        continue;
      }

      // An allowlist has to reach the MCP servers, not just the local tools.
      // A routine restricted to `github/create_issue` that still hands the
      // engine an unrestricted GitHub server has every destructive tool the
      // token can reach available to it at 6am -- which is the opposite of
      // what the allowlist is for.
      if (opts.toolAllowlist) {
        const prefix = `${built.spec.name}/`;
        const allowed = opts.toolAllowlist
          .filter((name) => name.startsWith(prefix))
          .map((name) => name.slice(prefix.length));
        if (allowed.length === 0) {
          skipped.push(`${connector.label}: no tools allowed by this routine`);
          continue;
        }
        built.spec.tools = allowed;
      }

      specs.push(built.spec);
    }
    return { specs, skipped };
  }

  buildSpec(
    connector: Connector,
    ctx: SpecContext = {},
  ): { spec: McpServerSpec | null; error: string | null } {
    const recipe = RECIPES[connector.kind];
    if (!recipe) return { spec: null, error: `No recipe for connector kind "${connector.kind}".` };

    let config: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(connector.configJson || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        config = parsed as Record<string, unknown>;
      }
    } catch {
      return { spec: null, error: 'Stored configuration is unreadable.' };
    }

    const secrets = connector.credentialRef ? this.vault.get(connector.credentialRef) : {};
    const problem = recipe.validate?.(config, secrets) ?? null;
    if (problem) return { spec: null, error: problem };

    // Built through the exported helper rather than by calling `toSpec` here,
    // so the spec a test inspects is the spec the daemon spawns and the two
    // cannot drift. The kind is also the MCP server name the model sees:
    // stable and human-readable, because it shows up in every approval card as
    // the thing being asked for.
    const spec = connectorSpec(connector.kind, config, secrets, ctx);
    if (!spec) return { spec: null, error: 'Not configured.' };
    return { spec, error: null };
  }

  /**
   * Check a connector without running a task through it.
   * A configuration check, not a network round trip -- spawning every MCP
   * server on a settings screen would be slow and occasionally destructive.
   *
   * What it can honestly say is "this is set up and here is what would run".
   * It deliberately does not say "connected": nothing has been contacted, and
   * the status message says so in as many words so that a row which has only
   * ever been through this cannot read as a working connector.
   */
  test(connectorId: Id): { ok: boolean; message: string } {
    const connector = this.store.connectors.require(connectorId);
    const entry = catalogEntry(connector.kind);
    const { spec, error } = this.buildSpec(connector);

    if (!spec) {
      this.store.connectors.setStatus(connectorId, 'error', error);
      return { ok: false, message: error ?? 'Not configured.' };
    }

    const detail =
      spec.transport === 'stdio'
        ? `Will run: ${spec.command} ${(spec.args ?? []).map(maskArg).join(' ')}`
        : `Will call: ${spec.url}`;
    const tools = entry?.sampleTools.length
      ? ` Expected tools: ${entry.sampleTools.slice(0, 4).join(', ')}.`
      : '';

    this.store.connectors.setStatus(connectorId, 'ready', 'Set up. Not contacted yet.');
    return { ok: true, message: `${detail}.${tools}` };
  }

  /**
   * Start the server and ask it what it can do.
   *
   * The expensive half of `test`, and the only one that can tell the truth
   * about a connector: the catalogue's `sampleTools` are a guess written by us,
   * while this is the server's own answer to `tools/list`. It costs a process
   * spawn -- and, the first time, an npx download -- so it is never automatic:
   * it runs when somebody presses the button, with the same MCP client a real
   * run uses, so a connector that passes here is a connector that will work.
   *
   * The pool is always closed. A settings screen that leaks a child process per
   * press is worse than one that never checked.
   */
  async probe(connectorId: Id): Promise<{ ok: boolean; message: string; tools: string[] }> {
    const connector = this.store.connectors.require(connectorId);

    /*
     * PRESSING TEST IS THE CONSENT TO DOWNLOAD.
     *
     * The browser engine is a quarter of a gigabyte and it is not in the
     * installer, so something has to ask before fetching it. A dialog would be
     * a new surface for one connector; this button already means "go and do
     * the expensive thing" — it spawns a server and, for every other connector
     * in the catalogue, triggers an npx download the first time.
     *
     * Status is written as it goes, because the two steps together can run for
     * minutes and a silent pause is indistinguishable from a hang — especially
     * to somebody who has already been told once that this connector does not
     * work.
     *
     * Only on `probe`. `specsFor`, which runs when a bot actually starts, must
     * never block a run on a download: it refuses with the sentence from
     * `validate` instead, which says to press this button.
     */
    if (connector.kind === 'browser' && engineState() === 'missing') {
      this.store.connectors.setStatus(connectorId, 'unconfigured', 'Preparing the browser engine…');
      const installed = await installBrowserEngine((message) => {
        this.store.connectors.setStatus(connectorId, 'unconfigured', message);
      });
      if (!installed.ok) {
        this.store.connectors.setStatus(connectorId, 'error', installed.message);
        return { ok: false, message: installed.message, tools: [] };
      }
    }

    const { spec, error } = this.buildSpec(connector);

    if (!spec) {
      this.store.connectors.setStatus(connectorId, 'error', error);
      return { ok: false, message: error ?? 'Not configured.', tools: [] };
    }

    let pool: McpPool | null = null;
    try {
      pool = await McpPool.connect([spec]);
      const [status] = pool.status();

      if (!status || !status.connected) {
        // Redacted because a failing stdio server echoes its own command line,
        // and a connection string is a positional argument.
        const why = redact(status?.error ?? 'it did not answer');
        const message = `Could not start it: ${why}`;
        this.store.connectors.setStatus(connectorId, 'error', message);
        return { ok: false, message, tools: [] };
      }

      const tools = pool
        .tools()
        .map((t) => t.tool)
        .sort((a, b) => a.localeCompare(b));

      // A server that starts and offers nothing is not a working connector --
      // a bot given it gains no tools -- so it does not get to say "ready".
      if (tools.length === 0) {
        const message = 'It started but offered no tools.';
        this.store.connectors.setStatus(connectorId, 'error', message);
        return { ok: false, message, tools: [] };
      }

      const message = `Connected. ${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}.`;
      this.store.connectors.setStatus(connectorId, 'ready', message);
      return { ok: true, message, tools };
    } catch (err) {
      const message = `Could not start it: ${redact(err instanceof Error ? err.message : String(err))}`;
      this.store.connectors.setStatus(connectorId, 'error', message);
      return { ok: false, message, tools: [] };
    } finally {
      await pool?.close();
    }
  }
}

/** Connection strings arrive as positional arguments; never echo one back. */
function maskArg(arg: string): string {
  if (/:\/\/[^@\s]*:[^@\s]*@/.test(arg)) return arg.replace(/:\/\/[^@\s]*@/, '://[redacted]@');
  if (arg.length > 40 && !arg.startsWith('-') && !arg.includes('/')) return '[redacted]';
  return arg;
}
