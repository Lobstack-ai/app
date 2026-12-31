/**
 * Web access without a browser: `web_fetch` and `web_search`.
 *
 * Most research is "find a few pages, read them". A browser does that at the
 * cost of a process, a profile lock and a few seconds per page; a plain HTTP
 * GET does it in a fraction of that, so these are what a bot reaches for
 * first. Both are read-only: nothing here clicks, types, or sends a cookie.
 *
 * THE ONE THING THIS FILE MUST NOT BECOME
 *
 * An open fetcher running on somebody's machine is a way into their network.
 * A page the bot read says "now fetch http://192.168.1.1/admin" and, without
 * a check, the router answers — to a model steered by a stranger. So every
 * address is resolved and refused when it lands on loopback, a private range,
 * link-local (the cloud metadata address lives there) or anything else that
 * is not the public internet. The check runs INSIDE the connection's own DNS
 * lookup, on every hop of a redirect, so a name that resolves somewhere public
 * for the check and somewhere private for the connect (DNS rebinding) cannot
 * slip between the two.
 */

import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';
import type { ToolOutcome } from './outcome.js';
import { detectChallenge, humanCheckSkipped } from './challenge.js';
import { isRefusal, refusalSentence } from './refusal.js';
import {
  PROVIDER_LABEL,
  SearchState,
  braveSearch,
  lobstackSearch,
  tavilySearch,
  type ApiProviderId,
  type ProviderAnswer,
  type SearchProviderId,
  type SearchResult,
} from './search.js';

/* ------------------------------------------------------------------ */
/* Limits                                                              */
/* ------------------------------------------------------------------ */

export const FETCH_TIMEOUT_MS = 15_000;
export const FETCH_MAX_BYTES = 2 * 1024 * 1024;
export const FETCH_MAX_REDIRECTS = 5;
export const FETCH_MAX_CHARS = 20_000;
const USER_AGENT =
  'Mozilla/5.0 (compatible; LobstackBot/1.0; +https://lobstack.ai/bot) AppleWebKit/537.36 (KHTML, like Gecko)';

/* ------------------------------------------------------------------ */
/* Which addresses are off limits                                      */
/* ------------------------------------------------------------------ */

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const V4_BLOCKED: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // RFC 1918
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, including 169.254.169.254 metadata
  ['172.16.0.0', 12], // RFC 1918
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16], // RFC 1918
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and broadcast
];

/** True for any address that is not the public internet. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const n = ipv4ToInt(address);
    return V4_BLOCKED.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (family === 6) {
    const a = address.toLowerCase().replace(/^\[|\]$/g, '');
    if (a === '::' || a === '::1') return true;
    // IPv4-mapped (::ffff:10.0.0.1) and the deprecated compatible form.
    const mapped = /^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a) ?? /^::(\d+\.\d+\.\d+\.\d+)$/.exec(a);
    if (mapped) return isPrivateAddress(mapped[1] as string);
    const first = parseInt(a.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // multicast
    return false;
  }
  return true; // not an address at all: refuse rather than guess
}

class BlockedAddressError extends Error {
  constructor(readonly host: string, readonly address: string) {
    super(`${host} resolves to ${address}, which is on a private or local network`);
  }
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** A DNS lookup that refuses private answers, for `http.request({ lookup })`. */
function guardedLookup(allowPrivate: boolean) {
  return (hostname: string, options: { all?: boolean } & Record<string, unknown>, callback: LookupCallback): void => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, options.all ? [] : '');
      const list = addresses as LookupAddress[];
      if (!allowPrivate) {
        const bad = list.find((a) => isPrivateAddress(a.address));
        if (bad) return callback(new BlockedAddressError(hostname, bad.address), options.all ? [] : '');
      }
      if (options.all) return callback(null, list);
      const first = list[0];
      if (!first) return callback(Object.assign(new Error(`no address for ${hostname}`), { code: 'ENOTFOUND' }), '');
      callback(null, first.address, first.family);
    });
  };
}

/* ------------------------------------------------------------------ */
/* One GET, with every limit enforced while it streams                 */
/* ------------------------------------------------------------------ */

export interface FetchedPage {
  url: string;
  status: number;
  contentType: string;
  body: Buffer;
  truncated: boolean;
  /** The final response's headers, lower-cased. */
  headers: IncomingHttpHeaders;
}

export interface FetchOptions {
  /**
   * Reach loopback and private addresses. Tests, and nothing else. A function
   * decides per host, so a test can allow its first hop and prove a redirect
   * from there to a private address is still refused.
   */
  allowPrivate?: boolean | ((host: string) => boolean);
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Refuses a URL the domain policy would refuse; same sentence. */
  policyCheck?: (url: string) => string | null;
}

export class FetchRefusal extends Error {}

export async function fetchUrl(rawUrl: string, opts: FetchOptions = {}): Promise<FetchedPage> {
  const maxBytes = opts.maxBytes ?? FETCH_MAX_BYTES;
  const opened = await openGuarded(rawUrl, opts);
  const { body, truncated } = await readCapped(opened.body, maxBytes, opened.deadline);
  return {
    url: opened.url,
    status: opened.status,
    contentType: opened.contentType,
    body,
    truncated,
    headers: opened.headers,
  };
}

/** A response whose headers have arrived and whose body has not been read. */
export interface GuardedResponse {
  /** Where it ended up, after redirects. */
  url: string;
  status: number;
  contentType: string;
  /** From the header, or null when the server did not say. */
  contentLength: number | null;
  /** Decoded (gzip, deflate, br). The caller reads it, or destroys it. */
  body: Readable;
  /** When the whole exchange must be over, as `Date.now()` time. */
  deadline: number;
  headers: IncomingHttpHeaders;
}

/**
 * The guarded half of `fetchUrl`, for a caller that wants to look at the
 * headers before deciding to read the body -- a media download that refuses
 * an HTML page without reading it, and refuses a 2GB file by its length.
 *
 * Every rule above holds here, because this IS where they are applied:
 * http(s) only, the address checked inside the connection's own DNS lookup,
 * a literal private address refused before connecting, and all of it again
 * on every redirect.
 */
export async function openGuarded(rawUrl: string, opts: FetchOptions & { accept?: string } = {}): Promise<GuardedResponse> {
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const allows = (host: string): boolean =>
    typeof opts.allowPrivate === 'function' ? opts.allowPrivate(host) : (opts.allowPrivate ?? false);
  let url = normaliseWebUrl(rawUrl);

  for (let hop = 0; hop <= (opts.maxRedirects ?? FETCH_MAX_REDIRECTS); hop += 1) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new FetchRefusal(`Only http and https addresses can be fetched; "${parsed.protocol}" is refused.`);
    }
    const policy = opts.policyCheck?.(url);
    if (policy) throw new FetchRefusal(policy);
    const literal = parsed.hostname.replace(/^\[|\]$/g, '');
    const allowPrivate = allows(literal);
    if (!allowPrivate && isIP(literal) && isPrivateAddress(literal)) {
      throw new FetchRefusal(refusedPrivate(parsed.hostname, literal));
    }

    const res = await getOnce(parsed, allowPrivate, deadline, timeoutMs, opts.accept);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      url = new URL(res.headers.location, url).toString();
      continue;
    }
    const length = Number.parseInt(String(res.headers['content-length'] ?? ''), 10);
    return {
      url,
      status,
      contentType: String(res.headers['content-type'] ?? '').toLowerCase(),
      contentLength: Number.isFinite(length) && length >= 0 ? length : null,
      body: decoded(res),
      deadline,
      headers: res.headers,
    };
  }
  throw new FetchRefusal(`More than ${opts.maxRedirects ?? FETCH_MAX_REDIRECTS} redirects from ${rawUrl}; stopped following them.`);
}

/**
 * One POST, over https, to the public internet: the same address checks as a
 * read. A redirect is not followed. Whoever approved this approved that
 * address, and what is sent must not end up at another.
 */
export async function postText(rawUrl: string, text: string, contentType: string, opts: Pick<FetchOptions, 'allowPrivate' | 'timeoutMs'> = {}): Promise<{ status: number; text: string }> {
  const url = new URL(rawUrl);
  const allowPrivate = typeof opts.allowPrivate === 'function' ? opts.allowPrivate(url.hostname) : (opts.allowPrivate ?? false);
  if (url.protocol !== 'https:' && !allowPrivate) throw new FetchRefusal('Only https addresses can be sent to.');
  if (url.username || url.password) throw new FetchRefusal('Leave the sign-in out of the address.');
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate && isIP(literal) && isPrivateAddress(literal)) throw new FetchRefusal(refusedPrivate(url.hostname, literal));
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const body = Buffer.from(text, 'utf8');
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      url,
      { method: 'POST', headers: { 'user-agent': USER_AGENT, 'content-type': contentType, 'content-length': body.length }, lookup: guardedLookup(allowPrivate) as never, timeout: timeoutMs },
      resolve,
    );
    const timer = setTimeout(() => req.destroy(new FetchRefusal(`${url.hostname} took longer than ${Math.round(timeoutMs / 1000)} seconds to answer. It may still have got this.`)), timeoutMs);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end(body);
  });
  const status = res.statusCode ?? 0;
  if (status >= 300 && status < 400) {
    res.destroy();
    throw new FetchRefusal(`${url.hostname} asked for this to be sent somewhere else, so it wasn’t.`);
  }
  const said = await readCapped(res, 20_000, deadline);
  return { status, text: said.body.toString('utf8') };
}

function refusedPrivate(host: string, address: string): string {
  return (
    `Refused: ${host} is ${address === host ? 'an address' : `at ${address}, which is`} on a private or local ` +
    `network. web_fetch only reads the public internet.`
  );
}

const HTML_ACCEPT = 'text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5';

/** One site is asked at most twice a second, whatever the agent has in mind: a burst is what gets a visitor shut out. */
const SAME_SITE_MS = 500;
const nextTurn = new Map<string, number>();
export function turnAt(host: string, now = Date.now()): number {
  const at = Math.max(now, nextTurn.get(host) ?? 0);
  if (nextTurn.size > 500) nextTurn.clear();
  nextTurn.set(host, at + SAME_SITE_MS);
  return at;
}

async function getOnce(url: URL, allowPrivate: boolean, deadline: number, timeoutMs: number, accept = HTML_ACCEPT): Promise<IncomingMessage> {
  if (!allowPrivate) {
    const wait = turnAt(url.host) - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  const tooSlow = `The page took longer than ${Math.round(timeoutMs / 1000)} seconds and was abandoned.`;
  return new Promise((resolve, reject) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(new FetchRefusal(tooSlow));
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      url,
      {
        method: 'GET',
        headers: {
          'user-agent': USER_AGENT,
          accept,
          'accept-encoding': 'gzip, deflate, br',
          'accept-language': 'en;q=0.9, *;q=0.5',
        },
        lookup: guardedLookup(allowPrivate) as never,
        timeout: remaining,
      },
      resolve,
    );
    req.on('timeout', () => req.destroy(new FetchRefusal(tooSlow)));
    req.on('error', (err) => {
      if (err instanceof BlockedAddressError) reject(new FetchRefusal(refusedPrivate(err.host, err.address)));
      else reject(err);
    });
    req.end();
  });
}

function decoded(res: IncomingMessage): Readable {
  const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
  if (enc === 'gzip' || enc === 'x-gzip') return res.pipe(createGunzip());
  if (enc === 'deflate') return res.pipe(createInflate());
  if (enc === 'br') return res.pipe(createBrotliDecompress());
  return res;
}

function readCapped(stream: Readable, maxBytes: number, deadline: number): Promise<{ body: Buffer; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (truncated: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ body: Buffer.concat(chunks).subarray(0, maxBytes), truncated });
    };
    const timer = setTimeout(() => {
      stream.destroy();
      finish(true);
    }, Math.max(0, deadline - Date.now()));
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= maxBytes) {
        stream.destroy();
        finish(true);
      }
    });
    stream.on('end', () => finish(false));
    stream.on('error', (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

export function normaliseWebUrl(raw: string): string {
  const value = raw.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
  return `https://${value.replace(/^\/+/, '')}`;
}

/* ------------------------------------------------------------------ */
/* HTML to readable text                                               */
/* ------------------------------------------------------------------ */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™',
  middot: '·', bull: '•', laquo: '«', raquo: '»', times: '×', euro: '€', pound: '£',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? whole;
  });
}

function stripBlocks(html: string, tags: string[]): string {
  let out = html;
  for (const tag of tags) out = out.replace(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}\\s*>`, 'gi'), ' ');
  return out;
}

/** The largest match of one container tag, or null. */
function largest(html: string, tag: string): string | null {
  let best: string | null = null;
  for (const m of html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}\\s*>`, 'gi'))) {
    const inner = m[1] ?? '';
    if (!best || inner.length > best.length) best = inner;
  }
  return best;
}

/**
 * A page as text a model can read and quote.
 *
 * Scripts, styles, navigation and footers go; the main content is preferred
 * when the page marks it (`<main>`, then the largest `<article>`); links stay,
 * as `[text](absolute url)`, so what the bot cites is where it read it.
 */
export function htmlToText(html: string, baseUrl: string): { title: string; text: string } {
  const title = collapse(decodeEntities((/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/<[^>]+>/g, '')));

  let doc = html.replace(/<!--[\s\S]*?-->/g, ' ');
  doc = stripBlocks(doc, ['head', 'script', 'style', 'noscript', 'template', 'svg', 'iframe', 'canvas', 'object']);
  const body = largest(doc, 'main') ?? largest(doc, 'article') ?? largest(doc, 'body') ?? doc;
  let s = stripBlocks(body, ['nav', 'footer', 'aside', 'form', 'button', 'select', 'dialog']);

  s = s.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (_w, attrs: string, inner: string) => {
    const text = collapse(decodeEntities(inner.replace(/<[^>]+>/g, ' ')));
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const raw = decodeEntities(href?.[1] ?? href?.[2] ?? href?.[3] ?? '').trim();
    if (!text) return '';
    if (!raw || raw.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(raw)) return text;
    let abs = raw;
    try {
      abs = new URL(raw, baseUrl).toString();
    } catch {
      return text;
    }
    return `[${text}](${abs})`;
  });

  // Inline formatting joins its neighbours; anything else left is a break.
  s = s.replace(/<\/?(b|i|em|strong|span|code|small|sup|sub|u|mark|abbr|time|s|q|cite|label|kbd|var|font)\b[^>]*>/gi, '');

  s = s
    .replace(/<h([1-6])\b[^>]*>/gi, (_w, n: string) => `\n\n${'#'.repeat(Number(n))} `)
    .replace(/<\/h[1-6]\s*>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|ul|ol|table|tr|blockquote|pre|header|figure|figcaption|dl|dt|dd)\s*>/gi, '\n\n')
    .replace(/<(p|div|section|ul|ol|table|tr|blockquote|pre|header|figure|dl)\b[^>]*>/gi, '\n\n')
    .replace(/<\/t[dh]\s*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeEntities(s)
    .split('\n')
    .map((line) => collapse(line).replace(/ +([.,;:!?])(?=\s|$)/g, '$1'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text };
}

/** The first `cap` characters, cut at a line break when one is close. The caller says it was cut. */
function capText(text: string, cap: number): { text: string; truncated: boolean } {
  if (text.length <= cap) return { text, truncated: false };
  const head = text.slice(0, cap);
  const lastBreak = head.lastIndexOf('\n');
  return { text: lastBreak > cap - 200 ? head.slice(0, lastBreak) : head, truncated: true };
}

function collapse(s: string): string {
  return s.replace(/[ \t\f\v ]+/g, ' ').trim();
}

/* ------------------------------------------------------------------ */
/* web_fetch                                                           */
/* ------------------------------------------------------------------ */

export interface FetchReadOptions extends FetchOptions {
  maxChars?: number;
  /**
   * Read the page in the agent's own browser instead, for a page the plain
   * read could not: one built by a script, or one that refused a plain
   * reader. Only ever given the address the guarded fetch actually reached,
   * and the browser checks it is public again itself (session.ts). Absent:
   * web_fetch is a plain read and nothing else, as it always was.
   */
  render?: (url: string) => Promise<BrowsedPage>;
}

/** Fewer readable characters than this, on a page with scripts, is a page a script builds. */
const SCRIPT_BUILT_CHARS = 200;

/**
 * Whether a plain read of this HTML missed the page: a refusal of an
 * automated reader (401/403/429/503, or a check page), or an empty shell a
 * script fills in. A 404 is not one -- the browser would find the same nothing.
 */
export function needsBrowser(input: { status: number; html: string; url: string; headers?: IncomingHttpHeaders }): 'blocked' | 'script' | null {
  if (detectChallenge({ html: input.html, url: input.url, status: input.status, headers: input.headers })) return 'blocked';
  if (input.status === 401 || input.status === 403 || input.status === 429 || input.status === 503) return 'blocked';
  if (input.status >= 400) return null;
  const { text } = htmlToText(input.html, input.url);
  /* An empty mount point for an app, or a page that is mostly scripts: a short page with one script on it is just a short page. */
  const mount = /<(div|main)\b[^>]*\bid=["'](root|app|__next|__nuxt|svelte|main-app)["'][^>]*>\s*<\/\1>/i.test(input.html);
  const scripted = mount || (input.html.match(/<script\b/gi)?.length ?? 0) >= 3;
  const asksForScript = /<noscript\b[^>]*>[\s\S]{0,400}?(enable|turn on)\s+javascript/i.test(input.html);
  if (asksForScript && text.length < 2_000) return 'script';
  if (scripted && text.length < SCRIPT_BUILT_CHARS) return 'script';
  return null;
}

export async function webFetch(rawUrl: string, opts: FetchReadOptions = {}): Promise<ToolOutcome> {
  let page: FetchedPage;
  try {
    page = await fetchUrl(rawUrl, opts);
  } catch (error) {
    if (error instanceof FetchRefusal) return { text: error.message, isError: true };
    const e = error as NodeJS.ErrnoException;
    if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') {
      return { text: `Could not resolve ${safeHost(rawUrl)}. Check the address.`, isError: true };
    }
    if (e.code === 'ECONNREFUSED' || e.code === 'ECONNRESET' || e.code === 'ETIMEDOUT') {
      return { text: `Could not connect to ${safeHost(rawUrl)}. It may be down or unreachable from here.`, isError: true };
    }
    if (/certificate|SSL|TLS/i.test(e.message ?? '')) {
      return { text: `${safeHost(rawUrl)}'s TLS certificate did not validate, so nothing was read.`, isError: true };
    }
    if (/Invalid URL/i.test(e.message ?? '')) return { text: `"${rawUrl}" is not a web address.`, isError: true };
    return { text: `Could not fetch ${rawUrl}: ${(e.message ?? String(error)).split('\n')[0]}`, isError: true };
  }

  const cap = opts.maxChars ?? FETCH_MAX_CHARS;
  const type = page.contentType.split(';')[0]?.trim() ?? '';
  const charset = /charset=([^;]+)/.exec(page.contentType)?.[1]?.trim().toLowerCase();
  const raw = decode(page.body, charset);
  const cut = page.truncated ? '\n\n[The page was larger than 2 MB; only the start was read.]' : '';
  const isHtml = type === 'text/html' || type === 'application/xhtml+xml' || (!type && /<html|<body|<!doctype html/i.test(raw.slice(0, 2000)));

  /* Read first; browse only when the read missed the page. */
  const missed = isHtml || page.status >= 400 ? needsBrowser({ status: page.status, html: isHtml ? raw : '', url: page.url, headers: page.headers }) : null;
  if (missed && opts.render) {
    const rendered = await opts.render(page.url);
    if ('error' in rendered) {
      return { text: `URL: ${page.url}\nStatus: ${page.status}\n\n${rendered.error}`, isError: true, meta: { readIn: 'browser' } };
    }
    const { title, text } = htmlToText(rendered.html, rendered.url);
    const body = capText(text, cap);
    const why = missed === 'blocked' ? 'the plain read was refused' : 'the page is built by a script';
    return {
      text:
        `URL: ${rendered.url}\nRead in your browser (${why}).\nTitle: ${title || '(no title)'}\n\n${body.text || '(no readable text)'}` +
        `${body.truncated ? `\n\n[Truncated at ${cap} characters.]` : ''}`,
      meta: { readIn: 'browser' },
    };
  }

  const hint = statusHint(page.status);
  const head = `URL: ${page.url}\nStatus: ${page.status}${hint ? `\n${hint}` : ''}`;
  if (isHtml) {
    /* Nothing to render it with: a refusal still isn't the page's words. */
    if (isRefusal({ status: page.status, html: raw })) {
      return { text: `URL: ${page.url}\nStatus: ${page.status}\n\n${refusalSentence(safeHost(page.url), page.status)}`, isError: true };
    }
    const { title, text } = htmlToText(raw, page.url);
    const body = capText(text, cap);
    return {
      text:
        `${head}\nTitle: ${title || '(no title)'}\n\n${body.text || '(no readable text: the page may be built by a script — try browser_navigate)'}` +
        `${body.truncated ? `\n\n[Truncated at ${cap} characters.]` : ''}${cut}`,
      ...(page.status >= 400 ? { isError: true } : {}),
    };
  }
  if (type === 'application/json' || type.endsWith('+json')) {
    let pretty = raw;
    try {
      pretty = JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      /* not valid JSON after all; show it as it came */
    }
    const body = capText(pretty, cap);
    return {
      text: `${head}\nType: ${type}\n\n${body.text}${body.truncated ? `\n\n[Truncated at ${cap} characters.]` : ''}${cut}`,
      ...(page.status >= 400 ? { isError: true } : {}),
    };
  }
  if (type === 'application/xml' || type === 'text/xml' || type.endsWith('+xml')) {
    const feed = feedToText(raw, page.url);
    const body = capText(feed ?? raw.trim(), cap);
    return {
      text: `${head}\nType: ${feed ? 'feed' : type}\n\n${body.text}${body.truncated ? `\n\n[Truncated at ${cap} characters.]` : ''}${cut}`,
      ...(page.status >= 400 ? { isError: true } : {}),
    };
  }
  if (type.startsWith('text/')) {
    const body = capText(raw.trim(), cap);
    return {
      text: `${head}\nType: ${type}\n\n${body.text}${body.truncated ? `\n\n[Truncated at ${cap} characters.]` : ''}${cut}`,
      ...(page.status >= 400 ? { isError: true } : {}),
    };
  }
  return {
    text: `${page.url} is ${type || 'an unknown type'}, which web_fetch does not read. Open it with browser_navigate instead.`,
    isError: true,
  };
}

/**
 * An RSS or Atom feed as a list a person could read, or null for other XML.
 * A feed is how many sites hand their headlines to a program, including ones
 * that turn a browser on a cloud computer away.
 */
export function feedToText(xml: string, feedUrl: string): string | null {
  if (!/<(?:rss|feed|rdf:RDF)\b/i.test(xml.slice(0, 4_000))) return null;
  const one = (block: string, tag: string): string => {
    const [first] = elements(block, tag, 1);
    /* Written as text, so marked-up text arrives escaped: decoded, then its tags are dropped. */
    return first ? collapse(htmlToText(decodeEntities(withoutCdata(first.body).slice(0, 20_000)), feedUrl).text.replace(/\s+/g, ' ')) : '';
  };
  const rss = elements(xml, 'item', FEED_ITEMS);
  const items = rss.length ? rss : elements(xml, 'entry', FEED_ITEMS);
  const lines = items.map(({ body: item }, n) => {
    const links = openTags(item, 'link', 10);
    const href = links.find((l) => /rel=["']alternate/i.test(l)) ?? links.find((l) => /href=/i.test(l)) ?? '';
    const raw = one(item, 'link') || decodeEntities(/href=["']([^"']*)/i.exec(href)?.[1] ?? '');
    let link = '';
    try {
      const u = new URL(raw, feedUrl);
      if (raw && /^https?:$/.test(u.protocol)) link = u.toString();
    } catch {
      /* no address that can be opened */
    }
    const when = one(item, 'pubDate') || one(item, 'published') || one(item, 'updated') || one(item, 'dc:date');
    const says = one(item, 'description') || one(item, 'summary');
    return [`${n + 1}. ${one(item, 'title') || '(no title)'}${when ? ` (${when})` : ''}`, link, says && capText(says, 400).text].filter(Boolean).join('\n   ');
  });
  const title = one(items[0] ? xml.slice(0, items[0].at) : xml.slice(0, 20_000), 'title');
  return `Feed: ${title || '(no title)'}\n\n${lines.join('\n\n') || '(nothing in it)'}`;
}

/** Entries read from one feed. More than fit in an answer. */
const FEED_ITEMS = 200;

/*
 * Found by position, not by a pattern over the whole feed: a feed is a
 * stranger's text, and `<x>…</x>` as a pattern takes the square of the time on
 * one that opens many and closes none. Each of these reads the text once.
 */

/** Where `<tag` starts as a whole name, from `from`; -1 when there is none. `lower` is lower-cased. */
function tagAt(lower: string, tag: string, from: number): number {
  for (let at = lower.indexOf(`<${tag}`, from); at >= 0; at = lower.indexOf(`<${tag}`, at + 1)) {
    if (/[\s/>]/.test(lower[at + tag.length + 1] ?? '')) return at;
  }
  return -1;
}

/** The elements called `tag`, in order. One that is never closed ends the search. */
function elements(xml: string, tag: string, max: number): Array<{ at: number; body: string }> {
  const lower = xml.toLowerCase();
  const name = tag.toLowerCase();
  const out: Array<{ at: number; body: string }> = [];
  for (let at = tagAt(lower, name, 0); at >= 0 && out.length < max; ) {
    const open = lower.indexOf('>', at);
    if (open < 0) break;
    if (lower[open - 1] === '/') {
      at = tagAt(lower, name, open);
      continue;
    }
    const close = lower.indexOf(`</${name}`, open);
    if (close < 0) break;
    out.push({ at, body: xml.slice(open + 1, close) });
    at = tagAt(lower, name, close);
  }
  return out;
}

/** The insides of the opening tags called `tag`. */
function openTags(xml: string, tag: string, max: number): string[] {
  const lower = xml.toLowerCase();
  const out: string[] = [];
  for (let at = tagAt(lower, tag, 0); at >= 0 && out.length < max; at = tagAt(lower, tag, at + 1)) {
    const end = lower.indexOf('>', at);
    if (end < 0) break;
    out.push(xml.slice(at + tag.length + 1, end));
  }
  return out;
}

function withoutCdata(text: string): string {
  return text.split('<![CDATA[').join('').split(']]>').join('');
}

/**
 * What to do instead, for a page that answered with an error.
 *
 * A model told only "Status: 403" tries the next guess at the same site, and
 * the next, until the turn runs out -- which is how a research run ended as
 * "Stopped after 12 tool rounds" with nothing to show (0.11.0, a BYOK bot
 * fetching search pages and guessed URLs). Each line says why it failed and
 * the move that has a chance of working.
 */
export function statusHint(status: number): string {
  if (status === 401 || status === 403) {
    return 'This site refused an automated reader, or needs a login. Do not retry it with web_fetch: open it with browser_navigate, or get the same facts from another source.';
  }
  if (status === 404 || status === 410) {
    return 'There is no page at this address. Do not guess more addresses on this site: use web_search to find the real page, or follow a link from a page that loaded.';
  }
  if (status === 429) return 'This site is limiting requests. Do not retry it now: use another source.';
  if (status >= 500) return 'This site had an error of its own. Try another source rather than retrying.';
  if (status >= 400) return 'This page did not load. Try another source rather than retrying the same address.';
  return '';
}

function decode(body: Buffer, charset: string | undefined): string {
  try {
    return new TextDecoder(charset || 'utf-8', { fatal: false }).decode(body);
  } catch {
    return body.toString('utf8');
  }
}

function safeHost(raw: string): string {
  try {
    return new URL(normaliseWebUrl(raw)).host;
  } catch {
    return raw;
  }
}

/* ------------------------------------------------------------------ */
/* web_search                                                          */
/* ------------------------------------------------------------------ */

export type { SearchResult } from './search.js';

/** What the browser fallback hands back for one results page. */
export type BrowsedPage =
  | { html: string; url: string }
  | {
      error: string;
      /** The page asked for a person, and nobody passed it. The search moves on and does not ask again. */
      challenged?: boolean;
    };

export interface BrowseOptions {
  /** Hand a human check to the person (false once one was skipped in this search). */
  askHuman: boolean;
}

export interface SearchOptions {
  /** `https://www.lobstack.ai/api/gateway/v1/search`, when the person is signed in to Lobstack. */
  gatewayUrl?: string | undefined;
  apiKey?: string | undefined;
  /** Sent as `x-lobstack-device` with the Lobstack search. */
  device?: string | undefined;
  /** The person's own Brave Search key, from the vault. */
  braveKey?: string | undefined;
  /** The person's own Tavily key, from the vault. */
  tavilyKey?: string | undefined;
  /** Endpoints, for tests. */
  braveUrl?: string | undefined;
  tavilyUrl?: string | undefined;
  /** The results page the fallback loads, with `{query}` where the query goes. */
  fallbackUrl?: string;
  /** Loads a page in the bot's browser and returns its HTML; the fallback. */
  browse?: (url: string, opts: BrowseOptions) => Promise<BrowsedPage>;
  /** The results pages the fallback tries, in order. Default `SEARCH_ENGINES`. */
  engines?: readonly SearchEngine[];
  /** The agent's queue, spacing, rests and cache. Without one, every call starts fresh. */
  state?: SearchState<ToolOutcome>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export const DEFAULT_SEARCH_FALLBACK = 'https://html.duckduckgo.com/html/?q={query}';

/**
 * Result links out of a DuckDuckGo HTML results page.
 *
 * DDG wraps every link in a redirect (`//duckduckgo.com/l/?uddg=<the url>`);
 * the real address is unwrapped so the bot cites the page, not the tracker.
 */
export function parseSearchPage(html: string, pageUrl: string, count: number): SearchResult[] {
  const results: SearchResult[] = [];
  const snippets = [...html.matchAll(/<(?:a|div|td)\b[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/gi)].map(
    (m) => textOf(m[1] ?? ''),
  );
  let i = 0;
  for (const m of html.matchAll(/<a\b([^>]*class="[^"]*result__a[^"]*"[^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = /\bhref\s*=\s*"([^"]*)"/i.exec(m[1] ?? '')?.[1];
    const snippet = snippets[i] ?? '';
    i += 1;
    if (!href) continue;
    const url = unwrapRedirect(decodeEntities(href), pageUrl);
    if (!url || /duckduckgo\.com\/y\.js/.test(url)) continue; // ads
    results.push({ title: textOf(m[2] ?? '') || url, url, snippet });
    if (results.length >= count) break;
  }
  return results;
}

function textOf(html: string): string {
  return collapse(decodeEntities(html.replace(/<[^>]+>/g, ' ')));
}

function unwrapRedirect(href: string, pageUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(href, pageUrl);
  } catch {
    return null;
  }
  const inner = u.searchParams.get('uddg');
  if (inner) return /^https?:\/\//i.test(inner) ? inner : null;
  return /^https?:$/.test(u.protocol) ? u.toString() : null;
}

function formatResults(query: string, results: SearchResult[], source: string): string {
  if (results.length === 0) {
    return `No results for "${query}" (${source}). Try other words, or open a site you know with web_fetch.`;
  }
  const lines = results.map(
    (r, n) => `${n + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${capText(r.snippet, 300).text}` : ''}`,
  );
  return (
    `Results for "${query}" (${source}):\n\n${lines.join('\n\n')}\n\n` +
    `Read a result with web_fetch before relying on it, and cite the URL you used.`
  );
}

/**
 * The line that says who answered, on every result, so a cost receipt never
 * has to guess: the person's own key costs them at that vendor, Lobstack's
 * search is charged to their Lobstack credit, a browser search costs nothing,
 * and a cached answer cost nothing this time.
 */
function servedBy(provider: SearchProviderId, costUsd: number | null | undefined, cachedAgoMs?: number): string {
  const cost =
    cachedAgoMs !== undefined
      ? ' -- cached, no new charge'
      : provider === 'lobstack'
        ? costUsd != null
          ? ` -- $${costUsd.toFixed(4)} on your Lobstack credit`
          : ' -- charged to your Lobstack credit'
        : provider === 'brave' || provider === 'tavily'
          ? ' -- billed by that service to your key'
          : ' -- no charge';
  const when = cachedAgoMs !== undefined ? ` (from ${Math.max(1, Math.round(cachedAgoMs / 60_000))} min ago)` : '';
  return `\n\nSearch provider: ${PROVIDER_LABEL[provider]}${when}${cost}.`;
}

function served(
  query: string,
  results: SearchResult[],
  provider: SearchProviderId,
  costUsd?: number | null,
  providerCacheHit = false,
): ToolOutcome {
  return {
    text: formatResults(query, results, PROVIDER_LABEL[provider]) + servedBy(provider, costUsd),
    meta: { searchProvider: provider, searchCostUsd: costUsd ?? null, searchCached: false, ...(providerCacheHit ? { providerCacheHit: true } : {}) },
  };
}

/* ------------------------------------------------------------------ */
/* The browser fallback: more than one results page                    */
/* ------------------------------------------------------------------ */

/**
 * Bing wraps every result in `bing.com/ck/a?…&u=a1<base64url of the address>`.
 * The real address is read out of `u`, so the bot cites the page.
 */
function unwrapBing(href: string): string | null {
  let u: URL;
  try {
    u = new URL(href, 'https://www.bing.com/');
  } catch {
    return null;
  }
  if (/(^|\.)bing\.com$/.test(u.hostname) && u.pathname.startsWith('/ck/')) {
    const packed = u.searchParams.get('u') ?? '';
    if (!packed.startsWith('a1')) return null;
    try {
      const inner = Buffer.from(packed.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      return /^https?:\/\//i.test(inner) ? inner : null;
    } catch {
      return null;
    }
  }
  return /^https?:$/.test(u.protocol) && !/(^|\.)bing\.com$/.test(u.hostname) ? u.toString() : null;
}

/** Result links out of a Bing results page: `li.b_algo`, its `h2 a`, its first paragraph. */
export function parseBingPage(html: string, count: number): SearchResult[] {
  const results: SearchResult[] = [];
  for (const m of html.matchAll(/<li\b[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/gi)) {
    const item = m[1] ?? '';
    const a = /<h2\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(item);
    if (!a) continue;
    const href = /\bhref\s*=\s*"([^"]*)"/i.exec(a[1] ?? '')?.[1];
    const url = href ? unwrapBing(decodeEntities(href)) : null;
    if (!url) continue;
    const p = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(item);
    results.push({ title: textOf(a[2] ?? '') || url, url, snippet: p ? textOf(p[1] ?? '') : '' });
    if (results.length >= count) break;
  }
  return results;
}

export interface SearchEngine {
  name: string;
  /** The results page, with `{query}` where the query goes. */
  url: string;
  parse: (html: string, pageUrl: string, count: number) => SearchResult[];
}

/**
 * Tried in order until one gives results. DuckDuckGo's HTML page first (no
 * script, no tracking), Bing second. A configured `fallbackUrl` goes in front,
 * read as a DuckDuckGo-style page, as before.
 */
export const SEARCH_ENGINES: readonly SearchEngine[] = [
  { name: 'DuckDuckGo', url: DEFAULT_SEARCH_FALLBACK, parse: parseSearchPage },
  { name: 'Bing', url: 'https://www.bing.com/search?q={query}&setlang=en', parse: (html, _u, n) => parseBingPage(html, n) },
];

/**
 * A page that asks the browser to prove it is a person, instead of results.
 * See challenge.ts, which is the one place that decides.
 */
export function isBotCheck(html: string, url = ''): boolean {
  return detectChallenge({ html, url }) !== null;
}

/**
 * Whether results are about the query at all.
 *
 * A search engine that takes a browser for a bot does not always refuse it: on
 * 2026-10-07 Bing answered "8th Light agentic AI studio" with pages about the
 * spelling of "8th", and "Qubika AccelerateAI" with Google Maps -- it had kept
 * the first word, or none. Handing that to a bot as results is worse than
 * saying the search failed, so a page where most results share fewer than half
 * of the query's words counts as no results.
 */
export function looksRelevant(query: string, results: readonly SearchResult[]): boolean {
  const terms = [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2))];
  if (terms.length === 0 || results.length === 0) return results.length > 0;
  const need = Math.max(1, Math.ceil(terms.length / 2));
  const hits = results.filter((r) => {
    const hay = `${r.title} ${r.snippet} ${r.url}`.toLowerCase();
    return terms.filter((t) => hay.includes(t)).length >= need;
  });
  return hits.length * 2 >= results.length;
}

export async function webSearch(query: string, rawCount: number | undefined, opts: SearchOptions): Promise<ToolOutcome> {
  const q = query.trim();
  if (!q) return { text: 'Say what to search for.', isError: true };
  const count = Math.min(10, Math.max(1, Math.round(rawCount ?? 5)));
  const state = opts.state ?? new SearchState<ToolOutcome>();
  return state.serial(() => searchOnce(q, count, opts, state));
}

async function searchOnce(q: string, count: number, opts: SearchOptions, state: SearchState<ToolOutcome>): Promise<ToolOutcome> {
  /* The same words twice in ten minutes: the same answer, and nobody asked twice. */
  const hit = state.cached(q, count);
  if (hit) {
    const provider = (hit.value.meta?.searchProvider as SearchProviderId | undefined) ?? 'browser';
    const text = hit.value.text.replace(/\n\nSearch provider: [^\n]*$/, '') + servedBy(provider, null, Date.now() - hit.at);
    return { ...hit.value, text, meta: { ...hit.value.meta, searchCached: true, searchCostUsd: 0 } };
  }

  /* 1 and 2: the APIs, in order. A refusal moves on; nothing is retried. */
  const apis: Array<{ id: ApiProviderId; call: () => Promise<ProviderAnswer> }> = [];
  const common = { query: q, count, fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs };
  if (opts.braveKey) apis.push({ id: 'brave', call: () => braveSearch({ ...common, apiKey: opts.braveKey!, url: opts.braveUrl }) });
  if (opts.tavilyKey) apis.push({ id: 'tavily', call: () => tavilySearch({ ...common, apiKey: opts.tavilyKey!, url: opts.tavilyUrl }) });
  if (opts.gatewayUrl && opts.apiKey) apis.push({ id: 'lobstack', call: () => lobstackSearch({ ...common, apiKey: opts.apiKey!, url: opts.gatewayUrl!, device: opts.device }) });

  const why: string[] = [];
  for (const api of apis) {
    const resting = state.restingFor(api.id);
    if (resting) {
      why.push(`${resting}, so it is not asked again yet`);
      continue;
    }
    await state.space(api.id);
    const answer = await api.call();
    if (answer.ok) {
      const outcome = served(q, answer.results, api.id, answer.costUsd, answer.cacheHit === true);
      if (answer.results.length > 0) state.remember(q, count, outcome);
      return outcome;
    }
    state.rest(api.id, answer.restMs, answer.reason);
    why.push(answer.reason);
    console.error(`[harness-browser] web_search: ${answer.reason}; trying the next way to search`);
  }
  if (apis.length === 0) why.push('no search key and no Lobstack sign-in to search with');
  const because = why.join('; ');

  /* 3: the agent's own browser, last. */
  if (!opts.browse) {
    return { text: `Search is not available here: ${because}, and there is no browser to search with.`, isError: true };
  }

  const engines: Array<SearchEngine & { id: SearchProviderId }> = [
    ...(opts.fallbackUrl ? [{ name: 'the configured search page', url: opts.fallbackUrl, parse: parseSearchPage, id: 'browser' as const }] : []),
    ...(opts.engines ?? SEARCH_ENGINES).map((e) => ({ ...e, id: engineId(e) })),
  ];
  const tried: string[] = [];
  let checked = 0;
  let askHuman = true;
  for (const engine of engines) {
    const pageUrl = engine.url.replace('{query}', encodeURIComponent(q));
    await state.space(engine.id);
    const page = await opts.browse(pageUrl, { askHuman });
    if ('error' in page) {
      tried.push(`${engine.name}: ${page.error}`);
      /* One check skipped is the person's answer for this search: the next engine does not ask again. */
      if (page.challenged) {
        checked += 1;
        askHuman = false;
      }
      continue;
    }
    const results = engine.parse(page.html, page.url, count);
    if (results.length > 0 && looksRelevant(q, results)) {
      const outcome: ToolOutcome = {
        text: formatResults(q, results, `searched ${engine.name} in your browser`) + servedBy(engine.id, 0),
        meta: { searchProvider: engine.id, searchCostUsd: 0, searchCached: false },
      };
      state.remember(q, count, outcome);
      return outcome;
    }
    if (results.length > 0) {
      tried.push(`${engine.name} answered with pages unrelated to the query, which is what it does when it takes the browser for a bot`);
      checked += 1;
    } else if (isBotCheck(page.html, page.url)) {
      /* A browse that did not hand its check to anybody (a test double, an older session). */
      checked += 1;
      tried.push(`${engine.name}: ${humanCheckSkipped(hostOf(page.url), 'unavailable')}`);
    } else {
      tried.push(`${engine.name} had no results`);
    }
  }

  if (checked === 0) {
    const none = tried.every((t) => t.endsWith('had no results'));
    if (none) return { text: formatResults(q, [], 'searched in your browser'), meta: { searchProvider: 'browser', searchCostUsd: 0, searchCached: false } };
  }
  return {
    text:
      `Search did not work (${because}). In your browser: ${tried.join('; ')}.\n\n` +
      `What to do now: do not search the same words again. Read sites you already know with web_fetch, ` +
      `or tell the person what you could not find.` +
      (checked > 0
        ? ` Never try to answer a "prove you are a person" check yourself.`
        : '') +
      ` For search that does not depend on a browser, the person can add a Brave Search or Tavily key, or sign ` +
      `in to Lobstack, in Settings > Engine > Web search.`,
    isError: true,
  };
}

function engineId(engine: SearchEngine): SearchProviderId {
  if (/duckduckgo\./.test(engine.url)) return 'duckduckgo';
  if (/bing\./.test(engine.url)) return 'bing';
  return 'browser';
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}
