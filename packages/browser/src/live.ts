/**
 * The live channel (E8.1): the app watching a bot's browser, and taking it
 * over.
 *
 * The browser server is an MCP process the engine talks to over stdio, so the
 * daemon has no handle on its page. This is the side door: a local socket
 * (a Unix socket, or a named pipe on Windows) that the DAEMON connects to --
 * never anything on the network -- speaking one JSON object per line.
 *
 *   app → browser   hello {token}        first, or the connection is closed
 *                   watch / unwatch      start or stop the screencast
 *                   takeover / handback  who drives: the person or the bot
 *                   input {event}        the person's click, key, text, scroll
 *                   shot {id}            a JPEG of the page now (for the timeline)
 *   browser → app   frame {data, w, h, url, title}
 *                   state {control, url, title}
 *                   shot {id, data|null}
 *
 * THE TOKEN. The daemon hands each browser server a random token in its
 * environment (HARNESS_LIVE_TOKEN); a connection that does not open with it
 * is dropped. Without it, any process of the same user could drive a browser
 * that is signed in to things. The Unix socket is also chmod 600.
 *
 * THE SCREENCAST runs only while someone watches, through CDP's
 * Page.startScreencast on the tab the tools act on; frames are JPEG and
 * capped at 1280 wide. A page that is not changing sends no frames, so the
 * last one is re-sent every 200 ms while watched: the pane stays at 5 fps and
 * a newly attached viewer sees the page at once.
 */

import { createHash } from 'node:crypto';
import { chmodSync, existsSync, unlinkSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CDPSession, Page } from 'playwright-core';

/** What the channel needs of a session. An interface, so this module carries no page scripts with it. */
export interface LiveSession {
  readonly control: 'bot' | 'person';
  setControl(who: 'bot' | 'person'): void;
  activePage(): Page | null;
}

/** Where a profile's live socket is. Short and in the temp dir: macOS caps a socket path at 104 bytes. */
export function liveSocketPath(userDataDir: string): string {
  const id = createHash('sha256').update(userDataDir).digest('hex').slice(0, 16);
  return process.platform === 'win32' ? `\\\\.\\pipe\\harness-browser-${id}` : join(tmpdir(), `hb-${id}.sock`);
}

export type LiveInput =
  | { kind: 'click'; x: number; y: number }
  | { kind: 'key'; key: string }
  | { kind: 'type'; text: string }
  | { kind: 'scroll'; dy: number };

export interface LiveFrame {
  data: string;
  w: number;
  h: number;
  url: string;
  title: string;
}

const HEARTBEAT_MS = 200;
const MAX_LINE = 64 * 1024;

export class LiveChannel {
  private server: Server | null = null;
  private readonly watchers = new Set<Socket>();
  private cdp: { page: Page; session: CDPSession } | null = null;
  private last: LiveFrame | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly session: LiveSession,
    private readonly path: string,
    private readonly token: string,
  ) {}

  async start(): Promise<void> {
    if (process.platform !== 'win32' && existsSync(this.path)) {
      try {
        unlinkSync(this.path);
      } catch {
        /* another live process owns it; listen will say so */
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
    this.stopCast();
    for (const s of this.watchers) s.destroy();
    this.watchers.clear();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
    this.server = null;
  }

  private accept(socket: Socket): void {
    let hello = false;
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > MAX_LINE * 4) {
        socket.destroy();
        return;
      }
      let at: number;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        let msg: { type?: string; token?: string; event?: LiveInput; id?: string };
        try {
          msg = JSON.parse(line) as typeof msg;
        } catch {
          socket.destroy();
          return;
        }
        if (!hello) {
          if (msg.type !== 'hello' || msg.token !== this.token) {
            socket.destroy();
            return;
          }
          hello = true;
          this.send(socket, { type: 'state', ...this.stateNow() });
          continue;
        }
        void this.handle(socket, msg);
      }
    });
    const gone = (): void => {
      this.watchers.delete(socket);
      if (this.watchers.size === 0) this.stopCast();
    };
    socket.on('close', gone);
    socket.on('error', gone);
  }

  private async handle(socket: Socket, msg: { type?: string; event?: LiveInput; id?: string }): Promise<void> {
    switch (msg.type) {
      case 'watch':
        this.watchers.add(socket);
        if (this.last) this.send(socket, { type: 'frame', ...this.last });
        await this.ensureCast();
        return;
      case 'unwatch':
        this.watchers.delete(socket);
        if (this.watchers.size === 0) this.stopCast();
        return;
      case 'takeover':
      case 'handback':
        this.session.setControl(msg.type === 'takeover' ? 'person' : 'bot');
        this.broadcast({ type: 'state', ...this.stateNow() });
        return;
      case 'input':
        if (this.session.control === 'person' && msg.event) await this.input(msg.event);
        return;
      case 'shot': {
        const page = this.session.activePage();
        let data: string | null = null;
        if (page) {
          data = await page
            .screenshot({ type: 'jpeg', quality: 55, timeout: 5_000 })
            .then((b) => b.toString('base64'))
            .catch(() => null);
        }
        this.send(socket, { type: 'shot', id: msg.id ?? '', data });
        return;
      }
      default:
    }
  }

  private stateNow(): { control: 'bot' | 'person'; url: string; running: boolean } {
    const page = this.session.activePage();
    return { control: this.session.control, url: page?.url() ?? '', running: page !== null };
  }

  /** Screencast the active tab; follow it when the tools switch tabs or the browser starts. */
  private async ensureCast(): Promise<void> {
    if (this.watchers.size === 0) return;
    this.heartbeat ??= setInterval(() => {
      if (this.last && this.watchers.size) this.broadcast({ type: 'frame', ...this.last });
    }, HEARTBEAT_MS);
    this.poll ??= setInterval(() => void this.follow(), 500);
    await this.follow();
  }

  private async follow(): Promise<void> {
    const page = this.session.activePage();
    if (!page || page.isClosed()) {
      if (this.cdp) await this.detach();
      return;
    }
    if (this.cdp?.page === page) return;
    await this.detach();
    try {
      const session = await page.context().newCDPSession(page);
      session.on('Page.screencastFrame', (f: { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } }) => {
        void session.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
        void page
          .title()
          .catch(() => '')
          .then((title) => {
            this.last = { data: f.data, w: f.metadata.deviceWidth, h: f.metadata.deviceHeight, url: page.url(), title };
            this.broadcast({ type: 'frame', ...this.last });
          });
      });
      await session.send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: 1280, maxHeight: 1280, everyNthFrame: 1 });
      this.cdp = { page, session };
      this.broadcast({ type: 'state', ...this.stateNow() });
    } catch {
      this.cdp = null;
    }
  }

  private async detach(): Promise<void> {
    const c = this.cdp;
    this.cdp = null;
    if (!c) return;
    await c.session.send('Page.stopScreencast').catch(() => undefined);
    await c.session.detach().catch(() => undefined);
  }

  private stopCast(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.poll) clearInterval(this.poll);
    this.heartbeat = null;
    this.poll = null;
    void this.detach();
  }

  /** The person's input, in page coordinates (the pane sends coordinates on the frame it shows). */
  private async input(e: LiveInput): Promise<void> {
    const page = this.session.activePage();
    if (!page) return;
    try {
      if (e.kind === 'click') {
        /* Frames report the page's CSS size (w, h); the pane scales its click into that. */
        await page.mouse.click(e.x, e.y);
      } else if (e.kind === 'key') {
        await page.keyboard.press(e.key);
      } else if (e.kind === 'type') {
        await page.keyboard.type(e.text.slice(0, 2000));
      } else if (e.kind === 'scroll') {
        await page.mouse.wheel(0, Math.max(-5000, Math.min(5000, e.dy)));
      }
    } catch {
      /* the page moved under the click; the next frame shows where it is */
    }
  }

  private send(socket: Socket, msg: unknown): void {
    if (!socket.destroyed) socket.write(`${JSON.stringify(msg)}\n`);
  }

  private broadcast(msg: unknown): void {
    for (const s of this.watchers) this.send(s, msg);
  }
}
