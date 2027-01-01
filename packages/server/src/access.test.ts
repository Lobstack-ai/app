import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import type { Approval, Bootstrap, Connector, Id } from '@harness/core';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { Dispatcher } from './dispatch.js';
import { Orchestrator } from './orchestrator.js';
import { Scheduler } from './routines.js';
import type { RpcDeps } from './rpc.js';
import { RuntimeHost } from './runtimeHost.js';
import { memoryVault } from './vault.js';
import { seedIfEmpty } from './seed.js';
import { loadConfig } from './config.js';
import { PeopleStore } from './people.js';
import { startWsServer, type RunningServer } from './wsServer.js';
import { createHttpServer } from './httpServer.js';
import { AuthLimiter } from './authLimiter.js';
import { ScreenLock } from './lock.js';

/**
 * A shared server, driven over real sockets by different people.
 *
 * Everything here goes through `wsServer` because that is where identity is
 * decided: a test that called `dispatch` with a caller it made up would prove
 * the handlers read a caller, not that the right one reaches them.
 */

const OWNER_TOKEN = 'owner-token-for-the-tests-0123456789';

interface World {
  dir: string;
  store: Store;
  orchestrator: Orchestrator;
  scheduler: Scheduler;
  runtime: ReturnType<typeof createMockRuntime>;
  people: PeopleStore;
  server: RunningServer;
  /** A second server in development mode, when a test starts one. */
  devServer?: RunningServer;
  port: number;
  deps: RpcDeps;
}

let w: World;

async function makeWorld(opts: { people?: boolean } = {}): Promise<World> {
  const dir = mkdtempSync(join(tmpdir(), 'access-test-'));
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  const vault = memoryVault();
  const connectors = new ConnectorManager(store, vault);
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
  await runtime.start();
  const orchestrator = new Orchestrator(store, runtime, bus, connectors, { workDir: dir, attachmentDir: dir });
  const dispatcher = new Dispatcher(store, bus, orchestrator);
  orchestrator.attachDispatcher(dispatcher);
  const scheduler = new Scheduler(store, orchestrator, bus, { intervalMs: 10_000 });
  seedIfEmpty(store, bus);

  const people = new PeopleStore(dir, { ownerName: 'Dan' });
  const deps: RpcDeps = {
    store,
    runtime: new RuntimeHost(runtime),
    bus,
    orchestrator,
    dispatcher,
    connectors,
    scheduler,
    vault,
    config: loadConfig([`--data-dir=${dir}`, '--engine=mock']),
    daemonVersion: '0.0.0-test',
    repos: {} as unknown as RpcDeps['repos'],
    workspaceDir: dir,
    ...(opts.people === false ? {} : { people }),
  };
  const server = await startWsServer({
    host: '127.0.0.1',
    port: 0,
    deps,
    bus,
    token: OWNER_TOKEN,
    ...(opts.people === false ? {} : { people }),
    ownerName: 'Dan',
  });
  return { dir, store, orchestrator, scheduler, runtime, people, server, port: server.port, deps };
}

beforeEach(async () => {
  w = await makeWorld();
});

afterEach(async () => {
  await w.server.close();
  await w.devServer?.close();
  w.scheduler.stop();
  await w.orchestrator.shutdown();
  await w.runtime.stop();
  w.store.close();
  rmSync(w.dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ */

interface Client {
  call<T = unknown>(method: string, params?: unknown): Promise<T>;
  closed: Promise<number>;
  /** The names of the events it was sent. */
  heard: string[];
  close(): void;
}

class CallError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function connect(port: number, token: string | null, headers: Record<string, string> = {}): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${token ? `/?token=${encodeURIComponent(token)}` : ''}`, {
      headers,
    });
    const waiting = new Map<string, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
    const heard: string[] = [];
    let n = 0;
    const closed = new Promise<number>((done) => ws.on('close', (code) => done(code)));
    ws.on('message', (raw) => {
      const frame = JSON.parse(String(raw)) as { t: string; id?: string; ok?: boolean; result?: unknown; event?: string; error?: { code: string; message: string } };
      if (frame.event) heard.push(frame.event);
      if (frame.t !== 'res' || !frame.id) return;
      const w8 = waiting.get(frame.id);
      if (!w8) return;
      waiting.delete(frame.id);
      if (frame.ok) w8.ok(frame.result);
      else w8.fail(new CallError(frame.error?.code ?? 'unknown', frame.error?.message ?? 'failed'));
    });
    ws.on('open', () =>
      resolve({
        call: <T>(method: string, params: unknown = {}) =>
          new Promise<T>((ok, fail) => {
            const id = `c${++n}`;
            waiting.set(id, { ok: ok as (v: unknown) => void, fail });
            ws.send(JSON.stringify({ t: 'req', id, method, params }));
          }),
        closed,
        heard,
        close: () => ws.close(),
      }),
    );
    ws.on('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on('error', reject);
  });
}

/** Opens a connection and reports how the handshake went, then closes it. */
function handshake(port: number, query: string, headers: Record<string, string> = {}): Promise<{ status: number | 'open'; retryAfter?: string }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${query}`, { headers });
    ws.on('open', () => {
      ws.close();
      resolve({ status: 'open' });
    });
    ws.on('unexpected-response', (_q, res) =>
      resolve({ status: res.statusCode ?? 0, ...(res.headers['retry-after'] ? { retryAfter: String(res.headers['retry-after']) } : {}) }),
    );
    ws.on('error', () => resolve({ status: 0 }));
  });
}

async function threadFor(client: Client, botName = 'Research'): Promise<Id> {
  const bot = w.store.bots.findByName(botName);
  if (!bot) throw new Error(`no bot named ${botName}`);
  const channel = w.store.channels.dmFor(bot.id, bot.name);
  const thread = await client.call<{ id: Id }>('thread.create', { channelId: channel.id, botId: bot.id });
  return thread.id;
}

async function pendingApproval(timeoutMs = 5000): Promise<Approval> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const pending = w.store.approvals.listPending()[0];
    if (pending) return pending;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('no approval was raised');
}

/* ------------------------------------------------------------------ */

describe('who is on the other end of a socket', () => {
  it('knows the owner, each person, and (in development) a loopback window with no token', async () => {
    const maaz = w.people.add('Maaz');
    const ana = w.people.add('Ana', 'admin');

    const asMaaz = await connect(w.port, maaz.token);
    const asAna = await connect(w.port, ana.token);
    const asOwner = await connect(w.port, OWNER_TOKEN);
    // Refused outside development mode: an Origin header is not a credential.
    await expect(connect(w.port, null, { Origin: 'http://localhost:5173' })).rejects.toThrow(/HTTP 40[13]/);
    w.devServer = await startWsServer({
      host: '127.0.0.1', port: 0, deps: w.deps, bus: new EventBus(), token: OWNER_TOKEN, people: w.people, ownerName: 'Dan', dev: true,
    });
    const asLocalWindow = await connect(w.devServer.port, null, { Origin: 'http://localhost:5173' });
    try {
      const boot = async (c: Client) => (await c.call<Bootstrap>('system.bootstrap')).access;
      expect(await boot(asMaaz)).toEqual({ you: { name: 'Maaz', role: 'member' }, shared: true });
      expect(await boot(asAna)).toEqual({ you: { name: 'Ana', role: 'admin' }, shared: true });
      expect(await boot(asOwner)).toEqual({ you: { name: 'Dan', role: 'admin' }, shared: true });
      // The dev UI on loopback, in development mode, is let in by origin and is the owner.
      expect(await boot(asLocalWindow)).toEqual({ you: { name: 'Dan', role: 'admin' }, shared: true });
    } finally {
      for (const c of [asMaaz, asAna, asOwner, asLocalWindow]) c.close();
    }
  });

  it('refuses a wrong token and a revoked one', async () => {
    const maaz = w.people.add('Maaz');
    expect((await handshake(w.port, `/?token=${maaz.token}x`)).status).toBe(401);
    w.people.revoke('Maaz');
    expect((await handshake(w.port, `/?token=${maaz.token}`)).status).toBe(401);
  });

  it('closes a revoked person’s open window at their next call', async () => {
    const maaz = w.people.add('Maaz');
    const client = await connect(w.port, maaz.token);
    await client.call('system.bootstrap');
    w.people.revoke('Maaz');
    await expect(client.call('system.bootstrap')).rejects.toMatchObject({ code: 'not_authenticated' });
    expect(await client.closed).toBe(4401);
  });

  it('says a single-user server is not shared, so nothing about people is shown', async () => {
    const owner = await connect(w.port, OWNER_TOKEN);
    try {
      const boot = await owner.call<Bootstrap>('system.bootstrap');
      expect(boot.access).toEqual({ you: { name: 'Dan', role: 'admin' }, shared: false });
    } finally {
      owner.close();
    }
  });
});

describe('only the person who started a run can approve it', () => {
  it('records who started the run, refuses everyone else’s Approve, and records who approved', async () => {
    const maaz = w.people.add('Maaz');
    const ana = w.people.add('Ana', 'admin');
    const asMaaz = await connect(w.port, maaz.token);
    const asAna = await connect(w.port, ana.token);
    const asOwner = await connect(w.port, OWNER_TOKEN);
    try {
      const threadId = await threadFor(asMaaz);
      const { runId } = await asMaaz.call<{ runId: Id }>('message.send', { threadId, body: 'write the summary to notes.md' });
      const approval = await pendingApproval();

      expect(w.store.runs.require(runId).startedBy).toBe('Maaz');
      expect(approval.startedBy).toBe('Maaz');

      // An admin person, and the owner, may not approve somebody else's run --
      // neither once nor for the session.
      for (const [client, decision] of [
        [asAna, 'approve_once'],
        [asOwner, 'approve_once'],
        [asOwner, 'approve_for_session'],
      ] as const) {
        await expect(
          client.call('approval.decide', { approvalId: approval.id, decision }),
        ).rejects.toMatchObject({
          code: 'forbidden',
          message: 'Only Maaz can approve this. You can deny it or stop the run.',
        });
      }
      expect(w.store.approvals.require(approval.id).state).toBe('pending');

      await asMaaz.call('approval.decide', { approvalId: approval.id, decision: 'approve_once' });
      const run = await w.orchestrator.waitFor(runId);
      expect(run.status).toBe('done');
      const decided = w.store.approvals.require(approval.id);
      expect(decided.state).toBe('granted');
      expect(decided.decidedBy).toBe('person');
      expect(decided.decidedByName).toBe('Maaz');
    } finally {
      for (const c of [asMaaz, asAna, asOwner]) c.close();
    }
  });

  it('lets an admin deny somebody else’s card, and records who denied it', async () => {
    const maaz = w.people.add('Maaz');
    const asMaaz = await connect(w.port, maaz.token);
    const asOwner = await connect(w.port, OWNER_TOKEN);
    try {
      const threadId = await threadFor(asMaaz);
      const { runId } = await asMaaz.call<{ runId: Id }>('message.send', { threadId, body: 'delete the stale records' });
      const approval = await pendingApproval();

      await asOwner.call('approval.decide', { approvalId: approval.id, decision: 'deny', feedback: 'Not today.' });
      await w.orchestrator.waitFor(runId);
      const decided = w.store.approvals.require(approval.id);
      expect(decided.state).toBe('denied');
      expect(decided.decidedByName).toBe('Dan');
    } finally {
      asMaaz.close();
      asOwner.close();
    }
  });

  it('lets anybody with access stop somebody else’s run', async () => {
    const maaz = w.people.add('Maaz');
    const ana = w.people.add('Ana');
    const asMaaz = await connect(w.port, maaz.token);
    const asAna = await connect(w.port, ana.token);
    try {
      const threadId = await threadFor(asMaaz);
      const { runId } = await asMaaz.call<{ runId: Id }>('message.send', { threadId, body: 'write the summary to notes.md' });
      await pendingApproval();
      await asAna.call('run.interrupt', { runId });
      expect((await w.orchestrator.waitFor(runId)).status).toBe('cancelled');
    } finally {
      asMaaz.close();
      asAna.close();
    }
  });

  it('works exactly as before for the owner alone', async () => {
    const owner = await connect(w.port, OWNER_TOKEN);
    try {
      const threadId = await threadFor(owner);
      const { runId } = await owner.call<{ runId: Id }>('message.send', { threadId, body: 'write the summary to notes.md' });
      const approval = await pendingApproval();
      await owner.call('approval.decide', { approvalId: approval.id, decision: 'approve_for_session' });
      expect((await w.orchestrator.waitFor(runId)).status).toBe('done');
      expect(w.store.approvals.require(approval.id).state).toBe('granted');
    } finally {
      owner.close();
    }
  });

  it('leaves a run nobody is recorded as starting to an admin', async () => {
    const maaz = w.people.add('Maaz');
    const asMaaz = await connect(w.port, maaz.token);
    const asOwner = await connect(w.port, OWNER_TOKEN);
    try {
      // A run from before names were recorded: started in-process, no caller.
      const bot = w.store.bots.findByName('Research')!;
      const channel = w.store.channels.dmFor(bot.id, bot.name);
      const thread = w.store.threads.create({ channelId: channel.id, botId: bot.id, title: 'old' });
      const { runId } = await w.orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'write notes.md' });
      const approval = await pendingApproval();
      expect(w.store.runs.require(runId).startedBy).toBeNull();

      await expect(
        asMaaz.call('approval.decide', { approvalId: approval.id, decision: 'approve_once' }),
      ).rejects.toMatchObject({ code: 'forbidden' });
      await asOwner.call('approval.decide', { approvalId: approval.id, decision: 'approve_once' });
      expect((await w.orchestrator.waitFor(runId)).status).toBe('done');
    } finally {
      asMaaz.close();
      asOwner.close();
    }
  });

  it('cannot be talked round by a client naming itself the starter', async () => {
    const maaz = w.people.add('Maaz');
    const ana = w.people.add('Ana');
    const asMaaz = await connect(w.port, maaz.token);
    const asAna = await connect(w.port, ana.token);
    try {
      const threadId = await threadFor(asMaaz);
      await asMaaz.call('message.send', { threadId, body: 'write the summary to notes.md' });
      const approval = await pendingApproval();
      // Extra fields are ignored: who is calling comes from the socket, never the frame.
      await expect(
        asAna.call('approval.decide', { approvalId: approval.id, decision: 'approve_once', by: 'Maaz', caller: { name: 'Maaz' } }),
      ).rejects.toMatchObject({ code: 'forbidden' });
    } finally {
      asMaaz.close();
      asAna.close();
    }
  });
});

describe('a task stays the person’s who started it', () => {
  it('carries the starter to a bot the run hands the task to', async () => {
    const triage = w.store.bots.findByName('Triage')!;
    const research = w.store.bots.findByName('Research')!;
    const dm = w.store.channels.dmFor(triage.id, triage.name);
    const thread = w.store.threads.create({ channelId: dm.id, botId: triage.id, title: 'hand over' });
    const handoff = 'use:handoff_to_bot {"bot":"Research","task":"look this up","context":""}';
    const { runId } = await w.orchestrator.startRun({
      threadId: thread.id,
      botId: triage.id,
      prompt: handoff,
      promptForModel: handoff,
      startedBy: 'Maaz',
    });
    await w.orchestrator.waitFor(runId);

    const researchDm = w.store.channels.dmFor(research.id, research.name);
    const handed = w.store.threads
      .listByChannel(researchDm.id)
      .flatMap((t) => w.store.runs.listByThread(t.id));
    expect(handed.length).toBeGreaterThan(0);
    for (const run of handed) {
      await w.orchestrator.waitFor(run.id);
      expect(run.startedBy).toBe('Maaz');
    }
  });
});

describe('connectors say whose account they are', () => {
  it('records who connected each one', async () => {
    const maaz = w.people.add('Maaz');
    const asMaaz = await connect(w.port, maaz.token);
    try {
      const added = await asMaaz.call<Connector>('connector.add', {
        kind: 'phantom',
        config: { addresses: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM' },
      });
      expect(added.addedBy).toBe('Maaz');
      expect(w.store.connectors.require(added.id).addedBy).toBe('Maaz');
    } finally {
      asMaaz.close();
    }
  });
});

describe('people from Settings', () => {
  it('lets an admin add and remove people, shows the token once, and refuses a member', async () => {
    const owner = await connect(w.port, OWNER_TOKEN);
    try {
      const added = await owner.call<{ person: { name: string; role: string }; token: string }>('people.add', { name: 'Maaz' });
      expect(added.person).toMatchObject({ name: 'Maaz', role: 'member' });
      expect(added.token).toMatch(/^lbp_/);

      const listed = await owner.call<{ owner: string; people: unknown[] }>('people.list');
      expect(listed.owner).toBe('Dan');
      expect(JSON.stringify(listed)).not.toContain(added.token);

      const asMaaz = await connect(w.port, added.token);
      try {
        await expect(asMaaz.call('people.add', { name: 'Eve' })).rejects.toMatchObject({ code: 'forbidden' });
        await expect(asMaaz.call('people.remove', { name: 'Maaz' })).rejects.toMatchObject({ code: 'forbidden' });
        // A member may see who else has access.
        expect((await asMaaz.call<{ people: unknown[] }>('people.list')).people).toHaveLength(1);
      } finally {
        asMaaz.close();
      }

      await owner.call('people.remove', { name: 'Maaz' });
      expect(w.people.list()).toEqual([]);
      await expect(owner.call('people.remove', { name: 'Maaz' })).rejects.toMatchObject({ code: 'not_found' });
    } finally {
      owner.close();
    }
  });
});

describe('wrong tokens are slowed down', () => {
  it('does not wait for a window that is gone without a goodbye', async () => {
    const quiet = new WebSocket(`ws://127.0.0.1:${w.port}/?token=${encodeURIComponent(OWNER_TOKEN)}`);
    await new Promise((ok, no) => (quiet.on('open', ok), quiet.on('error', no)));
    /* It reads nothing more, so it never answers that the connection is closing. */
    quiet.pause();
    const began = Date.now();
    await w.server.close();
    expect(Date.now() - began).toBeLessThan(5_000);
    quiet.terminate();
  });

  it('locks an address out on the socket after too many wrong tokens, right token included', async () => {
    const limiter = new AuthLimiter({ maxFailures: 3, baseLockoutMs: 60_000 });
    const http = createHttpServer({ version: '0', isReady: () => true });
    const server = await startWsServer({
      host: '127.0.0.1',
      port: 0,
      deps: w.deps,
      bus: new EventBus(),
      token: OWNER_TOKEN,
      people: w.people,
      httpServer: http,
      requireToken: true,
      limiter,
    });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()));
    const port = (http.address() as { port: number }).port;
    try {
      expect((await handshake(port, '/?token=wrong-1')).status).toBe(401);
      expect((await handshake(port, '/?token=wrong-2')).status).toBe(401);
      expect((await handshake(port, '/?token=wrong-3')).status).toBe(401);
      const locked = await handshake(port, `/?token=${OWNER_TOKEN}`);
      expect(locked.status).toBe(429);
      expect(Number(locked.retryAfter)).toBeGreaterThan(0);
      // A connection with no token is not a guess and is not what is limited:
      // it is refused for having no token, as it always was.
      expect((await handshake(port, '/')).status).toBe(401);
    } finally {
      await server.close();
      await new Promise<void>((r) => http.close(() => r()));
    }
  });

  it('on loopback, nothing a page or local program sends can lock the owner out', async () => {
    const limiter = new AuthLimiter({ maxFailures: 3, baseLockoutMs: 60_000 });
    await w.server.close();
    w.server = await startWsServer({ host: '127.0.0.1', port: 0, deps: w.deps, bus: new EventBus(), token: OWNER_TOKEN, people: w.people, limiter });
    const port = w.server.port;
    // A drive-by from any site the person visits: an origin we do not know, junk tokens.
    for (let i = 0; i < 10; i++) {
      expect((await handshake(port, `/?token=junk-${i}`, { Origin: 'https://evil.example' })).status).toBe(403);
    }
    // Any local program, which sends no origin, guessing.
    for (let i = 0; i < 10; i++) {
      expect((await handshake(port, `/?token=junk-${i}`)).status).toBe(401);
    }
    // The app, with its own token, still opens.
    expect((await handshake(port, `/?token=${OWNER_TOKEN}`)).status).toBe('open');
  });

  it('forgives an address that then presents a right token', async () => {
    const limiter = new AuthLimiter({ maxFailures: 3 });
    await w.server.close();
    w.server = await startWsServer({ host: '127.0.0.1', port: 0, deps: w.deps, bus: new EventBus(), token: OWNER_TOKEN, people: w.people, requireToken: true, limiter });
    const port = w.server.port;
    expect((await handshake(port, '/?token=wrong-1')).status).toBe(401);
    expect((await handshake(port, '/?token=wrong-2')).status).toBe(401);
    expect((await handshake(port, `/?token=${OWNER_TOKEN}`)).status).toBe('open');
    expect((await handshake(port, '/?token=wrong-3')).status).toBe(401);
    expect((await handshake(port, '/?token=wrong-4')).status).toBe(401);
    expect((await handshake(port, `/?token=${OWNER_TOKEN}`)).status).toBe('open');
  });
});

describe('what the owner’s own things say', () => {
  it('reaches the owner and nobody with a named token', async () => {
    const { token } = w.people.add('Ana', 'admin');
    const ana = await connect(w.port, token);
    const owner = await connect(w.port, OWNER_TOKEN);
    w.deps.bus.emit('terminal.data', { terminalId: 't1', data: 'cat .env' });
    w.deps.bus.emit('mail.changed', { accountId: 'a1' });
    w.deps.bus.emit('calendar.changed', {});
    // Sent in order, so an answer after them means they were or were not sent.
    await Promise.all([ana.call('system.bootstrap'), owner.call('system.bootstrap')]);
    const own = (c: Client): string[] => c.heard.filter((e) => /^(terminal|mail|calendar)\./.test(e));
    expect(own(owner)).toEqual(['terminal.data', 'mail.changed', 'calendar.changed']);
    expect(own(ana)).toEqual([]);
    ana.close();
    owner.close();
  });
});

describe('the lock screen', () => {
  const SHELL = { origin: 'tauri://localhost' };

  it('answers a locked window only what the lock screen needs, and leaves the command line and other people alone', async () => {
    const lock = new ScreenLock(join(w.dir, 'lock.json'));
    w.deps.lock = lock;
    const window = await connect(w.port, OWNER_TOKEN, SHELL);
    const cli = await connect(w.port, OWNER_TOKEN);
    await window.call('lock.setPin', { pin: '483920' });
    expect(await window.call('lock.lock')).toMatchObject({ locked: true, hasPin: true });

    for (const [method, params] of [['system.bootstrap', {}], ['files.places', {}], ['approval.list', {}], ['lock.setPin', { pin: null }], ['lock.lock', {}]] as const) {
      await expect(window.call(method, params)).rejects.toMatchObject({ code: 'locked' });
    }
    /* A new window is behind the same lock. */
    const again = await connect(w.port, OWNER_TOKEN, SHELL);
    await expect(again.call('system.bootstrap')).rejects.toMatchObject({ code: 'locked' });
    expect(await cli.call<Bootstrap>('system.bootstrap')).toBeTruthy();

    await expect(window.call('lock.unlock', { pin: '000001' })).rejects.toMatchObject({ code: 'not_authenticated', message: expect.stringContaining('4 tries left') });
    expect(await window.call('lock.unlock', { pin: '483920' })).toMatchObject({ locked: false });
    expect(await window.call<Bootstrap>('system.bootstrap')).toBeTruthy();
    for (const c of [window, again, cli]) c.close();
  });

  it('is only the owner’s to lock, open or change', async () => {
    w.deps.lock = new ScreenLock(null);
    const { token } = w.people.add('Ana', 'admin');
    const ana = await connect(w.port, token);
    for (const method of ['lock.state', 'lock.lock', 'machine.state', 'trash.list', 'money.get', 'privacy.report']) {
      await expect(ana.call(method)).rejects.toMatchObject({ code: 'forbidden' });
    }
    ana.close();
  });
});
