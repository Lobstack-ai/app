/**
 * The daemon's end of human checks (browser/src/humanCheck.ts has the other).
 *
 * A bot's browser met a page that wants a person -- Cloudflare's "Just a
 * moment...", DuckDuckGo's anomaly page -- and its tool call is paused. It
 * connects to this socket and says so. What happens next depends on the run:
 *
 *   someone is watching   a Needs You card goes up on the bot's browser
 *                         (BrowserHelpDesk, kind `human_check`): Continue,
 *                         Take Over / Hand Back, or Skip. The answer goes back
 *                         down the socket and the tool call carries on or
 *                         returns "<host> requires a human check; skipped".
 *   nobody is watching    the answer is `unattended` AT ONCE, and a note is
 *                         left in Needs You so the person can pass the check
 *                         once in the bot's own browser before the next run.
 *   no run at all         `unattended` too, with no note: nobody to tell.
 *
 * The socket is local (a Unix socket in the temp dir, chmod 600, or a named
 * pipe) and every connection must open with the live token, the one the
 * daemon gives only to the browser servers it starts. What a connection can
 * do with it is put a card up for a bot that exists and has a run going --
 * never answer one.
 */

import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, unlinkSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HumanCheckNote, Id } from '@harness/core';
import type { BrowserHelpDesk, HelpOutcome } from './browserHelp.js';
import type { AgentDownloads } from './agentDownloads.js';
import type { EventBus } from './bus.js';

/** The run a bot's browser belongs to, as the orchestrator knows it. */
export interface CheckRun {
  runId: Id;
  threadId: Id;
  unattended: boolean;
}

export type RunResolver = (botId: Id, threadId: Id | null) => CheckRun | null;

/** What the browser is told. Mirrors `HumanCheckAnswer` in the browser package. */
export type CheckAnswer = 'continue' | 'skip' | 'timeout' | 'unattended';

export function answerFor(outcome: HelpOutcome): CheckAnswer {
  switch (outcome) {
    case 'handed_back':
    case 'continued':
      return 'continue';
    case 'expired':
      return 'timeout';
    default:
      return 'skip';
  }
}

/** The sentence on the card. The same words the browser package uses. */
export function checkReason(host: string): string {
  return `${host} wants to see a person. Do the check in the browser, and it carries on by itself.`;
}

const MAX_NOTES = 20;
const MAX_LINE = 8 * 1024;

export function checkSocketPath(seed: string = process.pid.toString()): string {
  const id = createHash('sha256').update(`lobstack-check:${seed}`).digest('hex').slice(0, 16);
  return process.platform === 'win32' ? `\\\\.\\pipe\\lobstack-check-${id}` : join(tmpdir(), `lc-${id}.sock`);
}

/** A host as a person reads it: a hostname and nothing else, or null. */
function cleanHost(raw: unknown): string | null {
  const host = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return /^[a-z0-9.-]{1,253}$/.test(host) || /^\[?[0-9a-f:.]{2,45}\]?$/.test(host) ? host : null;
}

function cleanUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export class HumanCheckDesk {
  private server: Server | null = null;
  private notes: HumanCheckNote[] = [];
  readonly path: string;

  constructor(
    private readonly bus: Pick<EventBus, 'emit'>,
    private readonly help: BrowserHelpDesk,
    private readonly resolveRun: RunResolver,
    private readonly opts: { path?: string; token: string; isBot?: (botId: Id) => boolean; downloads?: AgentDownloads },
  ) {
    this.path = opts.path ?? checkSocketPath();
  }

  async start(): Promise<void> {
    if (process.platform !== 'win32' && existsSync(this.path)) {
      try {
        unlinkSync(this.path);
      } catch {
        /* listen will say */
      }
    }
    this.server = createServer((socket) => this.accept(socket));
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.path, () => resolve());
    });
    if (process.platform !== 'win32') chmodSync(this.path, 0o600);
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
    this.server = null;
  }

  list(): HumanCheckNote[] {
    return [...this.notes];
  }

  dismiss(id: Id): boolean {
    const before = this.notes.length;
    this.notes = this.notes.filter((n) => n.id !== id);
    if (this.notes.length === before) return false;
    this.bus.emit('browser.checkNotes', { notes: this.list() });
    return true;
  }

  /** A check nobody waited for. One per bot and host: the same site twice is one thing to do. */
  note(input: { botId: Id; runId: Id | null; host: string; url: string }): HumanCheckNote {
    const existing = this.notes.find((n) => n.botId === input.botId && n.host === input.host);
    if (existing) return existing;
    const note: HumanCheckNote = { id: `hcn_${randomBytes(8).toString('hex')}`, ...input, at: new Date().toISOString() };
    this.notes = [note, ...this.notes].slice(0, MAX_NOTES);
    this.bus.emit('browser.checkNotes', { notes: this.list() });
    return note;
  }

  private accept(socket: Socket): void {
    let hello = false;
    let asked = false;
    /* A download has one more line to say: where the file is. */
    let more: ((msg: Record<string, unknown> | null) => void) | null = null;
    socket.on('close', () => more?.(null));
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('error', () => undefined);
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > MAX_LINE * 2) return void socket.destroy();
      let at: number;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line) as Record<string, unknown>;
        } catch {
          return void socket.destroy();
        }
        if (!hello) {
          if (msg.type !== 'hello' || typeof msg.token !== 'string' || !sameToken(msg.token, this.opts.token)) return void socket.destroy();
          hello = true;
          continue;
        }
        if (more) {
          more(msg);
          more = null;
          continue;
        }
        if (msg.type === 'download' && !asked && this.opts.downloads) {
          asked = true;
          void this.opts.downloads.take(socket, msg, () => new Promise((r) => (socket.destroyed ? r(null) : (more = r))));
          continue;
        }
        /* One check per connection: the browser opens a new one for each. */
        if (msg.type !== 'check' || asked) return void socket.destroy();
        asked = true;
        void this.check(socket, msg);
      }
    });
  }

  private reply(socket: Socket, msg: Record<string, unknown>): void {
    if (!socket.destroyed) socket.write(`${JSON.stringify(msg)}\n`);
  }

  private async check(socket: Socket, msg: Record<string, unknown>): Promise<void> {
    const botId = typeof msg.botId === 'string' ? msg.botId : '';
    const threadId = typeof msg.threadId === 'string' ? msg.threadId : null;
    const host = cleanHost(msg.host);
    const url = cleanUrl(msg.url);
    if (!botId || !host || !url || (this.opts.isBot && !this.opts.isBot(botId))) {
      this.reply(socket, { type: 'answer', outcome: 'skip' });
      return void socket.end();
    }

    const run = this.resolveRun(botId, threadId);
    if (!run || run.unattended) {
      /* Nobody to wait for: say so at once, and leave the person something to do later. */
      if (run) this.note({ botId, runId: run.runId, host, url });
      this.reply(socket, { type: 'answer', outcome: 'unattended' });
      return void socket.end();
    }

    const waiting = this.help.ask({ botId, runId: run.runId, threadId: run.threadId, reason: checkReason(host), kind: 'human_check', url, host });
    if (!waiting) {
      /* The bot is already waiting on the person for something else; two asks for one browser cannot both be answered. */
      this.reply(socket, { type: 'answer', outcome: 'skip' });
      return void socket.end();
    }
    this.reply(socket, { type: 'waiting' });
    /* The tool call was abandoned (a timeout, a stopped run): the card comes down with it. */
    const gone = (): void => void this.help.cancel(run.runId);
    socket.once('close', gone);
    const answer = await waiting;
    socket.off('close', gone);
    this.reply(socket, { type: 'answer', outcome: answerFor(answer.outcome) });
    socket.end();
  }
}

function sameToken(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= (x[i] as number) ^ (y[i] as number);
  return diff === 0;
}
