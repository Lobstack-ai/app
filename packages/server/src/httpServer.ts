import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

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

export function createHttpServer(opts: HttpServerOptions): Server {  const uiRoot = opts.uiDir && existsSync(opts.uiDir) ? resolve(opts.uiDir) : null;
  const startedAt = Date.now();

  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (url.pathname === '/healthz') {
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
     * around it moves. Ten string equalities do not.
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

    if (!uiRoot) {
      json(res, 404, { error: 'This daemon is running without a bundled client.' });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'Method not allowed.' });
      return;
    }

    serveStatic(uiRoot, url.pathname, req, res);
  });
}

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
