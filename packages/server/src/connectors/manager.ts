import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Connector, Id, McpServerSpec } from '@harness/core';
import type { Store } from '@harness/store';
import { McpPool } from '@harness/runtime';
import { redact, type SecretVault } from '../vault.js';
import { catalogEntry } from './catalog.js';
import { loadProduct, resourceDir } from '../config.js';

/**
 * Turns a stored connector row plus its vaulted secrets into the MCP server
 * spec the runtime spawns.
 *
 * The recipes live here rather than in the catalog so the catalog stays a
 * description of what the user sees, and this stays the description of what
 * actually runs.
 */

interface Recipe {
  toSpec(name: string, config: Record<string, unknown>, secrets: Record<string, string>): McpServerSpec;
  /** A cheap check that the configuration is plausible before we spawn anything. */
  validate?(config: Record<string, unknown>, secrets: Record<string, string>): string | null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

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
  github: {
    validate: (_c, s) => (s.token ? null : 'A personal access token is required.'),
    toSpec: (name, _c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: s.token ?? '' },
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
  google: {
    validate: (_c, s) => (s.credentialsJson ? null : 'OAuth client credentials are required.'),
    toSpec: (name, _c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', '@modelcontextprotocol/server-gdrive'],
      env: { GOOGLE_CREDENTIALS_JSON: s.credentialsJson ?? '' },
    }),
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
      env: { NOTION_API_KEY: s.apiKey ?? '' },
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
  browser: {
    validate: (c) =>
      str(c.allow).trim()
        ? null
        : 'List the domains this browser may visit, or "*" to allow any.',
    toSpec: (name, c) => {
      const { command, args } = browserServerCommand();
      const profile = str(c.profile).trim() || 'default';
      return {
        name,
        transport: 'stdio',
        command,
        args: [...args, `--allow=${str(c.allow)}`, `--profile=${profile}`],
        // Passed through rather than inherited wholesale: an image that ships
        // its own Chromium says so this way, and without it Playwright looks
        // for a browser it was never allowed to download.
        env: {
          ...(process.env.PLAYWRIGHT_BROWSERS_PATH
            ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }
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
    opts: { toolAllowlist?: readonly string[] } = {},
  ): { specs: McpServerSpec[]; skipped: string[] } {
    const specs: McpServerSpec[] = [];
    const skipped: string[] = [];

    for (const id of connectorIds) {
      const connector = this.store.connectors.get(id);
      if (!connector) continue;
      const built = this.buildSpec(connector);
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

  buildSpec(connector: Connector): { spec: McpServerSpec | null; error: string | null } {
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

    // The MCP server name the model sees. Stable and human-readable, because it
    // shows up in every approval card as the thing being asked for.
    const name = connector.kind;
    return { spec: recipe.toSpec(name, config, secrets), error: null };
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
