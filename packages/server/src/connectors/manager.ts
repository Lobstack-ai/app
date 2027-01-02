import { liveToken } from '../liveBrowser.js';
import { existsSync } from 'node:fs';
import { basename, delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectorUrl, PACK_CUSTOM_CONNECTOR_KINDS, type Connector, type ConnectorCheckOutcome, type Id, type McpServerSpec } from '@harness/core';
import type { Store } from '@harness/store';
import { vaultUpdate, type SecretVault } from '../vault.js';
import { catalogEntry, REVIEWED_READS } from './catalog.js';
import { FIRST_START_TIMEOUT_MS, RUN_FIRST_START_TIMEOUT_MS, checkConnector, type CheckDeps, type CheckPool } from './check.js';
import { McpPool, type astac } from '@harness/runtime';
import { defaultDataDir, loadProduct, resourceDir } from '../config.js';
import { TOOL_READ_ONLY } from '@harness/browser/tool-table';
import { browsersPath, driverDir, engineState, installBrowserEngine, usesDownloadedBrowser } from './browserEngine.js';
import { linearAuthorization, relayOrigin } from './signIn.js';
import { parseWatchedAddresses, type WalletChain } from '../builtin/wallet.js';
import { isDiscordToken, isTelegramToken } from '../builtin/messaging.js';
import { isServiceAccountToken } from '../builtin/onepassword-token.js';
import { thisDevice } from '../device.js';
import {
  MCP_OAUTH_KEY,
  bearer,
  needsRefresh,
  readStoredOAuth,
  endSignIn,
  refreshStoredOAuth,
  signInProblem,
  writeStoredOAuth,
} from './mcpAuth.js';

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
export function allowsWrites(config: Record<string, unknown>): boolean {
  return allowsToggle(config.writes);
}

/** Any `toggle` field, read the same way: only an affirmative is on. */
function allowsToggle(value: unknown): boolean {
  return /^(y|yes|true|1)$/i.test(str(value).trim());
}

/**
 * GitHub's own MCP server, hosted by GitHub.
 *
 * It replaced `npx @modelcontextprotocol/server-github` (#167): that package
 * is deprecated, and as an npx server it needed a download on first start and
 * a working Node -- the two things that failed on Windows machines. This one is
 * an HTTPS call with the same personal access token, available to every
 * GitHub account.
 *
 * Read-only is the server's own mode, asked for with `X-MCP-Readonly`: it then
 * registers no tool that can change anything. That replaces a hand-copied list
 * of the old package's read tools -- a list that drifts the first time the
 * server adds a tool (`tasks/lessons.md`).
 *
 * Verified 2026-10-11 against docs/remote-server.md in github/github-mcp-server
 * and the endpoint itself (a bad token is refused with a Bearer challenge).
 */
export const GITHUB_MCP_URL = 'https://api.githubcopilot.com/mcp/';
export const GITHUB_READONLY_HEADER = 'X-MCP-Readonly';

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
  // running us, with `playwright-core` in the node_modules beside it. There is
  // no workspace to walk up to and no tsx to fall back on.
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
 * What the browser server is told about its surroundings, through the
 * environment rather than inherited wholesale.
 */
function browserEnv(): Record<string, string> {
  return {
    /*
     * The SAME directory a download went to, when there was one.
     *
     * An inherited value wins: a container that ships its own Chromium (see
     * the Dockerfile) has said where it is, and we are not better informed
     * than it is.
     */
    ...(process.env.PLAYWRIGHT_BROWSERS_PATH
      ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }
      : usesDownloadedBrowser()
        ? { PLAYWRIGHT_BROWSERS_PATH: browsersPath() }
        : {}),
    ...(process.env.HARNESS_BROWSER_EXECUTABLE
      ? { HARNESS_BROWSER_EXECUTABLE: process.env.HARNESS_BROWSER_EXECUTABLE }
      : {}),
    // The browser server is a separate process and cannot read
    // product.config.json, so it has to be told where our data lives.
    // Without this it fell back to the folder's old name, and a rename would
    // have stranded every logged-in browser profile in a directory nothing
    // points at any more.
    HARNESS_DATA_DIR_NAME: basename(defaultDataDir()),
    ...(process.env.HARNESS_PROFILES_DIR ? { HARNESS_PROFILES_DIR: process.env.HARNESS_PROFILES_DIR } : {}),
    // The live view's side door (browser/live.ts), opened only to this daemon.
    HARNESS_LIVE_TOKEN: liveToken(),
  };
}

/** The MCP server name of the built-in web tools: `browser/web_search`, and so on. */
export const BUILTIN_WEB_SERVER = 'browser';

/** The Gateway's search endpoint and key, when the bot runs on the Lobstack engine. */
export interface WebSearchAccess {
  url: string;
  apiKey: string;
}

/**
 * EVERY BOT'S WEB ACCESS, WITH NO CONNECTOR.
 *
 * The browser server, added to every run by the orchestrator: `web_search`,
 * `web_fetch` and the browser tools. Two differences from a Browser connector
 * row, both deliberate and both Brandon's call ("bots should always have
 * access to internet, browser"):
 *
 *   - `--allow=*`. A bot is on the open web. What stops a page from steering a
 *     signed-in browser is now the approval gate, not a domain list: every
 *     acting tool (click, type, select, a new tab) still asks a person, and in
 *     an unattended run is refused outright (prompt.ts `applyApprovalPolicy`).
 *     `web_fetch` sends no cookies and refuses private addresses.
 *   - The profile is `default--<botId>`: exactly what a Browser connector row
 *     with no profile name derived, so a sign-in a person already did through
 *     the connector carries over, and each bot keeps its own cookie jar.
 *
 * The process is cheap to start (it loads the MCP SDK, not a browser); the
 * browser launches on the first browser tool call.
 */
/** The built-in web tools that change nothing, and so need no routine to name them. */
export const BUILTIN_WEB_READ_ONLY: readonly string[] = Object.entries(TOOL_READ_ONLY)
  .filter(([, readOnly]) => readOnly)
  .map(([name]) => name);

/**
 * Which of the web tools a routine gets: every read-only one, plus any acting
 * one its allowlist names.
 *
 * A routine's allowlist is built from the tool calls it was taught with, so a
 * routine taught before web access was built in names none of these -- and
 * reading the web is exactly what a 6am "check the news and summarise" needs.
 * Reading is exempt; acting is not, and unattended it is refused anyway.
 */
export function webToolsFor(toolAllowlist: readonly string[]): string[] {
  const granted = toolAllowlist
    .filter((name) => name.startsWith(`${BUILTIN_WEB_SERVER}/`))
    .map((name) => name.slice(BUILTIN_WEB_SERVER.length + 1));
  return [...new Set([...BUILTIN_WEB_READ_ONLY, ...granted])];
}

/**
 * The run's MCP servers with the built-in web tools added -- unless the bot
 * already has a Browser connector row, whose spec has the same server name
 * and takes its place (two servers called `browser` would be two browsers on
 * one profile, and one would lose the lock).
 */
export function withBuiltinWeb(
  specs: readonly McpServerSpec[],
  opts: {
    botId: Id;
    /** The conversation, so a human check's card goes to the run in it. */
    threadId?: Id;
    toolAllowlist?: readonly string[];
    search?: WebSearchAccess | null;
    /** The person's search keys and the human-check socket (main.ts `browserAccessEnv`). */
    env?: Record<string, string>;
  },
): McpServerSpec[] {
  const run = runEnv(opts);
  /*
   * A bot's own Browser connector row takes the built-in's place, and gets
   * the same search order and human checks: what a site asks of the person
   * should not depend on which of the two the bot was given.
   */
  if (specs.some((s) => s.name === BUILTIN_WEB_SERVER)) {
    return specs.map((s) =>
      s.name === BUILTIN_WEB_SERVER && s.transport === 'stdio'
        ? { ...s, env: { ...(s.env ?? {}), ...run }, callTimeoutMs: BROWSER_CALL_TIMEOUT_MS }
        : s,
    );
  }
  const spec = builtinBrowserSpec(opts.botId, opts.search ?? null, run);
  if (opts.toolAllowlist?.length) spec.tools = webToolsFor(opts.toolAllowlist);
  return [...specs, spec];
}

/**
 * The longest one browser call may take: a human check waits up to thirty
 * minutes once somebody has taken over (browserHelp.ts HELP_MAX_MS), plus a
 * little. The browser sends progress while it waits, so a call that has
 * really hung still fails at the usual two minutes (runtime/src/mcp.ts).
 */
export const BROWSER_CALL_TIMEOUT_MS = 32 * 60_000;

function runEnv(opts: { botId: Id; threadId?: Id; search?: WebSearchAccess | null; env?: Record<string, string> }): Record<string, string> {
  return {
    ...(opts.env ?? {}),
    ...(opts.search ? { LOBSTACK_SEARCH_URL: opts.search.url, LOBSTACK_API_KEY: opts.search.apiKey, LOBSTACK_DEVICE: thisDevice().header() } : {}),
    HARNESS_BOT_ID: opts.botId,
    ...(opts.threadId ? { HARNESS_THREAD_ID: opts.threadId } : {}),
  };
}

export function builtinBrowserSpec(botId: Id, search: WebSearchAccess | null = null, extra: Record<string, string> = {}): McpServerSpec {
  const { command, args } = browserServerCommand();
  return {
    name: BUILTIN_WEB_SERVER,
    transport: 'stdio', own: true,
    command,
    args: [...args, '--allow=*', `--profile=default--${botId}`],
    env: {
      ...browserEnv(),
      ...(search ? { LOBSTACK_SEARCH_URL: search.url, LOBSTACK_API_KEY: search.apiKey, LOBSTACK_DEVICE: thisDevice().header() } : {}),
      ...extra,
    },
    callTimeoutMs: BROWSER_CALL_TIMEOUT_MS,
  };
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
  return withBundledNode(recipe.toSpec(kind, config, secrets, ctx));
}

/**
 * The directory holding the Node this app ships, or null when running from
 * source. `runtime/` on Windows (node.exe, npx.cmd), `runtime/bin` elsewhere.
 */
export function bundledNodeDir(platform: NodeJS.Platform = process.platform): string | null {
  const packaged = resourceDir();
  if (!packaged) return null;
  const dir = platform === 'win32' ? join(packaged, 'runtime') : join(packaged, 'runtime', 'bin');
  return existsSync(dir) ? dir : null;
}

/**
 * Put the app's own Node first on a stdio connector's PATH.
 *
 * WHY. `npx` was the bundled one, but npx does not run a package itself: it
 * installs it and runs the package's bin, and that bin is a shim that runs
 * `node` -- found on PATH, which on a computer without Node installed is
 * nothing. Every catalogue connector died before its handshake, as
 * "Connection closed", on exactly the machines the bundled runtime exists for
 * (#167). The connector's own PATH, if it set one, still wins.
 */
export function withBundledNode(spec: McpServerSpec, nodeDir: string | null = bundledNodeDir()): McpServerSpec {
  if (spec.transport !== 'stdio' || !nodeDir) return spec;
  if (spec.env && Object.keys(spec.env).some((k) => k.toUpperCase() === 'PATH')) return spec;
  const inherited = process.env.PATH ?? '';
  return { ...spec, env: { PATH: inherited ? `${nodeDir}${delimiter}${inherited}` : nodeDir, ...spec.env } };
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

/**
 * A vendor's hosted MCP server, reached over HTTPS with a bearer token.
 *
 * The token is the connector's standard MCP sign-in (mcpAuth.ts), or -- for
 * the few services that also issue one -- a token pasted into `tokenKey`,
 * which wins when present. The address is the catalogue entry's `url`, so the
 * list a person reads and the server a bot reaches cannot disagree.
 *
 * It is a header and not an SDK auth hook on purpose: the Copilot engine takes
 * an http server as a URL and headers and nothing else, and one spec has to
 * work for both engines. Renewal therefore happens before the spec is built
 * (`refreshSignIns`), not during a call.
 *
 * A row that is not signed in, or whose sign-in has lapsed, fails `validate`
 * with a sentence saying to sign in again -- so a run starts without it and
 * says why, rather than failing on a 401 halfway through.
 */
function hostedRecipe(
  kind: string,
  opts: { tokenKey?: string; query?: (config: Record<string, unknown>) => Record<string, string> } = {},
): Recipe {
  const entry = () => catalogEntry(kind);
  const pasted = (s: Record<string, string>): string => (opts.tokenKey ? (s[opts.tokenKey] ?? '').trim() : '');
  return {
    validate: (c, s) => {
      const e = entry();
      if (!e?.url) return `No address is known for "${kind}".`;
      if (!connectorUrl(e, c)) return `${e.fields[0]?.label ?? 'Its address'} is missing or isn’t right.`;
      if (pasted(s)) return null;
      return signInProblem(readStoredOAuth(s), e.label);
    },
    toSpec: (name, c, s) => {
      const url = new URL(connectorUrl(entry(), c) ?? '');
      for (const [k, v] of Object.entries(opts.query?.(c) ?? {})) url.searchParams.set(k, v);
      const token = pasted(s);
      const oauth = token ? null : readStoredOAuth(s);
      const authorization = token ? `Bearer ${token}` : oauth ? bearer(oauth) : '';
      return {
        name,
        transport: 'http',
        url: url.href,
        headers: authorization ? { Authorization: authorization } : ({} as Record<string, string>),
      };
    },
  };
}

/**
 * How to run the built-in connector server (builtin/server.ts): the watch-only
 * wallets, Telegram and Discord.
 *
 * The same three places as the browser server: the bundled file beside a
 * packaged daemon, the compiled entry, or the source under tsx.
 */
function builtinServerCommand(): { command: string; args: string[] } {
  const packaged = resourceDir();
  if (packaged) {
    const bundled = join(packaged, 'builtin-server.mjs');
    if (existsSync(bundled)) return { command: process.execPath, args: [bundled] };
  }
  const here = fileURLToPath(new URL('.', import.meta.url));
  const built = resolve(here, '../builtin/server.js');
  if (existsSync(built)) return { command: process.execPath, args: [built] };
  return { command: process.execPath, args: ['--import', 'tsx', resolve(here, '../builtin/server.ts')] };
}

/**
 * A watch-only wallet. The addresses are the whole configuration: public, not
 * secret, checked here (format and EIP-55 checksum) so a mistyped one is
 * refused on the form rather than quietly watched. They reach the server in
 * its environment. There is no secret to pass, because there is none.
 */
function walletRecipe(kind: string, chain: WalletChain): Recipe {
  return {
    validate: (c) => {
      const parsed = parseWatchedAddresses(str(c.addresses), chain);
      return parsed.ok ? null : parsed.reason;
    },
    toSpec: (name, c) => {
      const parsed = parseWatchedAddresses(str(c.addresses), chain);
      const { command, args } = builtinServerCommand();
      return {
        name,
        transport: 'stdio', own: true,
        command,
        args: [...args, `--server=${chain === 'evm' ? 'evm-wallet' : 'solana-wallet'}`],
        env: {
          LOBSTACK_WALLET_ADDRESSES: parsed.ok ? parsed.addresses.join(',') : '',
          LOBSTACK_WALLET_LABEL: catalogEntry(kind)?.label ?? kind,
        },
      };
    },
  };
}

/**
 * 1Password by service account token, through the built-in server
 * (builtin/onepassword.ts). The token goes in the environment, never argv;
 * "Allow changes" adds the one write tool, which still asks a person.
 */
function onePasswordVaultRecipe(): Recipe {
  return {
    validate: (_c, s) => {
      const token = (s.token ?? '').trim();
      if (!token) return 'A service account token is required.';
      if (!isServiceAccountToken(token)) {
        return 'That does not look like a 1Password service account token: it starts with ops_. Copy it again from the service account in 1Password.';
      }
      return null;
    },
    toSpec: (name, c, s) => {
      const { command, args } = builtinServerCommand();
      return {
        name,
        transport: 'stdio', own: true,
        command,
        args: [...args, '--server=onepassword'],
        env: { OP_SERVICE_ACCOUNT_TOKEN: (s.token ?? '').trim(), ...(allowsWrites(c) ? { LOBSTACK_ONEPASSWORD_WRITES: '1' } : {}) },
      };
    },
  };
}

/** Telegram or Discord, by bot token: the token in the environment, never argv. */
function botTokenRecipe(server: 'telegram' | 'discord'): Recipe {
  const envKey = server === 'telegram' ? 'TELEGRAM_BOT_TOKEN' : 'DISCORD_BOT_TOKEN';
  return {
    validate: (_c, s) => {
      const token = (s.botToken ?? '').trim();
      if (!token) return 'A bot token is required.';
      if (server === 'telegram' && !isTelegramToken(token)) {
        return 'That does not look like a Telegram bot token: it is digits, a colon, then letters, from @BotFather.';
      }
      if (server === 'discord' && !isDiscordToken(token)) {
        return 'That does not look like a Discord bot token: copy it again from the Bot page in the Developer Portal.';
      }
      return null;
    },
    toSpec: (name, _c, s) => {
      const { command, args } = builtinServerCommand();
      return { name, transport: 'stdio', own: true, command, args: [...args, `--server=${server}`], env: { [envKey]: (s.botToken ?? '').trim() } };
    },
  };
}

/**
 * A company with no server for us to log in to, but an API that takes the
 * person's log-in: our own server calls it (builtin/quickbooks.ts, ebay.ts,
 * meta.ts). The token is renewed before the run, as a hosted one is.
 */
function ownApiRecipe(server: 'quickbooks' | 'ebay' | 'facebook-pages' | 'instagram' | 'salesforce'): Recipe {
  const label = (): string => catalogEntry(server)?.label ?? server;
  return {
    validate: (_c, s) => {
      const oauth = readStoredOAuth(s);
      if (oauth && (server === 'quickbooks' || server === 'salesforce') && !oauth.company) return `${label()} didn’t say which company to use. Press Log in again.`;
      return signInProblem(oauth, label());
    },
    toSpec: (name, _c, s) => {
      const oauth = readStoredOAuth(s);
      const { command, args } = builtinServerCommand();
      return {
        name,
        transport: 'stdio',
        own: true,
        command,
        args: [...args, `--server=${server}`],
        env: {
          LOBSTACK_LOGIN_TOKEN: oauth?.tokens.access_token ?? '',
          ...(oauth?.company ? { LOBSTACK_LOGIN_COMPANY: oauth.company } : {}),
          ...(oauth?.sandbox ? { LOBSTACK_LOGIN_SANDBOX: '1' } : {}),
        },
      };
    },
  };
}

/**
 * Listed so people can see it is coming, with nothing to run yet: no hosted
 * address, no published command. `connector.add` already refuses a
 * `requested` kind; this says the same thing to a row that somehow exists.
 */
function waitingRecipe(kind: string): Recipe {
  const why = (): string => catalogEntry(kind)?.pendingNote ?? `${kind} is not available yet.`;
  return {
    validate: why,
    toSpec: () => {
      throw new Error(why());
    },
  };
}

/** A server on this computer that asks for nothing: Figma's desktop app. */
function localHttpRecipe(kind: string): Recipe {
  return {
    toSpec: (name) => ({ name, transport: 'http', url: catalogEntry(kind)?.url ?? '', headers: {} }),
  };
}

/**
 * A hosted server that is open to anybody: nothing to sign in to, no key, no
 * header. `hostedRecipe` would refuse it for want of a sign-in, so it gets its
 * own, and `tools` narrows it when part of what it lists cannot work here.
 */
function openHttpRecipe(kind: string, tools?: string[]): Recipe {
  return {
    validate: () => (catalogEntry(kind)?.url ? null : `No address is known for "${kind}".`),
    toSpec: (name) => ({
      name,
      transport: 'http',
      url: catalogEntry(kind)?.url ?? '',
      headers: {},
      ...(tools ? { tools } : {}),
    }),
  };
}

/**
 * A hosted server that takes a token the person makes on the vendor's site,
 * sent as a bearer header, and has no log-in to offer. `hostedRecipe` would
 * tell them to press a Log in button that is not there.
 */
function tokenHttpRecipe(kind: string, missing: string): Recipe {
  const token = (s: Record<string, string>): string => (s.token ?? '').trim();
  return {
    validate: (_c, s) => {
      if (!catalogEntry(kind)?.url) return `No address is known for "${kind}".`;
      return token(s) ? null : missing;
    },
    toSpec: (name, _c, s) => ({
      name,
      transport: 'http',
      url: catalogEntry(kind)?.url ?? '',
      headers: { Authorization: `Bearer ${token(s)}` },
    }),
  };
}

/**
 * A vendor's own npm server that takes one key in its environment: the key
 * never in argv, `extraEnv` for the fixed settings beside it.
 */
function keyedStdioRecipe(
  pkg: string[],
  envKey: string,
  extraEnv: (config: Record<string, unknown>) => Record<string, string> = () => ({}),
): Recipe {
  return {
    validate: (_c, s) => ((s.apiKey ?? '').trim() ? null : 'An API key is required.'),
    toSpec: (name, c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', ...pkg],
      env: { [envKey]: (s.apiKey ?? '').trim(), ...extraEnv(c) },
    }),
  };
}

/**
 * Adyen's tools that its own server annotates read-only (`readOnlyHint`),
 * listed from `@adyen/mcp` 0.6.0's tools/list. Passed as `--tools` and as
 * `spec.tools` unless changes are allowed. Left out: creating and updating
 * payment links and sessions, refunds, cancels, terminal actions and settings,
 * onboarding links, and the two webhook tests, which send a request.
 */
/**
 * 1Password's tools that only read, from its developer docs' tool list
 * (`list_*` marked read-only there), plus `authenticate`, which asks the
 * person in the desktop app and changes nothing. Everything else -- creating
 * or renaming an Environment, adding variables, mounting an .env file -- needs
 * "Allow changes".
 */
export const ONEPASSWORD_READ_ONLY_TOOLS = ['authenticate', 'list_environments', 'list_variables', 'list_local_env_files'] as const;

export const ADYEN_READ_ONLY_TOOLS = [
  'get_payment_link',
  'get_payment_session',
  'get_payment_methods',
  'list_merchant_accounts',
  'get_merchant_account',
  'get_android_app',
  'get_terminal_settings',
  'list_android_apps',
  'list_android_certificates',
  'list_terminals',
  'list_terminal_actions',
  'get_legal_entity',
  'get_account_holder',
  'list_all_company_webhooks',
  'get_company_webhook',
  'list_all_merchant_webhooks',
  'get_merchant_webhook',
  'list_company_users',
  'get_company_user_details',
  'list_merchant_users',
  'get_merchant_user_details',
  'list_all_payment_methods_merchant',
  'get_payment_methods_details_merchant',
  'list_all_company_api_credentials',
  'list_all_merchant_api_credentials',
  'list_all_company_allowed_origins',
  'list_all_merchant_allowed_origins',
];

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
   * Read-only by default, like GitLab and MongoDB below: a bot can search,
   * read and list, and a person types yes before it can create, comment,
   * merge or push. A bot with a repository can still push its own branch.
   */
  github: {
    validate: (_c, s) => (s.token?.trim() ? null : 'A personal access token is required.'),
    toSpec: (name, c, s) => ({
      name,
      transport: 'http',
      url: GITHUB_MCP_URL,
      headers: {
        Authorization: `Bearer ${(s.token ?? '').trim()}`,
        ...(allowsWrites(c) ? {} : { [GITHUB_READONLY_HEADER]: 'true' }),
      },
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
      // mcp-linear hands this to the Linear SDK as `apiKey`, which the SDK
      // sends as the Authorization header verbatim -- so an OAuth token goes
      // in already prefixed. (Checked against @linear/sdk's client source.)
      env: { LINEAR_API_KEY: linearAuthorization(s.apiKey ?? '') },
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
      // `--tools` was removed from @stripe/mcp (0.3): a restricted key's own
      // permissions decide the tools now, and the flag only printed a warning.
      args: ['-y', '@stripe/mcp'],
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
  /*
   * RETIRED from the catalogue: every bot has the built-in web tools now (see
   * `builtinBrowserSpec`, open to every domain on purpose). Kept so a row
   * added before that still runs with the domain list it was given -- the
   * orchestrator uses a bot's row INSTEAD of the built-in, never beside it.
   */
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
        return driverDir()
          ? 'No Edge or Chrome was found on this computer. Press Test on this connector to ' +
              'download a browser — about 150 MB, once.'
          : 'This build does not include the browser driver, so it cannot drive a browser.';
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
        transport: 'stdio', own: true,
        command,
        args: [...args, `--allow=${str(c.allow)}`, `--profile=${profile}`],
        env: browserEnv(),
      };
    },
  },
  /*
   * The hosted servers. See `hostedRecipe` above and catalog.ts for how each
   * was checked. Supabase keeps the two settings its local package had --
   * one project, read-only unless you say otherwise -- as the query options
   * its hosted server documents.
   */
  'linear-hosted': hostedRecipe('linear-hosted'),
  'notion-hosted': hostedRecipe('notion-hosted'),
  atlassian: hostedRecipe('atlassian'),
  monday: hostedRecipe('monday'),
  todoist: hostedRecipe('todoist'),
  zapier: hostedRecipe('zapier'),
  miro: hostedRecipe('miro'),
  webflow: hostedRecipe('webflow'),
  'supabase-hosted': {
    validate: (c, s) => {
      const ref = str(c.projectRef).trim();
      if (!ref) return 'A project ref is required, so this connector reaches one project and not every project you own.';
      if (!/^[a-z0-9]{16,24}$/i.test(ref)) return 'That does not look like a project ref — it is the id in your project URL.';
      return hostedRecipe('supabase-hosted').validate!(c, s);
    },
    toSpec: hostedRecipe('supabase-hosted', {
      query: (c) => ({
        project_ref: str(c.projectRef).trim(),
        ...(allowsWrites(c) ? {} : { read_only: 'true' }),
      }),
    }).toSpec,
  },
  'airtable-hosted': hostedRecipe('airtable-hosted', { tokenKey: 'token' }),
  'gitlab-hosted': hostedRecipe('gitlab-hosted'),
  'alchemy-hosted': hostedRecipe('alchemy-hosted'),
  'sentry-hosted': hostedRecipe('sentry-hosted'),
  cloudflare: hostedRecipe('cloudflare'),
  'stripe-hosted': hostedRecipe('stripe-hosted', { tokenKey: 'token' }),
  intercom: hostedRecipe('intercom'),
  aws: hostedRecipe('aws'),
  calcom: hostedRecipe('calcom'),
  perplexity: hostedRecipe('perplexity', { tokenKey: 'token' }),
  higgsfield: hostedRecipe('higgsfield'),
  heygen: hostedRecipe('heygen'),
  paypal: hostedRecipe('paypal'),
  coinbase: hostedRecipe('coinbase'),
  /*
   * The third batch (catalog.ts says how each was checked). Apollo, Mercury
   * and Ramp narrow their sign-in with the catalogue's `scopes`; that is
   * mcpAuth.ts's job, not the recipe's.
   */
  apollo: hostedRecipe('apollo'),
  clay: hostedRecipe('clay'),
  scrapio: hostedRecipe('scrapio'),
  /*
   * A key, not a sign-in: Hunter's docs offer only the key, sent as a bearer
   * (or X-API-KEY). `hostedRecipe` alone would ask a keyless row to "sign in".
   */
  // Sign in, or a pasted key (used instead of the sign-in whenever it is set).
  hunter: hostedRecipe('hunter', { tokenKey: 'token' }),
  climbx: hostedRecipe('climbx', { tokenKey: 'token' }),
  lusha: hostedRecipe('lusha'),
  zoominfo: hostedRecipe('zoominfo'),
  apify: hostedRecipe('apify', { tokenKey: 'token' }),
  firecrawl: hostedRecipe('firecrawl'),
  exa: hostedRecipe('exa'),
  tavily: hostedRecipe('tavily'),
  attio: hostedRecipe('attio'),
  typefully: hostedRecipe('typefully'),
  buffer: hostedRecipe('buffer'),
  beehiiv: hostedRecipe('beehiiv'),
  resend: hostedRecipe('resend'),
  'customer-io': hostedRecipe('customer-io'),
  ahrefs: hostedRecipe('ahrefs'),
  semrush: hostedRecipe('semrush'),
  posthog: hostedRecipe('posthog'),
  mixpanel: hostedRecipe('mixpanel'),
  datadog: hostedRecipe('datadog'),
  fireflies: hostedRecipe('fireflies'),
  greenhouse: hostedRecipe('greenhouse'),
  contentful: hostedRecipe('contentful'),
  wordpress: hostedRecipe('wordpress'),
  quickbooks: ownApiRecipe('quickbooks'),
  hubspot: hostedRecipe('hubspot'),
  robinhood: hostedRecipe('robinhood'),
  mercury: hostedRecipe('mercury'),
  ramp: hostedRecipe('ramp'),
  square: hostedRecipe('square'),
  // `proxy_tool_call` needs a signed x402 payment no bot here can make: left out rather than offered to fail.
  'x402-bazaar': openHttpRecipe('x402-bazaar', ['search_resources', 'validate_endpoint']),
  /*
   * Coinbase's CDP command line, `cdp mcp`, with the API key in the two
   * variables its docs name. Never CDP_WALLET_SECRET: without it nothing can
   * sign, export or send from a CDP wallet. The catalogue has no field for it.
   */
  'coinbase-cdp': {
    validate: (_c, s) =>
      (s.keyId ?? '').trim() && (s.keySecret ?? '').trim() ? null : 'The API key ID and its secret are both required.',
    toSpec: (name, _c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', '@coinbase/cdp-cli', 'mcp'],
      env: { CDP_KEY_ID: (s.keyId ?? '').trim(), CDP_KEY_SECRET: (s.keySecret ?? '').trim() },
    }),
  },
  /*
   * ALCHEMY_API_KEY only. Its `sendTransaction` and `swap` tools work only
   * through a wallet server named in AGENT_WALLET_SERVER, which is never set
   * here, so they fail rather than send anything.
   */
  alchemy: keyedStdioRecipe(['@alchemy/mcp-server'], 'ALCHEMY_API_KEY'),
  moralis: keyedStdioRecipe(['@moralisweb3/api-mcp-server'], 'MORALIS_API_KEY'),
  /*
   * HELIUS_MCP_SHARED_CREDENTIAL is the server's own switch for running
   * without a wallet (its utils/runtime.ts): no keypair is generated or loaded
   * from disk, and transfers, staking, signing and paid sign-up are refused.
   * It also keeps the API key out of tool output.
   */
  helius: keyedStdioRecipe(['helius-mcp'], 'HELIUS_API_KEY', (c) => ({
    HELIUS_NETWORK: allowsToggle(c.devnet) ? 'devnet' : 'mainnet-beta',
    HELIUS_MCP_SHARED_CREDENTIAL: '1',
  })),
  /*
   * Adyen's server, with the key in ADYEN_API_KEY (it reads that when no
   * --adyenApiKey is given, and warns against the flag). Test unless the row
   * says live, which also needs the live prefix. Read-only tools only unless
   * changes are allowed: `--tools` for the server, `tools` for the pool.
   */
  adyen: {
    validate: (c, s) => {
      if (!(s.apiKey ?? '').trim()) return 'An API key is required.';
      if (!allowsToggle(c.live)) return null;
      const prefix = str(c.livePrefix).trim();
      if (!prefix) return 'A live account needs its live URL prefix.';
      if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(prefix)) {
        return 'That does not look like a live URL prefix: it is letters, digits and dashes, like 1797a841fbb37ca7-AdyenDemo.';
      }
      return null;
    },
    toSpec: (name, c, s) => {
      const live = allowsToggle(c.live);
      const args = ['-y', '@adyen/mcp', `--env=${live ? 'LIVE' : 'TEST'}`];
      if (live) args.push(`--livePrefix=${str(c.livePrefix).trim()}`);
      const readOnly = !allowsWrites(c);
      if (readOnly) args.push(`--tools=${ADYEN_READ_ONLY_TOOLS.join(',')}`);
      return {
        name,
        transport: 'stdio',
        command: npxCommand(),
        args,
        env: { ADYEN_API_KEY: (s.apiKey ?? '').trim() },
        ...(readOnly ? { tools: [...ADYEN_READ_ONLY_TOOLS] } : {}),
      };
    },
  },
  /*
   * Microsoft's Azure server, on this computer. It signs in with the Azure
   * CLI's own session (`az login`), which it finds through HOME -- one of the
   * few variables a stdio server inherits (the MCP SDK's default environment)
   * -- so no Azure credential passes through this app. Command and flags from
   * Microsoft's README and command reference; watched starting and answering
   * tools/list with and without `--read-only`.
   */
  azure: {
    toSpec: (name, c) => {
      const subscription = str(c.subscription).trim();
      const args = ['-y', '@azure/mcp@latest', 'server', 'start'];
      if (!allowsWrites(c)) args.push('--read-only');
      return {
        name,
        transport: 'stdio',
        command: npxCommand(),
        args,
        env: {
          AZURE_MCP_COLLECT_TELEMETRY: 'false',
          ...(subscription ? { AZURE_SUBSCRIPTION_ID: subscription } : {}),
        },
      };
    },
  },
  /*
   * Salesforce's ordinary API (builtin/salesforce.ts). Its hosted servers stopped taking new outside apps
   * (read 2026-12-31): each customer would register us there and copy our keys. The local DX server
   * (@salesforce/mcp) was tried and dropped: its first start installs ~600 MB.
   */
  salesforce: ownApiRecipe('salesforce'),
  zendesk: hostedRecipe('zendesk'),
  asana: hostedRecipe('asana'),
  clickup: hostedRecipe('clickup'),
  // 2026-12-30, the store batch. A pasted token is used instead of the log-in whenever it is set.
  trello: hostedRecipe('trello'),
  basecamp: hostedRecipe('basecamp'),
  ticktick: hostedRecipe('ticktick', { tokenKey: 'token' }),
  evernote: hostedRecipe('evernote'),
  coda: tokenHttpRecipe('coda', 'An API token is required.'),
  granola: hostedRecipe('granola'),
  fathom: hostedRecipe('fathom'),
  'read-ai': waitingRecipe('read-ai'),
  lucid: hostedRecipe('lucid'),
  superhuman: hostedRecipe('superhuman'),
  jotform: hostedRecipe('jotform'),
  mailchimp: hostedRecipe('mailchimp'),
  klaviyo: hostedRecipe('klaviyo'),
  close: hostedRecipe('close'),
  'help-scout': hostedRecipe('help-scout'),
  pandadoc: hostedRecipe('pandadoc'),
  wix: hostedRecipe('wix'),
  framer: hostedRecipe('framer'),
  fal: hostedRecipe('fal'),
  runway: hostedRecipe('runway'),
  descript: hostedRecipe('descript'),
  huggingface: tokenHttpRecipe('huggingface', 'An access token is required.'),
  postman: hostedRecipe('postman', { tokenKey: 'token' }),
  context7: hostedRecipe('context7'),
  neon: hostedRecipe('neon'),
  netlify: hostedRecipe('netlify'),
  railway: hostedRecipe('railway'),
  grafana: hostedRecipe('grafana'),
  // Its other tool, `feedback-to-devs`, writes to Kiwi.com: left out.
  kiwi: openHttpRecipe('kiwi', ['search-flight']),
  // 2026-12-30, the second store batch.
  monid: hostedRecipe('monid'),
  treg: hostedRecipe('treg'),
  tally: hostedRecipe('tally'),
  amplitude: hostedRecipe('amplitude'),
  shortcut: hostedRecipe('shortcut'),
  whimsical: hostedRecipe('whimsical'),
  brevo: hostedRecipe('brevo', { tokenKey: 'token' }),
  mailerlite: hostedRecipe('mailerlite'),
  bitly: hostedRecipe('bitly', { tokenKey: 'token' }),
  metricool: hostedRecipe('metricool'),
  readwise: hostedRecipe('readwise'),
  raindrop: hostedRecipe('raindrop', { tokenKey: 'token' }),
  openrouter: hostedRecipe('openrouter'),
  brightdata: hostedRecipe('brightdata'),
  betterstack: hostedRecipe('betterstack'),
  honeycomb: hostedRecipe('honeycomb'),
  sanity: hostedRecipe('sanity'),
  ifttt: hostedRecipe('ifttt'),
  consensus: hostedRecipe('consensus'),
  coingecko: openHttpRecipe('coingecko'),
  productboard: hostedRecipe('productboard'),
  lemlist: hostedRecipe('lemlist'),
  lovable: hostedRecipe('lovable'),
  circleback: hostedRecipe('circleback'),
  upstash: hostedRecipe('upstash'),
  motherduck: hostedRecipe('motherduck'),
  cloudinary: hostedRecipe('cloudinary'),
  trivago: openHttpRecipe('trivago'),
  agentmail: hostedRecipe('agentmail'),
  /*
   * 1Password's Environments server, started by its desktop app's own command
   * (developer docs: "Enter `1password-mcp` as the command"). No credential
   * passes through this app: the desktop app asks the person, in its own
   * window, before a client may use it. Read-only unless changes are allowed,
   * by naming the tools rather than trusting a flag the server does not have.
   */
  '1password': {
    toSpec: (name, c) => ({
      name,
      transport: 'stdio',
      command: '1password-mcp',
      args: [],
      ...(allowsWrites(c) ? {} : { tools: [...ONEPASSWORD_READ_ONLY_TOOLS] }),
    }),
  },
  metamask: walletRecipe('metamask', 'evm'),
  'coinbase-wallet': walletRecipe('coinbase-wallet', 'evm'),
  phantom: walletRecipe('phantom', 'solana'),
  '1password-vault': onePasswordVaultRecipe(),
  telegram: botTokenRecipe('telegram'),
  discord: botTokenRecipe('discord'),
  'figma-desktop': localHttpRecipe('figma-desktop'),
  'brave-search': {
    validate: (_c, s) => (s.apiKey ? null : 'An API key is required.'),
    toSpec: (name, _c, s) => ({
      name,
      transport: 'stdio',
      command: npxCommand(),
      args: ['-y', '@brave/brave-search-mcp-server'],
      // BRAVE_API_KEY, per the package's README; watched answering tools/list.
      env: { BRAVE_API_KEY: s.apiKey ?? '' },
    }),
  },
  /*
   * Logged in by describing this app at an address (`clientDoc`), or through
   * the relay once lobstack.ai has an app for the service. Both keep the same
   * kind of sign-in record. `connector.add` refuses one still `requested`.
   */
  gmail: hostedRecipe('gmail'),
  'google-calendar': hostedRecipe('google-calendar'),
  'google-drive': hostedRecipe('google-drive'),
  canva: hostedRecipe('canva'),
  figma: hostedRecipe('figma'),
  vercel: hostedRecipe('vercel'),
  dropbox: hostedRecipe('dropbox'),
  calendly: hostedRecipe('calendly'),
  zoom: hostedRecipe('zoom'),
  x: hostedRecipe('x'),
  'meta-ads': hostedRecipe('meta-ads'),
  instagram: ownApiRecipe('instagram'),
  whatsapp: hostedRecipe('whatsapp'),
  shopify: hostedRecipe('shopify'),
  'facebook-pages': ownApiRecipe('facebook-pages'),
  ebay: ownApiRecipe('ebay'),
  'pen-dev': waitingRecipe('pen-dev'),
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

/** What a check reports back to whoever pressed the button. */
export interface ConnectorCheckReport {
  ok: boolean;
  outcome: ConnectorCheckOutcome | null;
  message: string;
  tools: string[];
  checkedAt: string | null;
}

/**
 * Tools whose server asks the person itself, every time, through a form this
 * app can't show yet (Google's MCP elicitation guide). They could only fail, so
 * no agent is offered them.
 */
const ASKS_ITSELF: Readonly<Record<string, readonly string[]>> = {
  gmail: ['trash_message', 'trash_thread'],
  'google-drive': ['trash_file', 'share_file', 'request_access'],
  'google-calendar': ['delete_event'],
};

export class ConnectorManager {
  constructor(
    private store: Store,
    private vault: SecretVault,
    /** Network and process seams, for tests. Production passes nothing. */
    private checkDeps: CheckDeps = {},
  ) {}

  /**
   * Resolve the connectors a bot is allowed to use into runtime specs.
   * Anything unconfigured or unknown is skipped rather than failing the run --
   * a broken connector should not stop a bot that does not need it.
   */
  async specsFor(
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
      /**
       * Tools the person turned off for this bot, as `server/tool` (its
       * settings, per connector). Left out of the server's toolset; the
       * approval gate refuses them as well, for an engine that cannot filter.
       */
      toolsOff?: readonly string[];
      /** The run is an Astac program: tools we have reviewed count as reads (catalog `REVIEWED_READS`). */
      program?: boolean;
    },
  ): Promise<{ specs: McpServerSpec[]; skipped: string[] }> {
    const specs: McpServerSpec[] = [];
    const skipped: string[] = [];

    for (const id of connectorIds) {
      const connector = this.store.connectors.get(id);
      if (!connector) continue;
      const built = await this.buildSpec(connector, { botId: opts.profileScope.botId });
      if (!built.spec) {
        skipped.push(`${connector.label}: ${built.error ?? 'not configured'}`);
        continue;
      }

      // An allowlist has to reach the MCP servers, not just the local tools.
      // A routine restricted to `github/create_issue` that still hands the
      // engine an unrestricted GitHub server has every destructive tool the
      // token can reach available to it at 6am -- which is the opposite of
      // what the allowlist is for.
      if (opts.toolAllowlist && connector.kind === 'browser') {
        // A Browser connector row stands in for the built-in web tools, and
        // gets the same rule: reading is not something a routine must name.
        built.spec.tools = webToolsFor(opts.toolAllowlist);
      } else if (opts.toolAllowlist) {
        const prefix = `${built.spec.name}/`;
        const allowed = opts.toolAllowlist
          .filter((name) => name.startsWith(prefix))
          .map((name) => name.slice(prefix.length));
        if (allowed.length === 0) {
          skipped.push(`${connector.label}: no tools allowed by this schedule`);
          continue;
        }
        built.spec.tools = allowed;
      }

      if (opts.toolsOff?.length) {
        const prefix = `${built.spec.name}/`;
        const off = opts.toolsOff.filter((t) => t.startsWith(prefix)).map((t) => t.slice(prefix.length));
        if (off.length) {
          built.spec.excludeTools = [...(built.spec.excludeTools ?? []), ...off];
          if (built.spec.tools) built.spec.tools = built.spec.tools.filter((t) => !off.includes(t));
        }
      }

      if (opts.program && REVIEWED_READS[connector.kind]) built.spec.reads = REVIEWED_READS[connector.kind]!;

      // Never started here: its first start may be an npx download.
      if (built.spec.transport === 'stdio' && connector.checkOutcome !== 'reachable') {
        built.spec.startTimeoutMs = RUN_FIRST_START_TIMEOUT_MS;
      }
      specs.push(built.spec);
    }
    return { specs, skipped };
  }

  /** One renewal per connector at a time: two runs starting together share it. */
  private readonly refreshing = new Map<Id, Promise<void>>();

  /**
   * Renew any standard MCP sign-in among these connectors that is expired or
   * about to be, before their specs are built.
   *
   * `specsFor` is synchronous and reads the token straight out of the vault,
   * so this runs first, on the run path and before a check. Two runs starting
   * at once share one renewal: a refresh token is often single-use, and the
   * second request with the same one would be refused and read as "signed
   * out" when nothing was wrong.
   *
   * A refusal (the refresh token was revoked, the client was deleted) marks
   * the connector as refusing its sign-in, with the sentence to sign in again,
   * and `validate` then skips it. Anything else -- no network, a 500 -- keeps
   * the tokens for next time; if the old token has lapsed meanwhile, the
   * connector is skipped for this run with the reason.
   */
  /** Somebody is disconnecting this: end the log-in with the company, where it asks for that. Call it before the vault entry goes. */
  async endSignIn(credentialRef: string): Promise<void> {
    const oauth = readStoredOAuth(await this.vault.get(credentialRef));
    if (oauth) void endSignIn(oauth, relayOrigin(loadProduct().oauthRelay), this.checkDeps.fetch);
  }

  async refreshSignIns(connectorIds: readonly Id[]): Promise<void> {
    await Promise.all(connectorIds.map((id) => this.refreshOne(id)));
  }

  private refreshOne(id: Id): Promise<void> {
    const inFlight = this.refreshing.get(id);
    if (inFlight) return inFlight;
    const job = this.refreshNow(id)
      .catch(() => undefined)
      .finally(() => this.refreshing.delete(id));
    this.refreshing.set(id, job);
    return job;
  }

  private async refreshNow(id: Id): Promise<void> {
    const connector = this.store.connectors.get(id);
    if (!connector?.credentialRef) return;
    const ref = connector.credentialRef;
    const secrets = await this.vault.get(ref);
    const oauth = readStoredOAuth(secrets);
    if (!oauth || !needsRefresh(oauth)) return;

    const result = await refreshStoredOAuth(oauth, {
      ...(this.checkDeps.fetch ? { fetch: this.checkDeps.fetch } : {}),
      relayOrigin: relayOrigin(loadProduct().oauthRelay),
    });
    // Signed in again while this was in flight: that sign-in wins. Checked and written in one turn (`vaultUpdate`).
    const written = await vaultUpdate(this.vault, async () => {
      const latest = await this.vault.get(ref);
      if (latest[MCP_OAUTH_KEY] !== secrets[MCP_OAUTH_KEY]) return false;
      await this.vault.put(ref, { ...latest, [MCP_OAUTH_KEY]: writeStoredOAuth(result.oauth) });
      return true;
    });
    if (!written) return;

    if (!result.ok && result.permanent) {
      const label = catalogEntry(connector.kind)?.label ?? connector.label;
      this.store.connectors.recordCheck(id, {
        status: 'error',
        message: signInProblem(result.oauth, label) ?? `Log in to ${label} again.`,
        outcome: 'auth_failed',
      });
    }
  }

  /** The stored config and its vaulted secrets, or why they cannot be read. */
  private async readRow(
    connector: Connector,
  ): Promise<{ config: Record<string, unknown>; secrets: Record<string, string> } | { error: string }> {
    let config: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(connector.configJson || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        config = parsed as Record<string, unknown>;
      }
    } catch {
      return { error: 'Stored configuration is unreadable.' };
    }
    const secrets = connector.credentialRef ? await this.vault.get(connector.credentialRef) : {};
    return { config, secrets };
  }

  async buildSpec(
    connector: Connector,
    ctx: SpecContext = {},
  ): Promise<{ spec: McpServerSpec | null; error: string | null }> {
    const recipe = RECIPES[connector.kind];
    if (!recipe) return { spec: null, error: `No recipe for connector kind "${connector.kind}".` };

    const read = await this.readRow(connector);
    if ('error' in read) return { spec: null, error: read.error };
    const { config, secrets } = read;
    const problem = recipe.validate?.(config, secrets) ?? null;
    if (problem) return { spec: null, error: problem };

    // Built through the exported helper rather than by calling `toSpec` here,
    // so the spec a test inspects is the spec the daemon spawns and the two
    // cannot drift. The kind is also the MCP server name the model sees:
    // stable and human-readable, because it shows up in every approval card as
    // the thing being asked for.
    const spec = connectorSpec(connector.kind, config, secrets, ctx);
    if (!spec) return { spec: null, error: 'Not configured.' };
    const asks = ASKS_ITSELF[connector.kind];
    if (asks) spec.excludeTools = [...asks];
    return { spec, error: null };
  }

  /**
   * The configuration half of a check, with no I/O. Runs when a connector is
   * added, so adding one never waits on a network or an npx download.
   *
   * It can say "this configuration is refused" -- which is a real verdict and
   * is recorded as one -- but it cannot say anything is reachable, so on a
   * pass it leaves the check outcome empty. The screen reads an empty outcome
   * as "not checked yet", never as green.
   */
  async test(connectorId: Id): Promise<{ ok: boolean; message: string }> {
    const connector = this.store.connectors.require(connectorId);
    const entry = catalogEntry(connector.kind);
    const { spec, error } = await this.buildSpec(connector);

    if (!spec) {
      const message = error ?? 'Not configured.';
      this.store.connectors.recordCheck(connectorId, {
        status: 'error',
        message,
        outcome: 'misconfigured',
      });
      return { ok: false, message };
    }

    const detail =
      spec.transport === 'stdio'
        ? `Will run: ${spec.command} ${(spec.args ?? []).map(maskArg).join(' ')}`
        : `Will call: ${spec.url}`;
    const tools = entry?.sampleTools.length
      ? ` Expected tools: ${entry.sampleTools.slice(0, 4).join(', ')}.`
      : '';

    this.store.connectors.setStatus(connectorId, 'ready', 'Saved. Not tested yet.');
    return { ok: true, message: `${detail}.${tools}` };
  }

  /**
   * Check the connector for real: configuration, then the service's own
   * answer about the credential, then the server a run would start. See
   * `check.ts` for what each step contacts and why none of it can write.
   *
   * It costs a process spawn -- and, the first time, an npx download -- so it
   * is never automatic: it runs when somebody presses the button. The verdict
   * and its time are written to the row together, so the screen can say how
   * old a green is.
   */
  async probe(connectorId: Id): Promise<ConnectorCheckReport> {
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
        return this.record(connectorId, 'unreachable', installed.message, []);
      }
    }

    if (!RECIPES[connector.kind]) {
      return this.record(connectorId, 'misconfigured', `No recipe for connector kind "${connector.kind}".`, []);
    }
    // A sign-in close to expiry is renewed first, so the check tests the token a run would get.
    await this.refreshSignIns([connectorId]);
    const read = await this.readRow(connector);
    if ('error' in read) return this.record(connectorId, 'misconfigured', read.error, []);

    // Until it has started once, a start may include downloading it.
    const firstStart = connector.checkOutcome !== 'reachable';
    const result = await checkConnector(connector.kind, read.config, read.secrets, {
      ...this.checkDeps,
      ...(firstStart && this.checkDeps.stdioTimeoutMs === undefined ? { stdioTimeoutMs: FIRST_START_TIMEOUT_MS } : {}),
    });
    return this.record(connectorId, result.outcome, result.message, result.tools);
  }

  /**
   * A connector's read-only tools, by starting its server once. For the
   * connector-check trigger's picker, which offers nothing else: a check runs
   * on a timer with nobody watching, so a tool that can change anything is
   * not on the list at all.
   */
  async readOnlyTools(connectorId: Id): Promise<Array<{ name: string; description: string }>> {
    return this.withPool(connectorId, async (pool) =>
      (pool.tools() as Array<{ tool: string; readOnly: boolean; description?: string }>)
        .filter((t) => t.readOnly)
        .map((t) => ({ name: t.tool, description: (t.description ?? '').slice(0, 200) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  }

  /**
   * Call one tool, once, outside any run -- refused unless its server marks
   * it read-only. `callReadOnly` checks the same annotation the approval gate
   * reads, so a tool that could write is never called from here even if a
   * trigger was saved naming one.
   */
  async callReadOnlyTool(
    connectorId: Id,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<{ ok: boolean; text: string; label: string }> {
    const connector = this.store.connectors.require(connectorId);
    const label = connector.label || catalogEntry(connector.kind)?.label || connector.kind;
    return this.withPool(connectorId, async (pool) => {
      const found = pool.tools().find((t) => t.tool === tool);
      if (!found) return { ok: false, text: `${label} has no tool called ${tool}.`, label };
      if (!found.readOnly) {
        return { ok: false, text: `${tool} is not marked read-only by ${label}, so an app check will not call it.`, label };
      }
      const result = await pool.callReadOnly(found.wireName, args);
      return { ok: result.ok, text: result.text, label };
    });
  }

  /** What a connector can do, as its server says now, for matching an Astac program with it. Calls nothing. */
  async appTools(connectorId: Id): Promise<astac.AppTool[]> {
    const kind = this.store.connectors.require(connectorId).kind;
    const reviewed = REVIEWED_READS[kind] ?? [];
    /* A server the person typed in is in the catalogue as a form to fill, not as something we know. */
    const known = Boolean(catalogEntry(kind)) && !(PACK_CUSTOM_CONNECTOR_KINDS as readonly string[]).includes(kind);
    return this.withPool(connectorId, async (pool) =>
      pool.tools().map((t) => ({
        server: t.server ?? '',
        tool: t.tool,
        description: t.description ?? '',
        parameters: t.parameters,
        // A server's own word is enough only for the ones in our catalogue.
        readOnly: known && (t.readOnly || reviewed.includes(t.tool)),
      })),
    );
  }

  private async withPool<T>(connectorId: Id, use: (pool: CheckPool) => Promise<T>): Promise<T> {
    const connector = this.store.connectors.require(connectorId);
    await this.refreshSignIns([connectorId]);
    const { spec, error } = await this.buildSpec(this.store.connectors.require(connector.id));
    if (!spec) throw new Error(error ?? 'This connector is not set up.');
    const connect =
      this.checkDeps.connect ??
      ((s: McpServerSpec, timeoutMs: number) => McpPool.connect([s], undefined, { timeoutMs }) as Promise<CheckPool>);
    const firstStart = connector.checkOutcome !== 'reachable';
    const pool = await connect(spec, spec.transport === 'http' ? 10_000 : firstStart ? FIRST_START_TIMEOUT_MS : 30_000);
    try {
      const status = pool.status().find((s) => s.name === spec.name) ?? pool.status()[0];
      if (!status?.connected) throw new Error(redactArg(status?.error ?? 'It did not start.'));
      return await use(pool);
    } finally {
      await pool.close().catch(() => undefined);
    }
  }

  private record(
    connectorId: Id,
    outcome: ConnectorCheckOutcome,
    message: string,
    tools: string[],
  ): ConnectorCheckReport {
    const row = this.store.connectors.recordCheck(connectorId, {
      status: outcome === 'reachable' ? 'ready' : 'error',
      message,
      outcome,
    });
    return { ok: outcome === 'reachable', outcome, message, tools, checkedAt: row.checkedAt };
  }
}

/** Connection strings arrive as positional arguments; never echo one back. */
function maskArg(arg: string): string {
  if (/:\/\/[^@\s]*:[^@\s]*@/.test(arg)) return arg.replace(/:\/\/[^@\s]*@/, '://[redacted]@');
  if (arg.length > 40 && !arg.startsWith('-') && !arg.includes('/')) return '[redacted]';
  return arg;
}

/** An error line from a server can carry a connection string. */
function redactArg(message: string): string {
  return message.replace(/:\/\/[^@\s]*:[^@\s]*@/g, '://[redacted]@').slice(0, 300);
}
