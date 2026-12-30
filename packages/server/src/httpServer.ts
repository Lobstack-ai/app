import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { nonceOnlyScripts, withPicker } from '@harness/core';
import { ARRIVAL_CSP } from './connectors/arrival.js';
import { log } from './logger.js';

/**
 * The HTTP face of the daemon.
 *
 * In Phase 1 and 2 the daemon only needed a socket, because the client was a
 * desktop window next to it. Phase 3 puts it in a container, and then the
 * useful shape is one process behind one URL: it serves the client, answers
 * health checks, and upgrades to the WebSocket on the same port. One port to
 * expose, one URL to open on a phone, and no CORS surface because the client
 * and the daemon share an origin.
 *
 * Static serving is small on purpose. This is not a general web server; it
 * serves one built single-page app from one directory, and anything it cannot
 * find falls through to index.html so client routing works.
 */

export interface HttpServerOptions {
  /** Directory holding the built UI. Omitted or missing means API only. */
  uiDir?: string;
  /** Reported by /healthz, so a deploy can be identified. */
  version: string;
  /** Called for /readyz. Return false while the engine is still starting. */
  isReady: () => boolean;
  /**
   * Read attachment content by hash, for `GET /attachments/<sha256>`.
   *
   * A function rather than a directory, because the directory follows the
   * active workspace and this server outlives a workspace switch. Returning
   * null is "no such content", which is the only answer this route is allowed
   * to give about a file it cannot find.
   *
   * WHY SERVE THESE AT ALL, RATHER THAN INLINE THEM
   *
   * The alternative is a `data:` URL in the message payload. A 5MB screenshot
   * becomes 6.7MB of base64 inside the JSON for the thread, re-sent on every
   * reload, held in memory by the client for as long as the thread is open, and
   * repeated for every message that carries it. A URL under the origin the app
   * is already served from costs one request, is cached by the browser, and
   * needs no CSP change — `img-src 'self'` already covers it.
   */
  readAttachment?: (sha256: string) => Buffer | null;
  /**
   * Read a speech-model file by its repository-relative path, for
   * `GET /voice/<path>`.
   *
   * WHY THE MODEL IS SERVED RATHER THAN FETCHED BY THE CLIENT DIRECTLY
   *
   * Transcription runs in the webview, because that is where the audio already
   * is and because the browser build of transformers.js needs no native module
   * — `onnxruntime-web` is one 13.6 MiB `.wasm`, against 288 MiB for
   * `onnxruntime-node` plus a postinstall that fetches a CUDA provider useless
   * on a CPU-only machine.
   *
   * But the webview cannot reach huggingface.co: the app's CSP is
   * `connect-src 'self' ws://127.0.0.1:8787`, and widening it to a third-party
   * host to download forty megabytes of model would be a poor trade for a
   * desktop app that is otherwise entirely local. The daemon has the network
   * access and the disk; it fetches the model once and serves it from the
   * origin the client is already on. No CSP change, and the bytes never leave
   * the machine.
   */
  readVoiceFile?: (path: string) => Buffer | null;
  /**
   * Reads out what a one-time ticket was made for, for `GET /speech/<id>`.
   * Null when there is no such ticket. Answers the way to stop it.
   */
  speak?: (id: string, frame: (pcm: Buffer) => void, end: (problem?: string) => void) => (() => void) | null;
  /**
   * Handle an inbound event delivery, for `POST /events/<triggerId>`. M3.1.
   *
   * A function rather than the ingress object itself, for the same reason
   * `readAttachment` is one: this server outlives a workspace switch, and the
   * ingress belongs to a workspace. Absent means the route answers 404, which is
   * the honest answer on a daemon that has no workspace to deliver to.
   */
  deliverEvent?: (input: {
    triggerId: string;
    body: Buffer;
    signature: unknown;
    eventName: string;
    deliveryId: string;
  }) => Promise<
    | { kind: 'ran' }
    | { kind: 'refused'; reason: string }
    | 'not_found'
    | 'bad_signature'
  >;
  /**
   * Where a browser comes back to after standard MCP sign-in, for
   * `GET /oauth/mcp/callback?code=...&state=...`. Answers with the status and
   * the small page to show. See connectors/mcpAuth.ts.
   *
   * On this server rather than a port of its own because this is the port
   * that is already listening, on loopback, for as long as the app runs --
   * and a redirect URI registered with a vendor has to stay the same.
   */
  mcpCallback?: (params: URLSearchParams) => Promise<{ status: number; html: string }>;
}

/**
 * The largest event body accepted, in bytes.
 *
 * 1 MiB, argued against the payloads rather than chosen as a round number: the
 * three events this acts on are 10-60 KB, and GitHub's own ceiling is 25 MB,
 * which there is no reason to accept. The 30 MB in `wsServer.ts` is a different
 * job -- it carries four 5 MB images -- and the two must not be "unified".
 */
const MAX_EVENT_BYTES = 1024 * 1024;

/**
 * Read a request body, with a hard ceiling.
 *
 * There was no body reader anywhere in this file until now, because every route
 * was a read. The ceiling is checked twice on purpose: `content-length` first so
 * an honest oversized request is refused before a byte is read, and then while
 * accumulating, because that header is a claim and a chunked request has none at
 * all. Without the second check a sender can stream gigabytes into a promise
 * nobody is limiting.
 */
async function readBody(req: IncomingMessage, limit: number): Promise<Buffer | 'too_large'> {
  const declared = Number(req.headers['content-length'] ?? '');
  if (Number.isFinite(declared) && declared > limit) return 'too_large';

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > limit) {
        resolve('too_large');
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** One header value, as a string, or ''. */
function header(req: IncomingMessage, name: string): string {
  const raw = req.headers[name];
  return typeof raw === 'string' ? raw : '';
}

/**
 * Content types for the speech model, by extension.
 *
 * Unlike an attachment — which is served as `application/octet-stream` because
 * its type is whatever a browser guessed when somebody picked the file — these
 * are ours. The set of servable paths is a fixed allow-list in
 * `voice/model.ts`, so nothing a caller supplies chooses a type here.
 *
 * `.wasm` has to be right and is the reason this table exists at all:
 * `WebAssembly.instantiateStreaming` refuses anything that is not
 * `application/wasm`, and falls back to a slower path or fails outright.
 */
const VOICE_MIME: Record<string, string> = {
  /*
   * Two of these have to be exactly right or the feature does not start, and
   * both fail far from their cause.
   *
   * `.wasm`: `WebAssembly.instantiateStreaming` rejects anything that is not
   * `application/wasm` outright.
   *
   * `.js` / `.mjs`: the webview reaches the runtime through a dynamic
   * `import()`, and a module served as `application/octet-stream` is refused
   * by the module loader on MIME grounds alone — with `nosniff` set, which it
   * is below, there is no fallback. The error names the strict MIME check and
   * not the server that caused it.
   */
  '.wasm': 'application/wasm',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.onnx': 'application/octet-stream',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Origins the desktop shell serves the packaged UI from.
 *
 * A shell window is not served by this daemon -- it loads the UI from its own
 * scheme and then talks to 127.0.0.1 over the network. So every request it
 * makes for attachment content is cross-origin, and without a matching
 * `Access-Control-Allow-Origin` the webview blocks the response before the app
 * ever sees it. That is one of the three separate reasons attached images
 * rendered broken in the desktop build.
 *
 * An allow-list of exactly these three rather than `*`: attachment URLs are
 * unguessable (a 64-hex content hash), but "unguessable" is not an access
 * control, and a wildcard would let any page a browser happens to load read
 * anything it learned the hash of.
 */
const SHELL_ORIGINS = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);

export function createHttpServer(opts: HttpServerOptions): Server {
  const uiRoot = opts.uiDir && existsSync(opts.uiDir) ? resolve(opts.uiDir) : null;
  const startedAt = Date.now();

  /*
   * One bad request is one bad answer. An address nobody can read (`/%`, `//`)
   * throws where it is taken apart, and anything thrown out of here reaches the
   * daemon's last handler, which stops every agent on the computer.
   */
  return createServer((req, res) => {
    try {
      answer(req, res);
    } catch (err) {
      const theirs = err instanceof URIError || (err as { code?: unknown } | null)?.code === 'ERR_INVALID_URL';
      if (!theirs) log().error('http', 'a request failed', { err });
      if (res.headersSent) res.destroy();
      else json(res, theirs ? 400 : 500, { error: theirs ? 'That address can’t be read.' : 'Something went wrong.' });
    }
  });

  function answer(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? '/', 'http://localhost');

    /*
     * Inbound events. M3.1, and the first route here that takes a POST.
     *
     * FIRST IN THE CHAIN, for two reasons that are not about collisions. It has
     * to be reached before the `if (!uiRoot)` bail further down -- an API-only
     * daemon in a container is exactly where webhooks matter, which is the same
     * argument the attachment route makes -- and before the blanket GET/HEAD 405
     * that every other route shares.
     *
     * WHAT THE RESPONSE MUST NOT SAY. This body lands in GitHub's delivery log,
     * which every admin of that repository can read. So: no payload, no trigger
     * name, no bot name, no workspace name, no instruction, no extracted value,
     * and above all NO runId or threadId -- those identify a private conversation
     * and would sit in somebody else's database forever.
     */
    const event = /^\/events\/(trg_[0-9a-f]{20})$/.exec(url.pathname);
    if (event) {
      const triggerId = event[1] ?? '';
      if (req.method !== 'POST') {
        json(res, 405, { error: 'Send a POST.' });
        return;
      }
      if (!opts.deliverEvent) {
        json(res, 404, { error: 'No such event endpoint.' });
        return;
      }
      /*
       * `application/json` only. GitHub's other delivery format is
       * `x-www-form-urlencoded` with the JSON inside a `payload=` field, and
       * supporting both would be two parse paths into the one place untrusted
       * bytes enter this process. Refused with the setting to change.
       */
      const contentType = header(req, 'content-type').split(';')[0]?.trim().toLowerCase();
      if (contentType !== 'application/json') {
        json(res, 415, {
          error: 'Send application/json. Change the webhook’s content type setting.',
        });
        return;
      }

      void readBody(req, MAX_EVENT_BYTES)
        .then(async (body) => {
          if (body === 'too_large') {
            json(res, 413, { error: 'Body too large.' });
            return;
          }
          const outcome = await opts.deliverEvent!({
            triggerId,
            body,
            /* The signature is over the RAW bytes. Any re-serialisation between
               here and the check invalidates it. */
            signature: req.headers['x-hub-signature-256'],
            eventName: header(req, 'x-github-event').slice(0, 64),
            deliveryId: header(req, 'x-github-delivery').slice(0, 128) || 'none',
          });

          if (outcome === 'not_found') {
            /*
             * Kept distinct from the 401 below, and the instinct to merge them
             * will come back. It leaks nothing -- the id is in the URL, so anyone
             * who can ask already read the hook's configuration, and twenty hex
             * characters are not enumerable -- and merging them makes a typo
             * undebuggable.
             */
            json(res, 404, { error: 'No such event endpoint.' });
            return;
          }
          if (outcome === 'bad_signature') {
            json(res, 401, { error: 'Signature did not verify.' });
            return;
          }
          if (outcome.kind === 'ran') {
            json(res, 202, { ok: true, accepted: true });
            return;
          }
          if (outcome.reason === 'rate' || outcome.reason === 'daily') {
            json(res, 429, { ok: false, reason: 'rate_limited' });
            return;
          }
          /*
           * 200 and not 503 for a refusal, deliberately: GitHub retries a
           * non-2xx, and re-delivering an event that was refused for being a
           * duplicate, or for a bot over its budget, would turn one dropped event
           * into a retry loop. A person's billing state is also not something to
           * report to a third party.
           */
          json(res, 200, { ok: true, accepted: false, reason: outcome.reason });
        })
        .catch(() => {
          json(res, 400, { error: 'That request could not be read.' });
        });
      return;
    }

    /*
     * The end of a standard MCP sign-in. Before the `uiRoot` bail for the same
     * reason events are: an API-only daemon signs in too.
     *
     * The query carries a one-time code, so the page is `no-store` and sends
     * no referrer, and it loads nothing: its CSP allows only its own inline
     * style and this address's own pictures and font. The state in the query is checked by the handler (single use,
     * ten minutes, started by this daemon); this route only carries it there.
     */
    if (url.pathname === '/oauth/mcp/callback') {
      if (req.method !== 'GET') {
        json(res, 405, { error: 'Method not allowed.' });
        return;
      }
      if (!opts.mcpCallback) {
        json(res, 404, { error: 'No sign-in is waiting here.' });
        return;
      }
      void opts
        .mcpCallback(url.searchParams)
        .catch(() => ({ status: 500, html: '<!doctype html><title>Not connected</title><p>The sign-in could not be finished.</p>' }))
        .then(({ status, html }) => {
          res.writeHead(status, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': ARRIVAL_CSP,
          });
          res.end(html);
        });
      return;
    }

    if (url.pathname === '/healthz') {
      /*
       * GET and HEAD, like every other route here.
       *
       * These two answered ANY method, including POST, until this file gained its
       * first route that takes one. Two lines each, and they belong in this commit
       * rather than a tidy-up: a reader needs the file to have one rule about
       * methods now that it has a route where the rule matters.
       */
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { error: 'This endpoint is read-only.' });
        return;
      }
      // Liveness: the process is up. Deliberately does not touch the database
      // or the engine -- an orchestrator restarting the container because a
      // model provider is slow would make an outage worse.
      json(res, 200, {
        ok: true,
        version: opts.version,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      });
      return;
    }

    if (url.pathname === '/readyz') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { error: 'This endpoint is read-only.' });
        return;
      }
      // Readiness: it can actually serve. A load balancer should hold traffic
      // until this passes.
      const ready = opts.isReady();
      json(res, ready ? 200 : 503, { ready });
      return;
    }

    /*
     * Attachment content, addressed by hash.
     *
     * Before the `uiRoot` check, because an API-only daemon still has threads
     * with images in them. GET and HEAD only, like everything else here.
     */
    const attachment = /^\/attachments\/([0-9a-f]{64})$/.exec(url.pathname);
    if (attachment) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { error: 'Method not allowed.' });
        return;
      }
      const data = opts.readAttachment?.(attachment[1]!) ?? null;
      if (!data) {
        json(res, 404, { error: 'No such attachment.' });
        return;
      }
      /*
       * `application/octet-stream` and an explicit `nosniff`, deliberately.
       *
       * The stored media type is whatever a browser guessed when the person
       * picked the file, and echoing it back would let an attachment choose how
       * this origin renders it — an HTML file served as text/html from the same
       * origin as the app is a stored XSS. The client knows the real type from
       * the message row and sets it on the element it builds; nothing here has
       * to trust the file about itself.
       */
      const origin = req.headers.origin;
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(data.byteLength),
        'x-content-type-options': 'nosniff',
        'content-disposition': 'inline',
        // Content-addressed, so the bytes behind this URL can never change.
        'cache-control': 'private, max-age=31536000, immutable',
        // The desktop shell is a different origin to this daemon; without
        // this the webview drops the response and every image renders broken.
        ...(typeof origin === 'string' && SHELL_ORIGINS.has(origin)
          ? { 'access-control-allow-origin': origin, vary: 'Origin' }
          : {}),
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(data);
      return;
    }

    /*
     * An HTML attachment as a page whose scripts may run -- ONLY in a sandbox.
     *
     * The viewer shows HTML in a `srcdoc` frame with scripts off. When the
     * person presses "Run scripts in this page", a srcdoc frame is no use:
     * it inherits the desktop window's CSP, which (rightly) forbids inline
     * script. So the frame loads this instead.
     *
     * `Content-Security-Policy: sandbox allow-scripts` with no
     * `allow-same-origin` makes the response an opaque origin wherever it is
     * loaded -- in the viewer's frame, or typed into a browser's address bar
     * -- so it can never read this daemon's origin, its storage or the app's.
     * `connect-src 'none'` and no other network source mean the page cannot
     * phone anywhere, `form-action 'none'` that it cannot post anywhere, and
     * `frame-ancestors` that only the app may frame it. The route is still
     * content-addressed and read-only, exactly like the one above.
     */
    const page = /^\/attachments\/([0-9a-f]{64})\/page$/.exec(url.pathname);
    if (page) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { error: 'Method not allowed.' });
        return;
      }
      const stored = opts.readAttachment?.(page[1]!) ?? null;
      if (!stored) {
        json(res, 404, { error: 'No such attachment.' });
        return;
      }
      /*
       * Point and ask (`?point=1`): the canvas's picker goes in first, under
       * a fresh nonce. With `scripts=0` the nonce is the ONLY script source,
       * so the page's own scripts still do not run -- the person pointed,
       * they did not press Run scripts. See core/src/framePicker.ts.
       */
      const point = url.searchParams.get('point') === '1';
      const nonce = point ? randomBytes(18).toString('base64') : '';
      const data = point ? Buffer.from(withPicker(stored.toString('utf8'), nonce)) : stored;
      const policy = point && url.searchParams.get('scripts') === '0' ? nonceOnlyScripts(SANDBOXED_PAGE_CSP, nonce) : SANDBOXED_PAGE_CSP;
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': String(data.byteLength),
        'content-security-policy': policy,
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(data);
      return;
    }

    /*
     * Speech-model files, addressed by their own path.
     *
     * Before the `uiRoot` check for the same reason attachments are: this is
     * the daemon's content, not the client's, and an API-only daemon that has
     * fetched a model should still hand it over.
     *
     * The guard is the allow-list in `voice/model.ts` rather than a pattern.
     * A model file is named by a relative path — `onnx/encoder_model_…` — so
     * there is no character class that both admits a slash and excludes
     * `../../harness.db`, and a prefix check has to stay correct as the code
     * around it moves. A list of string equalities does not.
     */
    if (url.pathname.startsWith('/voice/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { error: 'Method not allowed.' });
        return;
      }
      // Decoded before it is matched: an allow-list compared against a raw
      // path would be walked straight past by `%2e%2e%2f`.
      let path: string;
      try {
        path = decodeURIComponent(url.pathname.slice('/voice/'.length));
      } catch {
        json(res, 404, { error: 'No such model file.' });
        return;
      }
      const data = opts.readVoiceFile?.(path) ?? null;
      if (!data) {
        json(res, 404, { error: 'No such model file.' });
        return;
      }
      const dot = path.lastIndexOf('.');
      res.writeHead(200, {
        'content-type': VOICE_MIME[path.slice(dot)] ?? 'application/octet-stream',
        'content-length': String(data.byteLength),
        'x-content-type-options': 'nosniff',
        // Pinned by size to a named revision, and re-fetched under a new name
        // if that ever changes, so the bytes behind this URL do not move.
        'cache-control': 'private, max-age=31536000, immutable',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(data);
      return;
    }

    /*
     * Lobstack's voice, as it is made: raw 16-bit sound, a frame at a time.
     *
     * The address is a ticket from `speech.say`: random, good once and for
     * half a minute, so a page in some other browser tab can't make this
     * computer talk. Closing the connection hushes it.
     */
    const spoken = /^\/speech\/([0-9a-f]{32})$/.exec(url.pathname);
    if (spoken) {
      if (req.method !== 'GET') {
        json(res, 405, { error: 'Method not allowed.' });
        return;
      }
      const origin = req.headers.origin;
      const begin = (): void => {
        if (res.headersSent) return;
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store',
          ...(typeof origin === 'string' && SHELL_ORIGINS.has(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}),
        });
      };
      const hush = opts.speak?.(
        spoken[1]!,
        (pcm) => {
          begin();
          res.write(pcm);
        },
        (problem) => {
          /* Broken off, not finished: the window falls back to the computer's own voice. */
          if (problem && !res.headersSent) json(res, 500, { error: 'The voice stopped.' });
          else if (problem) res.destroy();
          else {
            begin();
            res.end();
          }
        },
      );
      if (!hush) {
        json(res, 404, { error: 'Nothing to say there.' });
        return;
      }
      res.on('close', hush);
      return;
    }

    if (!uiRoot) {
      json(res, 404, { error: 'This daemon is running without a bundled client.' });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'Method not allowed.' });
      return;
    }

    serveStatic(uiRoot, url.pathname, req, res);
  }
}

/**
 * The policy an HTML attachment runs under when its scripts are allowed.
 * Exported for the test that holds it to `sandbox` without same-origin.
 */
export const SANDBOXED_PAGE_CSP = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' data:",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self' tauri: http://tauri.localhost https://tauri.localhost http://localhost:* http://127.0.0.1:*",
].join('; ');

/**
 * The policy for the browser-served control panel.
 *
 * The desktop shell has its own Tauri policy, but a UI opened directly from a
 * daemon does not get that protection. Keep this policy here, next to the
 * static response that uses it, so a new daemon-served page cannot silently
 * lose its browser boundary.
 *
 * The UI is a bundled SPA: scripts, styles, fonts, workers and frames all come
 * from this origin. User-visible previews use blob/data URLs, and the client
 * connects back to the daemon over the same-origin WebSocket. No remote source
 * is needed by the control panel itself.
 */
export const CONTROL_PANEL_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'self' ws: wss: http://127.0.0.1:8787 http://localhost:8787",
  "worker-src 'self' blob:",
  "frame-src 'self' http://127.0.0.1:8787 http://localhost:8787",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

function serveStatic(
  root: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '');

  // Path traversal guard. `normalize` collapses `..`, and the resolved path
  // must still sit inside the root -- a served directory is the one place a
  // daemon most easily hands out the rest of the disk.
  const candidate = resolve(root, normalize(relative));
  if (candidate !== root && !candidate.startsWith(root + sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  const file = pickFile(candidate, root);
  if (!file) {
    res.writeHead(404).end('Not found');
    return;
  }

  const ext = extname(file).toLowerCase();
  const isIndex = file.endsWith(`${sep}index.html`);
  res.writeHead(200, {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    // Vite fingerprints its assets, so they are immutable; index.html must not
    // be cached or a deploy would not reach anyone already holding a tab open.
    'cache-control': isIndex ? 'no-cache' : 'public, max-age=31536000, immutable',
    // The client and the daemon share an origin, so nothing needs to embed
    // this or frame it.
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': CONTROL_PANEL_CSP,
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
}

function pickFile(candidate: string, root: string): string | null {
  try {
    const stat = statSync(candidate);
    if (stat.isFile()) return candidate;
    if (stat.isDirectory()) {
      const index = join(candidate, 'index.html');
      if (existsSync(index)) return index;
    }
  } catch {
    // not on disk -- fall through to the SPA entry point
  }
  // Unknown path with no extension: this is a client route, so hand back the
  // app and let it decide. A missing asset (which has an extension) is a real
  // 404 and must not be answered with HTML.
  if (!extname(candidate)) {
    const index = join(root, 'index.html');
    if (existsSync(index)) return index;
  }
  return null;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}
