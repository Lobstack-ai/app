/**
 * "Use this agent from another app": the door an agent running OUTSIDE the
 * app (Claude Code, Codex, OpenClaw, Cursor, any MCP client) comes in through
 * to use one Lobstack agent's tools and connectors, with that agent's
 * approvals and receipts. docs/design/outside-agents.md has the threat model.
 *
 * THE PIECES
 *
 *   outside app ──stdio MCP──▶ lobstack-mcp.cjs ──loopback + key──▶ OutsideDoor (here)
 *                              (the app's own Node,                   │ one run of the agent per
 *                               written to <data>/outside-apps)       ▼ stretch of work
 *                                                         Orchestrator.startRun({ engine: OUTSIDE_APP_MODEL })
 *                                                                     │ the agent's tools, connectors,
 *                                                                     ▼ memory and approval rules
 *                                                         outside-app engine (runtime outsideMcp.ts)
 *                                                         ── ToolGate (runtime acpTools.ts): the same
 *                                                            check / ask / run every engine uses
 *
 * WHAT THE DOOR CHECKS, IN ORDER
 *
 *   1. Loopback only: it listens on 127.0.0.1 and nothing else, whatever
 *      address the daemon itself serves on.
 *   2. The first line, within a few seconds and a few kilobytes, names an
 *      agent and carries its key. The key is compared by its SHA-256 against
 *      the stored hash in constant time; a missing, wrong or turned-off key is
 *      one refusal, the same words for each, and the connection closes. The
 *      key is never logged and never stored.
 *   3. Every request after that checks the key is still the agent's current
 *      one, so "Turn off" and "Make a new key" cut a live connection at once.
 *   4. A call never runs here: it goes through the agent's session, where the
 *      approval gate is. Nothing the outside app sends can approve anything.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';

import { OUTSIDE_APP_KEY_ENV, OUTSIDE_APP_MODEL, type Id } from '@harness/core';
import type { LinkServer, OutsideLink, OutsideLinkHub } from '@harness/runtime';
import type { Store } from '@harness/store';

import type { EventBus } from './bus.js';
import { log } from './logger.js';
import type { Orchestrator } from './orchestrator.js';

/* ------------------------------------------------------------------ */
/* Keys                                                                */
/* ------------------------------------------------------------------ */

/** A new key: shown once, stored only as its hash. 256 bits, so there is nothing to guess. */
export function makeAgentKey(): { key: string; hash: string; hint: string } {
  const key = `lsa_${randomBytes(32).toString('base64url')}`;
  return { key, hash: hashAgentKey(key), hint: key.slice(-4) };
}

export function hashAgentKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

/** Whether a presented key is the one whose hash is stored. Constant time over the hashes; anything malformed is a no. */
export function agentKeyMatches(given: unknown, storedHash: string | null | undefined): boolean {
  if (typeof given !== 'string' || given.length === 0 || given.length > 512) return false;
  if (typeof storedHash !== 'string' || !/^[0-9a-f]{64}$/.test(storedHash)) return false;
  const a = Buffer.from(hashAgentKey(given), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ------------------------------------------------------------------ */
/* The outside app's name                                              */
/* ------------------------------------------------------------------ */

/** What popular MCP clients call themselves in `clientInfo.name`, in words. */
const KNOWN_CLIENTS: Record<string, string> = {
  'claude-code': 'Claude Code',
  'claude code': 'Claude Code',
  'codex-mcp-client': 'Codex',
  codex: 'Codex',
  openclaw: 'OpenClaw',
  'cursor-vscode': 'Cursor',
  cursor: 'Cursor',
  'gemini-cli-mcp-client': 'Gemini CLI',
  'gemini-cli': 'Gemini CLI',
  'visual studio code': 'VS Code',
  vscode: 'VS Code',
  goose: 'goose',
  opencode: 'OpenCode',
};

/** The outside app's name as cards, runs and Settings show it: its own words, cleaned and short. */
export function clientName(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!text) return 'An outside app';
  return KNOWN_CLIENTS[text.toLowerCase()] ?? text.slice(0, 40);
}

/* ------------------------------------------------------------------ */
/* The stdio bridge the outside app runs                               */
/* ------------------------------------------------------------------ */

/**
 * `lobstack-mcp`: a whole MCP stdio server in a few lines, no dependencies,
 * written beside `endpoint.json` and run with the app's own Node (lesson 52),
 * so it needs nothing installed. It holds no tools and no secrets of its own:
 * the key comes from the environment the outside app gives it, and every
 * request is forwarded to the door. Newline-delimited JSON-RPC on stdio, which
 * is MCP's stdio framing.
 */
export const DOOR_BRIDGE_SOURCE = String.raw`'use strict';
// lobstack-mcp: lets an agent outside Lobstack use one Lobstack agent's tools,
// with that agent's approvals and receipts. Written by the Lobstack app; edits
// are overwritten. Usage: node lobstack-mcp.cjs --agent <agent id>, with the
// agent's key in ${OUTSIDE_APP_KEY_ENV}.
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const at = argv.indexOf('--agent');
const agent = (at >= 0 ? argv[at + 1] : process.env.LOBSTACK_AGENT_ID) || '';
const key = process.env.${OUTSIDE_APP_KEY_ENV} || '';
const endpointFile = process.env.LOBSTACK_DOOR_FILE || path.join(__dirname, 'endpoint.json');
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];
let client = { name: '', version: '' };
let sock = null;
let opening = null;
let agentName = '';
let bye = '';
let seq = 0;
const waiting = new Map();
const err = (m) => process.stderr.write('lobstack-mcp: ' + m + '\n');
function fail(message) { const e = new Error(message); e.plain = true; return e; }
function open() {
  if (sock) return Promise.resolve();
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    if (!agent) return reject(fail('No agent given. Add --agent <id> from the agent\'s settings in Lobstack.'));
    if (!key) return reject(fail('No key given. Set ${OUTSIDE_APP_KEY_ENV} to the key from the agent\'s settings in Lobstack.'));
    let port = 0;
    try { port = Number(JSON.parse(fs.readFileSync(endpointFile, 'utf8')).port) || 0; } catch (e) { /* not running */ }
    if (!port) return reject(fail('Lobstack is not open on this computer. Open it, then try again.'));
    const s = net.connect(port, '127.0.0.1');
    let buf = '';
    let hello = false;
    s.setEncoding('utf8');
    s.on('connect', () => s.write(JSON.stringify({ v: 1, agent, key, client }) + '\n'));
    s.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let m; try { m = JSON.parse(line); } catch (e) { s.destroy(); return; }
        if (m.bye) { bye = String(m.bye); continue; }
        if (!hello) {
          hello = true;
          if (!m.ok) { bye = String(m.error || 'Lobstack refused the connection.'); s.destroy(); return reject(fail(bye)); }
          agentName = (m.agent && m.agent.name) || '';
          sock = s; bye = '';
          resolve();
          continue;
        }
        const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w.resolve(m); }
      }
    });
    s.on('error', () => { if (!hello) reject(fail('Lobstack is not open on this computer. Open it, then try again.')); });
    s.on('close', () => {
      if (sock === s) sock = null;
      opening = null;
      const why = bye || 'Lobstack closed the connection.';
      for (const [id, w] of waiting) { waiting.delete(id); w.reject(fail(why)); }
      if (!hello) reject(fail(why));
    });
  });
  opening.catch(() => { opening = null; });
  return opening;
}
async function door(msg) {
  await open();
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    sock.write(JSON.stringify(Object.assign({ id }, msg)) + '\n');
  });
}
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
async function handle(req) {
  const reply = (result) => { if (req.id !== undefined && req.id !== null) send({ jsonrpc: '2.0', id: req.id, result }); };
  const error = (code, message) => { if (req.id !== undefined && req.id !== null) send({ jsonrpc: '2.0', id: req.id, error: { code, message } }); };
  try {
    if (req.method === 'initialize') {
      const p = req.params || {};
      client = { name: String((p.clientInfo && p.clientInfo.name) || ''), version: String((p.clientInfo && p.clientInfo.version) || '') };
      const asked = String(p.protocolVersion || '');
      return reply({
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'lobstack', version: '1' },
        instructions: 'Tools from one Lobstack agent: its memory, channels, teammates and connected apps. Anything that changes something waits until the person approves it in the Lobstack app, and every call is recorded there.',
      });
    }
    if (req.method === 'ping') return reply({});
    if (req.method === 'tools/list') {
      const r = await door({ op: 'list' });
      if (r.error) return error(-32000, r.error);
      return reply({ tools: r.tools || [] });
    }
    if (req.method === 'tools/call') {
      const p = req.params || {};
      // A call can wait on an approval card for a long time. Where the app asked for progress, say it is still
      // alive every minute, so an idle limit (Claude Code's is 30 minutes) does not cut it off.
      const token = p._meta && p._meta.progressToken;
      let beat = 0;
      const timer = token === undefined ? null : setInterval(() => send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++beat, message: 'Still working in Lobstack. It may be waiting for your approval there.' } }), 60000);
      let r;
      try { r = await door({ op: 'call', name: String(p.name || ''), arguments: p.arguments || {} }); }
      catch (e) { return reply({ content: [{ type: 'text', text: String(e && e.message || e) }], isError: true }); }
      finally { if (timer) clearInterval(timer); }
      if (r.error) return reply({ content: [{ type: 'text', text: r.error }], isError: true });
      return reply(r.result);
    }
    if (typeof req.method === 'string' && req.method.startsWith('notifications/')) return;
    error(-32601, 'Method not found: ' + req.method);
  } catch (e) {
    error(-32000, e && e.plain ? e.message : 'Lobstack could not answer: ' + String(e && e.message || e));
  }
}
let inbuf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  inbuf += d;
  let i;
  while ((i = inbuf.indexOf('\n')) >= 0) {
    const line = inbuf.slice(0, i); inbuf = inbuf.slice(i + 1);
    if (!line.trim()) continue;
    let req; try { req = JSON.parse(line); } catch (e) { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
    void handle(req);
  }
});
process.stdin.on('end', () => process.exit(0));
if (!key) err('${OUTSIDE_APP_KEY_ENV} is not set; every call will be refused.');
`;

/* ------------------------------------------------------------------ */
/* The door                                                            */
/* ------------------------------------------------------------------ */

/** The workspace an agent lives in, as the door needs it. */
export interface DoorTarget {
  store: Store;
  orchestrator: Pick<Orchestrator, 'startRun' | 'isBusy' | 'waitFor'>;
  bus: Pick<EventBus, 'emit'>;
}

export interface OutsideDoorOptions {
  /** Where `lobstack-mcp.cjs` and `endpoint.json` go: `<data>/outside-apps`. */
  dir: string;
  hub: OutsideLinkHub;
  /** The workspace holding this agent, or null. */
  find: (botId: Id) => DoorTarget | null;
  /** The Node the outside app runs the bridge with. Default: this process's own. */
  node?: string;
  helloTimeoutMs?: number;
  /** How long a request waits for its run's session to pick it up. */
  attachTimeoutMs?: number;
}

/** The refusal for any key problem: the same words whether it is missing, wrong or turned off. */
export const KEY_REFUSED =
  'Lobstack refused this key. Make a new one in Lobstack: the agent’s settings › Permissions › Use from another app.';

const MAX_HELLO_BYTES = 8 * 1024;
const MAX_LINE_BYTES = 16 * 1024 * 1024;

export class OutsideDoor {
  private readonly links = new Set<DoorLink>();

  private constructor(
    private readonly opts: OutsideDoorOptions,
    private readonly server: Server,
    readonly port: number,
    readonly script: string,
    readonly node: string,
  ) {}

  static async open(opts: OutsideDoorOptions): Promise<OutsideDoor> {
    mkdirSync(opts.dir, { recursive: true, mode: 0o700 });
    const script = join(opts.dir, 'lobstack-mcp.cjs');
    writeAtomically(script, DOOR_BRIDGE_SOURCE, 0o644);
    const server = createServer();
    /* Loopback only, whatever the daemon itself listens on. */
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    writeAtomically(join(opts.dir, 'endpoint.json'), JSON.stringify({ v: 1, port, pid: process.pid }), 0o600);
    const door = new OutsideDoor(opts, server, port, script, opts.node ?? process.execPath);
    server.on('connection', (s) => door.accept(s));
    return door;
  }

  /** Cut every live connection for this agent (its key was turned off or replaced). */
  closeFor(botId: Id, reason: string): void {
    for (const l of [...this.links]) if (l.botId === botId) l.end(reason);
  }

  async close(): Promise<void> {
    for (const l of [...this.links]) l.end('Lobstack is closing.');
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private accept(socket: Socket): void {
    /* Belt and braces: the listener is on 127.0.0.1, so this is never anything else. */
    const remote = socket.remoteAddress ?? '';
    if (remote !== '127.0.0.1' && remote !== '::ffff:127.0.0.1' && remote !== '::1') {
      socket.destroy();
      return;
    }
    socket.setEncoding('utf8');
    let buf = '';
    const timer = setTimeout(() => socket.destroy(), this.opts.helloTimeoutMs ?? 10_000);
    timer.unref?.();
    const refuse = (error: string): void => {
      clearTimeout(timer);
      socket.end(`${JSON.stringify({ ok: false, error })}\n`);
      socket.destroy();
    };
    const onData = (d: string): void => {
      buf += d;
      const i = buf.indexOf('\n');
      if (i < 0) {
        if (buf.length > MAX_HELLO_BYTES) socket.destroy();
        return;
      }
      socket.off('data', onData);
      clearTimeout(timer);
      const line = buf.slice(0, i);
      const rest = buf.slice(i + 1);
      let hello: { v?: unknown; agent?: unknown; key?: unknown; client?: { name?: unknown } };
      try {
        hello = JSON.parse(line) as typeof hello;
      } catch {
        socket.destroy();
        return;
      }
      const botId = typeof hello.agent === 'string' ? hello.agent : '';
      const target = botId ? this.opts.find(botId) : null;
      const row = target?.store.outsideAccess.get(botId);
      const bot = target?.store.bots.get(botId);
      if (!target || !bot || !row || !agentKeyMatches(hello.key, row.keyHash)) {
        /* Never the key, and the same words for every reason. */
        log().warn('outside-apps', 'refused an outside app: missing, wrong or turned-off key');
        return refuse(KEY_REFUSED);
      }
      if (bot.archived) return refuse(`${bot.name} is archived in Lobstack.`);
      const client = clientName(hello.client?.name);
      target.store.outsideAccess.touch(botId, client);
      log().info('outside-apps', 'an outside app came in', { botId, client });
      socket.write(`${JSON.stringify({ ok: true, agent: { id: bot.id, name: bot.name } })}\n`);
      const link = new DoorLink(socket, botId, row.keyHash!, client, target, this.opts);
      this.links.add(link);
      void link.ended.then(() => this.links.delete(link));
      link.start(rest);
    };
    socket.on('data', onData);
    socket.on('error', () => socket.destroy());
  }
}

/**
 * One outside app's connection: the link the engine serves (OutsideLink), and
 * the runs it starts. One run per stretch of work; the next request after a
 * run ends starts another, in the same conversation.
 */
class DoorLink implements OutsideLink {
  readonly ended: Promise<void>;
  private markEnded!: () => void;
  private gone = false;
  private server: LinkServer | null = null;
  private attachWaiters: Array<(s: LinkServer) => void> = [];
  private last = Date.now();
  private busy = 0;
  private run: Promise<void> | null = null;
  private runId: Id | null = null;

  constructor(
    private readonly socket: Socket,
    readonly botId: Id,
    private readonly keyHash: string,
    readonly client: string,
    private readonly target: DoorTarget,
    private readonly opts: OutsideDoorOptions,
  ) {
    this.ended = new Promise<void>((resolve) => (this.markEnded = resolve));
  }

  start(rest: string): void {
    let buf = rest;
    const drain = (): void => {
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let msg: { id?: unknown; op?: unknown; name?: unknown; arguments?: unknown };
        try {
          msg = JSON.parse(line) as typeof msg;
        } catch {
          this.end('Lobstack could not read that.');
          return;
        }
        void this.serve(msg);
      }
      if (buf.length > MAX_LINE_BYTES) this.end('That request is too large.');
    };
    this.socket.on('data', (d: string) => {
      buf += d;
      drain();
    });
    this.socket.on('close', () => this.finish());
    drain();
  }

  private finish(): void {
    if (this.gone) return;
    this.gone = true;
    this.markEnded();
  }

  /* ---------------- OutsideLink ---------------- */

  attach(server: LinkServer): void {
    this.server = server;
    const ws = this.attachWaiters;
    this.attachWaiters = [];
    for (const w of ws) w(server);
  }

  detach(server: LinkServer): void {
    if (this.server === server) this.server = null;
  }

  isEnded(): boolean {
    return this.gone;
  }

  lastActivity(): number {
    return this.last;
  }

  inFlight(): number {
    return this.busy;
  }

  end(reason: string): void {
    if (this.gone) return;
    if (!this.socket.destroyed) this.socket.end(`${JSON.stringify({ bye: reason })}\n`);
    setTimeout(() => this.socket.destroy(), 200).unref?.();
    this.finish();
  }

  /* ---------------- requests ---------------- */

  private async serve(msg: { id?: unknown; op?: unknown; name?: unknown; arguments?: unknown }): Promise<void> {
    const id = msg.id;
    const answer = (out: Record<string, unknown>): void => {
      if (!this.socket.destroyed) this.socket.write(`${JSON.stringify({ id, ...out })}\n`);
    };
    /* The key is checked on every request, so turning it off cuts a live connection at once. */
    const row = this.target.store.outsideAccess.get(this.botId);
    if (!row || row.keyHash !== this.keyHash) {
      answer({ error: KEY_REFUSED });
      this.end(KEY_REFUSED);
      return;
    }
    if (msg.op !== 'list' && msg.op !== 'call') {
      answer({ error: 'Unknown request.' });
      return;
    }
    this.last = Date.now();
    this.busy += 1;
    try {
      const server = await this.serverForNow();
      if (msg.op === 'list') answer({ tools: server.list() });
      else answer({ result: await server.call(typeof msg.name === 'string' ? msg.name : '', msg.arguments ?? {}) });
    } catch (err) {
      answer({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      this.busy -= 1;
      this.last = Date.now();
    }
  }

  /**
   * The session serving this connection now. A run is started only when none
   * is under way: requests sent together, or one that arrives while a setup
   * yes reopens the session, wait for the run already started. One that
   * arrives as a run ends (a quiet spell) waits for it to end, then starts
   * the next.
   */
  private async serverForNow(): Promise<LinkServer> {
    const { store, orchestrator } = this.target;
    for (let tries = 0; tries < 3; tries += 1) {
      if (this.server) return this.server;
      const status = this.runId ? store.runs.get(this.runId)?.status : undefined;
      const under = status !== undefined && status !== 'done' && status !== 'failed' && status !== 'cancelled';
      if (!under) {
        this.run ??= this.startRun().finally(() => (this.run = null));
        /* It could not start (archived, over budget): said to the outside app in Lobstack's words. */
        await this.run;
      }
      /* It may have attached while the run was starting. */
      if (this.server) return this.server;
      const runId = this.runId!;
      const attach = this.nextAttach();
      attach.catch(() => undefined);
      const got = await Promise.race([attach, orchestrator.waitFor(runId).then(() => null, () => null)]);
      if (got) return got;
      if (this.server) return this.server;
    }
    throw new Error('Lobstack could not start the agent. Try again.');
  }

  /** The next session to attach, or a refusal after the attach timeout. */
  private nextAttach(): Promise<LinkServer> {
    return new Promise<LinkServer>((resolve, reject) => {
      const got = (s: LinkServer): void => {
        clearTimeout(t);
        resolve(s);
      };
      const t = setTimeout(() => {
        this.attachWaiters = this.attachWaiters.filter((w) => w !== got);
        reject(new Error('Lobstack could not start the agent in time. Try again.'));
      }, this.opts.attachTimeoutMs ?? 60_000);
      t.unref?.();
      this.attachWaiters.push(got);
    });
  }

  private async startRun(): Promise<void> {
    const { store, orchestrator } = this.target;
    /* The run before this one is still wrapping up (its last words, its receipt): let it. */
    if (this.runId) await orchestrator.waitFor(this.runId).catch(() => undefined);
    const bot = store.bots.require(this.botId);
    const threadId = this.threadFor(bot.name);
    const { runId } = await orchestrator.startRun({
      threadId,
      botId: bot.id,
      prompt: `${this.client} is using ${bot.name} from outside Lobstack.`,
      initiator: 'person',
      engine: OUTSIDE_APP_MODEL,
    });
    this.runId = runId;
    this.opts.hub.offer(runId, this);
  }

  /** This outside app's conversation with the agent: the first one not busy, or a new one. */
  private threadFor(botName: string): Id {
    const { store, orchestrator, bus } = this.target;
    const row = store.outsideAccess.get(this.botId);
    const threads = { ...(row?.threads ?? {}) };
    const mine = (threads[this.client] ?? []).filter((id) => {
      const t = store.threads.get(id);
      return t && t.status !== 'archived';
    });
    const free = mine.find((id) => !orchestrator.isBusy(id, this.botId));
    if (free) return free;
    const channel = store.channels.dmFor(this.botId, botName);
    const title = mine.length === 0 ? `From ${this.client}` : `From ${this.client} (${mine.length + 1})`;
    const thread = store.threads.create({ channelId: channel.id, botId: this.botId, title });
    bus.emit('thread.updated', { thread });
    threads[this.client] = [...mine, thread.id];
    store.outsideAccess.setThreads(this.botId, threads);
    return thread.id;
  }
}

/** Write a file whole (a temporary file, then a rename), with its mode. */
function writeAtomically(path: string, text: string, mode: number): void {
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, text, { mode });
  try {
    chmodSync(tmp, mode);
  } catch {
    /* Windows: modes are advisory */
  }
  renameSync(tmp, path);
}
