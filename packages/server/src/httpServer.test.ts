import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpServer } from './httpServer.js';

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

async function serve(read: (sha: string) => Buffer | null): Promise<string> {
  const server = createHttpServer({
    version: 'test',
    isReady: () => true,
    readAttachment: read,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push({ close: () => server.close() });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(() => {
  for (const s of servers.splice(0)) s.close();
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

  it('404s a hash it does not have, rather than erroring', async () => {
    const base = await serve(() => null);
    expect((await fetch(`${base}/attachments/${HASH}`)).status).toBe(404);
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
