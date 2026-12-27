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
 *                   view {width, height} how big the picture is shown, in
 *                                        device pixels: frames are sized to it
 *                   takeover / handback  who drives: the person or the bot
 *                   input {event}        the person's click, key, text, scroll,
 *                                        drag, paste, address or history
 *                   shot {id}            a JPEG of the page now (for the timeline)
 *                   fill {id, login}     type a saved login into the page, if
 *                                        it is the login's site (loginSite.ts)
 *                   hold {id, on}        hold the agent's page actions while a
 *                                        payment card waits (session.ts)
 *                   inspect {id}         the checkout in front: host, total,
 *                                        fields (checkout.ts). No value.
 *                   fillpay {id, payment} fill a saved card or bank account, if
 *                                        the page is the approved host. Never
 *                                        submits.
 *                   window {id, on}      the person's "Open in a window" (on)
 *                                        or "Keep it in the canvas" (off)
 *                   where {id}           who drives, and the page, once
 *                   field {id}           the log-in box the person is in, while
 *                                        they have the browser. Never its value.
 *   browser → app   frame {data, w, h, url, title}
 *                   state {control, url, title, running, window, canWindow}
 *                   windowed {id, ok, text}
 *                   action {tool, label, box, url, at}   what the bot just did
 *                   shot {id, data|null}
 *                   filled {id, ok, text, host}   never the password
 *                   inspected {id, inspection}
 *                   payfilled {id, ok, text, host} never a number
 *
 * THE TOKEN. The daemon hands each browser server a random token in its
 * environment (HARNESS_LIVE_TOKEN); a connection that does not open with it
 * is dropped. Without it, any process of the same user could drive a browser
 * that is signed in to things. The Unix socket is also chmod 600.
 *
 * THE SCREENCAST runs only while someone watches, through CDP's
 * Page.startScreencast on the tab the tools act on. Frames are JPEG, sized to
 * the picture as the window shows it (`view`, in device pixels) -- never
 * past what the page has (a headless browser renders at RENDER_SCALE, see
 * session.ts) and, until a window says, the page's CSS size. So a pane on a
 * Retina screen gets a frame it can show 1:1, and a small pane gets a small
 * one. A frame's `w`/`h` are always the page's CSS size, whatever its pixels:
 * the person's input is mapped onto those, so a sharper frame moves nothing.
 * A page that is not changing sends no frames, so the last one is re-sent
 * every second while watched: a newly attached viewer sees the page soon.
 *
 * WHAT THE BOT DOES is reported the same way and on the same terms: the
 * session tells the channel about each acting tool (a click, typing, a
 * navigation) only while somebody watches, so a run nobody is looking at
 * measures no boxes and sends nothing.
 */

import { createHash } from 'node:crypto';
import type { CheckoutInspection, LivePayment } from './checkout.js';
export type { CheckoutInspection, LivePayment } from './checkout.js';
import { chmodSync, existsSync, unlinkSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CDPSession, Page } from 'playwright-core';
import type { LoginSpot } from './person.api.js';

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
  /** Type a saved login into the current page (session.ts `fillLogin`). Optional: a session without it refuses. */
  fillLogin?(login: LiveLogin): Promise<{ text: string; isError?: boolean; host?: string }>;
  /** The log-in box the person is in on this page (loginField.ts). Never its value. */
  loginSpot?(page: Page): Promise<LoginSpot>;
  /** Take any typed vault password out of text the channel sends (an address that carries it). */
  maskText?(text: string): string;
  /** Boxes a still picture paints over: fields filled from the vault, card fields (session.ts). */
  secretFieldMasks?(page: Page): import('playwright-core').Locator[];
  /** Hold (or let go of) the agent's own page actions while a payment card is waiting (session.ts). */
  setPaymentHold?(on: boolean, id?: string): void;
  /** Whether the document a card was filled into is still open (session.ts `filledPageOpen`). */
  filledPageOpen?(): Promise<boolean>;
  /** The checkout in front, for a payment's approval card (session.ts `inspectCheckout`). */
  inspectCheckout?(): Promise<CheckoutInspection>;
  /** Fill a saved card or bank account into it (session.ts `fillPayment`). */
  fillPayment?(payment: LivePayment): Promise<{ text: string; isError?: boolean; host?: string }>;
  /** Whether the browser has a window on this computer as well as the canvas (session.ts). */
  readonly windowed?: boolean;
  /** Whether "Open in a window" can do anything here. */
  canOpenWindow?(): boolean;
  /** Open it in a window, or keep it in the canvas, at the person's word (session.ts `moveBrowser`). */
  moveBrowser?(toWindow: boolean): Promise<{ text: string; isError?: boolean }>;
}

/**
 * A saved login, sent by the daemon to be typed (`fill`). The only message on
 * this socket that carries a secret, and it flows one way: nothing this
 * channel sends back ever contains it.
 */
export interface LiveLogin {
  site: string;
  includeSubdomains: boolean;
  username: string;
  password: string;
  submit?: boolean;
  /** The person has taken over and filled it themselves. */
  person?: boolean;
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

const HEARTBEAT_MS = 1000;
/** JPEG quality of a live frame. Text on a page is what people read; below ~75 it smears. */
const CAST_QUALITY = 80;

/**
 * How many device pixels a headless browser renders per CSS pixel. Set as a
 * launch switch (session.ts), not as Playwright's deviceScaleFactor: the page
 * keeps devicePixelRatio 1, so its layout, the images it loads and the
 * screenshots the bot sees are what they were -- only the compositor draws
 * finer, which is what the screencast copies.
 */
export const RENDER_SCALE = 2;

/** How big the window shows the picture, in device pixels. */
export interface LiveView {
  width: number;
  height: number;
}

/** Frame sizes move in steps this big, so dragging a pane edge does not restart the screencast every pixel. */
const CAST_STEP = 160;
const CAST_MIN = { width: 480, height: 320 };

/**
 * The largest frame the screencast may send (its maxWidth/maxHeight; it keeps
 * the page's aspect inside them). The biggest view any watcher asked for,
 * rounded up to a step, never past the pixels the page has; with no view yet,
 * the page's CSS size -- what the pane was always sent.
 */
export function castSize(views: Iterable<LiveView>, page: LiveView, scale = RENDER_SCALE): { maxWidth: number; maxHeight: number } {
  let width = 0;
  let height = 0;
  for (const v of views) {
    if (Number.isFinite(v.width)) width = Math.max(width, v.width);
    if (Number.isFinite(v.height)) height = Math.max(height, v.height);
  }
  const capW = Math.round(page.width * scale);
  const capH = Math.round(page.height * scale);
  if (width <= 0 || height <= 0) return { maxWidth: Math.min(page.width, capW), maxHeight: Math.min(page.height, capH) };
  const up = (n: number, min: number, cap: number): number => Math.min(cap, Math.max(min, Math.ceil(n / CAST_STEP) * CAST_STEP));
  return { maxWidth: up(width, CAST_MIN.width, capW), maxHeight: up(height, CAST_MIN.height, capH) };
}

const MAX_LINE = 64 * 1024;

export class LiveChannel {
  private server: Server | null = null;
  private readonly watchers = new Set<Socket>();
  /** What each watcher shows the picture at. */
  private readonly views = new Map<Socket, LiveView>();
  private cdp: { page: Page; session: CDPSession; size: string } | null = null;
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
        let msg: { type?: string; token?: string; event?: LiveInput; id?: string; width?: number; height?: number; login?: LiveLogin; payment?: LivePayment; on?: boolean; hold?: string };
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
      this.views.delete(socket);
      if (this.watchers.size === 0) this.stopCast();
    };
    socket.on('close', gone);
    socket.on('error', gone);
  }

  private async handle(socket: Socket, msg: { type?: string; event?: LiveInput; id?: string; width?: number; height?: number; login?: LiveLogin; payment?: LivePayment; on?: boolean; hold?: string }): Promise<void> {
    switch (msg.type) {
      case 'watch':
        this.watchers.add(socket);
        if (this.last) this.send(socket, { type: 'frame', ...this.last });
        this.session.setActionListener?.((action) => this.broadcast({ type: 'action', ...action }));
        await this.ensureCast();
        return;
      case 'unwatch':
        this.watchers.delete(socket);
        this.views.delete(socket);
        if (this.watchers.size === 0) this.stopCast();
        return;
      case 'view': {
        const width = Number(msg.width);
        const height = Number(msg.height);
        if (!(width > 0 && height > 0 && width <= 16_384 && height <= 16_384)) return;
        this.views.set(socket, { width, height });
        await this.recast();
        return;
      }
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
      case 'fill': {
        const login = msg.login;
        const id = msg.id ?? '';
        const valid =
          login && typeof login.site === 'string' && typeof login.username === 'string' && typeof login.password === 'string' && login.password.length > 0;
        if (!valid || !this.session.fillLogin) {
          this.send(socket, { type: 'filled', id, ok: false, text: 'This browser cannot type a saved login.' });
          return;
        }
        const out = await this.session.fillLogin({
          site: login.site,
          includeSubdomains: login.includeSubdomains === true,
          username: login.username,
          password: login.password,
          submit: login.submit === true,
          person: login.person === true,
        }).catch(() => ({ text: 'The sign-in form could not be filled.', isError: true as const }));
        const text = this.mask(out.text);
        this.send(socket, { type: 'filled', id, ok: out.isError !== true, text, host: 'host' in out ? out.host ?? null : null });
        return;
      }
      case 'where':
        this.send(socket, { type: 'where', id: msg.id ?? '', ...(await this.stateNow()) });
        return;
      case 'field': {
        /* Only for the person's own hands: an agent has no use for where the password box is. */
        const page = this.session.control === 'person' ? this.session.activePage() : null;
        const at = page ? await this.session.loginSpot?.(page).catch(() => null) : null;
        this.send(socket, { type: 'field', id: msg.id ?? '', url: page?.mainFrame().url() ?? '', ...(at ?? { kind: null, box: null, asking: false }) });
        return;
      }
      case 'inspect': {
        const id = msg.id ?? '';
        if (!this.session.inspectCheckout) {
          this.send(socket, { type: 'inspected', id, inspection: { ok: false, host: '', page: '', reason: 'This browser cannot read a checkout.', amount: null, needsCvc: false, fields: [] } });
          return;
        }
        const inspection = await this.session.inspectCheckout().catch(
          (): CheckoutInspection => ({ ok: false, host: '', page: '', reason: 'The checkout page could not be read.', amount: null, needsCvc: false, fields: [] }),
        );
        this.send(socket, { type: 'inspected', id, inspection: { ...inspection, reason: inspection.reason === null ? null : this.mask(inspection.reason) } });
        return;
      }
      case 'filledcheck': {
        const open = this.session.filledPageOpen ? await this.session.filledPageOpen().catch(() => true) : null;
        this.send(socket, { type: 'filledstate', id: msg.id ?? '', open });
        return;
      }
      case 'hold': {
        this.session.setPaymentHold?.(msg.on === true, typeof msg.hold === 'string' && msg.hold ? msg.hold : undefined);
        this.send(socket, { type: 'held', id: msg.id ?? '', ok: Boolean(this.session.setPaymentHold) });
        return;
      }
      case 'fillpay': {
        const id = msg.id ?? '';
        const pay = msg.payment;
        const valid = pay && typeof pay.host === 'string' && pay.host.length > 0 && typeof pay.page === 'string' && pay.page.length > 0 && (pay.card || pay.bank);
        if (!valid || !this.session.fillPayment) {
          this.send(socket, { type: 'payfilled', id, ok: false, text: 'This browser cannot fill a saved card or bank account.' });
          return;
        }
        const out = await this.session.fillPayment(pay).catch(() => ({ text: 'The checkout could not be filled.', isError: true as const }));
        this.send(socket, { type: 'payfilled', id, ok: out.isError !== true, text: this.mask(out.text), host: 'host' in out ? out.host ?? null : null });
        return;
      }
      case 'window': {
        const id = msg.id ?? '';
        if (!this.session.moveBrowser) {
          this.send(socket, { type: 'windowed', id, ok: false, text: 'This browser stays in the canvas.' });
          return;
        }
        const out = await this.session.moveBrowser(msg.on === true).catch(() => ({ text: 'The browser could not be moved.', isError: true as const }));
        this.send(socket, { type: 'windowed', id, ok: out.isError !== true, text: this.mask(out.text) });
        /* A relaunch is a new page: follow it now rather than at the next poll, and say where it is. */
        if (this.watchers.size) await this.follow();
        this.broadcast({ type: 'state', ...(await this.stateNow()) });
        return;
      }
      case 'shot': {
        const page = this.session.activePage();
        let data: string | null = null;
        if (page) {
          data = await page
            .screenshot({ type: 'jpeg', quality: 55, timeout: 5_000, ...(this.session.secretFieldMasks ? { mask: this.session.secretFieldMasks(page) } : {}) })
            .then((b) => b.toString('base64'))
            .catch(() => null);
        }
        this.send(socket, { type: 'shot', id: msg.id ?? '', data });
        return;
      }
      default:
    }
  }

  /**
   * Who drives, and where. The title lets the daemon tell a bot what page it
   * was handed back on; `window` and `canWindow` let the canvas say whether
   * the browser also has a window on this computer, and offer one.
   */
  private async stateNow(): Promise<{ control: 'bot' | 'person'; url: string; title: string; running: boolean; window: boolean; canWindow: boolean }> {
    const page = this.session.activePage();
    const title = page ? await page.title().catch(() => '') : '';
    return {
      control: this.session.control,
      url: this.mask(page?.url() ?? ''),
      title: this.mask(title),
      running: page !== null,
      window: this.session.windowed === true,
      canWindow: this.session.canOpenWindow?.() ?? false,
    };
  }

  private mask(text: string): string {
    return this.session.maskText ? this.session.maskText(text) : text;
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
      const size = this.castParams(page);
      session.on('Page.screencastFrame', (f: { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } }) => {
        void session.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
        void page
          .title()
          .catch(() => '')
          .then((title) => {
            this.last = { data: f.data, w: f.metadata.deviceWidth, h: f.metadata.deviceHeight, url: this.mask(page.url()), title: this.mask(title) };
            this.broadcast({ type: 'frame', ...this.last });
          });
      });
      await session.send('Page.startScreencast', { format: 'jpeg', quality: CAST_QUALITY, ...size, everyNthFrame: 1 });
      this.cdp = { page, session, size: JSON.stringify(size) };
      this.broadcast({ type: 'state', ...(await this.stateNow()) });
    } catch {
      this.cdp = null;
    }
  }

  /** The screencast's frame size for this page, from the views of those watching. */
  private castParams(page: Page): { maxWidth: number; maxHeight: number } {
    const css = page.viewportSize() ?? { width: 1280, height: 900 };
    const views = [...this.views].filter(([s]) => this.watchers.has(s)).map(([, v]) => v);
    return castSize(views, css);
  }

  /** A watcher's view changed: restart the screencast at the new size, if it is a new size. */
  private async recast(): Promise<void> {
    const c = this.cdp;
    if (!c || c.page.isClosed()) return;
    const size = this.castParams(c.page);
    const key = JSON.stringify(size);
    if (key === c.size) return;
    c.size = key;
    try {
      await c.session.send('Page.stopScreencast');
      await c.session.send('Page.startScreencast', { format: 'jpeg', quality: CAST_QUALITY, ...size, everyNthFrame: 1 });
    } catch {
      /* the tab went; follow() picks up the next one at the new size */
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
