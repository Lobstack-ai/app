import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { closeHttpServer } from './httpServer.js';

describe('closing the HTTP server', () => {
  it('finishes what it was answering, and does not wait for somebody who keeps asking', async () => {
    const http = createServer((_req, res) => setTimeout(() => res.end('ok'), 40));
    await new Promise<void>((ready) => http.listen(0, '127.0.0.1', ready));
    const { port } = http.address() as AddressInfo;
    const ask = () => fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.text());
    await ask();
    const halfway = ask();
    await new Promise((r) => setTimeout(r, 5));
    const closed = closeHttpServer(http, 150).then(() => 'closed');
    expect(await halfway).toBe('ok');
    const asking = setInterval(() => void ask().catch(() => undefined), 20);
    const late = new Promise((r) => setTimeout(() => r('still open'), 2_000));
    expect(await Promise.race([closed, late])).toBe('closed');
    clearInterval(asking);
    await expect(ask()).rejects.toThrow();
  });
});
