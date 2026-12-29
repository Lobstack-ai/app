import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { SANDBOXED_PAGE_CSP, createHttpServer } from './httpServer.js';

/**
 * The one route that hands a file back over HTTP.
 *
 * Everything else this server does is `/healthz`, `/readyz` and static assets
 * it shipped with. `/attachments/<sha256>` is the first route that serves
 * content a person supplied, which makes it the first one worth attacking.
 *
 * Two properties carry the weight.
 *
 * The path is a hash or it is nothing. Content addressing means a well-behaved
 * caller can only ever produce a hash; this route takes its argument from a
 * URL, where callers are not well-behaved.
 *
 * And the response never echoes the file's own idea of what it is. The stored
 * media type is whatever a browser guessed when somebody picked the file, so
 * serving it back would let an attachment choose how this origin renders it —
 * an HTML file served as text/html from the app's own origin is stored XSS.
 */

const HASH = 'a'.repeat(64);
const servers: Array<{ close: () => void }> = [];

async function serve(read: (sha: string) => Buffer | null, uiDir?: string): Promise<string> {
  const server = createHttpServer({
    version: 'test',
    isReady: () => true,
    readAttachment: read,
    ...(uiDir ? { uiDir } : {}),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push({ close: () => server.close() });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

/* `/%` used to stop the daemon, and with it every agent that was working (#210). */
describe('an address nobody can read', () => {
  const raw = (base: string, path: string): Promise<number> =>
    new Promise((resolve, reject) => {
      const u = new URL(base);
      request({ host: u.hostname, port: u.port, path }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      })
        .on('error', reject)
        .end();
    });
  it.each(['/%', '/%E0%A4%A', '/a/%zz/b', '//'])('is turned away, and the next request is answered: %s', async (path) => {
    const base = await serve(() => null, import.meta.dirname);
    expect(await raw(base, path)).toBe(400);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
  });
  it('and one request going wrong inside is one failed answer', async () => {
    const base = await serve(() => {
      throw new Error('disk');
    });
    expect((await fetch(`${base}/attachments/${HASH}`)).status).toBe(500);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
  });
});

describe('serving attachment content', () => {
  it('returns the bytes for a hash it knows', async () => {
    const base = await serve((sha) => (sha === HASH ? Buffer.from('the contents') : null));
    const res = await fetch(`${base}/attachments/${HASH}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('the contents');
  });

  /*
   * Never the stored media type. A file that could choose its own
   * `content-type` on this origin could choose to be text/html.
   */
  it('never lets the file say how it should be rendered', async () => {
    const base = await serve(() => Buffer.from('<script>alert(1)</script>'));
    const res = await fetch(`${base}/attachments/${HASH}`);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('is cacheable forever, because the bytes behind a hash cannot change', async () => {
    const base = await serve(() => Buffer.from('x'));
    const res = await fetch(`${base}/attachments/${HASH}`);
    expect(res.headers.get('cache-control')).toContain('immutable');
    expect(res.headers.get('cache-control')).toContain('private');
  });

  /*
   * The one place an attachment IS served as HTML: the viewer's "Run scripts
   * in this page". Safe only because the response puts itself in a sandbox
   * with no same-origin -- an opaque origin even when the address is opened
   * directly -- and has no network. These are the properties, held.
   */
  it('serves an HTML page for scripts only inside a sandbox that is never this origin', async () => {
    const base = await serve(() => Buffer.from('<script>parent.document</script>'));
    const res = await fetch(`${base}/attachments/${HASH}/page`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toBe(SANDBOXED_PAGE_CSP);
    expect(csp.startsWith('sandbox allow-scripts;')).toBe(true);
    expect(csp).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups|allow-forms/);
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toMatch(/frame-ancestors [^;]*'self'/);
  });

  /*
   * Point and ask: the canvas's picker is added to the page, and with the
   * page's scripts off the picker's nonce is the only script that may run.
   * The sandbox and the no-network rules are the same policy, word for word.
   */
  it('adds the picker under a nonce, and keeps the page’s own scripts off unless asked', async () => {
    const base = await serve(() => Buffer.from('<!doctype html><script>parent.document</script><p>x</p>'));
    const off = await fetch(`${base}/attachments/${HASH}/page?point=1&scripts=0`);
    const csp = off.headers.get('content-security-policy') ?? '';
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp.startsWith('sandbox allow-scripts;')).toBe(true);
    expect(csp).not.toMatch(/allow-same-origin/);
    expect(csp).toContain("connect-src 'none'");
    const body = await off.text();
    expect(body.startsWith(`<!doctype html><script nonce="${nonce}">`)).toBe(true);
    expect(body).toContain('lob-picker');
    expect(Number(off.headers.get('content-length'))).toBe(Buffer.byteLength(body));
    // A second load gets a different nonce: a page cannot learn one and reuse it.
    const again = (await fetch(`${base}/attachments/${HASH}/page?point=1&scripts=0`)).headers.get('content-security-policy');
    expect(again).not.toBe(csp);

    const on = await fetch(`${base}/attachments/${HASH}/page?point=1`);
    expect(on.headers.get('content-security-policy')).toBe(SANDBOXED_PAGE_CSP);
    expect(await on.text()).toContain('lob-picker');
    // Without point, the page is served as it always was.
    expect(await (await fetch(`${base}/attachments/${HASH}/page`)).text()).not.toContain('lob-picker');
  });

  it('404s the page route for a hash it does not have, and refuses writes', async () => {
    const base = await serve(() => null);
    expect((await fetch(`${base}/attachments/${HASH}/page`)).status).toBe(404);
    const withFile = await serve(() => Buffer.from('x'));
    expect((await fetch(`${withFile}/attachments/${HASH}/page`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${withFile}/attachments/nothash/page`)).status).not.toBe(200);
  });

  it('404s a hash it does not have, rather than erroring', async () => {
    const base = await serve(() => null);
    expect((await fetch(`${base}/attachments/${HASH}`)).status).toBe(404);
  });

  /*
   * The desktop shell is a different origin to this daemon.
   *
   * It loads the UI from its own scheme and then reaches 127.0.0.1 over the
   * network, so every attachment request it makes is cross-origin. Without a
   * matching allow-origin the webview drops the response before the app sees
   * it, and every attached image renders broken -- in the desktop build only,
   * which is what kept this hidden.
   */
  for (const origin of ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']) {
    it(`lets the desktop shell read the bytes (${origin})`, async () => {
      const base = await serve(() => Buffer.from('x'));
      const res = await fetch(`${base}/attachments/${HASH}`, { headers: { origin } });
      expect(res.headers.get('access-control-allow-origin')).toBe(origin);
      expect(res.headers.get('vary')).toBe('Origin');
    });
  }

  /*
   * An unguessable URL is not an access control. Any other origin gets the
   * bytes only if the browser already considered it same-origin.
   */
  it('does not hand the bytes to any origin that asks', async () => {
    const base = await serve(() => Buffer.from('x'));
    const res = await fetch(`${base}/attachments/${HASH}`, {
      headers: { origin: 'https://evil.example' },
    });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  /*
   * The route pattern is the guard, so a traversal never reaches the reader at
   * all. Asserted by recording whether it was called: a 404 alone would also
   * be produced by a reader that looked, found nothing, and could have found
   * something for a different input.
   */
  it('does not even ask the reader for a path that is not a hash', async () => {
    const asked: string[] = [];
    const base = await serve((sha) => {
      asked.push(sha);
      return Buffer.from('should never be served');
    });

    for (const bad of [
      '../../harness.db',
      '..%2f..%2fharness.db',
      `${HASH}/../../harness.db`,
      'A'.repeat(64), // uppercase is not the hex this route accepts
      'g'.repeat(64),
      `${HASH}x`,
      HASH.slice(0, 63),
    ]) {
      const res = await fetch(`${base}/attachments/${bad}`);
      expect(res.status, `${bad} was served`).not.toBe(200);
    }
    expect(asked).toEqual([]);
  });

  it('answers HEAD with the size and no body', async () => {
    const base = await serve(() => Buffer.from('twelve bytes'));
    const res = await fetch(`${base}/attachments/${HASH}`, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe('12');
    expect(await res.text()).toBe('');
  });

  it('refuses a method that is not a read', async () => {
    const base = await serve(() => Buffer.from('x'));
    expect((await fetch(`${base}/attachments/${HASH}`, { method: 'POST' })).status).toBe(405);
  });

  /* An API-only daemon still has threads with images in them. */
  it('serves attachments even with no bundled client', async () => {
    const base = await serve(() => Buffer.from('x'));
    expect((await fetch(`${base}/attachments/${HASH}`)).status).toBe(200);
    // While everything else is still the "no client" 404.
    expect((await fetch(`${base}/index.html`)).status).toBe(404);
  });

  it('is absent rather than broken when no reader was supplied', async () => {
    const server = createHttpServer({ version: 'test', isReady: () => true });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push({ close: () => server.close() });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await fetch(`${base}/attachments/${HASH}`)).status).toBe(404);
  });
});

/**
 * Serving the speech model over HTTP.
 *
 * The model is fetched by the daemon and read by the WEBVIEW, which is where
 * transcription runs — the audio is already there, and the browser build of
 * transformers.js needs no native module. The webview cannot reach
 * huggingface.co (`connect-src 'self' ws://127.0.0.1:8787`), so the daemon
 * serves what it fetched from the origin the client is already on.
 *
 * This route differs from `/attachments/<sha256>` in the one way that matters
 * to its security: an attachment is named by a hash, so the pattern IS the
 * guard, while a model file is named by its own relative path and no pattern
 * both admits `onnx/…` and excludes `../../harness.db`. The guard is an
 * allow-list, and these tests check that the route reaches it un-decoded
 * tricks and all.
 */
describe('serving the speech model', () => {
  async function serveVoice(read: (path: string) => Buffer | null): Promise<string> {
    const server = createHttpServer({ version: 'test', isReady: () => true, readVoiceFile: read });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push({ close: () => server.close() });
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it('serves a file the reader allows', async () => {
    const base = await serveVoice((p) =>
      p === 'config.json' ? Buffer.from('{"ok":true}') : null,
    );
    const res = await fetch(`${base}/voice/config.json`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"ok":true}');
  });

  /*
   * The one content type that has to be exactly right. Chrome's
   * `WebAssembly.instantiateStreaming` rejects anything that is not
   * `application/wasm` outright — served as octet-stream the model loads by a
   * slower path or not at all, and the symptom is far from the cause.
   */
  it('serves wasm as application/wasm, because streaming compilation demands it', async () => {
    const base = await serveVoice(() => Buffer.from([0x00, 0x61, 0x73, 0x6d]));
    const res = await fetch(`${base}/voice/onnx/runtime.wasm`);
    expect(res.headers.get('content-type')).toBe('application/wasm');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('serves a nested model path, which is the ordinary case', async () => {
    const base = await serveVoice((p) =>
      p === 'onnx/encoder_model_quantized.onnx' ? Buffer.from('onnx') : null,
    );
    expect((await fetch(`${base}/voice/onnx/encoder_model_quantized.onnx`)).status).toBe(200);
  });

  /*
   * Percent-encoded traversal. The route decodes BEFORE it consults the
   * reader: an allow-list compared against a raw path would let `%2e%2e%2f`
   * through untouched, because the string it compares would not contain `..`
   * at all and the filesystem would decode it later.
   */
  it('decodes the path before the allow-list sees it', async () => {
    const asked: string[] = [];
    const base = await serveVoice((p) => {
      asked.push(p);
      return null;
    });

    await fetch(`${base}/voice/%2e%2e%2fharness.db`);
    expect(asked).toContain('../harness.db');
  });

  it('404s anything the reader refuses', async () => {
    const base = await serveVoice(() => null);
    for (const bad of ['../harness.db', 'harness.db', '%2e%2e%2f%2e%2e%2fharness.db']) {
      expect((await fetch(`${base}/voice/${bad}`)).status, `${bad} was served`).toBe(404);
    }
  });

  it('refuses a method that is not a read', async () => {
    const base = await serveVoice(() => Buffer.from('x'));
    expect((await fetch(`${base}/voice/config.json`, { method: 'POST' })).status).toBe(405);
  });

  it('is absent rather than broken when no model has been fetched', async () => {
    const server = createHttpServer({ version: 'test', isReady: () => true });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push({ close: () => server.close() });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await fetch(`${base}/voice/config.json`)).status).toBe(404);
  });
});

/**
 * The runtime is imported, not just downloaded.
 *
 * `transformers.web.js` reaches the webview through a dynamic `import()`, and
 * a module served as `application/octet-stream` is refused by the module
 * loader on MIME grounds — with `nosniff` set there is no fallback, and the
 * error talks about strict MIME checking rather than about this server.
 */
describe('serving the speech runtime', () => {
  it('serves javascript as javascript, or the import is refused', async () => {
    const server = createHttpServer({
      version: 'test',
      isReady: () => true,
      readVoiceFile: () => Buffer.from('export const x = 1;'),
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push({ close: () => server.close() });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    for (const name of ['transformers.web.js', 'ort-wasm-simd-threaded.jsep.mjs']) {
      const res = await fetch(`${base}/voice/${name}`);
      expect(res.headers.get('content-type'), name).toContain('text/javascript');
    }
  });
});

/**
 * The first route in this file that takes a POST. M3.1.
 *
 * Everything else here is a read, so the pieces this needed did not exist: there
 * was no body reader, no size ceiling, and `/healthz` and `/readyz` answered any
 * method at all. These tests are about the HTTP shell -- what the route accepts
 * and what its answers say -- and `events.test.ts` owns whether a delivery is
 * authentic and what it starts.
 */
const TRG = `trg_${'a'.repeat(20)}`;

async function serveEvents(
  deliver: NonNullable<Parameters<typeof createHttpServer>[0]['deliverEvent']>,
): Promise<string> {
  const server = createHttpServer({ version: 'test', isReady: () => true, deliverEvent: deliver });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push({ close: () => server.close() });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const post = (base: string, body: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/events/${TRG}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });

describe('POST /events/<triggerId>', () => {
  it('accepts a delivery and says nothing else', async () => {
    /*
     * THE RESPONSE BODY LANDS IN GITHUB'S DELIVERY LOG, which every admin of that
     * repository can read. So it carries no runId, no threadId, no trigger name,
     * no bot name, no extracted value -- a thread id in somebody else's database
     * forever is a private conversation named to strangers.
     */
    const base = await serveEvents(async () => ({ kind: 'ran' }));
    const res = await post(base, '{}');
    expect(res.status).toBe(202);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: true, accepted: true });
    expect(text).not.toMatch(/run_|th_|trg_/);
  });

  it('refuses a body over the ceiling, and hands nothing downstream', async () => {
    const base = await serveEvents(async () => ({ kind: 'ran' }));
    const res = await fetch(`${base}/events/${TRG}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(2_000_000),
    });
    expect(res.status).toBe(413);
  });

  it('refuses one with no content-length at all', async () => {
    /*
     * THE CASE THAT MATTERS, and the reason there are two.
     *
     * `content-length` is a claim. A chunked request does not make one, so a
     * ceiling enforced only on the header is a ceiling an attacker opts out of by
     * omitting it. This sends a stream, which has no content-length, so only the
     * while-accumulating check can refuse it.
     *
     * What this test does NOT prove: that the refusal happens DURING the upload
     * rather than after the last byte. `fetch` buffers a small stream before
     * sending, so the client cannot observe the difference at any size worth
     * testing. That property is held by `req.destroy()` and by review -- said here
     * rather than left to a reader assuming the assertion covers it, the same way
     * the constant-time note is handled in events.ts.
     */
    const base = await serveEvents(async () => ({ kind: 'ran' }));
    const chunk = new TextEncoder().encode('x'.repeat(100_000));
    let sent = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (sent >= 30) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(chunk);
      },
    });

    /* 413 and then the socket is destroyed, so a streaming client may see the
       upload cut off instead of a tidy response. Either is correct; being drained
       and answered 202 is not. */
    let status: number | 'cut';
    try {
      const res = await fetch(`${base}/events/${TRG}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        duplex: 'half',
      } as RequestInit & { duplex: string });
      status = res.status;
    } catch {
      status = 'cut';
    }
    expect(status === 'cut' || status === 413).toBe(true);
  });

  it('refuses the other GitHub content type, naming the setting', async () => {
    /* `x-www-form-urlencoded` puts the JSON inside a `payload=` field. Supporting
       both would be two parse paths into the one place untrusted bytes enter. */
    const base = await serveEvents(async () => ({ kind: 'ran' }));
    const res = await fetch(`${base}/events/${TRG}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'payload=%7B%7D',
    });
    expect(res.status).toBe(415);
    expect(await res.text()).toMatch(/content type/i);
  });

  it('accepts a charset parameter on the content type', async () => {
    /* A real sender adds one. Refusing it would be a route that works against
       curl and not against the thing it exists for. */
    const base = await serveEvents(async () => ({ kind: 'ran' }));
    const res = await post(base, '{}', { 'content-type': 'application/json; charset=utf-8' });
    expect(res.status).toBe(202);
  });

  it('answers 401 for a bad signature and 404 for an unknown id, kept apart', async () => {
    /*
     * The instinct to merge these will come back. Distinct leaks nothing -- the id
     * is in the URL, so anyone who can ask already read the hook's config, and 20
     * hex characters are not enumerable -- and merging them makes a typo
     * undebuggable.
     */
    const bad = await serveEvents(async () => 'bad_signature');
    expect((await post(bad, '{}')).status).toBe(401);
    const missing = await serveEvents(async () => 'not_found');
    expect((await post(missing, '{}')).status).toBe(404);
  });

  it('answers 429 for a rate refusal and 200 for the rest', async () => {
    /*
     * 200 and not 503 for an ordinary refusal, deliberately: GitHub retries a
     * non-2xx, so re-delivering an event refused for being a duplicate -- or for a
     * bot over its budget -- turns one dropped event into a retry loop. A person's
     * billing state is also not something to report to a third party.
     */
    const rated = await serveEvents(async () => ({ kind: 'refused', reason: 'rate' }));
    expect((await post(rated, '{}')).status).toBe(429);
    for (const reason of ['duplicate', 'unmatched', 'paused', 'disabled']) {
      const s = await serveEvents(async () => ({ kind: 'refused', reason }));
      expect((await post(s, '{}')).status, reason).toBe(200);
    }
  });

  it('refuses a method that is not POST', async () => {
    const base = await serveEvents(async () => ({ kind: 'ran' }));
    const res = await fetch(`${base}/events/${TRG}`, { method: 'GET' });
    expect(res.status).toBe(405);
  });

  it('is 404 on a daemon with nowhere to deliver', async () => {
    const server = createHttpServer({ version: 'test', isReady: () => true });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push({ close: () => server.close() });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await post(base, '{}')).status).toBe(404);
  });

  it('does not match a path that is not a trigger id', async () => {
    const base = await serveEvents(async () => ({ kind: 'ran' }));
    for (const path of ['/events/', '/events/nope', '/events/trg_short', '/events/../healthz']) {
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(res.status, path).not.toBe(202);
    }
  });
});

describe('the probes are reads, now that something here is not', () => {
  it('refuses a POST to /healthz and /readyz', async () => {
    /*
     * Both answered ANY method, including POST, until this file gained its first
     * route that takes one. Two lines each, and they belong with that change: a
     * reader needs the file to have one rule about methods now that it has a route
     * where the rule matters.
     */
    const base = await serveEvents(async () => ({ kind: 'ran' }));
    for (const path of ['/healthz', '/readyz']) {
      const res = await fetch(`${base}${path}`, { method: 'POST' });
      expect(res.status, path).toBe(405);
    }
  });

  it('still answers a GET', async () => {
    const base = await serveEvents(async () => ({ kind: 'ran' }));
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/readyz`)).status).toBe(200);
  });
});
