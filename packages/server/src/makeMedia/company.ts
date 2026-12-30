/**
 * What every company that makes pictures or video has in common here: the one
 * interface, one address with one key, and what can go wrong in plain words.
 *
 * WHERE A KEY GOES. A `Company` holds one key and one origin, and every call
 * with the key is checked against that origin before it is sent. A path that
 * a company's answer gave is only ever used as a path. A redirect is never
 * followed with the key. A link to a finished file on another host is fetched
 * without it, through the same guards every other download has (media.ts).
 *
 * MONEY. A call that starts something paid is sent once. When the answer
 * never came, or came as the company's own failure, it may still have been
 * made and charged for, and that is said instead of trying again.
 */

import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { MakeKind, MakerId, MakeShape } from '@harness/core';
import { acceptMediaBytes, downloadMedia, MediaRefused, type DownloadOptions, type Sniffed } from '../media.js';
import { redact } from '../vault.js';

export interface Picture {
  name: string;
  mediaType: string;
  data: Buffer;
}

export interface MakeRequest {
  kind: MakeKind;
  prompt: string;
  shape: MakeShape;
  /** For a video. */
  seconds: number;
  /** Pictures to work from; for a video, the one it starts from. */
  pictures: readonly Picture[];
}

export interface Made {
  data: Buffer;
  sniffed: Sniffed;
  /** The company's own name for the model that made it. */
  model: string;
  /** What the company says it cost, in dollars. Null when it doesn't say. */
  usd: number | null;
}

/** One company that makes pictures or video. */
export interface Maker {
  id: MakerId;
  /** Where its keys may go. */
  origin: string;
  /** Said on its row in Models and Plans, when an account may lack it. */
  needs?: string;
  canMake(kind: MakeKind): boolean;
  /** Why it can't make exactly this, as the end of "MiniMax ...", or null when it can. */
  wont(r: MakeRequest): string | null;
  /** About what it costs, in dollars, at the company's own prices. */
  about(r: MakeRequest): number;
  make(r: MakeRequest, at: Company): Promise<Made>;
}

/**
 * Why nothing was made.
 *   rules         it goes against the company's rules; asking somebody else is not the answer
 *   not_included  this plan or account doesn't have it
 *   ran_out       it does, and there is none left for now
 *   bad_key       the company doesn't take the key
 *   maybe         nobody can say whether it was made, and charged for
 *   stopped       the person stopped the run
 *   failed        anything else
 */
export type MakeWhy = 'rules' | 'not_included' | 'ran_out' | 'bad_key' | 'maybe' | 'stopped' | 'failed';
export class MakeError extends Error {
  constructor(
    readonly why: MakeWhy,
    message: string,
  ) {
    super(message);
  }
}

export interface CompanyOptions {
  name: string;
  origin: string;
  key: string;
  headers: (key: string) => Record<string, string>;
  signal: AbortSignal;
  download?: DownloadOptions;
  /** Between two looks at a job. Tests make it short. */
  pause?: (ms: number) => number;
  /** What this company's own answers mean, where they say more than the status does. Undefined: the status decides. */
  reads?: (status: number, body: unknown, kind: MakeKind) => MakeError | undefined;
  /** What is being made, for the words. */
  kind: MakeKind;
}

export interface Answer {
  status: number;
  body: unknown;
}

/** A picture's answer carries it as text, a third bigger than the file. */
const MAX_ANSWER = 96 * 1024 * 1024;
export const PICTURE_MS = 300_000;
export const VIDEO_MS = 15 * 60_000;
/** Looking at a job costs nothing, so a look that fails is tried again; this many in a row is an outage. */
const MISSED_LOOKS = 5;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
/** Walk into an answer: `at(body, 'data', 0, 'b64_json')`. Undefined wherever it stops. */
export function at(v: unknown, ...path: Array<string | number>): unknown {
  let here: unknown = v;
  for (const p of path) here = Array.isArray(here) ? here[p as number] : obj(here)[p];
  return here;
}
export const text = (v: unknown): string => (typeof v === 'string' ? v : '');
export const usd = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
export const dataUrl = (p: Picture): string => `data:${p.mediaType};base64,${p.data.toString('base64')}`;

export class Company {
  readonly name: string;
  readonly signal: AbortSignal;
  constructor(private readonly o: CompanyOptions) {
    this.name = o.name;
    this.signal = o.signal;
  }

  /** The company's words, cleaned: some quote the key back. */
  private said(body: unknown): string {
    const words = text(at(body, 'error', 'message')) || text(at(body, 'error')) || text(at(body, 'message')) || text(at(body, 'detail'));
    return redact(words.split(this.o.key).join('your key')).replace(/\s+/g, ' ').trim().slice(0, 200);
  }

  /** What an answer that isn't a yes means. `paid`: it was to start something that costs money. */
  problem(status: number, body: unknown, paid: boolean): MakeError {
    const own = this.o.reads?.(status, body, this.o.kind);
    if (own) return own;
    const { name } = this;
    if (status === 401) return this.badKey();
    if (status === 402) return new MakeError('ran_out', `${name} says there is no money or allowance left on your account.`);
    if (status === 403) return new MakeError('not_included', `${name} says your account can’t do this.`);
    if (status === 429) return new MakeError('failed', `${name} is getting too many requests right now. Nothing was made. Try again in a minute.`);
    if (paid && (status >= 500 || status === 408)) return this.maybe(`had a problem of its own (${status})`);
    const words = this.said(body);
    return new MakeError('failed', `${name} answered ${status}${words ? `: ${words.replace(/[.\s]+$/, '')}` : ''}.`);
  }
  badKey(): MakeError {
    return new MakeError('bad_key', `${this.name} doesn’t accept your key. Add a new one in Settings, Models and Plans.`);
  }
  maybe(what: string): MakeError {
    return new MakeError('maybe', `${this.name} ${what}, so nobody can say if it was made. It may still have been charged for, so it wasn’t tried again.`);
  }
  rules(kind: MakeKind): MakeError {
    return new MakeError('rules', `${this.name} won’t make this ${kind === 'image' ? 'picture' : 'video'}: it goes against its rules. Asking for the same thing again won’t help.`);
  }

  private url(path: string): URL {
    const url = new URL(path, this.o.origin);
    if (!path.startsWith('/') || url.origin !== this.o.origin) throw new MakeError('failed', `${this.name} pointed somewhere that isn’t ${this.name}, so nothing was sent there.`);
    return url;
  }

  private async send(method: 'GET' | 'POST', path: string, body: unknown, o: { ms: number; headers?: Record<string, string>; cap?: number }): Promise<{ status: number; data: Buffer; location: string | null }> {
    if (this.signal.aborted) throw new MakeError('stopped', 'Stopped.');
    const url = this.url(path);
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const cap = o.cap ?? MAX_ANSWER;
    return new Promise((resolve, reject) => {
      const stop = (err: Error): void => {
        clearTimeout(timer);
        this.signal.removeEventListener('abort', aborted);
        req.destroy();
        reject(err);
      };
      const aborted = (): void => stop(new MakeError('stopped', 'Stopped.'));
      const timer = setTimeout(() => stop(new TooSlow()), o.ms);
      const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
        url,
        {
          method,
          headers: { accept: 'application/json', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...o.headers, ...this.o.headers(this.o.key) },
        },
        (res: IncomingMessage) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size > cap) return stop(new MakeError('failed', `What ${this.name} sent is too large to keep.`));
            chunks.push(c);
          });
          res.on('error', stop);
          res.on('end', () => {
            clearTimeout(timer);
            this.signal.removeEventListener('abort', aborted);
            resolve({ status: res.statusCode ?? 0, data: Buffer.concat(chunks), location: res.headers.location ?? null });
          });
        },
      );
      this.signal.addEventListener('abort', aborted, { once: true });
      req.on('error', stop);
      req.end(data ?? undefined);
    });
  }

  /** Ask once. An answer that isn't a yes is thrown, in words. */
  private async ask(method: 'GET' | 'POST', path: string, body: unknown, o: { ms: number; paid: boolean; headers?: Record<string, string> }): Promise<unknown> {
    let got;
    try {
      got = await this.send(method, path, body, o);
    } catch (err) {
      if (err instanceof MakeError) throw err;
      if (this.signal.aborted) throw new MakeError('stopped', 'Stopped.');
      /* Refused before a byte went out: nothing was asked for, so nothing was made. */
      const code = (err as { code?: string }).code ?? '';
      if (!o.paid || ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(code)) throw new MakeError('failed', `${this.name} couldn’t be reached. Nothing was made.`);
      throw this.maybe(err instanceof TooSlow ? 'took too long to answer' : 'stopped answering part way');
    }
    let json: unknown = null;
    try {
      json = JSON.parse(got.data.toString('utf8'));
    } catch {
      /* Said below: with no answer to read there is no picture in it. */
    }
    if (got.status < 200 || got.status >= 300) throw this.problem(got.status, json, o.paid);
    const odd = this.o.reads?.(got.status, json, this.o.kind);
    if (odd) throw odd;
    return json;
  }

  /** Start something that costs money. Sent once, whatever happens. */
  start(path: string, body: unknown, o: { ms?: number; headers?: Record<string, string> } = {}): Promise<unknown> {
    return this.ask('POST', path, body, { ms: o.ms ?? PICTURE_MS, paid: true, ...(o.headers ? { headers: o.headers } : {}) });
  }
  look(path: string): Promise<unknown> {
    return this.ask('GET', path, undefined, { ms: 60_000, paid: false });
  }

  /** Look at a job every so often until `done` has an answer. */
  async wait<T>(path: string, done: (body: unknown) => T | undefined, o: { every: number; ms: number }): Promise<T> {
    const until = Date.now() + o.ms;
    let missed = 0;
    for (;;) {
      await this.rest(o.every);
      let body: unknown;
      try {
        body = await this.look(path);
        missed = 0;
      } catch (err) {
        const e = err as MakeError;
        if (e.why !== 'failed' || (missed += 1) >= MISSED_LOOKS) throw e.why === 'failed' ? this.maybe('stopped answering while it was being made') : e;
        continue;
      }
      const got = done(body);
      if (got !== undefined) return got;
      if (Date.now() > until) throw this.maybe(`still wasn’t done after ${Math.round(o.ms / 60_000)} minutes`);
    }
  }
  private rest(ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const stop = (): void => {
        clearTimeout(timer);
        reject(new MakeError('stopped', 'Stopped.'));
      };
      if (this.signal.aborted) return stop();
      const timer = setTimeout(() => {
        this.signal.removeEventListener('abort', stop);
        resolve();
      }, this.o.pause?.(ms) ?? ms);
      this.signal.addEventListener('abort', stop, { once: true });
    });
  }

  /** Bytes that came as text in the answer. */
  bytes(kind: MakeKind, base64: string): { data: Buffer; sniffed: Sniffed } {
    const data = Buffer.from(base64, 'base64');
    return this.checked(kind, () => ({ data, sniffed: acceptMediaBytes(data, this.o.download?.caps) }));
  }
  private checked<T extends { sniffed: Sniffed }>(kind: MakeKind, read: () => T): T {
    let got: T;
    try {
      got = read();
    } catch (err) {
      throw this.unusable(kind, err);
    }
    if (got.sniffed.kind !== kind) throw this.unusable(kind, new MediaRefused(`it is not a ${kind === 'image' ? 'picture' : 'video'}`));
    return got;
  }
  private unusable(kind: MakeKind, err: unknown): MakeError {
    if (this.signal.aborted) return new MakeError('stopped', 'Stopped.');
    const why = err instanceof MediaRefused ? err.message : 'it could not be fetched';
    return new MakeError('failed', `${this.name} made the ${kind === 'image' ? 'picture' : 'video'}, but it can’t be shown: ${why}. It may still have been charged for.`);
  }

  /** A link to a finished file, fetched at once and without the key: most stop working soon. */
  async fetched(kind: MakeKind, url: string): Promise<{ data: Buffer; sniffed: Sniffed }> {
    let got;
    try {
      got = await downloadMedia(url, true, { ...this.o.download, signal: this.signal });
    } catch (err) {
      throw this.unusable(kind, err);
    }
    return this.checked(kind, () => got);
  }

  /** A finished file the company keeps behind the key. Sent on somewhere else, it is fetched there without it. */
  async kept(kind: MakeKind, path: string): Promise<{ data: Buffer; sniffed: Sniffed }> {
    let got;
    try {
      got = await this.send('GET', path, undefined, { ms: 300_000, headers: { accept: 'video/*,image/*' } });
    } catch (err) {
      if (err instanceof MakeError) throw err;
      throw this.unusable(kind, err);
    }
    if (got.status >= 300 && got.status < 400 && got.location) return this.fetched(kind, new URL(got.location, this.url(path)).toString());
    if (got.status < 200 || got.status >= 300) throw this.unusable(kind, new MediaRefused(`${this.name} answered ${got.status} for the file`));
    return this.checked(kind, () => ({ data: got.data, sniffed: acceptMediaBytes(got.data, this.o.download?.caps) }));
  }
}

class TooSlow extends Error {}

export const bearer = (key: string): Record<string, string> => ({ authorization: `Bearer ${key}` });
/** 16:9, 1:1 and 9:16, which every company here spells the same. */
export const RATIO: Readonly<Record<MakeShape, string>> = { wide: '16:9', square: '1:1', tall: '9:16' };
