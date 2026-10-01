/**
 * The daemon's end of the live browser view (E8.1). Each bot's browser
 * server listens on a local socket (@harness/browser/live); this connects to
 * it when the app wants to watch, relays frames to the window as events, and
 * carries Take Over, Hand Back and the person's input back.
 *
 * One token for the whole daemon, made at start and handed to every browser
 * server it launches (HARNESS_LIVE_TOKEN), so only this daemon can open the
 * side door.
 */

import { randomBytes } from 'node:crypto';
import { connect, type Socket } from 'node:net';
import { defaultProfileDir } from '@harness/browser/config';
import { liveSocketPath, type LiveFrame, type LiveInput } from '@harness/browser/live';
import type { Id } from '@harness/core';
import type { EventBus } from './bus.js';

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
}

/** The profile names a bot's browsers run under: the built-in one, and any browser connector's. */
export type ProfileNames = (botId: Id) => string[];

export class LiveBrowserHub {
  private readonly links = new Map<Id, Link>();

  constructor(
    private readonly bus: Pick<EventBus, 'emit'>,
    private readonly profiles: ProfileNames,
    private readonly opts: { pathFor?: (profile: string) => string; token?: string } = {},
  ) {}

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
    const link: Link = { socket, watchers: 1, lastSent: 0 };
    this.links.set(botId, link);
    this.lines(socket, (m) => {
      if (m.type === 'frame') {
        const now = Date.now();
        if (now - link.lastSent < 1000 / MAX_FPS) return;
        link.lastSent = now;
        const { data, w, h, url, title } = m as unknown as LiveFrame;
        this.bus.emit('browser.frame', { botId, frame: { data, w, h, url, title } });
      } else if (m.type === 'state') {
        this.bus.emit('browser.state', {
          botId,
          control: m.control === 'person' ? 'person' : 'bot',
          url: String(m.url ?? ''),
          running: m.running !== false,
        });
      }
    });
    socket.on('close', () => {
      if (this.links.get(botId) === link) {
        this.links.delete(botId);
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
      this.links.delete(botId);
      link.socket.end(`${JSON.stringify({ type: 'unwatch' })}\n`);
    }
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

  close(): void {
    for (const l of this.links.values()) l.socket.destroy();
    this.links.clear();
  }
}
