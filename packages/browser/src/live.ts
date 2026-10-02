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
 *                   input {event}        the person's click, key, text, scroll,
 *                                        drag, paste, address or history
 *                   shot {id}            a JPEG of the page now (for the timeline)
 *   browser → app   frame {data, w, h, url, title}
 *                   state {control, url, title, running}
 *                   action {tool, label, box, url, at}   what the bot just did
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
 *
 * WHAT THE BOT DOES is reported the same way and on the same terms: the
 * session tells the channel about each acting tool (a click, typing, a
 * navigation) only while somebody watches, so a run nobody is looking at
 * measures no boxes and sends nothing.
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
  /**
   * Hear about each acting tool as it lands, or stop hearing (null). Set while
   * somebody watches and cleared when the last watcher goes, so the session
   * measures nothing for a run nobody is looking at. Optional: a session that
   * cannot report simply shows no actions.
   */
  setActionListener?(listener: ((action: LiveAction) => void) | null): void;
}

/** Where a profile's live socket is. Short and in the temp dir: macOS caps a socket path at 104 bytes. */
export function liveSocketPath(userDataDir: string): string {
  const id = createHash('sha256').update(userDataDir).digest('hex').slice(0, 16);
  return process.platform === 'win32' ? `\\\\.\\pipe\\harness-browser-${id}` : join(tmpdir(), `hb-${id}.sock`);
}

/*
 * Mirrors of `KeyModifier`, `PagePoint`, `LiveBrowserInput` and `BrowserAction`
 * in @harness/core (protocol.ts, canvas.ts). This package does not depend on
 * core -- it ships as its own MCP server -- so the shapes are written out here
 * and the daemon assigns one to the other, which is where a drift would fail
 * to compile (rpcBrowser.ts, liveBrowser.ts).
 */
export type LiveModifier = 'Alt' | 'Control' | 'Meta' | 'Shift';
export interface LivePoint {
  x: number;
  y: number;
}

/** The person's input, in the page's CSS pixels. Validated by the daemon before it gets here. */
export type LiveInput =
  | { kind: 'click'; x: number; y: number; button?: 'left' | 'right' | 'middle'; clicks?: 1 | 2; modifiers?: LiveModifier[] }
  | { kind: 'key'; key: string; modifiers?: LiveModifier[] }
  | { kind: 'type'; text: string }
  | { kind: 'scroll'; dy: number; dx?: number }
  | { kind: 'drag'; from: LivePoint; to: LivePoint }
  | { kind: 'paste'; text: string }
  | { kind: 'navigate'; url: string }
  | { kind: 'history'; action: 'back' | 'forward' | 'reload' };

/** What the bot just did, for the live view to draw. `box` is in the page's CSS pixels. */
export interface LiveAction {
  tool: string;
  label: string;
  box: { x: number; y: number; w: number; h: number } | null;
  url: string;
  at: string;
}

/** The most text one `type` or `paste` puts on the page. The daemon refuses more; this is the backstop. */
export const MAX_LIVE_TEXT = 2000;
/** How far one wheel event may scroll, either way. */
const MAX_SCROLL = 5000;
/** Mouse moves in a drag, so a slider or a drop target sees the pointer travel rather than jump. */
const DRAG_STEPS = 12;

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
  /**
   * The person's inputs, one after another. Each socket line is handled as it
   * arrives, and a drag is five awaits long: without a queue a click sent
   * during it would land between the press and the release.
   */
  private inputs: Promise<void> = Promise.resolve();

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
          void this.stateNow().then((state) => this.send(socket, { type: 'state', ...state }));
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
        this.session.setActionListener?.((action) => this.broadcast({ type: 'action', ...action }));
        await this.ensureCast();
        return;
      case 'unwatch':
        this.watchers.delete(socket);
        if (this.watchers.size === 0) this.stopCast();
        return;
      case 'takeover':
      case 'handback':
        this.session.setControl(msg.type === 'takeover' ? 'person' : 'bot');
        this.broadcast({ type: 'state', ...(await this.stateNow()) });
        return;
      case 'input': {
        const event = msg.event;
        if (this.session.control !== 'person' || !event) return;
        const next = this.inputs.then(() => this.input(event));
        this.inputs = next;
        await next;
        return;
      }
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

  /** Who drives, and where. The title lets the daemon tell a bot what page it was handed back on. */
  private async stateNow(): Promise<{ control: 'bot' | 'person'; url: string; title: string; running: boolean }> {
    const page = this.session.activePage();
    const title = page ? await page.title().catch(() => '') : '';
    return { control: this.session.control, url: page?.url() ?? '', title, running: page !== null };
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
      this.broadcast({ type: 'state', ...(await this.stateNow()) });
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
    this.session.setActionListener?.(null);
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.poll) clearInterval(this.poll);
    this.heartbeat = null;
    this.poll = null;
    void this.detach();
  }

  /**
   * The person's input, in page coordinates (the pane sends coordinates on the
   * frame it shows, and frames report the page's CSS size). The daemon has
   * already refused anything malformed or dangerous (rpcBrowser.ts); the
   * clamps here are the backstop for a client that skipped it.
   */
  private async input(e: LiveInput): Promise<void> {
    const page = this.session.activePage();
    if (!page) return;
    try {
      switch (e.kind) {
        case 'click': {
          const mods = e.modifiers ?? [];
          /* Mouse calls take no modifiers: hold the keys down round the click, and always let go. */
          for (const m of mods) await page.keyboard.down(m);
          try {
            await page.mouse.click(e.x, e.y, { button: e.button ?? 'left', clickCount: e.clicks === 2 ? 2 : 1 });
          } finally {
            for (const m of [...mods].reverse()) await page.keyboard.up(m).catch(() => undefined);
          }
          return;
        }
        case 'key':
          await page.keyboard.press(keyChord(e.key, e.modifiers));
          return;
        case 'type':
          await page.keyboard.type(e.text.slice(0, MAX_LIVE_TEXT));
          return;
        case 'paste':
          /* One insertion, like a real paste: no key events per character, so a page's autocomplete is not set off forty times. */
          await page.keyboard.insertText(e.text.slice(0, MAX_LIVE_TEXT));
          return;
        case 'scroll':
          await page.mouse.wheel(clamp(e.dx ?? 0, MAX_SCROLL), clamp(e.dy, MAX_SCROLL));
          return;
        case 'drag':
          await page.mouse.move(e.from.x, e.from.y);
          await page.mouse.down();
          try {
            await page.mouse.move(e.to.x, e.to.y, { steps: DRAG_STEPS });
          } finally {
            await page.mouse.up().catch(() => undefined);
          }
          return;
        case 'navigate': {
          /* http(s) only, whatever the daemon let through. The domain list is the bot's, not the person's: see session.ts. */
          const url = new URL(e.url);
          if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
          console.error(`[harness-browser] the person opened ${url.host}`);
          await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
          return;
        }
        case 'history':
          if (e.action === 'back') await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 });
          else if (e.action === 'forward') await page.goForward({ waitUntil: 'domcontentloaded', timeout: 15_000 });
          else await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 });
          return;
        default:
      }
    } catch {
      /* the page moved under the click, or the address did not load; the next frame shows where it is */
    }
  }

  private send(socket: Socket, msg: unknown): void {
    if (!socket.destroyed) socket.write(`${JSON.stringify(msg)}\n`);
  }

  private broadcast(msg: unknown): void {
    for (const s of this.watchers) this.send(s, msg);
  }
}

function clamp(n: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, n));
}

/** Playwright's chord form, `Control+Shift+a`, from a key and the modifiers held with it. */
export function keyChord(key: string, modifiers: readonly LiveModifier[] = []): string {
  return modifiers.length ? `${modifiers.join('+')}+${key}` : key;
}
