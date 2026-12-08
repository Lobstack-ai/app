import { randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentRuntime, EventName } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from '../bus.js';
import { ConnectorManager } from '../connectors/manager.js';
import { EventIngress } from '../events.js';
import { Orchestrator } from '../orchestrator.js';
import { seedIfEmpty } from '../seed.js';
import { memoryVault, type SecretVault } from '../vault.js';
import { TriggerEngine, type ConnectorAnswer, type FetchedText, type FolderFs } from '../triggers/engine.js';
import { InboxClient } from '../triggers/inbox.js';
import { TriggerLimiter } from '../triggers/limits.js';
import type { TriggerServiceDeps } from '../triggers/service.js';

/**
 * Test kit for triggers: a real store, bus and orchestrator on the mock
 * engine, an engine with no timers of its own, and stand-ins for everything
 * outside the process -- the clock, the file system, a connector, a web page,
 * and lobstack.ai's trigger inbox (a real HTTP server implementing the
 * contract in docs/specs/trigger-inbox.md).
 */

export interface Kit {
  dir: string;
  store: Store;
  bus: EventBus;
  vault: SecretVault;
  /** The engine the orchestrator runs on: the mock unless `runtime` was given. */
  runtime: AgentRuntime;
  orchestrator: Orchestrator;
  engine: TriggerEngine;
  ingress: EventIngress;
  service: TriggerServiceDeps;
  events: Array<{ event: EventName; data: unknown }>;
  clock: { now: Date; advance(ms: number): void; set(iso: string): void };
  close(): Promise<void>;
}

export interface KitOptions {
  fs?: FolderFs;
  fetchPage?: (url: string) => Promise<FetchedText>;
  callConnector?: (connectorId: string, tool: string, args: Record<string, unknown>) => Promise<ConnectorAnswer>;
  inbox?: () => InboxClient | null;
  start?: string;
  /** What the mock engine answers, instead of its own summary (runtime mock.ts `reply`). */
  reply?: (prompt: string, notes: string[], turn: number) => string;
  /** What the engine calls the app's own tools: `local` is the Gateway's and BYOK's spelling (runtime mock.ts). */
  localServer?: 'harness' | 'local';
  /** Run on this engine instead of the mock (trajectories: BYOK on a scripted model). */
  runtime?: AgentRuntime;
}

export async function makeKit(opts: KitOptions = {}): Promise<Kit> {
  const dir = mkdtempSync(join(tmpdir(), 'triggers-test-'));
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  const vault = memoryVault();
  const runtime: AgentRuntime = opts.runtime ?? createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions'), ...(opts.reply ? { reply: opts.reply } : {}), ...(opts.localServer ? { localServer: opts.localServer } : {}) });
  await runtime.start();
  const clock = {
    now: new Date(opts.start ?? '2026-09-30T12:00:00.000Z'),
    advance(ms: number) {
      this.now = new Date(this.now.getTime() + ms);
    },
    set(iso: string) {
      this.now = new Date(iso);
    },
  };
  const service: TriggerServiceDeps = {
    store,
    bus,
    vault,
    inbox: opts.inbox ?? (() => null),
    eventUrl: () => null,
    changed: () => engine.syncWatchers(),
  };
  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, vault), {
    workDir: dir,
    attachmentDir: dir,
    triggerTools: () => ({ service }),
  });
  seedIfEmpty(store, bus);
  const limiter = new TriggerLimiter(() => clock.now.getTime());
  const ingress = new EventIngress({
    store,
    bus,
    orchestrator,
    secretFor: async (t) => (await vault.get(t.secretRef)).secret ?? null,
    limiter,
  });
  const engine: TriggerEngine = new TriggerEngine({
    store,
    bus,
    orchestrator,
    vault,
    limiter,
    ingress,
    now: () => clock.now,
    tickMs: 0,
    ...(opts.fs ? { fs: opts.fs } : {}),
    ...(opts.fetchPage ? { fetchPage: opts.fetchPage } : {}),
    ...(opts.callConnector ? { callConnector: opts.callConnector } : {}),
  });
  const events: Array<{ event: EventName; data: unknown }> = [];
  bus.onAny((event, data) => events.push({ event, data }));
  engine.start();
  return {
    dir,
    store,
    bus,
    vault,
    runtime,
    orchestrator,
    engine,
    ingress,
    service,
    events,
    clock,
    async close() {
      engine.stop();
      await orchestrator.shutdown();
      await runtime.stop();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Let the mock engine finish whatever the last call started. */
export async function settle(ms = 30): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

/* ------------------------------------------------------------------ */
/* A fake file system with events we fire by hand                      */
/* ------------------------------------------------------------------ */

export class FakeFs implements FolderFs {
  readonly files = new Map<string, { mtimeMs: number; size: number }>();
  readonly dirs = new Set<string>();
  private listeners = new Map<string, (rel: string) => void>();

  watch(root: string, onChange: (rel: string) => void): () => void {
    this.listeners.set(root, onChange);
    return () => this.listeners.delete(root);
  }
  stat(abs: string): { isFile: boolean; mtimeMs: number; size: number } | null {
    if (this.dirs.has(abs)) return { isFile: false, mtimeMs: 0, size: 0 };
    const f = this.files.get(abs);
    return f ? { isFile: true, ...f } : null;
  }
  list(root: string): Array<{ rel: string; mtimeMs: number; size: number }> {
    return [...this.files.entries()]
      .filter(([p]) => p.startsWith(`${root}/`))
      .map(([p, f]) => ({ rel: p.slice(root.length + 1), ...f }));
  }
  /** Write a file and tell the watcher, the way fs.watch would. */
  write(root: string, rel: string, size: number, mtimeMs: number): void {
    this.files.set(`${root}/${rel}`, { size, mtimeMs });
    this.listeners.get(root)?.(rel);
  }
  remove(root: string, rel: string): void {
    this.files.delete(`${root}/${rel}`);
    this.listeners.get(root)?.(rel);
  }
  get watching(): string[] {
    return [...this.listeners.keys()];
  }
}

/* ------------------------------------------------------------------ */
/* lobstack.ai's trigger inbox, per docs/specs/trigger-inbox.md         */
/* ------------------------------------------------------------------ */

export interface FakeInboxEvent {
  id: string;
  inbox_id: string;
  received_at: string;
  content_type: string;
  headers: Record<string, string>;
  body: string;
  acked: boolean;
  seq: number;
}

export interface FakeInbox {
  origin: string;
  apiKey: string;
  inboxes: Map<string, { id: string; name: string; tokenHash: string; revoked: boolean; createdBy: string }>;
  events: FakeInboxEvent[];
  requests: Array<{ method: string; path: string }>;
  /** Answer the next N app calls with this status (e.g. 503, 500). */
  failNext(status: number, times?: number, code?: string): void;
  /** POST to the public hook URL, as a sender would. Returns the HTTP status. */
  send(url: string, body: string, headers?: Record<string, string>): Promise<number>;
  close(): Promise<void>;
}

const HEADER_ALLOW = /^(content-type|user-agent|x-github-event|x-github-delivery|x-hub-signature-256|stripe-signature|x-lobstack-.*|x-request-id|x-webhook-.*|x-signature.*)$/;

export async function startFakeInbox(): Promise<FakeInbox> {
  const apiKey = `lsk_${randomBytes(8).toString('hex')}`;
  const inboxes: FakeInbox['inboxes'] = new Map();
  const events: FakeInboxEvent[] = [];
  const requests: FakeInbox['requests'] = [];
  let seq = 0;
  let failures: Array<{ status: number; code: string }> = [];
  const waiting = new Set<() => void>();

  const read = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  let origin = '';
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const path = url.pathname;

      /* The public hook: no Bearer, the token is the capability. */
      const hook = /^\/api\/hooks\/([^./]+)\.(.+)$/.exec(path);
      if (hook) {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'content-type': 'text/plain' });
          return res.end('POST a webhook here.');
        }
        const inbox = inboxes.get(hook[1]!);
        const hash = createHash('sha256').update(hook[2]!).digest('hex');
        if (!inbox || inbox.revoked || inbox.tokenHash !== hash) return json(res, 404, { error: 'not_found' });
        const body = await read(req);
        if (Buffer.byteLength(body) > 256 * 1024) return json(res, 413, { error: 'too_large' });
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers)) if (HEADER_ALLOW.test(k) && typeof v === 'string') headers[k] = v;
        seq += 1;
        const event: FakeInboxEvent = {
          id: `evt_${seq}_${randomBytes(3).toString('hex')}`,
          inbox_id: inbox.id,
          received_at: new Date().toISOString(),
          content_type: String(req.headers['content-type'] ?? ''),
          headers,
          body,
          acked: false,
          seq,
        };
        events.push(event);
        for (const wake of [...waiting]) wake();
        return json(res, 202, { received: true, id: event.id });
      }

      requests.push({ method: req.method ?? '', path });
      if (req.headers.authorization !== `Bearer ${apiKey}`) return json(res, 401, { error: 'unauthorized' });
      const failure = failures.shift();
      if (failure) return json(res, failure.status, { error: failure.code, message: `failing on purpose: ${failure.status}` });

      if (path === '/api/v1/triggers/inboxes' && req.method === 'POST') {
        const { name } = JSON.parse((await read(req)) || '{}') as { name?: string };
        const id = `inb_${randomBytes(6).toString('hex')}`;
        const token = randomBytes(16).toString('base64url');
        inboxes.set(id, { id, name: String(name ?? '').slice(0, 80), tokenHash: createHash('sha256').update(token).digest('hex'), revoked: false, createdBy: apiKey });
        return json(res, 200, { id, name, url: `${origin}/api/hooks/${id}.${token}` });
      }
      if (path === '/api/v1/triggers/inboxes' && req.method === 'GET') {
        return json(res, 200, [...inboxes.values()].filter((i) => !i.revoked).map((i) => ({ id: i.id, name: i.name, created_at: '', last_event_at: null, events_7d: 0 })));
      }
      const rotate = /^\/api\/v1\/triggers\/inboxes\/([^/]+)\/rotate$/.exec(path);
      if (rotate && req.method === 'POST') {
        const inbox = inboxes.get(rotate[1]!);
        if (!inbox || inbox.revoked) return json(res, 404, { error: 'not_found' });
        const token = randomBytes(16).toString('base64url');
        inbox.tokenHash = createHash('sha256').update(token).digest('hex');
        return json(res, 200, { url: `${origin}/api/hooks/${inbox.id}.${token}` });
      }
      const del = /^\/api\/v1\/triggers\/inboxes\/([^/]+)$/.exec(path);
      if (del && req.method === 'DELETE') {
        const inbox = inboxes.get(del[1]!);
        if (inbox) inbox.revoked = true;
        res.writeHead(204);
        return res.end();
      }
      if (path === '/api/v1/triggers/events' && req.method === 'GET') {
        const wait = Math.min(25, Number(url.searchParams.get('wait') ?? 0));
        const after = Number(url.searchParams.get('after') ?? 0);
        const pending = (): FakeInboxEvent[] => events.filter((e) => !e.acked && e.seq > after).slice(0, 50);
        if (pending().length === 0 && wait > 0) {
          await new Promise<void>((resolve) => {
            const done = (): void => {
              waiting.delete(done);
              clearTimeout(t);
              resolve();
            };
            const t = setTimeout(done, wait * 1000);
            waiting.add(done);
          });
        }
        const out = pending();
        const cursor = out.length ? String(out[out.length - 1]!.seq) : url.searchParams.get('after') ?? '';
        return json(res, 200, {
          events: out.map(({ acked: _a, seq: _s, ...e }) => e),
          cursor,
        });
      }
      if (path === '/api/v1/triggers/events/ack' && req.method === 'POST') {
        const { ids } = JSON.parse((await read(req)) || '{}') as { ids?: string[] };
        for (const e of events) if (ids?.includes(e.id)) e.acked = true;
        return json(res, 200, { acked: ids?.length ?? 0 });
      }
      return json(res, 404, { error: 'not_found' });
    })();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

  return {
    origin,
    apiKey,
    inboxes,
    events,
    requests,
    failNext(status, times = 1, code = status === 503 ? 'TRIGGERS_NOT_MIGRATED' : 'error') {
      failures = [...failures, ...Array.from({ length: times }, () => ({ status, code }))];
    },
    async send(url, body, headers = {}) {
      const res = await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } });
      return res.status;
    },
    async close() {
      for (const wake of [...waiting]) wake();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
