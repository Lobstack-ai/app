import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import type { Caller, EventName, Id, LoginRequest, SavedLogin } from '@harness/core';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { Orchestrator } from './orchestrator.js';
import { Scheduler } from './routines.js';
import { dispatch, type RpcDeps } from './rpc.js';
import { RuntimeHost } from './runtimeHost.js';
import { forgetSecretsForRedaction, openFileVault, type SecretVault } from './vault.js';
import { seedIfEmpty } from './seed.js';
import { loadConfig } from './config.js';
import { LoginVault } from './logins.js';
import { buildLoginTools, UNATTENDED_LOGIN_REQUEST } from './loginTools.js';
import { LiveBrowserHub } from './liveBrowser.js';
import { setLogger, log, type Logger } from './logger.js';

/*
 * SAVED LOGINS, ON THE DAEMON'S SIDE: the security rules, one test or more each.
 *
 *   1  The model never sees a secret        -> "a whole run, grepped"
 *   2  The secure form                       -> "the secure form"
 *   3  Filling is origin-bound               -> browser loginSite.test.ts, loginFill.test.ts
 *   4  The right fields only                 -> browser loginFill.test.ts
 *   5  No read-back                          -> browser loginFill.test.ts
 *   6  Approval: first fill, always, unattended -> "the approval gate in a run", core logins.test.ts
 *   7  Per person on a shared server         -> "whose a login is"
 *   8  Delete is real, edit re-encrypts      -> "the list and the vault"
 */

const PASSWORD = 'Hunter2-correct-horse';
const OWNER: Caller = { name: 'Dan', role: 'admin', kind: 'owner' };
const SAM: Caller = { name: 'Sam', role: 'member', kind: 'person' };

let dir: string;
const key = randomBytes(32);

function openVault(): SecretVault {
  return openFileVault(join(dir, 'vault.json'), { key });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'logins-'));
  forgetSecretsForRedaction();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const noBus = { emit: () => undefined };

describe('the list and the vault', () => {
  it('keeps the password only in the vault, encrypted; the list has the site and user name', async () => {
    const logins = new LoginVault(dir, openVault(), noBus);
    const saved = await logins.save(OWNER, { site: 'https://Trader.Example.com/login', username: 'acme-ops', password: PASSWORD });
    expect(saved).toMatchObject({ site: 'trader.example.com', username: 'acme-ops', includeSubdomains: false, allowUnattended: false, agents: [] });
    expect(JSON.stringify(saved)).not.toContain(PASSWORD);

    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), 'utf8'), f).not.toContain(PASSWORD);
    expect(readFileSync(join(dir, 'logins.json'), 'utf8')).toContain('trader.example.com');

    // A fresh daemon, the same key: the same login, the same password.
    const again = new LoginVault(dir, openVault(), noBus);
    expect(again.list(OWNER)).toHaveLength(1);
    expect(await again.reveal(OWNER, saved.id)).toBe(PASSWORD);
  });

  it('an edit re-encrypts; an edit without a password keeps it', async () => {
    const logins = new LoginVault(dir, openVault(), noBus);
    const saved = await logins.save(OWNER, { site: 'example.com', username: 'me', password: PASSWORD });
    const before = readFileSync(join(dir, 'vault.json'), 'utf8');
    await logins.save(OWNER, { id: saved.id, site: 'example.com', username: 'me', allowUnattended: true });
    const after = readFileSync(join(dir, 'vault.json'), 'utf8');
    expect(after).not.toBe(before);
    expect(await logins.reveal(OWNER, saved.id)).toBe(PASSWORD);
    expect(logins.list(OWNER)[0]!.allowUnattended).toBe(true);
    await logins.save(OWNER, { id: saved.id, site: 'example.com', username: 'me', password: 'a-new-password-1' });
    expect(await logins.reveal(OWNER, saved.id)).toBe('a-new-password-1');
  });

  it('the same site and user name again changes the saved login rather than adding a second', async () => {
    const logins = new LoginVault(dir, openVault(), noBus);
    const a = await logins.save(OWNER, { site: 'example.com', username: 'Me', password: PASSWORD });
    const b = await logins.save(OWNER, { site: 'https://example.com/', username: 'me', password: 'another-pass-2' });
    expect(b.id).toBe(a.id);
    expect(logins.list(OWNER)).toHaveLength(1);
  });

  it('delete is real: gone from the list and from the vault file', async () => {
    const vault = openVault();
    const logins = new LoginVault(dir, vault, noBus);
    const saved = await logins.save(OWNER, { site: 'example.com', username: 'me', password: PASSWORD });
    expect(await vault.has(`login:${saved.id}`)).toBe(true);
    await logins.remove(OWNER, saved.id);
    expect(await vault.has(`login:${saved.id}`)).toBe(false);
    expect(readFileSync(join(dir, 'vault.json'), 'utf8')).not.toContain(saved.id);
    expect(logins.list(OWNER)).toEqual([]);
    await expect(logins.reveal(OWNER, saved.id)).rejects.toThrow(/not in your list/);
  });

  it('refuses what cannot be saved, in words', async () => {
    const logins = new LoginVault(dir, openVault(), noBus);
    await expect(logins.save(OWNER, { site: 'http://example.com', username: 'me', password: PASSWORD })).rejects.toThrow(/without encryption/);
    await expect(logins.save(OWNER, { site: 'example.com', username: '', password: PASSWORD })).rejects.toThrow(/user name/);
    await expect(logins.save(OWNER, { site: 'example.com', username: 'me', password: 'abc' })).rejects.toThrow(/at least 4/);
    await expect(logins.save(OWNER, { site: 'example.com', username: 'me' })).rejects.toThrow(/Type the password/);
    await expect(logins.save(OWNER, { site: 'https://10.0.0.1', username: 'me', password: PASSWORD, includeSubdomains: true })).rejects.toThrow(/no subdomains/);
  });
});

describe('whose a login is (a server several people use)', () => {
  it('on a shared server each person sees and uses only their own', async () => {
    const logins = new LoginVault(dir, openVault(), noBus, { shared: () => true });
    const mine = await logins.save(OWNER, { site: 'example.com', username: 'dan', password: PASSWORD });
    const sams = await logins.save(SAM, { site: 'example.com', username: 'sam', password: 'sams-password-9' });

    expect(logins.list(OWNER).map((l) => l.username)).toEqual(['dan']);
    expect(logins.list(SAM).map((l) => l.username)).toEqual(['sam']);
    await expect(logins.reveal(SAM, mine.id)).rejects.toThrow(/not in your list/);
    await expect(logins.remove(SAM, mine.id)).rejects.toThrow(/not in your list/);

    // In a run: only the starter's own. A run nobody is recorded as starting gets nobody's.
    expect(logins.usable(mine.id, { startedBy: 'Dan' })).not.toBeNull();
    expect(logins.usable(mine.id, { startedBy: 'Sam' })).toBeNull();
    expect(logins.usable(sams.id, { startedBy: 'Dan' })).toBeNull();
    expect(logins.usable(mine.id, { startedBy: null })).toBeNull();
    expect(logins.policy(mine.id, { botId: 'bot_1', startedBy: 'Sam', unattended: false })).toBeNull();
    expect(logins.forRun({ startedBy: 'Sam' }).map((l) => l.username)).toEqual(['sam']);
  });

  it('over the socket, each caller gets their own list', async () => {
    const logins = new LoginVault(dir, openVault(), noBus, { shared: () => true });
    const deps = { logins } as unknown as RpcDeps;
    const mine = (await dispatch('login.save', { site: 'example.com', username: 'dan', password: PASSWORD }, deps, OWNER)) as SavedLogin;
    await dispatch('login.save', { site: 'example.com', username: 'sam', password: 'sams-password-9' }, deps, SAM);
    expect(((await dispatch('login.list', {}, deps, SAM)) as SavedLogin[]).map((l) => l.username)).toEqual(['sam']);
    await expect(dispatch('login.reveal', { id: mine.id }, deps, SAM)).rejects.toThrow(/not in your list/);
    await expect(dispatch('login.remove', { id: mine.id }, deps, SAM)).rejects.toThrow(/not in your list/);
    expect(await dispatch('login.reveal', { id: mine.id }, deps, OWNER)).toEqual({ password: PASSWORD });
  });

  it('one person, one list: every login is usable in every run', async () => {
    const logins = new LoginVault(dir, openVault(), noBus, { shared: () => false });
    const saved = await logins.save(OWNER, { site: 'example.com', username: 'dan', password: PASSWORD });
    expect(logins.usable(saved.id, { startedBy: null })).not.toBeNull();
  });
});

describe('the secure form', () => {
  it('waits for the person; the password goes to the vault; the agent gets id, site, user name', async () => {
    const events: Array<{ event: string; data: unknown }> = [];
    const logins = new LoginVault(dir, openVault(), { emit: (event: string, data: unknown) => void events.push({ event, data }) } as never);
    const waiting = logins.ask({ botId: 'bot_1', runId: 'run_1', threadId: 'th_1', site: 'trader.example.com', reason: 'To read your fills.', startedBy: 'Dan' });
    const [request] = logins.requests();
    expect(request).toMatchObject({ botId: 'bot_1', site: 'trader.example.com', reason: 'To read your fills.' });

    // Somebody else may not fill in Dan's run's form.
    await expect(logins.submit(SAM, { requestId: request!.id, site: 'trader.example.com', username: 'x', password: PASSWORD })).rejects.toThrow(/Only Dan/);
    await logins.submit(OWNER, { requestId: request!.id, site: 'trader.example.com', username: 'acme-ops', password: PASSWORD, allowUnattended: false });
    const answer = await waiting;
    expect(answer).toMatchObject({ outcome: 'saved', login: { site: 'trader.example.com', username: 'acme-ops' } });
    expect(JSON.stringify(answer)).not.toContain(PASSWORD);
    expect(JSON.stringify(events)).not.toContain(PASSWORD);
    expect(logins.requests()).toEqual([]);
  });

  it('skipped, expired, and cancelled when the run stops', async () => {
    const logins = new LoginVault(dir, openVault(), noBus, { ttlMs: 30 });
    const a = logins.ask({ botId: 'b', runId: 'r1', threadId: 't', site: 'example.com', reason: 'x', startedBy: null });
    logins.skip(OWNER, logins.requests()[0]!.id);
    expect(await a).toEqual({ outcome: 'skipped' });
    expect(await logins.ask({ botId: 'b', runId: 'r2', threadId: 't', site: 'example.com', reason: 'x', startedBy: null })).toEqual({ outcome: 'expired' });
    const c = logins.ask({ botId: 'b', runId: 'r3', threadId: 't', site: 'example.com', reason: 'x', startedBy: null });
    logins.cancel('r3');
    expect(await c).toEqual({ outcome: 'cancelled' });
  });

  it('request_login refuses at once with nobody watching', async () => {
    const logins = new LoginVault(dir, openVault(), noBus);
    const [, request] = buildLoginTools({
      logins,
      hub: { fill: async () => null },
      bus: new EventBus(),
      botId: 'b',
      threadId: 't',
      run: () => ({ runId: 'r', startedBy: null, unattended: true }),
    });
    expect(await request!.handler({ site: 'example.com', reason: 'to check' })).toEqual({ ok: false, error: UNATTENDED_LOGIN_REQUEST });
    expect(logins.requests()).toEqual([]);
  });

  it('fill_login refuses an unattended run unless the login allows it -- even if the engine never asked', async () => {
    const logins = new LoginVault(dir, openVault(), noBus);
    const saved = await logins.save(OWNER, { site: 'example.com', username: 'me', password: PASSWORD });
    const sent: unknown[] = [];
    const tools = buildLoginTools({
      logins,
      hub: { fill: async (_b, login) => (sent.push(login), { ok: true, text: 'Filled the sign-in form on example.com', host: 'example.com' }) },
      bus: new EventBus(),
      botId: 'b',
      threadId: 't',
      run: () => ({ runId: 'r', startedBy: null, unattended: true }),
    });
    const fill = tools.find((t) => t.name === 'fill_login')!;
    expect(await fill.handler({ loginId: saved.id })).toMatchObject({ ok: false, error: expect.stringMatching(/Allow in scheduled runs/) });
    expect(sent).toEqual([]);
    await logins.save(OWNER, { id: saved.id, site: 'example.com', username: 'me', allowUnattended: true });
    expect(await fill.handler({ loginId: saved.id })).toMatchObject({ ok: true, result: 'Filled the sign-in form on example.com' });
    expect(sent).toEqual([{ site: 'example.com', includeSubdomains: false, username: 'me', password: PASSWORD, submit: true }]);
  });
});

/* ------------------------------------------------------------------ */
/* A whole run, through the protocol, grepped for the password          */
/* ------------------------------------------------------------------ */

interface Harness {
  store: Store;
  orchestrator: Orchestrator;
  runtime: ReturnType<typeof createMockRuntime>;
  scheduler: Scheduler;
  logins: LoginVault;
  /** Everything that left the daemon: every RPC answer, every event, every log line. */
  wire: string[];
  filled: Array<{ botId: Id; password: string; site: string }>;
  call: <T = unknown>(method: string, params?: unknown) => Promise<T>;
  restoreLog: () => void;
}

async function harness(): Promise<Harness> {
  const wire: string[] = [];
  const previous = log();
  const capture: Logger = {
    dir: null,
    file: null,
    debug: (s, m, f) => void wire.push(JSON.stringify([s, m, f ?? null], (_k, v: unknown) => (v instanceof Error ? v.message : v))),
    info: (s, m, f) => void wire.push(JSON.stringify([s, m, f ?? null], (_k, v: unknown) => (v instanceof Error ? v.message : v))),
    warn: (s, m, f) => void wire.push(JSON.stringify([s, m, f ?? null], (_k, v: unknown) => (v instanceof Error ? v.message : v))),
    error: (s, m, f) => void wire.push(JSON.stringify([s, m, f ?? null], (_k, v: unknown) => (v instanceof Error ? v.message : v))),
  };
  setLogger(capture);

  const store = openStore({ file: join(dir, 'workspace.db'), workspaceName: 'Test' });
  const bus = new EventBus();
  bus.onAny((event: EventName, data) => void wire.push(JSON.stringify({ event, data })));
  const vault = openVault();
  const connectors = new ConnectorManager(store, vault);
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
  await runtime.start();

  const filled: Harness['filled'] = [];
  const hub = new LiveBrowserHub(bus, () => [], { pathFor: () => join(dir, 'no-such.sock') });
  hub.fill = async (botId, login) => {
    filled.push({ botId, password: login.password, site: login.site });
    /* The browser's own answer, as live.ts sends it: a sentence, with any echo of the password already masked. */
    return { ok: true, text: `Filled the sign-in form on ${login.site} and pressed Enter.\nNow at https://${login.site}/home -- Dashboard`, host: login.site };
  };
  const logins = new LoginVault(dir, vault, bus);
  const orchestrator = new Orchestrator(store, runtime, bus, connectors, { workDir: dir, attachmentDir: dir, liveBrowser: hub, logins });
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  const scheduler = new Scheduler(store, orchestrator, bus, { intervalMs: 10_000 });
  seedIfEmpty(store, bus);

  const deps: RpcDeps = {
    store,
    runtime: new RuntimeHost(runtime),
    bus,
    orchestrator,
    dispatcher,
    connectors,
    scheduler,
    vault,
    logins,
    liveBrowser: hub,
    config: loadConfig([`--data-dir=${dir}`, '--engine=mock']),
    daemonVersion: '0.0.0-test',
    repos: {} as unknown as RpcDeps['repos'],
    workspaceDir: dir,
    relayPlanTimeoutMs: 0,
    pickModelTimeoutMs: 0,
  };
  const call = async <T>(method: string, params: unknown = {}): Promise<T> => {
    const out = (await dispatch(method, params, deps)) as T;
    /* login.reveal is the one answer that carries it, by design; every other answer is grepped. */
    if (method !== 'login.reveal') wire.push(JSON.stringify({ method, out }));
    return out;
  };
  return { store, orchestrator, runtime, scheduler, logins, wire, filled, call, restoreLog: () => setLogger(previous) };
}

async function until<T>(fn: () => T | null | undefined, timeoutMs = 5000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('timed out');
}

describe('a whole run, grepped for the password', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await harness();
  });
  afterEach(async () => {
    h.scheduler.stop();
    await h.orchestrator.shutdown();
    await h.runtime.stop();
    h.store.close();
    h.restoreLog();
  });

  it('request_login → the secure form → fill_login asks once → "Always" → no word of the password anywhere', async () => {
    const bot = h.store.bots.findByName('Research')!;
    const channel = h.store.channels.dmFor(bot.id, bot.name);
    const thread = await h.call<{ id: Id }>('thread.create', { channelId: channel.id, botId: bot.id });

    /* 1. The agent asks for a login; its run waits on the secure form. */
    const first = await h.call<{ runId: Id }>('message.send', {
      threadId: thread.id,
      body: 'use:request_login {"site":"trader.example.com","reason":"To check your open positions."}',
    });
    const request = await until(() => h.logins.requests()[0]);
    expect((await h.call<LoginRequest[]>('login.requests'))[0]).toMatchObject({ site: 'trader.example.com', runId: first.runId });

    /* 2. The person fills it in. The password travels in this one call. */
    const { login } = await h.call<{ login: SavedLogin }>('login.submit', {
      requestId: request.id,
      site: 'trader.example.com',
      username: 'acme-ops',
      password: PASSWORD,
    });
    await h.orchestrator.waitFor(first.runId);
    const call1 = h.store.toolCalls.listByRun(first.runId).find((c) => c.tool === 'request_login')!;
    expect(JSON.parse(call1.resultJson!)).toMatchObject({ ok: true, loginId: login.id, site: 'trader.example.com', username: 'acme-ops' });

    /* 3. The agent signs in. The first time, the person is asked. */
    const second = await h.call<{ runId: Id }>('message.send', { threadId: thread.id, body: `use:fill_login {"loginId":"${login.id}"}` });
    const approval = await until(() => h.store.approvals.listPending()[0]);
    expect(approval).toMatchObject({ kind: 'login', intention: 'Sign in to trader.example.com as acme-ops', target: `login:${login.id}` });
    expect(approval.detail).toContain('The agent never sees it.');
    await h.call('approval.decide', { approvalId: approval.id, decision: 'approve_for_session' });
    await h.orchestrator.waitFor(second.runId);
    expect(h.filled).toEqual([{ botId: bot.id, password: PASSWORD, site: 'trader.example.com' }]);
    expect(h.logins.list(null)[0]!.agents).toEqual([bot.id]);

    /* 4. "Always for this agent": a later sign-in does not ask. */
    const third = await h.call<{ runId: Id }>('message.send', { threadId: thread.id, body: `use:fill_login {"loginId":"${login.id}"}` });
    await h.orchestrator.waitFor(third.runId);
    expect(h.store.approvals.listPending()).toEqual([]);
    expect(h.filled).toHaveLength(2);
    const result = JSON.parse(h.store.toolCalls.listByRun(third.runId).find((c) => c.tool === 'fill_login')!.resultJson!) as { result: string };
    expect(result.result).toMatch(/^Filled the sign-in form on trader\.example\.com/);
    // Settings › Permissions › Without asking: since the "Always", used once without asking.
    expect(h.logins.standing(null)).toEqual([
      { loginId: login.id, botId: bot.id, site: 'trader.example.com', username: 'acme-ops', since: expect.any(String), uses: 1 },
    ]);

    /* 5. Everything a window, a log or an export could ever see. */
    for (const runId of [first.runId, second.runId, third.runId]) {
      await h.call('run.get', { runId });
      await h.call('run.timeline', { runId });
    }
    await h.call('thread.get', { threadId: thread.id });
    await h.call('approval.list');
    await h.call('approval.history', {});
    await h.call('login.list');
    await h.call('thread.export', { threadId: thread.id, format: 'json' });
    await h.call('thread.export', { threadId: thread.id, format: 'markdown' });
    await h.call('history.export', { format: 'json' });
    await h.call('pack.export', { knowledge: true });
    const leaks = h.wire.filter((line) => line.includes(PASSWORD));
    expect(leaks).toEqual([]);
    // The capture is real: it holds the run, the site and the user name, just not the password.
    expect(h.wire.length).toBeGreaterThan(50);
    expect(h.wire.some((l) => l.includes('acme-ops'))).toBe(true);
    expect(h.wire.some((l) => l.includes('"event":"login.requests"'))).toBe(true);

    /* And on disk: the workspace database and its WAL, the list, the vault, the engine's sessions. */
    const files = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));
    for (const f of files(dir)) expect(readFileSync(f).includes(Buffer.from(PASSWORD)), f).toBe(false);
    expect(existsSync(join(dir, 'logins.json'))).toBe(true);
    expect(files(dir).some((f) => f.endsWith('workspace.db'))).toBe(true);
  });

  it('a run with nobody watching cannot sign in with a login not marked for it', async () => {
    const bot = h.store.bots.findByName('Research')!;
    const saved = await h.logins.save(null, { site: 'example.com', username: 'me', password: PASSWORD });
    h.logins.allowAgent(saved.id, bot.id);
    const routine = h.store.routines.create({ botId: bot.id, name: 'Sign in', instructionMd: `use:fill_login {"loginId":"${saved.id}"}`, toolAllowlist: [] });
    const { runId } = await h.scheduler.run(routine.id, { unattended: true });
    await h.orchestrator.waitFor(runId);
    // Refused by the gate, and the refusal is on the record.
    expect(h.filled).toEqual([]);
    const call = h.store.toolCalls.listByRun(runId).find((c) => c.tool === 'fill_login');
    expect(call?.ok).toBe(false);

    await h.logins.save(null, { id: saved.id, site: 'example.com', username: 'me', allowUnattended: true });
    const again = await h.scheduler.run(routine.id, { unattended: true });
    await h.orchestrator.waitFor(again.runId);
    expect(h.filled.map((f) => f.site)).toEqual(['example.com']);
  });
});
