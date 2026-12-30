import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { comesBackHere, deliverTo } from './awayLogin.js';

describe('an answer that went to the wrong computer', () => {
  it('knows a page that comes back here from one that doesn’t', () => {
    const page = (to: string, name = 'redirect_uri'): string => `https://x.test/login?${name}=${encodeURIComponent(to)}`;
    expect(comesBackHere(page('http://localhost:1455/cb'))?.port).toBe('1455');
    expect(comesBackHere(page('http://127.0.0.1:9/cb', 'callback_url'))?.pathname).toBe('/cb');
    for (const no of [page('https://localhost:1455/cb'), page('http://evil.test:80/cb'), page('http://localhost/cb'), 'https://x.test/login', 'nonsense']) expect(comesBackHere(no)).toBeNull();
  });

  it('delivers the pasted address to the program that waits, and to nothing else here', async () => {
    const got: string[] = [];
    const server = createServer((req, res) => {
      got.push(req.url!);
      res.writeHead(req.url!.includes('late') ? 400 : 200).end('ok');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      const paste = deliverTo(new URL(`http://127.0.0.1:${port}/cb`));
      await paste.send(`  http://127.0.0.1:${port}/cb?code=a%20b&state=s\n`);
      expect(got).toEqual(['/cb?code=a%20b&state=s']);
      for (const no of ['', 'abc', `http://127.0.0.1:${port}/other?x=1`, `http://127.0.0.1:${port + 1}/cb?x=1`, `http://evil.test:${port}/cb?x=1`, `https://127.0.0.1:${port}/cb?x=1`, `http://127.0.0.1:${port}/cb`]) {
        await expect(paste.send(no)).rejects.toThrow('isn’t the address');
      }
      expect(got).toHaveLength(1);
      await expect(paste.send(`http://127.0.0.1:${port}/cb?late=1`)).rejects.toThrow('Start again');
    } finally {
      server.close();
    }
  });
});
