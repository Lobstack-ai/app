import { joinCheckMessage, type ConnectorCheckOutcome, type McpServerSpec } from '@harness/core';
import { McpPool, formatStartLog, type StartLog } from '@harness/runtime';
import { redact } from '../vault.js';
import { connectorSpec, validateConnectorConfig } from './manager.js';
import { readStoredOAuth } from './mcpAuth.js';
import { linearAuthorization } from './signIn.js';

/**
 * What pressing Check on a connector actually does.
 *
 * The old answer was a handshake and `tools/list`, which proves a server
 * STARTS and says nothing about whether the credential it was handed works.
 * Several servers build their tool list from a bundled schema and start fine
 * with any token at all -- Notion is the one that shipped that way -- so
 * "Connected. 24 tools." was printed beside a token the service would refuse on
 * the first real call.
 *
 * So a check now asks three separate questions, cheapest first:
 *
 *   1. Is the configuration acceptable? The same `validate` a run uses. No I/O.
 *   2. Does the service accept these credentials? The lightest authenticated
 *      read the service has: a "who am I" request, straight to its API, with a
 *      short timeout. Only for services that take a credential.
 *   3. Does the server a run would spawn start and answer? The MCP handshake,
 *      through the same client a run uses. For the two databases, which have
 *      no HTTP API to ask, this is also where the credential is proven -- by a
 *      protocol read or by a tool the server itself annotates read-only.
 *
 * NOTHING HERE CAN CHANGE ANYTHING. The service reads are fixed GETs (or a
 * GraphQL query, or Slack's `auth.test`) written below, not tool calls. The one
 * tool a check may call goes through `callReadOnly`, which refuses any tool its
 * server did not annotate read-only -- the same flag the approval gate reads.
 * If the annotation is missing, the check says the credentials were not
 * verified rather than calling it anyway.
 */

export interface CheckResult {
  outcome: ConnectorCheckOutcome;
  message: string;
  tools: string[];
}

/** The part of `McpPool` a check uses, so a test can stand in for it. */
export interface CheckPool {
  status(): Array<{ name: string; connected: boolean; error?: string; startLog?: StartLog }>;
  tools(): Array<{ wireName: string; tool: string; readOnly: boolean; server?: string; description?: string; parameters?: unknown }>;
  callReadOnly(wireName: string, args: unknown): Promise<{ ok: boolean; text: string }>;
  listResources(server: string): Promise<{ ok: boolean; text: string }>;
  close(): Promise<void>;
}

export interface CheckDeps {
  fetch?: typeof fetch;
  connect?: (spec: McpServerSpec, timeoutMs: number) => Promise<CheckPool>;
  /** For a service's API and for an http connector's handshake. */
  httpTimeoutMs?: number;
  /**
   * For a stdio server's handshake. Longer, because the first start of an npx
   * server includes fetching the package.
   */
  stdioTimeoutMs?: number;
}

export const HTTP_TIMEOUT_MS = 5_000;
const STDIO_TIMEOUT_MS = 20_000;
/**
 * A stdio connector's first start downloads it from npm, which takes far past
 * the ordinary timeout -- and a timeout there read as "it does not work" when
 * it was only still downloading. Measured on a GitHub windows-latest runner,
 * one connector at a time: 30-105 s for most, MongoDB past 120 s; a home
 * connection and antivirus scanning every file are slower still. Used for a
 * test until the connector has started once.
 */
export const FIRST_START_TIMEOUT_MS = 300_000;
/**
 * The same, for a bot's run: long enough for an ordinary download, short
 * enough that a connector that never starts does not hold every run for five
 * minutes. A person pressing Test gets the full wait.
 */
export const RUN_FIRST_START_TIMEOUT_MS = 120_000;

type Verdict = { outcome: ConnectorCheckOutcome; message: string };

/* ------------------------------------------------------------------ */
/* Classifying what came back                                          */
/* ------------------------------------------------------------------ */

const AUTH_WORDS =
  /\b(401|403)\b|unauthori[sz]ed|forbidden|authentication failed|not authenticated|invalid[ _-]?(token|api[ _-]?key|auth|credentials)|bad credentials|password authentication|access denied/i;

/** Did a failure come from the far end refusing us, or from not reaching it? */
export function looksLikeAuthFailure(message: string): boolean {
  return AUTH_WORDS.test(message);
}

/**
 * Everything a check says passes through here. `redact` knows the secret
 * patterns and the values the vault has handed out; this adds the two things
 * a check can see that it may not: this row's own secret values, and a
 * password sitting inside a URL in some server's error text.
 */
function scrubber(secrets: Record<string, string>): (text: string) => string {
  const values = Object.values(secrets).filter((v) => v && v.length >= 4);
  return (text) => {
    let out = redact(text).replace(/:\/\/[^/@\s:]*:[^@\s]*@/g, '://[redacted]@');
    for (const v of values) out = out.split(v).join('[redacted]');
    return out;
  };
}

function networkReason(err: unknown, timeoutMs: number): string {
  const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
    return `it did not answer within ${Math.round(timeoutMs / 1000)}s`;
  }
  const code = e?.cause?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'the host name did not resolve';
  if (code === 'ECONNREFUSED') return 'the connection was refused';
  if (code) return `${code}${e.cause?.message ? `: ${e.cause.message}` : ''}`;
  return e?.message ?? String(err);
}

/* ------------------------------------------------------------------ */
/* Step 2: the service's own "who am I"                                */
/* ------------------------------------------------------------------ */

interface ServiceRequest {
  service: string;
  url: string;
  init: RequestInit;
  /** Read a 2xx body. Return a verdict to override "reachable". */
  body?: (json: unknown) => Verdict | null;
  /** Statuses that mean "the credential is not accepted here". */
  authStatuses?: number[];
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
/** A `toggle` field, read as manager.ts reads it: only an affirmative is on. */
const on = (v: unknown): boolean => /^(y|yes|true|1)$/i.test(str(v));
const bearer = (token: string | undefined): Record<string, string> => ({
  Authorization: `Bearer ${token ?? ''}`,
});

/** The access token of a log-in, for a service whose MCP server answers a handshake from anybody. */
const loggedIn = (s: Record<string, string>): Record<string, string> => bearer(readStoredOAuth(s)?.tokens.access_token);

function withScheme(host: string, fallback: string): string {
  const h = host || fallback;
  return (/^https?:\/\//i.test(h) ? h : `https://${h}`).replace(/\/+$/, '');
}

/**
 * One request per service, and each is a read of the caller's own identity or
 * of the one resource the connector is scoped to. None of them lists data a
 * run would use, and none takes an argument from anywhere but the stored row.
 */
const SERVICE_REQUESTS: Record<
  string,
  (config: Record<string, unknown>, secrets: Record<string, string>) => ServiceRequest
> = {
  /* Google's MCP servers list their tools to anybody (2026-12-31), so a handshake proves nothing about the log-in. */
  gmail: (_c, s) => ({ service: 'Gmail', url: 'https://gmail.googleapis.com/gmail/v1/users/me/profile', init: { headers: loggedIn(s) } }),
  'google-calendar': (_c, s) => ({
    service: 'Google Calendar',
    url: 'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1',
    init: { headers: loggedIn(s) },
  }),
  'google-drive': (_c, s) => ({ service: 'Google Drive', url: 'https://www.googleapis.com/drive/v3/about?fields=user', init: { headers: loggedIn(s) } }),
  github: (_c, s) => ({
    service: 'GitHub',
    url: 'https://api.github.com/user',
    init: {
      headers: {
        ...bearer(s.token),
        Accept: 'application/vnd.github+json',
        'User-Agent': 'lobstack-connector-check',
      },
    },
  }),
  gitlab: (c, s) => ({
    service: 'GitLab',
    url: `${withScheme(str(c.apiUrl), 'https://gitlab.com/api/v4')}/user`,
    init: { headers: { 'PRIVATE-TOKEN': s.token ?? '' } },
  }),
  slack: (c, s) => ({
    service: 'Slack',
    url: 'https://slack.com/api/auth.test',
    init: { method: 'POST', headers: bearer(s.botToken) },
    // Slack answers 200 to everything and puts the verdict in the body.
    body: (json) => {
      const j = json as { ok?: boolean; error?: string; team_id?: string };
      if (j?.ok !== true) {
        const why = j?.error ?? 'unknown_error';
        return /auth|token|revoked|inactive|expired/.test(why)
          ? { outcome: 'auth_failed', message: `Slack refused the bot token (${why}).` }
          : { outcome: 'unreachable', message: `Slack answered with an error (${why}).` };
      }
      const want = str(c.teamId);
      if (want && j.team_id && j.team_id !== want) {
        return {
          outcome: 'misconfigured',
          message: `The token belongs to workspace ${j.team_id}, not ${want}.`,
        };
      }
      return null;
    },
  }),
  linear: (_c, s) => ({
    service: 'Linear',
    url: 'https://api.linear.app/graphql',
    init: {
      method: 'POST',
      // A Linear personal API key is sent bare; `Bearer` is for OAuth tokens,
      // which one-click sign-in now produces (`lin_oauth_…`).
      headers: { Authorization: linearAuthorization(s.apiKey ?? ''), 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '{ viewer { id } }' }),
    },
    // Linear reports a bad key as a 400 with a GraphQL error, not a 401.
    authStatuses: [400, 401, 403],
    body: (json) => {
      const j = json as { errors?: Array<{ message?: string }>; data?: { viewer?: { id?: string } } };
      if (j?.data?.viewer?.id) return null;
      const why = j?.errors?.[0]?.message ?? 'no viewer in the answer';
      return { outcome: 'auth_failed', message: `Linear refused the API key (${why}).` };
    },
  }),
  notion: (_c, s) => ({
    service: 'Notion',
    url: 'https://api.notion.com/v1/users/me',
    init: { headers: { ...bearer(s.apiKey), 'Notion-Version': '2022-06-28' } },
  }),
  stripe: (_c, s) => ({
    service: 'Stripe',
    url: 'https://api.stripe.com/v1/balance',
    init: { headers: bearer(s.apiKey) },
    // 403 is a restricted key that may not read the balance: the key itself
    // was accepted, which is the question. Only 401 is a refused key.
    authStatuses: [401],
  }),
  supabase: (c, s) => ({
    service: 'Supabase',
    url: `https://api.supabase.com/v1/projects/${encodeURIComponent(str(c.projectRef))}`,
    init: { headers: bearer(s.accessToken) },
    // 404 here is "this token cannot see that project", which is the same
    // answer as a refused token for the purpose of this connector.
    authStatuses: [401, 403, 404],
  }),
  sentry: (c, s) => ({
    service: 'Sentry',
    url: `${withScheme(str(c.host), 'sentry.io')}/api/0/organizations/`,
    init: { headers: bearer(s.accessToken) },
  }),
  airtable: (_c, s) => ({
    service: 'Airtable',
    url: 'https://api.airtable.com/v0/meta/whoami',
    init: { headers: bearer(s.apiKey) },
  }),
  /*
   * Brave's server starts with any key at all and answers tools/list, so the
   * handshake proves nothing -- the Notion lesson again. The lightest
   * authenticated read Brave has is one search for one result. It counts
   * against the plan's quota as a single query.
   */
  /*
   * The built-in Telegram and Discord servers start with any string at all,
   * so, as with Brave, the service is asked who the token belongs to. Both
   * are reads of the bot's own identity.
   */
  telegram: (_c, s) => ({
    service: 'Telegram',
    // The token is in the path: Telegram has no other way. `checkConnector` scrubs this row's secrets from every message.
    url: `https://api.telegram.org/bot${(s.botToken ?? '').trim()}/getMe`,
    init: {},
    // An unknown or revoked token is a 401; a malformed one a 404.
    authStatuses: [401, 404],
  }),
  discord: (_c, s) => ({
    service: 'Discord',
    url: 'https://discord.com/api/v10/users/@me',
    init: { headers: { Authorization: `Bot ${(s.botToken ?? '').trim()}`, 'User-Agent': 'DiscordBot (https://lobstack.ai, 1)' } },
  }),
  'brave-search': (_c, s) => ({
    service: 'Brave Search',
    url: 'https://api.search.brave.com/res/v1/web/search?q=lobstack&count=1',
    init: { headers: { 'X-Subscription-Token': s.apiKey ?? '', Accept: 'application/json' } },
    // Brave answers an unknown key with 422 SUBSCRIPTION_TOKEN_INVALID.
    authStatuses: [401, 403, 422],
  }),
  // Who the token belongs to. A made-up one got 401 (2026-12-30).
  huggingface: (_c, s) => ({
    service: 'Hugging Face',
    url: 'https://huggingface.co/api/whoami-v2',
    init: { headers: bearer((s.token ?? '').trim()) },
  }),
  /*
   * The onchain-data servers start with any key and list their tools, so each
   * service is asked directly, with the lightest read it has. Each answered a
   * made-up key with 401 when probed (2026-10-07).
   */
  alchemy: (_c, s) => ({
    service: 'Alchemy',
    // The key is in the path: Alchemy's RPC has no other place for it. `checkConnector` scrubs it from every message.
    url: `https://eth-mainnet.g.alchemy.com/v2/${encodeURIComponent((s.apiKey ?? '').trim())}`,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
    },
  }),
  moralis: (_c, s) => ({
    service: 'Moralis',
    url: 'https://deep-index.moralis.io/api/v2.2/web3/version',
    init: { headers: { 'X-API-Key': (s.apiKey ?? '').trim(), Accept: 'application/json' } },
  }),
  helius: (c, s) => ({
    service: 'Helius',
    // The key is in the query, as Helius's RPC takes it; scrubbed like the others.
    url: `https://${on(c.devnet) ? 'devnet' : 'mainnet'}.helius-rpc.com/?api-key=${encodeURIComponent((s.apiKey ?? '').trim())}`,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getHealth' }),
    },
  }),
  adyen: (c, s) => ({
    service: 'Adyen',
    // The Management API's "who am I": the API credential the key belongs to. Its host has no live prefix.
    url: `https://management-${on(c.live) ? 'live' : 'test'}.adyen.com/v3/me`,
    init: { headers: { 'X-API-Key': (s.apiKey ?? '').trim(), Accept: 'application/json' } },
  }),
};

/*
 * HOSTED SERVERS PROVE THEIR OWN CREDENTIALS.
 *
 * A vendor's hosted MCP server refuses the MCP handshake itself without a
 * valid bearer token -- every one of these answered an unauthenticated
 * `initialize` with 401 when probed (docs/connector-probe.md). So for them the
 * handshake in step 3 IS the credential check, and a separate "who am I"
 * would be worse: a token minted by the MCP server's own authorization server
 * is often not accepted by the vendor's REST API at all, and would read as a
 * refusal of a token that works.
 */
export const HANDSHAKE_CHECKED_KINDS = [
  'linear-hosted',
  'notion-hosted',
  'atlassian',
  'monday',
  'todoist',
  'zapier',
  'miro',
  'webflow',
  'supabase-hosted',
  'airtable-hosted',
  'sentry-hosted',
  'cloudflare',
  'stripe-hosted',
  'intercom',
  'canva',
  'figma',
  'vercel',
  'dropbox',
  // The second batch: each answered an unauthenticated `initialize` with 401.
  'calcom',
  'perplexity',
  'higgsfield',
  'heygen',
  'paypal',
  'coinbase',
  'calendly',
  'zoom',
  'x',
  'meta-ads',
  'whatsapp',
  'shopify', // lists its tools to anybody since 2026-12; an ended log-in shows when it can't be renewed
  'zendesk',
  // The third batch: each answered an unauthenticated `initialize` with 401 (Hunter: and a made-up key too).
  'apollo',
  'clay',
  'scrapio',
  'hunter',
  'lusha',
  'zoominfo',
  'apify',
  'firecrawl',
  'exa',
  'tavily',
  'attio',
  'hubspot',
  'robinhood',
  'mercury',
  'ramp',
  'square',
  // 2026-10-14: each answered an unauthenticated `initialize` with 401 + WWW-Authenticate (docs/connector-probe.md).
  'climbx',
  // 2026-10-21: each answered an unauthenticated `initialize` with 401 (docs/connector-probe.md, fifth batch).
  'typefully',
  'buffer',
  'beehiiv',
  'resend',
  'customer-io',
  'ahrefs',
  'semrush',
  'posthog',
  'mixpanel',
  'datadog',
  'fireflies',
  'greenhouse',
  'contentful',
  'wordpress',
  'gong',
  'salesloft',
  'gitlab-hosted',
  'alchemy-hosted',
  // 2026-10-22: each answered an unauthenticated `initialize` with 401 + WWW-Authenticate (docs/connector-probe.md, team batch).
  'clickup',
  'asana',
  // 2026-12-30: each answered an unauthenticated `initialize` with 401 (docs/connector-probe.md, store batch).
  'trello',
  'basecamp',
  'ticktick',
  'evernote',
  'coda',
  'granola',
  'fathom',
  'read-ai',
  'lucid',
  'superhuman',
  'jotform',
  'mailchimp',
  'klaviyo',
  'hootsuite',
  'close',
  'help-scout',
  'pandadoc',
  'wix',
  'framer',
  'fal',
  'runway',
  'descript',
  'postman',
  'context7',
  'neon',
  'netlify',
  'railway',
  'grafana',
  // 2026-12-30, the second store batch: the same answer.
  'monid',
  'treg',
  'tally',
  'amplitude',
  'shortcut',
  'whimsical',
  'brevo',
  'mailerlite',
  'bitly',
  'metricool',
  'readwise',
  'raindrop',
  'openrouter',
  'brightdata',
  'betterstack',
  'honeycomb',
  'sanity',
  'ifttt',
  'consensus',
  'productboard',
  'lemlist',
  'lovable',
  'circleback',
  'upstash',
  'motherduck',
  'cloudinary',
  'agentmail',
];

async function checkService(
  req: ServiceRequest,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<Verdict> {
  let res: Response;
  try {
    res = await fetchImpl(req.url, {
      ...req.init,
      method: req.init.method ?? 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    return {
      outcome: 'unreachable',
      message: `Could not reach ${req.service}: ${redact(networkReason(err, timeoutMs))}.`,
    };
  }

  const authStatuses = req.authStatuses ?? [401, 403];
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  if (res.ok) {
    const override = req.body?.(json);
    return override ?? { outcome: 'reachable', message: `${req.service} accepted the credentials.` };
  }
  if (authStatuses.includes(res.status)) {
    const special = req.body?.(json);
    if (special && special.outcome !== 'reachable') return special;
    return {
      outcome: 'auth_failed',
      message: `${req.service} refused the credentials (HTTP ${res.status}).`,
    };
  }
  return {
    outcome: 'unreachable',
    message: `${req.service} answered HTTP ${res.status}, so the credentials could not be checked.`,
  };
}

/* ------------------------------------------------------------------ */
/* Step 3: the MCP server itself                                       */
/* ------------------------------------------------------------------ */

type FirstRead = { ok: boolean; text: string } | 'skipped' | { note: string };
/** One of our own servers' smallest read, and the name on the account when it gives one. */
function firstRead(name: string, service: string, field: string | null, args: Record<string, unknown> = {}): (pool: CheckPool) => Promise<FirstRead> {
  return async (pool) => {
    const tool = pool.tools().find((t) => t.tool === name);
    if (!tool || !tool.readOnly) return 'skipped';
    const r = await pool.callReadOnly(tool.wireName, args);
    if (!r.ok) return r;
    let who = '';
    try {
      const v = field ? (JSON.parse(r.text) as Record<string, unknown>)[field] : null;
      if (typeof v === 'string') who = v.slice(0, 80);
    } catch {
      /* the name is a nicety */
    }
    return { note: who ? `Logged in to ${service} as ${who}.` : `${service} accepted the log-in.` };
  };
}

/**
 * For the databases, the server is the only thing that holds a driver, so the
 * credential is proven through it -- by a request that cannot change anything.
 *
 * Postgres: `resources/list`, which `server-postgres` answers by querying
 * `information_schema`. A protocol read, not a tool.
 *
 * MongoDB: `list-databases`, called through `callReadOnly`, so it is only
 * called if the server annotates it read-only.
 */
const SERVER_READS: Record<
  string,
  (
    pool: CheckPool,
    server: string,
  ) => Promise<{ ok: boolean; text: string } | 'skipped' | { unverified: string } | { note: string }>
> = {
  /*
   * AWS answers `initialize` and `tools/list` with no token, or a made-up one
   * (probed 2026-09-29), and the one tool that would prove the sign-in runs
   * code. So a check can say the server is there and must say, plainly, that
   * it has not proven the sign-in.
   */
  aws: async () => ({
    unverified: 'AWS lists its tools without a sign-in, so this does not prove yours works; the first real call will.',
  }),
  /*
   * Coinbase's CDP server lists its tools with any key at all, and proving the
   * key means a signed JWT this check does not mint. Said plainly, as for AWS.
   */
  'coinbase-cdp': async () => ({
    unverified: 'CDP’s server lists its tools with any key, so this does not prove yours works; the first real call will.',
  }),
  /*
   * Our own servers for these start with any token, so the check makes the
   * smallest read there is: whose account it is.
   */
  quickbooks: firstRead('quickbooks_company', 'QuickBooks', 'name'),
  salesforce: firstRead('salesforce_company', 'Salesforce', 'name'),
  ebay: firstRead('ebay_conversations', 'eBay', null, { limit: 1 }),
  'facebook-pages': firstRead('facebook_pages', 'Facebook', null),
  instagram: firstRead('instagram_account', 'Instagram', 'username'),
  /*
   * The x402 Bazaar is open. The handshake and the tool list are the whole
   * check, and there is no credential to prove.
   */
  'x402-bazaar': async () => ({ note: 'It is open: there is nothing to sign in to.' }),
  // Kiwi.com's flight search is open too, and so are CoinGecko and trivago.
  kiwi: async () => ({ note: 'It is open: there is nothing to log in to.' }),
  coingecko: async () => ({ note: 'It is open: there is nothing to log in to.' }),
  trivago: async () => ({ note: 'It is open: there is nothing to log in to.' }),
  postgres: (pool, server) => pool.listResources(server),
  mongodb: async (pool, server) => {
    const tool = pool.tools().find((t) => t.tool === 'list-databases');
    if (!tool || !tool.readOnly) return 'skipped';
    return pool.callReadOnly(tool.wireName, {});
  },
  /*
   * The built-in 1Password server starts with any token and only signs in on
   * the first call, so the check makes that call: listing the vaults the
   * service account can see, which reads names and nothing else.
   */
  '1password-vault': async (pool) => {
    const tool = pool.tools().find((t) => t.tool === 'onepassword_list_vaults');
    if (!tool || !tool.readOnly) return 'skipped';
    const r = await pool.callReadOnly(tool.wireName, {});
    if (!r.ok) return r;
    let n: number | null = null;
    try {
      const parsed: unknown = JSON.parse(r.text);
      if (Array.isArray(parsed)) n = parsed.length;
    } catch {
      /* the count is a nicety */
    }
    return { note: n === null ? '1Password accepted the token.' : `1Password accepted the token. It can see ${n} vault${n === 1 ? '' : 's'}.` };
  },
};

/** Who refused, when a SERVER_READS read fails: a database, unless said otherwise. */
const SERVER_READ_SUBJECT: Record<string, string> = { '1password-vault': '1Password', quickbooks: 'QuickBooks', salesforce: 'Salesforce', ebay: 'eBay', 'facebook-pages': 'Facebook', instagram: 'Instagram' };

const defaultConnect = async (spec: McpServerSpec, timeoutMs: number): Promise<CheckPool> =>
  McpPool.connect([spec], undefined, { timeoutMs });

/* ------------------------------------------------------------------ */
/* The check                                                           */
/* ------------------------------------------------------------------ */

/**
 * Stripe's API still takes an ordinary key after January 11, 2027, but its MCP
 * server (which both of our Stripe connections use) takes only one made for an
 * agent. So "refused" has a cause nobody could guess from the status.
 */
export const STRIPE_KEY_HINT =
  'If this key used to work: from January 11, 2027, Stripe accepts only keys made for an AI agent here. ' +
  'Make one on Stripe’s API keys page (Create secret key, then “Giving an AI agent access to operate your account”), or sign in with Stripe instead.';

export async function checkConnector(
  kind: string,
  config: Record<string, unknown>,
  secrets: Record<string, string>,
  deps: CheckDeps = {},
): Promise<CheckResult> {
  const result = await runCheck(kind, config, secrets, deps);
  const pasted = kind === 'stripe' ? secrets.apiKey : kind === 'stripe-hosted' ? secrets.token : null;
  if (pasted?.trim() && result.outcome !== 'reachable') result.message = `${result.message} ${STRIPE_KEY_HINT}`;
  return { ...result, message: scrubber(secrets)(result.message) };
}

async function runCheck(
  kind: string,
  config: Record<string, unknown>,
  secrets: Record<string, string>,
  deps: CheckDeps,
): Promise<CheckResult> {
  const fetchImpl = deps.fetch ?? fetch;
  const connect = deps.connect ?? defaultConnect;
  const httpTimeout = deps.httpTimeoutMs ?? HTTP_TIMEOUT_MS;
  const stdioTimeout = deps.stdioTimeoutMs ?? STDIO_TIMEOUT_MS;

  // 1. Configuration. Fails before any I/O at all.
  const problem = validateConnectorConfig(kind, config, secrets);
  if (problem) return { outcome: 'misconfigured', message: problem, tools: [] };
  const spec = connectorSpec(kind, config, secrets);
  if (!spec) return { outcome: 'misconfigured', message: 'Not configured.', tools: [] };

  // 2. The service's own answer about the credential.
  let credentialNote: string | null = null;
  const request = SERVICE_REQUESTS[kind];
  if (request) {
    const verdict = await checkService(request(config, secrets), fetchImpl, httpTimeout);
    if (verdict.outcome !== 'reachable') return { ...verdict, tools: [] };
    credentialNote = verdict.message;
  }

  // 3. The server a run would start.
  const timeout = spec.transport === 'http' ? httpTimeout : stdioTimeout;
  let pool: CheckPool | null = null;
  try {
    pool = await connect(spec, timeout);
    const status = pool.status().find((s) => s.name === spec.name) ?? pool.status()[0];
    if (!status || !status.connected) {
      const why = redact(status?.error ?? 'it did not answer');
      if (spec.transport === 'http' && looksLikeAuthFailure(why)) {
        return { outcome: 'auth_failed', message: `The server refused the credentials: ${why}`, tools: [] };
      }
      if (kind === 'figma-desktop') {
        return {
          outcome: 'unreachable',
          message:
            'Figma’s desktop app is not answering on this computer. Open it, turn on its MCP server in ' +
            'Preferences, then test again.',
          tools: [],
        };
      }
      if (kind === '1password') return { outcome: 'unreachable', message: onePasswordHint(why), tools: [] };
      if (spec.transport === 'stdio') {
        // The pool's sentence already says why; the raw facts go under it.
        const log = status?.startLog;
        if (!log) return { outcome: 'unreachable', message: `Could not start it: ${why}`, tools: [] };
        return { outcome: 'unreachable', message: joinCheckMessage(why, redact(formatStartLog(log.reason, log))), tools: [] };
      }
      return { outcome: 'unreachable', message: `Could not reach it: ${why}`, tools: [] };
    }

    const tools = pool
      .tools()
      .map((t) => t.tool)
      .sort((a, b) => a.localeCompare(b));
    // A server that starts and offers nothing gives a bot nothing: usually an
    // allowlist or a flag that filtered every tool away.
    if (tools.length === 0) {
      return { outcome: 'misconfigured', message: 'It started but offered no tools.', tools: [] };
    }

    const read = SERVER_READS[kind];
    if (read) {
      const result = await read(pool, spec.name);
      if (result === 'skipped') {
        credentialNote = 'Credentials not verified: the server offers no read it marks as safe.';
      } else if ('unverified' in result) {
        credentialNote = result.unverified;
      } else if ('note' in result) {
        credentialNote = result.note;
      } else if (!result.ok) {
        const why = redact(result.text.replace(/^Error:\s*/, ''));
        const subject = SERVER_READ_SUBJECT[kind];
        if (subject) {
          return looksLikeAuthFailure(why) || /did not accept/i.test(why)
            ? { outcome: 'auth_failed', message: why, tools }
            : { outcome: 'unreachable', message: `${subject} did not answer: ${why}`, tools };
        }
        return looksLikeAuthFailure(why)
          ? { outcome: 'auth_failed', message: `The database refused the credentials: ${why}`, tools }
          : { outcome: 'unreachable', message: `The server started but could not reach the database: ${why}`, tools };
      } else {
        credentialNote = 'The database accepted the credentials.';
      }
    }

    const count = `${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}`;
    return {
      outcome: 'reachable',
      message: credentialNote ? `Connected. ${count}. ${credentialNote}` : `Connected. ${count}.`,
      tools,
    };
  } catch (err) {
    const why = redact(err instanceof Error ? err.message : String(err));
    if (spec.transport === 'http' && looksLikeAuthFailure(why)) {
      return { outcome: 'auth_failed', message: `The server refused the credentials: ${why}`, tools: [] };
    }
    if (kind === 'figma-desktop') {
      return {
        outcome: 'unreachable',
        message: 'Figma’s desktop app is not answering on this computer. Open it, turn on its MCP server in Preferences, then test again.',
        tools: [],
      };
    }
    if (kind === '1password') return { outcome: 'unreachable', message: onePasswordHint(why), tools: [] };
    return { outcome: 'unreachable', message: `Could not start it: ${why}`, tools: [] };
  } finally {
    await pool?.close();
  }
}

/**
 * What to do when 1Password's server does not start or answer. The command is
 * installed with the desktop app and only answers once the person has turned
 * the integration on; a locked app or a declined prompt reads the same way.
 */
export function onePasswordHint(why: string): string {
  return (
    'Could not reach 1Password on this computer. Install the 1Password desktop app, turn on Settings › Developer › ' +
    'Integrate with MCP clients, unlock it, and approve the request when 1Password asks. Then test again. ' +
    `(${why})`
  );
}

/** Every kind a check knows how to verify credentials for, for the tests. */
export const CREDENTIAL_CHECKED_KINDS = [
  ...Object.keys(SERVICE_REQUESTS),
  ...Object.keys(SERVER_READS),
];

