import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpServerSpec } from '@harness/core';
import { openStore } from '@harness/store';

import { CREDENTIAL_CHECKED_KINDS, HANDSHAKE_CHECKED_KINDS, checkConnector, type CheckPool, type CheckDeps } from './check.js';
import { CONNECTOR_CATALOG } from './catalog.js';
import { ConnectorManager } from './manager.js';
import { memoryVault } from '../vault.js';

/**
 * A connector check has to tell three things apart -- reachable, credentials
 * refused, not reachable -- and refuse a bad configuration before it touches
 * anything. Each connector kind is exercised on all four, because each one
 * reaches its service a different way and "it worked for GitHub" says nothing
 * about Slack, which answers 200 to a bad token.
 *
 * The service APIs are stood in for by a fake `fetch`: the point is what the
 * check does with each answer, and the real endpoints are not ours to call from
 * CI. The URL connector is tested against REAL local sockets instead -- a
 * closed port, a server that never answers, and one that says 401 -- because
 * that is the case the acceptance criterion names and the transport's own
 * error shapes are the thing most likely to be misread.
 */

/* ------------------------------------------------------------------ */
/* Fakes                                                               */
/* ------------------------------------------------------------------ */

interface FakePoolOptions {
  connected?: boolean;
  error?: string;
  tools?: Array<{ tool: string; readOnly: boolean }>;
  resources?: { ok: boolean; text: string };
  call?: { ok: boolean; text: string };
}

function fakePool(spec: McpServerSpec, o: FakePoolOptions = {}) {
  const connected = o.connected ?? true;
  const tools = (o.tools ?? [{ tool: 'read_thing', readOnly: true }]).map((t) => ({
    ...t,
    wireName: `${spec.name}__${t.tool}`,
  }));
  const pool = {
    status: () => [{ name: spec.name, connected, ...(o.error ? { error: o.error } : {}) }],
    tools: () => (connected ? tools : []),
    callReadOnly: vi.fn(async (wire: string) => {
      const t = tools.find((x) => x.wireName === wire);
      if (!t?.readOnly) return { ok: false, text: 'Error: not read-only' };
      return o.call ?? { ok: true, text: '[]' };
    }),
    listResources: vi.fn(async () => o.resources ?? { ok: true, text: '3 resources' }),
    close: vi.fn(async () => undefined),
  };
  return pool satisfies CheckPool;
}

function deps(opts: {
  response?: () => Response | Promise<Response>;
  pool?: FakePoolOptions;
}): CheckDeps & { fetch: ReturnType<typeof vi.fn>; connect: ReturnType<typeof vi.fn>; pools: ReturnType<typeof fakePool>[] } {
  const pools: ReturnType<typeof fakePool>[] = [];
  const fetchFn = vi.fn(async () => (opts.response ? opts.response() : json(200, {})));
  const connect = vi.fn(async (spec: McpServerSpec) => {
    const p = fakePool(spec, opts.pool);
    pools.push(p);
    return p;
  });
  return { fetch: fetchFn as unknown as typeof fetch & ReturnType<typeof vi.fn>, connect, pools, httpTimeoutMs: 200 };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const refused = (): never => {
  throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
};
const timedOut = (): never => {
  throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
};

/* ------------------------------------------------------------------ */
/* The named services: a "who am I" call, then the server              */
/* ------------------------------------------------------------------ */

interface ServiceCase {
  kind: string;
  config: Record<string, unknown>;
  secrets: Record<string, string>;
  /** What the service says to good credentials. */
  ok: () => Response;
  /** What it says to bad ones -- not always a 401. */
  refused: () => Response;
  /** A configuration `validate` refuses. */
  malformed: { config: Record<string, unknown>; secrets: Record<string, string> };
  /** The request must go here and nowhere else. */
  url: RegExp;
}

const SERVICES: ServiceCase[] = [
  {
    kind: 'github',
    config: {},
    secrets: { token: 'ghp_good' },
    ok: () => json(200, { login: 'someone' }),
    refused: () => json(401, { message: 'Bad credentials' }),
    malformed: { config: {}, secrets: {} },
    url: /^https:\/\/api\.github\.com\/user$/,
  },
  {
    kind: 'gitlab',
    config: { apiUrl: 'gitlab.example.com/api/v4' },
    secrets: { token: 'glpat-good' },
    ok: () => json(200, { id: 1 }),
    refused: () => json(401, { message: '401 Unauthorized' }),
    malformed: { config: {}, secrets: {} },
    url: /^https:\/\/gitlab\.example\.com\/api\/v4\/user$/,
  },
  {
    kind: 'slack',
    config: { teamId: 'T123' },
    secrets: { botToken: 'xoxb-good' },
    ok: () => json(200, { ok: true, team_id: 'T123' }),
    // Slack answers 200 to a bad token. A check that reads the status code
    // alone would call this reachable.
    refused: () => json(200, { ok: false, error: 'invalid_auth' }),
    malformed: { config: {}, secrets: { botToken: 'xoxb-good' } },
    url: /^https:\/\/slack\.com\/api\/auth\.test$/,
  },
  {
    kind: 'linear',
    config: {},
    secrets: { apiKey: 'lin_api_good' },
    ok: () => json(200, { data: { viewer: { id: 'u1' } } }),
    refused: () => json(400, { errors: [{ message: 'Authentication required, not authenticated' }] }),
    malformed: { config: {}, secrets: {} },
    url: /^https:\/\/api\.linear\.app\/graphql$/,
  },
  {
    kind: 'notion',
    config: {},
    secrets: { apiKey: 'secret_good' },
    ok: () => json(200, { object: 'user' }),
    refused: () => json(401, { code: 'unauthorized' }),
    malformed: { config: {}, secrets: {} },
    url: /^https:\/\/api\.notion\.com\/v1\/users\/me$/,
  },
  {
    kind: 'stripe',
    config: {},
    secrets: { apiKey: 'sk_test_good' },
    ok: () => json(200, { object: 'balance' }),
    refused: () => json(401, { error: { type: 'invalid_request_error' } }),
    malformed: { config: {}, secrets: {} },
    url: /^https:\/\/api\.stripe\.com\/v1\/balance$/,
  },
  {
    kind: 'supabase',
    config: { projectRef: 'abcdefghijklmnopqrst' },
    secrets: { accessToken: 'sbp_good' },
    ok: () => json(200, { id: 'abcdefghijklmnopqrst' }),
    refused: () => json(401, { message: 'Unauthorized' }),
    malformed: { config: { projectRef: 'nope' }, secrets: { accessToken: 'sbp_good' } },
    url: /^https:\/\/api\.supabase\.com\/v1\/projects\/abcdefghijklmnopqrst$/,
  },
  {
    kind: 'sentry',
    config: {},
    secrets: { accessToken: 'sntrys_good' },
    ok: () => json(200, []),
    refused: () => json(401, { detail: 'Invalid token' }),
    malformed: { config: {}, secrets: {} },
    url: /^https:\/\/sentry\.io\/api\/0\/organizations\/$/,
  },
  {
    kind: 'airtable',
    config: {},
    secrets: { apiKey: 'pat_good' },
    ok: () => json(200, { id: 'usr1' }),
    refused: () => json(401, { error: { type: 'AUTHENTICATION_REQUIRED' } }),
    malformed: { config: {}, secrets: {} },
    url: /^https:\/\/api\.airtable\.com\/v0\/meta\/whoami$/,
  },
];

describe.each(SERVICES)('connector check: $kind', (c) => {
  it('is reachable when the service accepts the credentials and the server starts', async () => {
    const d = deps({ response: c.ok });
    const r = await checkConnector(c.kind, c.config, c.secrets, d);
    expect(r.outcome).toBe('reachable');
    expect(r.tools).toEqual(['read_thing']);
    expect(d.fetch).toHaveBeenCalledTimes(1);
    expect(String(d.fetch.mock.calls[0]![0])).toMatch(c.url);
    expect(d.connect).toHaveBeenCalledTimes(1);
    expect(d.pools[0]!.close).toHaveBeenCalled();
  });

  it('says auth failed when the service refuses the credentials, and starts nothing', async () => {
    const d = deps({ response: c.refused });
    const r = await checkConnector(c.kind, c.config, c.secrets, d);
    expect(r.outcome).toBe('auth_failed');
    // No point spawning a server with a credential the service just refused.
    expect(d.connect).not.toHaveBeenCalled();
  });

  it('says unreachable when the connection is refused', async () => {
    const d = deps({ response: refused });
    const r = await checkConnector(c.kind, c.config, c.secrets, d);
    expect(r.outcome).toBe('unreachable');
    expect(r.message).toMatch(/refused/);
  });

  it('says unreachable when the service does not answer in time', async () => {
    const d = deps({ response: timedOut });
    const r = await checkConnector(c.kind, c.config, c.secrets, d);
    expect(r.outcome).toBe('unreachable');
    expect(r.message).toMatch(/did not answer within/);
  });

  it('says unreachable when the server will not start or answer, even with good credentials', async () => {
    const d = deps({ response: c.ok, pool: { connected: false, error: 'spawn npx ENOENT' } });
    const r = await checkConnector(c.kind, c.config, c.secrets, d);
    expect(r.outcome).toBe('unreachable');
    // A local server "could not start"; a hosted one, like GitHub's, "could not be reached".
    expect(r.message).toMatch(/Could not (start|reach) it/);
  });

  it('refuses a malformed configuration without any network or process I/O', async () => {
    const d = deps({ response: c.ok });
    const r = await checkConnector(c.kind, c.malformed.config, c.malformed.secrets, d);
    expect(r.outcome).toBe('misconfigured');
    expect(d.fetch).not.toHaveBeenCalled();
    expect(d.connect).not.toHaveBeenCalled();
  });

  it('only reads: a GET, or the one fixed POST the service uses for "who am I"', async () => {
    const d = deps({ response: c.ok });
    await checkConnector(c.kind, c.config, c.secrets, d);
    const init = d.fetch.mock.calls[0]![1] as RequestInit;
    const method = init.method ?? 'GET';
    if (c.kind === 'slack') expect(method).toBe('POST'); // auth.test
    else if (c.kind === 'linear') {
      expect(method).toBe('POST');
      // A query, never a mutation.
      expect(String(init.body)).toBe(JSON.stringify({ query: '{ viewer { id } }' }));
    } else expect(method).toBe('GET');
  });
});

it('slack: a token for a different workspace is a configuration problem, not a green', async () => {
  const d = deps({ response: () => json(200, { ok: true, team_id: 'T999' }) });
  const r = await checkConnector('slack', { teamId: 'T123' }, { botToken: 'xoxb' }, d);
  expect(r.outcome).toBe('misconfigured');
  expect(r.message).toMatch(/T999/);
});

/* ------------------------------------------------------------------ */
/* The databases: proven through the server, by reads only             */
/* ------------------------------------------------------------------ */

describe('connector check: postgres', () => {
  const secrets = { connectionString: 'postgres://u:p@db.example:5432/app' };

  it('is reachable when the server can list resources', async () => {
    const d = deps({});
    const r = await checkConnector('postgres', {}, secrets, d);
    expect(r.outcome).toBe('reachable');
    expect(r.message).toMatch(/accepted the credentials/);
    // A protocol read, not a tool: nothing a model could steer.
    expect(d.pools[0]!.listResources).toHaveBeenCalled();
    expect(d.pools[0]!.callReadOnly).not.toHaveBeenCalled();
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('says auth failed when the database refuses the password', async () => {
    const d = deps({
      pool: { resources: { ok: false, text: 'Error: password authentication failed for user "u"' } },
    });
    expect((await checkConnector('postgres', {}, secrets, d)).outcome).toBe('auth_failed');
  });

  it('says unreachable when the database is not there', async () => {
    const d = deps({ pool: { resources: { ok: false, text: 'Error: connect ECONNREFUSED 10.0.0.1:5432' } } });
    expect((await checkConnector('postgres', {}, secrets, d)).outcome).toBe('unreachable');
  });

  it('says unreachable when the server will not start', async () => {
    const d = deps({ pool: { connected: false, error: 'Connection closed' } });
    expect((await checkConnector('postgres', {}, secrets, d)).outcome).toBe('unreachable');
  });

  it('refuses a malformed connection string without I/O', async () => {
    const d = deps({});
    const r = await checkConnector('postgres', {}, { connectionString: 'mysql://x' }, d);
    expect(r.outcome).toBe('misconfigured');
    expect(d.connect).not.toHaveBeenCalled();
  });

  it('never leaks the password in a message', async () => {
    const d = deps({ pool: { connected: false, error: 'failed: postgres://u:hunter2@db.example:5432/app' } });
    const r = await checkConnector('postgres', {}, secrets, d);
    expect(r.message).not.toContain('hunter2');
  });
});

describe('connector check: mongodb', () => {
  const secrets = { connectionString: 'mongodb://u:p@db.example:27017' };
  const readOnlyList = [{ tool: 'list-databases', readOnly: true }, { tool: 'drop-database', readOnly: false }];

  it('is reachable when a read-only-annotated list succeeds', async () => {
    const d = deps({ pool: { tools: readOnlyList } });
    const r = await checkConnector('mongodb', {}, secrets, d);
    expect(r.outcome).toBe('reachable');
    expect(d.pools[0]!.callReadOnly).toHaveBeenCalledWith('mongodb__list-databases', {});
  });

  it('says auth failed when the database refuses', async () => {
    const d = deps({ pool: { tools: readOnlyList, call: { ok: false, text: 'Error: Authentication failed.' } } });
    expect((await checkConnector('mongodb', {}, secrets, d)).outcome).toBe('auth_failed');
  });

  it('says unreachable when the database does not answer', async () => {
    const d = deps({ pool: { tools: readOnlyList, call: { ok: false, text: 'Error: Server selection timed out' } } });
    expect((await checkConnector('mongodb', {}, secrets, d)).outcome).toBe('unreachable');
  });

  it('refuses a malformed connection string without I/O', async () => {
    const d = deps({});
    expect((await checkConnector('mongodb', {}, { connectionString: 'nope' }, d)).outcome).toBe('misconfigured');
    expect(d.connect).not.toHaveBeenCalled();
  });

  /*
   * The approval gate's rule, held here too: a tool is only safe to call
   * without a person if its server says so. If the list tool is not annotated
   * read-only, the check does NOT call it -- it says the credential is
   * unverified instead.
   */
  it('does not call a tool its server has not annotated read-only', async () => {
    const d = deps({ pool: { tools: [{ tool: 'list-databases', readOnly: false }] } });
    const r = await checkConnector('mongodb', {}, secrets, d);
    expect(d.pools[0]!.callReadOnly).not.toHaveBeenCalled();
    expect(r.outcome).toBe('reachable');
    expect(r.message).toMatch(/Credentials not verified/);
  });
});

/* ------------------------------------------------------------------ */
/* No credentials: the handshake is the whole check                    */
/* ------------------------------------------------------------------ */

describe.each([
  { kind: 'filesystem', config: { root: '/tmp' }, malformed: {} },
  { kind: 'stdio-mcp', config: { command: 'my-server' }, malformed: { command: '' } },
  { kind: 'browser', config: { allow: 'example.com' }, malformed: { allow: '' } },
])('connector check: $kind', (c) => {
  it('is reachable when the server starts and lists tools', async () => {
    const d = deps({});
    const r = await checkConnector(c.kind, c.config, {}, d);
    expect(r.outcome).toBe('reachable');
    // No credential, so no service to ask.
    expect(d.fetch).not.toHaveBeenCalled();
  });

  // There is no credential to refuse, so "auth failed" is not an answer this
  // kind can give; the nearest failure is the process not starting.
  it('says unreachable when the process will not start', async () => {
    const d = deps({ pool: { connected: false, error: 'spawn my-server ENOENT' } });
    const r = await checkConnector(c.kind, c.config, {}, d);
    expect(r.outcome).toBe('unreachable');
  });

  it('refuses a malformed configuration without I/O', async () => {
    const d = deps({});
    const r = await checkConnector(c.kind, c.malformed, {}, d);
    expect(r.outcome).toBe('misconfigured');
    expect(d.connect).not.toHaveBeenCalled();
  });

  it('does not call a server that offers no tools "reachable"', async () => {
    const d = deps({ pool: { tools: [] } });
    expect((await checkConnector(c.kind, c.config, {}, d)).outcome).toBe('misconfigured');
  });
});

it('google (retired) is refused as a configuration, without I/O', async () => {
  const d = deps({});
  const r = await checkConnector('google', {}, {}, d);
  expect(r.outcome).toBe('misconfigured');
  expect(d.fetch).not.toHaveBeenCalled();
  expect(d.connect).not.toHaveBeenCalled();
});

/* ------------------------------------------------------------------ */
/* The URL connector, against real sockets                             */
/* ------------------------------------------------------------------ */

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(() => r(null)))));
});

async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
}

/** A port that was open a moment ago and is not now. */
async function deadUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  await new Promise((r) => server.close(() => r(null)));
  return `http://127.0.0.1:${port}/mcp`;
}

describe('connector check: http-mcp, over the network', () => {
  it('reports a dead endpoint as unreachable -- never as success', async () => {
    const url = await deadUrl();
    const r = await checkConnector('http-mcp', { url }, {}, { httpTimeoutMs: 2_000 });
    expect(r.outcome).toBe('unreachable');
    expect(r.tools).toEqual([]);
  });

  it('reports a server that never answers as unreachable, within the timeout', async () => {
    const url = await listen(() => {
      /* hold the request open forever */
    });
    const started = Date.now();
    const r = await checkConnector('http-mcp', { url }, {}, { httpTimeoutMs: 500 });
    expect(r.outcome).toBe('unreachable');
    // A timeout is a claim about wall-clock; assert wall-clock (lessons.md).
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('reports a 401 as auth failed, not unreachable', async () => {
    const url = await listen((_req, res) => {
      res.writeHead(401, { 'content-type': 'text/plain' }).end('Unauthorized');
    });
    const r = await checkConnector('http-mcp', { url }, { authorization: 'Bearer wrong' }, { httpTimeoutMs: 2_000 });
    expect(r.outcome).toBe('auth_failed');
    expect(r.message).not.toContain('wrong');
  });

  it('is reachable when the handshake succeeds', async () => {
    const d = deps({});
    const r = await checkConnector('http-mcp', { url: 'http://127.0.0.1:1/mcp' }, {}, d);
    expect(r.outcome).toBe('reachable');
    expect(d.connect.mock.calls[0]![1]).toBe(200); // the short http timeout
  });

  it('refuses a malformed URL without I/O', async () => {
    const d = deps({});
    expect((await checkConnector('http-mcp', { url: 'ftp://x' }, {}, d)).outcome).toBe('misconfigured');
    expect(d.connect).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ */
/* What the manager writes to the row                                  */
/* ------------------------------------------------------------------ */

describe('ConnectorManager records what a check found, and when', () => {
  async function setup(checkDeps: CheckDeps) {
    const store = openStore({ file: ':memory:', workspaceName: 'Test' });
    const vault = memoryVault();
    await vault.put('con_ref', { token: 'ghp_x' });
    const connector = store.connectors.create({
      kind: 'github',
      label: 'GitHub',
      transport: 'stdio',
      config: {},
      credentialRef: 'con_ref',
    });
    return { store, manager: new ConnectorManager(store, vault, checkDeps), id: connector.id };
  }

  it('adding a connector does not claim anything was contacted', async () => {
    const { store, manager, id } = await setup(deps({}));
    expect((await manager.test(id)).ok).toBe(true);
    const row = store.connectors.require(id);
    expect(row.checkOutcome).toBeNull();
    expect(row.checkedAt).toBeNull();
    expect(row.statusMessage).toMatch(/Not tested yet/);
  });

  it('a check writes the outcome and a timestamp together', async () => {
    const { store, manager, id } = await setup(deps({ response: () => json(401, {}) }));
    const before = Date.now();
    const report = await manager.probe(id);
    expect(report).toMatchObject({ ok: false, outcome: 'auth_failed' });
    const row = store.connectors.require(id);
    expect(row.checkOutcome).toBe('auth_failed');
    expect(row.status).toBe('error');
    expect(new Date(row.checkedAt!).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(report.checkedAt).toBe(row.checkedAt);
  });

  it('a later good check replaces the verdict', async () => {
    let good = false;
    const { store, manager, id } = await setup(
      deps({ response: () => (good ? json(200, {}) : json(401, {})) }),
    );
    await manager.probe(id);
    good = true;
    await manager.probe(id);
    expect(store.connectors.require(id)).toMatchObject({ status: 'ready', checkOutcome: 'reachable' });
  });
});

/*
 * A connector added to the catalogue with a secret field and no credential
 * check would go back to reporting "Connected" for a token nobody verified --
 * the exact bug this file exists for. The exceptions prove the credential by
 * their own handshake: the generic URL connector, and the vendors' hosted
 * servers, each of which refuses an unauthenticated `initialize` with 401
 * (docs/connector-probe.md).
 */
it('every catalogued connector that takes a credential has a way to verify it', () => {
  const withCredential = CONNECTOR_CATALOG.filter((e) => e.fields.some((f) => f.secret) || e.auth === 'signin')
    // Waiting on a vendor that has no server yet (Facebook Pages, eBay): nothing to add, nothing to check.
    .filter((e) => !(e.status === 'requested' && !e.url))
    .map((e) => e.kind);
  const unverified = withCredential.filter(
    (kind) => kind !== 'http-mcp' && !CREDENTIAL_CHECKED_KINDS.includes(kind) && !HANDSHAKE_CHECKED_KINDS.includes(kind),
  );
  expect(unverified).toEqual([]);
});

it('only a hosted server over HTTPS is trusted to prove a credential by its handshake', () => {
  for (const kind of HANDSHAKE_CHECKED_KINDS) {
    const entry = CONNECTOR_CATALOG.find((e) => e.kind === kind);
    expect(entry, kind).toBeDefined();
    expect(entry?.transport, kind).toBe('http');
    expect(entry?.url, kind).toMatch(/^https:\/\//);
  }
});

describe('Telegram and Discord', () => {
  const fetchAnswering = (status: number, body: unknown, seen: string[]): typeof fetch =>
    (async (url: string | URL, init?: RequestInit) => {
      seen.push(`${String(url)} ${JSON.stringify(init?.headers ?? {})}`);
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;

  it('asks Telegram who the bot is, and never repeats the token it put in the URL', async () => {
    const token = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
    const seen: string[] = [];
    const result = await checkConnector('telegram', {}, { botToken: token }, {
      fetch: fetchAnswering(401, { ok: false, error_code: 401, description: 'Unauthorized' }, seen),
    });
    expect(result.outcome).toBe('auth_failed');
    expect(seen[0]).toBe(`https://api.telegram.org/bot${token}/getMe {}`);
    expect(result.message).not.toContain(token);
  });

  it('asks Discord who the bot is, as the bot', async () => {
    const token = 'MTAwMDAwMDAwMDAwMDAwMDAw.GAbcde.abcdefghijklmnopqrstuvwxyz0123456789AB';
    const seen: string[] = [];
    const result = await checkConnector('discord', {}, { botToken: token }, { fetch: fetchAnswering(401, { message: '401: Unauthorized' }, seen) });
    expect(result.outcome).toBe('auth_failed');
    expect(seen[0]).toContain('https://discord.com/api/v10/users/@me');
    expect(seen[0]).toContain(`Bot ${token}`);
    expect(result.message).not.toContain(token);
  });
});

describe('AWS', () => {
  it('says plainly that a green check has not proven the sign-in', async () => {
    const result = await checkConnector(
      'aws',
      {},
      {
        mcpOAuth: JSON.stringify({ v: 1, via: 'mcp', tokens: { access_token: 'at', token_type: 'Bearer' }, expiresAt: null }),
      },
      {
        connect: async () => ({
          status: () => [{ name: 'aws', connected: true }],
          tools: () => [{ wireName: 'aws__aws___list_regions', tool: 'aws___list_regions', readOnly: true }],
          callReadOnly: async () => ({ ok: true, text: '' }),
          listResources: async () => ({ ok: true, text: '' }),
          close: async () => undefined,
        }),
      },
    );
    expect(result.outcome).toBe('reachable');
    expect(result.message).toMatch(/does not prove yours works/);
  });
});

describe('Brave Search', () => {
  it('checks the key with one search, and reads 422 as a refused key', async () => {
    const seen: string[] = [];
    const result = await checkConnector('brave-search', {}, { apiKey: 'BSAnotreal' }, {
      fetch: (async (url: string | URL, init?: RequestInit) => {
        seen.push(`${String(url)} ${JSON.stringify(init?.headers)}`);
        return new Response(JSON.stringify({ error: { code: 'SUBSCRIPTION_TOKEN_INVALID' } }), { status: 422 });
      }) as typeof fetch,
    });
    expect(result.outcome).toBe('auth_failed');
    expect(seen[0]).toContain('api.search.brave.com/res/v1/web/search');
    expect(seen[0]).toContain('X-Subscription-Token');
    expect(result.message).not.toContain('BSAnotreal');
  });
});

describe('the onchain-data keys and Adyen', () => {
  const refusing = (seen: string[]): typeof fetch =>
    (async (url: string | URL, init?: RequestInit) => {
      seen.push(`${String(url)} ${JSON.stringify(init?.headers ?? {})}`);
      return new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 });
    }) as typeof fetch;

  it('asks each service about the key, reads 401 as refused, and never repeats the key', async () => {
    for (const [kind, config, host] of [
      ['alchemy', {}, 'eth-mainnet.g.alchemy.com/v2/'],
      ['moralis', {}, 'deep-index.moralis.io/api/v2.2/web3/version'],
      ['helius', {}, 'mainnet.helius-rpc.com/?api-key='],
      ['helius', { devnet: 'yes' }, 'devnet.helius-rpc.com/?api-key='],
      ['adyen', {}, 'management-test.adyen.com/v3/me'],
      ['adyen', { live: 'yes', livePrefix: 'abc-Demo' }, 'management-live.adyen.com/v3/me'],
    ] as const) {
      const seen: string[] = [];
      const result = await checkConnector(kind, config, { apiKey: 'key-not-real-123' }, { fetch: refusing(seen) });
      expect(result.outcome, kind).toBe('auth_failed');
      expect(seen[0], kind).toContain(host);
      expect(result.message, kind).not.toContain('key-not-real-123');
    }
  });
});

describe('Hugging Face', () => {
  it('asks who the token belongs to, reads 401 as refused, and never repeats the token', async () => {
    const seen: string[] = [];
    const result = await checkConnector('huggingface', {}, { token: ' hf_notreal123 ' }, {
      fetch: (async (url: string | URL, init?: RequestInit) => {
        seen.push(`${String(url)} ${JSON.stringify(init?.headers)}`);
        return new Response(JSON.stringify({ error: 'Invalid username or password.' }), { status: 401 });
      }) as typeof fetch,
    });
    expect(result.outcome).toBe('auth_failed');
    expect(seen).toEqual(['https://huggingface.co/api/whoami-v2 {"Authorization":"Bearer hf_notreal123"}']);
    expect(result.message).not.toContain('hf_notreal123');
  });
});

describe('servers whose handshake proves nothing about a key', () => {
  const pool = (name: string, tool: string) => async () => ({
    status: () => [{ name, connected: true }],
    tools: () => [{ wireName: `${name}__${tool}`, tool, readOnly: false }],
    callReadOnly: async () => ({ ok: true, text: '' }),
    listResources: async () => ({ ok: true, text: '' }),
    close: async () => undefined,
  });

  it('says CDP lists its tools with any key', async () => {
    const result = await checkConnector('coinbase-cdp', {}, { keyId: 'id', keySecret: 'secret-value' }, { connect: pool('coinbase-cdp', 'cdp_accounts_list') });
    expect(result.outcome).toBe('reachable');
    expect(result.message).toMatch(/does not prove yours works/);
  });

  it('says the x402 Bazaar is open, with nothing to sign in to', async () => {
    const result = await checkConnector('x402-bazaar', {}, {}, { connect: pool('x402-bazaar', 'search_resources') });
    expect(result).toMatchObject({ outcome: 'reachable', tools: ['search_resources'] });
    expect(result.message).toMatch(/open: there is nothing to sign in to/);
  });

  it('says Kiwi.com is open, with nothing to log in to', async () => {
    const result = await checkConnector('kiwi', {}, {}, { connect: pool('kiwi', 'search-flight') });
    expect(result).toMatchObject({ outcome: 'reachable', tools: ['search-flight'] });
    expect(result.message).toMatch(/open: there is nothing to log in to/);
  });
});

describe('a Stripe key its server no longer takes', () => {
  /* The API says yes to it and the MCP server says no: what happens to an ordinary key from January 11, 2027. */
  const refusing = (error: string): CheckDeps => ({
    fetch: (async () => new Response(JSON.stringify({ object: 'balance' }), { status: 200 })) as typeof fetch,
    connect: async (spec) => ({
      status: () => [{ name: spec.name, connected: false, error }],
      tools: () => [],
      callReadOnly: async () => ({ ok: false, text: '' }),
      listResources: async () => ({ ok: false, text: '' }),
      close: async () => undefined,
    }),
  });

  it('says which key to make, for both kinds of connection, and never shows the key', async () => {
    for (const [kind, secrets] of [['stripe', { apiKey: 'rk_live_old' }], ['stripe-hosted', { token: 'rk_live_old' }]] as const) {
      const r = await checkConnector(kind, {}, secrets, refusing('HTTP 401 for rk_live_old'));
      expect(r.outcome).not.toBe('reachable');
      expect(r.message).toContain('only keys made for an AI agent');
      expect(r.message).not.toContain('rk_live_old');
    }
  });

  it('says nothing about keys to someone who has not signed in', async () => {
    expect((await checkConnector('stripe-hosted', {}, {}, refusing('x'))).message).toBe('Not logged in to Stripe yet. Press Log in.');
  });
});
