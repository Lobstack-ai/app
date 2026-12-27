/**
 * Moving files in from another computer, with nothing to install there.
 *
 * While the person is moving, and only then, this computer answers on its own
 * network with one page. They open it in the other computer's browser, see
 * the same code on both, and say so HERE. Before that the page can send
 * nothing. Then they pick folders there and the browser sends the files.
 *
 * One browser at a time: the first to open the page gets the code, and any
 * other is told somebody is connected already and shown no code. What it says
 * next must carry the secret it was given. Files go only into one folder, are
 * never written over anything, and nothing on the other computer is changed
 * (a web page can't). It is plain HTTP, so passwords are not taken this way:
 * they come from a file opened on this computer (`move.file`).
 */
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, statfs, utimes } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { homedir, hostname, networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { NOT_MOVING, type MoveFrom, type MoveState } from '@harness/core';
import { log } from './logger.js';
import { MOVE_PAGE } from './movePage.js';
import { freeName } from './trash.js';

const PORT = 8723;
const FOLDER = 'From My Old Computer';
/** Nobody touched it for this long: stop listening. */
const IDLE_MS = 30 * 60_000;
const KEEP_FREE = 2 * 1024 ** 3;

/** An address another computer here can reach. Home and office networks first. */
export function hereAddress(all = networkInterfaces()): string | null {
  const v4 = Object.entries(all).flatMap(([name, xs]) => (xs ?? []).filter((x) => x.family === 'IPv4' && !x.internal && !x.address.startsWith('169.254.')).map((x) => ({ name, at: x.address })));
  const rank = (x: { name: string; at: string }): number => (/^(docker|br-|veth|virbr|vmnet|vboxnet|utun|tun|tailscale|vEthernet)/i.test(x.name) ? 9 : x.at.startsWith('192.168.') ? 0 : x.at.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(x.at) ? 2 : 5);
  return v4.sort((a, b) => rank(a) - rank(b))[0]?.at ?? null;
}

/** Where a file goes under the folder, or null for a path that isn't one. Names Windows can't have are changed, not lost. */
export function safePath(rel: string): string[] | null {
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0 || parts.length > 40 || parts.some((p) => p === '..' || p === '.')) return null;
  return parts.map((p) => {
    // eslint-disable-next-line no-control-regex
    const name = p.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 200) || '_';
    return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? `_${name}` : name;
  });
}
/** What other systems leave in folders for themselves. */
const JUNK = /^(\.DS_Store|Thumbs\.db|desktop\.ini|\.localized|\._.*)$/i;

export interface MoveInOptions {
  changed: (s: MoveState) => void;
  /** Tests: where files go, and on which address. */
  into?: string;
  address?: () => string | null;
  now?: () => number;
}

export class MoveIn {
  private s: MoveState = { ...NOT_MOVING };
  private server: Server | null = null;
  private secret: Buffer | null = null;
  private agreed = false;
  private told = 0;
  private touched = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly o: MoveInOptions) {}

  state(): MoveState {
    return { ...this.s };
  }
  private get into(): string {
    return join(this.o.into ?? join(homedir(), 'Documents'), FOLDER);
  }
  private set(change: Partial<MoveState>, now = true): void {
    this.s = { ...this.s, ...change };
    if (!now && Date.now() - this.told < 400) return;
    this.told = Date.now();
    this.o.changed(this.state());
  }

  async start(from: MoveFrom): Promise<MoveState> {
    if (this.server) {
      if (this.s.from !== from) this.set({ from });
      return this.state();
    }
    const at = (this.o.address ?? hereAddress)();
    if (!at) {
      this.set({ ...NOT_MOVING, from, problem: 'This computer isn’t on a network yet. Both need to be on the same Wi-Fi' });
      return this.state();
    }
    const server = createServer((req, res) => void this.answer(req, res));
    server.requestTimeout = 0;
    const listen = (port: number): Promise<void> =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, at, () => {
          server.off('error', reject);
          resolve();
        });
      });
    await listen(PORT).catch(() => listen(0));
    this.server = server;
    this.secret = null;
    this.agreed = false;
    this.touched = Date.now();
    this.timer = setInterval(() => Date.now() - this.touched > IDLE_MS && void this.stop(), 60_000);
    this.timer.unref();
    const a = server.address();
    this.set({ ...NOT_MOVING, step: 'waiting', from, address: `${at}:${a && typeof a === 'object' ? a.port : PORT}`, folder: this.into });
    return this.state();
  }

  agree(): MoveState {
    if (this.s.step === 'code') {
      this.agreed = true;
      this.set({ step: 'choosing' });
    }
    return this.state();
  }

  /** What had already copied stays. */
  async stop(): Promise<MoveState> {
    await this.close();
    this.set({ ...NOT_MOVING });
    return this.state();
  }
  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const s = this.server;
    this.server = null;
    this.secret = null;
    if (!s) return;
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }

  private mine(req: IncomingMessage): boolean {
    const got = Buffer.from(String(req.headers['x-move'] ?? ''), 'base64url');
    return this.secret !== null && got.length === this.secret.length && timingSafeEqual(got, this.secret);
  }

  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const say = (code: number, body: unknown): void => {
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(body));
    };
    try {
      /* Only by the address that was shown: a page elsewhere can't point a name of its own at this computer. */
      if (req.headers.host !== this.s.address) return say(403, { said: 'Open the address LobstackOS shows.' });
      const url = new URL(req.url ?? '/', `http://${this.s.address}`);
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'" });
        res.end(MOVE_PAGE.replace('%COMPUTER%', hostname().replace(/[^\w .-]/g, '')));
        return undefined;
      }
      if (req.method === 'POST' && url.pathname === '/hello') {
        if (req.headers.origin !== `http://${this.s.address}`) return say(403, { said: 'Open the address LobstackOS shows.' });
        if (this.secret) return say(409, { said: 'Another computer is already connected. In LobstackOS, press Back and start again.' });
        this.secret = randomBytes(24);
        this.touched = Date.now();
        const n = String(randomInt(0, 1_000_000)).padStart(6, '0');
        this.set({ step: 'code', code: `${n.slice(0, 3)} ${n.slice(3)}` });
        return say(200, { secret: this.secret.toString('base64url'), code: this.s.code });
      }
      if (!this.mine(req)) return say(403, { said: 'This page is from before. Open it again.' });
      this.touched = Date.now();
      if (req.method === 'GET' && url.pathname === '/state') return say(200, { step: this.s.step });
      if (!this.agreed) return say(403, { said: 'Say in LobstackOS that the codes match first.' });
      if (req.method === 'POST' && url.pathname === '/count') {
        const files = Math.max(0, Number(url.searchParams.get('files')) || 0);
        const bytes = Math.max(0, Number(url.searchParams.get('bytes')) || 0);
        const room = await statfs(dirname(this.into)).catch(() => null);
        const free = room ? room.bavail * room.bsize - KEEP_FREE : Infinity;
        if (bytes > free) return say(507, { said: `That is ${(bytes / 1e9).toFixed(1)} GB, and there is ${(Math.max(0, free) / 1e9).toFixed(1)} GB free there. Pick fewer folders.` });
        this.set({ step: 'moving', totalFiles: this.s.totalFiles + files, totalBytes: this.s.totalBytes + bytes });
        return say(200, {});
      }
      if (req.method === 'PUT' && url.pathname === '/file') return say(200, { kept: await this.take(req, url) });
      if (req.method === 'POST' && url.pathname === '/done') {
        this.set({ step: 'done', skipped: this.s.skipped + Math.max(0, Math.floor(Number(url.searchParams.get('missed')) || 0)) });
        say(200, {});
        await this.close();
        return undefined;
      }
      return say(404, { said: 'Nothing here.' });
    } catch (err) {
      log().warn('move', 'a file did not come', { err });
      if (!res.headersSent) say(500, { said: 'This computer couldn’t keep that file.' });
      else res.destroy();
      return undefined;
    }
  }

  private async take(req: IncomingMessage, url: URL): Promise<boolean> {
    const parts = safePath(url.searchParams.get('path') ?? '');
    const size = Number(url.searchParams.get('size'));
    const when = Number(url.searchParams.get('when'));
    if (!parts || !Number.isSafeInteger(size) || size < 0) {
      req.resume();
      this.set({ skipped: this.s.skipped + 1 }, false);
      return false;
    }
    const count = (): void => this.set({ files: this.s.files + 1 }, false);
    if (JUNK.test(parts.at(-1)!)) {
      req.resume();
      count();
      return true;
    }
    const dir = join(this.into, ...parts.slice(0, -1));
    const want = join(dir, parts.at(-1)!);
    const there = await stat(want).catch(() => null);
    /* Moved before, by a try that stopped. */
    if (there?.isFile() && there.size === size && Math.abs(there.mtimeMs - when) < 2_000) {
      req.resume();
      this.set({ files: this.s.files + 1, bytes: this.s.bytes + size }, false);
      return true;
    }
    await mkdir(dir, { recursive: true });
    const part = join(dir, `.${randomBytes(6).toString('hex')}.lobstack-part`);
    const before = this.s.bytes;
    let came = 0;
    try {
      await pipeline(
        req,
        new Transform({
          transform: (b: Buffer, _e, next) => {
            came += b.length;
            if (came > size) return next(new Error('More came than was said.'));
            this.set({ bytes: before + came }, false);
            next(null, b);
          },
        }),
        createWriteStream(part),
      );
      if (came !== size) throw new Error('It stopped early.');
      if (Number.isFinite(when) && when > 0) await utimes(part, new Date(), new Date(when));
      await rename(part, await freeName(dir, parts.at(-1)!));
      count();
      return true;
    } catch (err) {
      await rm(part, { force: true });
      this.set({ bytes: before, skipped: this.s.skipped + 1 });
      throw err;
    }
  }
}
