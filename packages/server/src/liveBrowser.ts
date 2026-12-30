/**
 * The daemon's end of the live browser view (E8.1). Each bot's browser
 * server listens on a local socket (@harness/browser/live); this connects to
 * it when the app wants to watch, relays frames to the window as events, and
 * carries Take Over, Hand Back and the person's input back.
 *
 * One token for the whole daemon, made at start and handed to every browser
 * server it launches (HARNESS_LIVE_TOKEN), so only this daemon can open the
 * side door.
 *
 * Also relayed: what the bot just did (`browser.action`, B1), sent by the
 * browser only while this hub watches it. And the hub keeps who drives each
 * watched browser, which is how a bot's request for help (browserHelp.ts)
 * learns that the person took over and then handed back.
 */

import { randomBytes } from 'node:crypto';
import { connect, type Socket } from 'node:net';
import { defaultProfileDir } from '@harness/browser/config';
import { liveSocketPath, type CheckoutInspection, type LiveAction, type LiveFrame, type LiveInput, type LiveLogin, type LivePayment } from '@harness/browser/live';
import type { BrowserAction, Id, LiveBrowserInput } from '@harness/core';
import { BrowserHelpDesk } from './browserHelp.js';
import type { EventBus } from './bus.js';

/*
 * The browser package mirrors core's shapes rather than importing them; these
 * two lines are where a drift between the copies stops compiling.
 */
const _sameInput = (e: LiveBrowserInput): LiveInput => e;
const _sameAction = (a: LiveAction): BrowserAction => a;
void _sameInput;
void _sameAction;

/** Who drives a watched browser, and where it is. */
export interface DriverState {
  control: 'bot' | 'person';
  url: string;
  title: string;
}

const TOKEN = randomBytes(24).toString('hex');

/** The token the browser servers this daemon starts are given. */
export function liveToken(): string {
  return TOKEN;
}

/** At most this many frames a second reach the window per bot. */
const MAX_FPS = 8;

interface Link {
  socket: Socket;
  watchers: number;
  lastSent: number;
  /** The newest frame held back by MAX_FPS, sent when the window allows: the last picture of a page that stopped is never lost. */
  held: LiveFrame | null;
  timer: ReturnType<typeof setTimeout> | null;
}

/** The largest picture, in device pixels, a window may ask frames to be sized for. */
const MAX_VIEW = 8192;

/** The profile names a bot's browsers run under: the built-in one, and any browser connector's. */
export type ProfileNames = (botId: Id) => string[];

export class LiveBrowserHub {
  private readonly links = new Map<Id, Link>();
  /** The last state each watched browser reported. Gone when the link closes. */
  private readonly drivers = new Map<Id, DriverState>();
  private readonly controlListeners = new Set<(botId: Id, state: DriverState) => void>();
  /** Bots' requests for the person to drive (B2). One desk for the daemon, like this hub. */
  readonly help: BrowserHelpDesk;

  constructor(
    private readonly bus: Pick<EventBus, 'emit'>,
    private readonly profiles: ProfileNames,
    private readonly opts: { pathFor?: (profile: string) => string; token?: string; helpTtlMs?: number } = {},
  ) {
    this.help = new BrowserHelpDesk(bus, this, opts.helpTtlMs === undefined ? {} : { ttlMs: opts.helpTtlMs });
  }

  /** Who drives a bot's browser, as far as a watch has told us. Null when nobody watches it. */
  driver(botId: Id): DriverState | null {
    return this.drivers.get(botId) ?? null;
  }

  /** Hear each change of driver (and the page at that moment). Returns the way to stop. */
  onControl(listener: (botId: Id, state: DriverState) => void): () => void {
    this.controlListeners.add(listener);
    return () => this.controlListeners.delete(listener);
  }

  /** The folders its browsers keep their log-ins and history in. */
  folders(botId: Id): string[] {
    return this.profiles(botId).map((p) => defaultProfileDir(p));
  }

  private paths(botId: Id): string[] {
    const pathFor = this.opts.pathFor ?? ((p: string) => liveSocketPath(defaultProfileDir(p)));
    return this.profiles(botId).map(pathFor);
  }

  /** Open a connection to the first of a bot's browsers that answers. */
  private open(botId: Id): Promise<Socket | null> {
    const tryAt = async (paths: string[]): Promise<Socket | null> => {
      for (const path of paths) {
        const s = await new Promise<Socket | null>((resolve) => {
          const sock = connect(path);
          const t = setTimeout(() => {
            sock.destroy();
            resolve(null);
          }, 1500);
          sock.once('connect', () => {
            clearTimeout(t);
            resolve(sock);
          });
          sock.once('error', () => {
            clearTimeout(t);
            resolve(null);
          });
        });
        if (s) {
          s.write(`${JSON.stringify({ type: 'hello', token: this.opts.token ?? TOKEN })}\n`);
          return s;
        }
      }
      return null;
    };
    return tryAt(this.paths(botId));
  }

  /** Whether a bot has a browser open right now. Asks its socket, and says nothing to it. */
  async isOpen(botId: Id): Promise<boolean> {
    if (this.links.has(botId)) return true;
    const socket = await this.open(botId);
    socket?.on('error', () => undefined);
    socket?.end();
    return socket !== null;
  }

  private lines(socket: Socket, on: (msg: Record<string, unknown>) => void): void {
    let buf = '';
    socket.setEncoding('utf8');
    socket.on('data', (c: string) => {
      buf += c;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        try {
          on(JSON.parse(buf.slice(0, i)) as Record<string, unknown>);
        } catch {
          /* a torn line from a dying process */
        }
        buf = buf.slice(i + 1);
      }
    });
  }

  /** Start relaying a bot's browser. False when it has no browser running. */
  async watch(botId: Id): Promise<boolean> {
    const existing = this.links.get(botId);
    if (existing && !existing.socket.destroyed) {
      existing.watchers += 1;
      return true;
    }
    const socket = await this.open(botId);
    if (!socket) return false;
    const link: Link = { socket, watchers: 1, lastSent: 0, held: null, timer: null };
    this.links.set(botId, link);
    const emit = (f: LiveFrame): void => {
      link.lastSent = Date.now();
      link.held = null;
      const { data, w, h, url, title } = f;
      this.bus.emit('browser.frame', { botId, frame: { data, w, h, url, title } });
    };
    this.lines(socket, (m) => {
      if (m.type === 'frame') {
        const frame = m as unknown as LiveFrame;
        const wait = link.lastSent + 1000 / MAX_FPS - Date.now();
        if (wait <= 0 && !link.timer) return emit(frame);
        link.held = frame;
        link.timer ??= setTimeout(() => {
          link.timer = null;
          if (link.held && this.links.get(botId) === link) emit(link.held);
        }, Math.max(0, wait));
      } else if (m.type === 'state') {
        const control = m.control === 'person' ? 'person' : 'bot';
        const state: DriverState = { control, url: String(m.url ?? ''), title: String(m.title ?? '') };
        const before = this.drivers.get(botId)?.control;
        this.drivers.set(botId, state);
        this.bus.emit('browser.state', { botId, control, url: state.url, running: m.running !== false, window: m.window === true, canWindow: m.canWindow === true });
        if (before !== control) for (const l of this.controlListeners) l(botId, state);
      } else if (m.type === 'action') {
        const { tool, label, box, url, at } = m as unknown as LiveAction;
        if (typeof tool !== 'string' || typeof label !== 'string') return;
        this.bus.emit('browser.action', { botId, action: { tool, label, box: box ?? null, url: String(url ?? ''), at: String(at ?? '') } });
      }
    });
    socket.on('close', () => {
      if (link.timer) clearTimeout(link.timer);
      if (this.links.get(botId) === link) {
        this.links.delete(botId);
        this.drivers.delete(botId);
        this.bus.emit('browser.state', { botId, control: 'bot', url: '', running: false });
      }
    });
    socket.write(`${JSON.stringify({ type: 'watch' })}\n`);
    return true;
  }

  unwatch(botId: Id): void {
    const link = this.links.get(botId);
    if (!link) return;
    link.watchers -= 1;
    if (link.watchers <= 0) {
      if (link.timer) clearTimeout(link.timer);
      this.links.delete(botId);
      this.drivers.delete(botId);
      link.socket.end(`${JSON.stringify({ type: 'unwatch' })}\n`);
    }
  }

  /**
   * How big the window shows the picture, in device pixels, so the browser
   * sizes its frames to it (live.ts, castSize). Only over a watched link.
   */
  view(botId: Id, width: number, height: number): boolean {
    const link = this.links.get(botId);
    if (!link) return false;
    const fit = (n: number): number => Math.round(Math.min(MAX_VIEW, Math.max(1, n)));
    link.socket.write(`${JSON.stringify({ type: 'view', width: fit(width), height: fit(height) })}\n`);
    return true;
  }

  /** Take Over or Hand Back. Only over a link the window is watching through. */
  control(botId: Id, action: 'takeover' | 'handback'): boolean {
    const link = this.links.get(botId);
    if (!link) return false;
    link.socket.write(`${JSON.stringify({ type: action })}\n`);
    return true;
  }

  input(botId: Id, event: LiveInput): boolean {
    const link = this.links.get(botId);
    if (!link) return false;
    link.socket.write(`${JSON.stringify({ type: 'input', event })}\n`);
    return true;
  }

  /** One question on a connection of its own, and its answer. Null when the bot has no browser, or it does not say. */
  private async once(botId: Id, type: string, timeoutMs = 3_000): Promise<Record<string, unknown> | null> {
    const socket = await this.open(botId);
    if (!socket) return null;
    const id = randomBytes(6).toString('hex');
    return new Promise((resolve) => {
      const done = (r: Record<string, unknown> | null): void => {
        clearTimeout(t);
        socket.destroy();
        resolve(r);
      };
      const t = setTimeout(() => done(null), timeoutMs);
      this.lines(socket, (m) => {
        if (m.type === type && m.id === id) done(m);
      });
      socket.on('error', () => done(null));
      socket.write(`${JSON.stringify({ type, id })}\n`);
    });
  }

  /** The page a bot's browser is on, and who has it. */
  async where(botId: Id): Promise<DriverState | null> {
    const m = await this.once(botId, 'where');
    return m ? { control: m.control === 'person' ? 'person' : 'bot', url: String(m.url ?? ''), title: String(m.title ?? '') } : null;
  }

  /** The log-in box the person is in, in a browser they have taken over. */
  async field(botId: Id): Promise<{ url: string; kind: 'username' | 'password' | null; box: { x: number; y: number; w: number; h: number } | null; asking: boolean } | null> {
    const m = await this.once(botId, 'field');
    if (!m) return null;
    const b = m.box as Record<string, unknown> | null;
    const n = (v: unknown): number => (Number.isFinite(v) ? Number(v) : 0);
    return { url: String(m.url ?? ''), kind: m.kind === 'username' || m.kind === 'password' ? m.kind : null, box: b ? { x: n(b.x), y: n(b.y), w: n(b.w), h: n(b.h) } : null, asking: m.asking === true };
  }

  /** A JPEG of a bot's browser now, for the run's timeline. Null when there is none. */
  async shot(botId: Id, timeoutMs = 4000): Promise<Buffer | null> {
    const socket = await this.open(botId);
    if (!socket) return null;
    const id = randomBytes(6).toString('hex');
    return new Promise((resolve) => {
      const done = (b: Buffer | null): void => {
        clearTimeout(t);
        socket.destroy();
        resolve(b);
      };
      const t = setTimeout(() => done(null), timeoutMs);
      this.lines(socket, (m) => {
        if (m.type === 'shot' && m.id === id) done(typeof m.data === 'string' && m.data ? Buffer.from(m.data, 'base64') : null);
      });
      socket.on('error', () => done(null));
      socket.write(`${JSON.stringify({ type: 'shot', id })}\n`);
    });
  }

  /**
   * Type a saved login into a bot's browser (logins.ts, loginTools.ts). A
   * connection of its own, like `shot`: one message down with the login, one
   * answer back with a sentence. The browser checks the page is the login's
   * site before it types anything (browser loginSite.ts); what comes back
   * never carries the password. Null when the bot has no browser running.
   */
  async fill(botId: Id, login: LiveLogin, timeoutMs = 45_000): Promise<{ ok: boolean; text: string; host: string | null } | null> {
    const socket = await this.open(botId);
    if (!socket) return null;
    const id = randomBytes(6).toString('hex');
    return new Promise((resolve) => {
      const done = (r: { ok: boolean; text: string; host: string | null } | null): void => {
        clearTimeout(t);
        socket.destroy();
        resolve(r);
      };
      const t = setTimeout(() => done({ ok: false, text: 'The browser did not answer in time. Look at the page with browser_current before trying again.', host: null }), timeoutMs);
      this.lines(socket, (m) => {
        if (m.type === 'filled' && m.id === id) {
          done({ ok: m.ok === true, text: typeof m.text === 'string' ? m.text : '', host: typeof m.host === 'string' ? m.host : null });
        }
      });
      socket.on('error', () => done(null));
      socket.write(`${JSON.stringify({ type: 'fill', id, login })}\n`);
    });
  }

  /**
   * The checkout page in a bot's browser, as the browser reads it: its host,
   * its total, its fields (browser checkout.ts). For a payment's approval
   * card. Null when the bot has no browser running.
   */
  async inspectCheckout(botId: Id, timeoutMs = 20_000): Promise<CheckoutInspection | null> {
    const socket = await this.open(botId);
    if (!socket) return null;
    const id = randomBytes(6).toString('hex');
    return new Promise((resolve) => {
      const done = (r: CheckoutInspection | null): void => {
        clearTimeout(t);
        socket.destroy();
        resolve(r);
      };
      const t = setTimeout(() => done({ ok: false, host: '', page: '', reason: 'The browser did not answer in time.', amount: null, needsCvc: false, fields: [] }), timeoutMs);
      this.lines(socket, (m) => {
        if (m.type === 'inspected' && m.id === id && m.inspection && typeof m.inspection === 'object') done(m.inspection as CheckoutInspection);
      });
      socket.on('error', () => done(null));
      socket.write(`${JSON.stringify({ type: 'inspect', id })}\n`);
    });
  }

  /**
   * Hold (or let go of) a bot's own page actions while a payment card about
   * its page is waiting (browser session.ts `setPaymentHold`). Best effort:
   * a bot with no browser has nothing to hold. Resolves when answered.
   */
  async holdPayment(botId: Id, on: boolean, hold = 'default', timeoutMs = 5_000): Promise<boolean> {
    const socket = await this.open(botId);
    if (!socket) return false;
    const id = randomBytes(6).toString('hex');
    return new Promise((resolve) => {
      const done = (ok: boolean): void => {
        clearTimeout(t);
        socket.destroy();
        resolve(ok);
      };
      const t = setTimeout(() => done(false), timeoutMs);
      this.lines(socket, (m) => {
        if (m.type === 'held' && m.id === id) done(m.ok === true);
      });
      socket.on('error', () => done(false));
      socket.write(`${JSON.stringify({ type: 'hold', id, on, hold })}\n`);
    });
  }

  /**
   * Whether the document a card was filled into is still open in the bot's
   * browser (session.ts `filledPageOpen`). Null when it cannot be asked.
   */
  async filledPageOpen(botId: Id, timeoutMs = 5_000): Promise<boolean | null> {
    const socket = await this.open(botId);
    if (!socket) return null;
    const id = randomBytes(6).toString('hex');
    return new Promise((resolve) => {
      const done = (v: boolean | null): void => {
        clearTimeout(t);
        socket.destroy();
        resolve(v);
      };
      const t = setTimeout(() => done(null), timeoutMs);
      this.lines(socket, (m) => {
        if (m.type === 'filledstate' && m.id === id) done(typeof m.open === 'boolean' ? m.open : null);
      });
      socket.on('error', () => done(null));
      socket.write(`${JSON.stringify({ type: 'filledcheck', id })}\n`);
    });
  }

  /**
   * The person's "Open in a window" (on) or "Keep it in the canvas" (off) for
   * a bot's browser (browser session.ts `moveBrowser`). A connection of its
   * own, like `fill`: a window is a relaunch, which can take a few seconds.
   * The watchers hear the new state over their own link.
   */
  async window(botId: Id, on: boolean, timeoutMs = 60_000): Promise<{ ok: boolean; text: string }> {
    const socket = await this.open(botId);
    if (!socket) return { ok: false, text: 'The agent’s browser is not open right now.' };
    const id = randomBytes(6).toString('hex');
    return new Promise((resolve) => {
      const done = (r: { ok: boolean; text: string }): void => {
        clearTimeout(t);
        socket.destroy();
        resolve(r);
      };
      const t = setTimeout(() => done({ ok: false, text: 'The browser did not answer in time.' }), timeoutMs);
      this.lines(socket, (m) => {
        if (m.type === 'windowed' && m.id === id) done({ ok: m.ok === true, text: typeof m.text === 'string' ? m.text : '' });
      });
      socket.on('error', () => done({ ok: false, text: 'The agent’s browser closed.' }));
      socket.write(`${JSON.stringify({ type: 'window', id, on })}\n`);
    });
  }

  /**
   * Fill a saved card or bank account into a bot's browser (checkoutTools.ts).
   * The browser checks the page is the approved host before each field and
   * never submits; what comes back is a sentence without a number in it.
   */
  async fillPayment(botId: Id, payment: LivePayment, timeoutMs = 45_000): Promise<{ ok: boolean; text: string; host: string | null } | null> {
    const socket = await this.open(botId);
    if (!socket) return null;
    const id = randomBytes(6).toString('hex');
    return new Promise((resolve) => {
      const done = (r: { ok: boolean; text: string; host: string | null } | null): void => {
        clearTimeout(t);
        socket.destroy();
        resolve(r);
      };
      const t = setTimeout(() => done({ ok: false, text: 'The browser did not answer in time. Look at the page with browser_current before trying again.', host: null }), timeoutMs);
      this.lines(socket, (m) => {
        if (m.type === 'payfilled' && m.id === id) {
          done({ ok: m.ok === true, text: typeof m.text === 'string' ? m.text : '', host: typeof m.host === 'string' ? m.host : null });
        }
      });
      socket.on('error', () => done(null));
      socket.write(`${JSON.stringify({ type: 'fillpay', id, payment })}\n`);
    });
  }

  close(): void {
    for (const l of this.links.values()) l.socket.destroy();
    this.links.clear();
    this.drivers.clear();
  }
}
