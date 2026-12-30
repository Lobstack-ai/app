import type { Readable } from 'node:stream';
import { MAX_ARTIFACT_BYTES } from '@harness/core';
import { FetchRefusal, openGuarded } from '@harness/browser/web';

/*
 * Pictures, videos and sound a connector made, brought into the conversation.
 *
 * WHY THIS EXISTS (2026-10-04). Brandon asked a bot for an image through the
 * Higgsfield connector. The generation worked; what reached the app was a link
 * in a tool result, because `flattenToolResult` turns everything but text into
 * a label and a CDN address is just text. The link did nothing when clicked,
 * he had to paste it into his own browser -- and the bot, holding nothing it
 * could show, wrote an SVG of a unicorn by hand and presented it as the
 * Higgsfield output.
 *
 * So after every connector call the daemon looks for media in what came back
 * -- image/audio blocks, resource links, and media URLs inside text or JSON --
 * downloads it with the same guards `web_fetch` has, and posts it to the
 * thread as a file, which opens it in the canvas. The model is then told the
 * file's name, so it can point at the real thing instead of making one up.
 *
 * Deliberately NOT shaped around one vendor. Generation is usually a job:
 * `generate_image` returns an id and the URLs arrive later from a status call,
 * in whatever JSON that vendor likes. What is common is "an https URL whose
 * path ends in .png" or "a field called image_url", so that is what is read.
 *
 * WHAT IS REFUSED, and why each one:
 *  - anything but http(s); private, loopback, link-local and metadata
 *    addresses, after DNS and on every redirect -- `openGuarded`, shared with
 *    web_fetch, because a tool result is text a stranger may have written;
 *  - a body that is not, by its own first bytes, a raster image, a video or
 *    audio. The name and the Content-Type are claims; the magic number is the
 *    file. SVG and HTML are refused outright: both are documents that run
 *    script, and a ".png" that is really HTML is the oldest trick there is;
 *  - more than the size caps, by the header when it is honest and while
 *    streaming when it is not.
 */

export type MediaKind = 'image' | 'video' | 'audio';

/** Caps by kind. A video is bounded by what the artifact store will hold at all. */
export const MEDIA_CAPS: Record<MediaKind, number> = {
  image: 25 * 1024 * 1024,
  video: MAX_ARTIFACT_BYTES,
  audio: 25 * 1024 * 1024,
};

/** The most media taken from one tool result. A batch of four plus slack. */
export const MAX_MEDIA_PER_RESULT = 6;

export const MEDIA_TIMEOUT_MS = 120_000;

/* ------------------------------------------------------------------ */
/* What the bytes are                                                  */
/* ------------------------------------------------------------------ */

export interface Sniffed {
  kind: MediaKind;
  mediaType: string;
  ext: string;
}

const ascii = (b: Uint8Array, at: number, len: number): string => String.fromCharCode(...b.subarray(at, at + len));

/**
 * What a file is by its first bytes, or null when it is not media this app
 * will show. Null for SVG, HTML, JSON, text and everything unknown: an
 * allow-list, because the failure of a deny-list is rendering a document.
 */
export function sniffMedia(b: Uint8Array): Sniffed | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return { kind: 'image', mediaType: 'image/png', ext: 'png' };
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: 'image', mediaType: 'image/jpeg', ext: 'jpg' };
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return { kind: 'image', mediaType: 'image/gif', ext: 'gif' };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return { kind: 'image', mediaType: 'image/webp', ext: 'webp' };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') return { kind: 'audio', mediaType: 'audio/wav', ext: 'wav' };
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { kind: 'video', mediaType: 'video/webm', ext: 'webm' };
  if (ascii(b, 0, 4) === 'OggS') return { kind: 'audio', mediaType: 'audio/ogg', ext: 'ogg' };
  if (ascii(b, 0, 4) === 'fLaC') return { kind: 'audio', mediaType: 'audio/flac', ext: 'flac' };
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x06) !== 0)) {
    return { kind: 'audio', mediaType: 'audio/mpeg', ext: 'mp3' };
  }
  /* ISO base media: `....ftyp<brand>`. The brand says which kind of file. */
  if (ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4);
    if (brand === 'avif' || brand === 'avis') return { kind: 'image', mediaType: 'image/avif', ext: 'avif' };
    /* HEIC is a picture the webview cannot draw on most machines; refused rather than shown broken. */
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) return null;
    if (brand === 'M4A ' || brand === 'M4B ') return { kind: 'audio', mediaType: 'audio/mp4', ext: 'm4a' };
    if (brand === 'qt  ') return { kind: 'video', mediaType: 'video/quicktime', ext: 'mov' };
    return { kind: 'video', mediaType: 'video/mp4', ext: 'mp4' };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Finding media in a tool result                                      */
/* ------------------------------------------------------------------ */

/**
 * One thing in a result that might be media.
 *
 * `confirmed` is how sure the address is: its path ends in a media extension,
 * or the block said its type. An unconfirmed URL came from a field named like
 * one (`url`, `image_url`, `output`) and is only kept if the server's
 * Content-Type says image, video or audio before any of the body is read.
 */
export type MediaCandidate =
  | { from: 'bytes'; data: Buffer; label: string; prompt: string | null }
  | { from: 'url'; url: string; confirmed: boolean; prompt: string | null };

const MEDIA_EXT = /\.(png|jpe?g|webp|gif|avif|mp4|webm|mov|m4v|mp3|wav|m4a|ogg|oga|flac)$/i;
/** Addresses for a smaller copy, or for something that is not the output at all. */
const NOT_OUTPUT_KEY = /thumb|preview|poster|avatar|icon|logo|favicon|profile|cover_?art|placeholder|blur/i;
/** Fields whose value is plausibly the media itself. */
const MEDIA_KEY = /^(url|uri|src|href|link)$|image|video|audio|media|output|result|file|download|asset|raw|content_?url/i;
const URL_IN_TEXT = /https?:\/\/[^\s<>"'`()[\]{}|\\^]+/gi;

export function isHttpUrl(s: string): boolean {
  if (!/^https?:\/\//i.test(s.trim())) return false;
  try {
    const u = new URL(s.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** The path of a URL ends in a media extension. The query is ignored: `?w=200` is not a file type. */
export function hasMediaExtension(url: string): boolean {
  try {
    return MEDIA_EXT.test(decodeURIComponent(new URL(url).pathname));
  } catch {
    return false;
  }
}

/** URLs in prose, with the punctuation a sentence puts after one taken off. */
export function urlsInText(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(URL_IN_TEXT)) {
    const url = m[0].replace(/[.,;:!?*_~]+$/, '');
    if (isHttpUrl(url)) out.push(url);
  }
  return out;
}

function promptNear(obj: Record<string, unknown>): string | null {
  for (const key of ['prompt', 'text_prompt', 'description', 'title', 'caption']) {
    const v = obj[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

/** Walk parsed JSON: every URL-valued string, with the field it sat in and a prompt beside it. */
function fromJson(value: unknown, add: (c: MediaCandidate) => void, key = '', prompt: string | null = null, depth = 0): void {
  if (depth > 12 || value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (NOT_OUTPUT_KEY.test(key)) return;
    const s = value.trim();
    if (isHttpUrl(s) && !/\s/.test(s)) {
      if (hasMediaExtension(s)) add({ from: 'url', url: s, confirmed: true, prompt });
      else if (MEDIA_KEY.test(key)) add({ from: 'url', url: s, confirmed: false, prompt });
      return;
    }
    /* A sentence or a Markdown field with links in it: only addresses that name a media file. */
    if (s.length < 20_000) for (const url of urlsInText(s)) if (hasMediaExtension(url)) add({ from: 'url', url, confirmed: true, prompt });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) fromJson(item, add, key, prompt, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const here = promptNear(obj) ?? prompt;
    for (const [k, v] of Object.entries(obj)) {
      if (NOT_OUTPUT_KEY.test(k)) continue;
      fromJson(v, add, k, here, depth + 1);
    }
  }
}

/** Text that might be JSON, read as JSON; otherwise its media URLs. */
function fromText(text: string, add: (c: MediaCandidate) => void): void {
  const t = text.trim();
  if (!t) return;
  if (/^[[{]/.test(t)) {
    try {
      fromJson(JSON.parse(t), add);
      return;
    } catch {
      /* not JSON after all; read it as prose */
    }
  }
  for (const url of urlsInText(t)) if (hasMediaExtension(url)) add({ from: 'url', url, confirmed: true, prompt: null });
}

const MEDIA_MIME = /^(image|video|audio)\//i;

/**
 * Everything in one tool result that might be media, in the order it appears,
 * each URL once.
 *
 * Reads the raw MCP result -- content blocks and `structuredContent` -- and
 * also takes a plain string, which is what an engine that does not hand over
 * the raw result (or a local tool) has.
 */
export function findMedia(result: unknown): MediaCandidate[] {
  const out: MediaCandidate[] = [];
  const seen = new Set<string>();
  const add = (c: MediaCandidate): void => {
    if (c.from === 'url') {
      const prior = out.findIndex((o) => o.from === 'url' && o.url === c.url);
      if (prior >= 0) {
        /* The same address seen again more surely (an extension in prose after a bare `url` field) is upgraded. */
        const was = out[prior] as Extract<MediaCandidate, { from: 'url' }>;
        if (c.confirmed && !was.confirmed) out[prior] = { ...was, confirmed: true };
        if (c.prompt && !was.prompt) out[prior] = { ...(out[prior] as typeof was), prompt: c.prompt };
        return;
      }
      if (seen.has(c.url)) return;
      seen.add(c.url);
    }
    out.push(c);
  };

  if (typeof result === 'string') {
    fromText(result, add);
    return out;
  }
  const r = result as { content?: unknown; structuredContent?: unknown } | null;
  if (Array.isArray(r?.content)) {
    for (const block of r.content) {
      const b = block as {
        type?: string;
        text?: unknown;
        data?: unknown;
        mimeType?: unknown;
        uri?: unknown;
        name?: unknown;
        resource?: { uri?: unknown; mimeType?: unknown; blob?: unknown; text?: unknown };
      } | null;
      if (!b || typeof b !== 'object') continue;
      if ((b.type === 'image' || b.type === 'audio') && typeof b.data === 'string') {
        out.push({ from: 'bytes', data: Buffer.from(b.data, 'base64'), label: `an ${b.type} block`, prompt: null });
      } else if (b.type === 'resource_link' && typeof b.uri === 'string' && isHttpUrl(b.uri)) {
        const typed = typeof b.mimeType === 'string' && MEDIA_MIME.test(b.mimeType);
        add({ from: 'url', url: b.uri.trim(), confirmed: typed || hasMediaExtension(b.uri), prompt: null });
      } else if (b.type === 'resource' && b.resource && typeof b.resource === 'object') {
        const res = b.resource;
        const typed = typeof res.mimeType === 'string' && MEDIA_MIME.test(res.mimeType);
        if (typeof res.blob === 'string' && typed) {
          out.push({ from: 'bytes', data: Buffer.from(res.blob, 'base64'), label: 'an embedded file', prompt: null });
        } else if (typeof res.uri === 'string' && isHttpUrl(res.uri)) {
          add({ from: 'url', url: res.uri.trim(), confirmed: typed || hasMediaExtension(res.uri), prompt: null });
        }
        if (typeof res.text === 'string') fromText(res.text, add);
      } else if (b.type === 'text' && typeof b.text === 'string') {
        fromText(b.text, add);
      }
    }
  }
  if (r && typeof r === 'object' && r.structuredContent !== undefined) fromJson(r.structuredContent, add);
  return out;
}

/* ------------------------------------------------------------------ */
/* Downloading one                                                     */
/* ------------------------------------------------------------------ */

export interface Downloaded {
  data: Buffer;
  sniffed: Sniffed;
  /** Where it was in the end, after redirects. */
  url: string;
}

export class MediaRefused extends Error {}

export interface DownloadOptions {
  /** Loopback and private addresses, or a per-host decision. Tests, and nothing else. */
  allowPrivate?: boolean | ((host: string) => boolean);
  timeoutMs?: number;
  caps?: Partial<Record<MediaKind, number>>;
  /** Given up when this is: the run it was for was stopped. */
  signal?: AbortSignal;
}

const mb = (n: number): string => `${Math.round(n / (1024 * 1024))} MB`;

/**
 * Fetch one media URL with every guard, or throw `MediaRefused` with a
 * sentence a model and a person can both read.
 *
 * `confirmed: false` means the address did not say it was media, so the
 * server's Content-Type has to, before a byte of the body is read -- a JSON
 * field called `url` is as likely to be a web page as a picture.
 */
export async function downloadMedia(url: string, confirmed: boolean, opts: DownloadOptions = {}): Promise<Downloaded> {
  const caps = { ...MEDIA_CAPS, ...opts.caps };
  const biggest = Math.max(caps.image, caps.video, caps.audio);
  let opened;
  try {
    opened = await openGuarded(url, {
      allowPrivate: opts.allowPrivate ?? false,
      timeoutMs: opts.timeoutMs ?? MEDIA_TIMEOUT_MS,
      accept: 'image/*,video/*,audio/*;q=0.9,*/*;q=0.1',
    });
  } catch (err) {
    if (err instanceof FetchRefusal) throw new MediaRefused(err.message);
    throw new MediaRefused(`it could not be fetched (${err instanceof Error ? err.message : String(err)})`);
  }
  const { body } = opened;
  const fail = (why: string): never => {
    body.destroy();
    throw new MediaRefused(why);
  };
  if (opened.status < 200 || opened.status >= 300) fail(`the server answered HTTP ${opened.status}`);
  const type = opened.contentType.split(';')[0]!.trim();
  if (type === 'image/svg+xml') fail('it is an SVG, which can carry script, so it is not shown here');
  if (!confirmed && !MEDIA_MIME.test(type) && type !== 'application/octet-stream' && type !== 'binary/octet-stream') {
    fail(`it is ${type || 'not marked as anything'}, not a picture, video or sound`);
  }
  if (opened.contentLength !== null && opened.contentLength > biggest) fail(`it is larger than ${mb(biggest)}`);

  const { signal } = opts;
  if (signal?.aborted) fail('it was stopped');
  const stop = (): void => void body.destroy(new Error('stopped'));
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const data = await readMedia(body, caps, opened.deadline);
    return { ...data, url: opened.url };
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

/**
 * Read a body, deciding what it is from its first bytes and stopping the
 * moment it is not media or passes its kind's cap -- an HTML page is refused
 * after a few bytes, not after the whole page.
 */
function readMedia(stream: Readable, caps: Record<MediaKind, number>, deadline: number): Promise<{ data: Buffer; sniffed: Sniffed }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let sniffed: Sniffed | null = null;
    let done = false;
    const stop = (err: Error | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) {
        stream.destroy();
        reject(err);
        return;
      }
      const data = Buffer.concat(chunks);
      const s = sniffed ?? sniffMedia(data);
      if (!s) reject(new MediaRefused('its contents are not a picture, video or sound this app can show'));
      else resolve({ data, sniffed: s });
    };
    const timer = setTimeout(() => stop(new MediaRefused('it took too long to download')), Math.max(0, deadline - Date.now()));
    stream.on('data', (chunk: Buffer) => {
      if (done) return;
      chunks.push(chunk);
      size += chunk.length;
      if (!sniffed && size >= 16) {
        sniffed = sniffMedia(Buffer.concat(chunks));
        if (!sniffed) return stop(new MediaRefused('its contents are not a picture, video or sound this app can show'));
      }
      if (sniffed && size > caps[sniffed.kind]) stop(new MediaRefused(`it is larger than ${mb(caps[sniffed.kind])}`));
    });
    stream.on('end', () => {
      if (sniffed === null && size > 0 && size < 16) return stop(new MediaRefused('it is too small to be a picture, video or sound'));
      if (size === 0) return stop(new MediaRefused('it was empty'));
      stop(null);
    });
    stream.on('error', (err) => stop(new MediaRefused(`the download failed (${err.message})`)));
  });
}

/** Bytes a block carried, checked like a download: by what they are, and against the cap. */
export function acceptMediaBytes(data: Buffer, caps: Partial<Record<MediaKind, number>> = {}): Sniffed {
  const all = { ...MEDIA_CAPS, ...caps };
  const sniffed = sniffMedia(data);
  if (!sniffed) throw new MediaRefused('its contents are not a picture, video or sound this app can show');
  if (data.length > all[sniffed.kind]) throw new MediaRefused(`it is larger than ${mb(all[sniffed.kind])}`);
  return sniffed;
}

/* ------------------------------------------------------------------ */
/* Naming it                                                           */
/* ------------------------------------------------------------------ */

/** A short title from a prompt: its first sentence, at most 80 characters. */
export function titleFromPrompt(prompt: string): string {
  const first = prompt.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0] ?? '';
  return first.length > 80 ? `${first.slice(0, 79).replace(/\s+\S*$/, '')}…` : first;
}

/**
 * A file name: the title as a slug, a few characters of the content hash, the
 * real extension. The hash is there because the store makes a file posted
 * again under the same name the next VERSION of the first -- right for a
 * report, wrong for four generations from one prompt, which are four files.
 */
export function mediaFileName(title: string, sha256: string, ext: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
  return `${slug || 'generated'}-${sha256.slice(0, 6)}.${ext}`;
}

/** The last segment of a URL's path, for a title when nothing better is known. */
export function nameFromUrl(url: string): string | null {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    const stem = last.replace(MEDIA_EXT, '');
    /* A CDN's UUID is not a name anybody would recognise. */
    if (!stem || /^[0-9a-f-]{16,}$/i.test(stem) || /^[A-Za-z0-9_-]{20,}$/.test(stem)) return null;
    return stem.replace(/[-_]+/g, ' ').trim() || null;
  } catch {
    return null;
  }
}
