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
}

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

export function createHttpServer(opts: HttpServerOptions): Server {
  const uiRoot = opts.uiDir && existsSync(opts.uiDir) ? resolve(opts.uiDir) : null;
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
