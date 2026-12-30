import { describe, expect, it, afterAll } from 'vitest';
import { connect } from 'node:net';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { spawn } from 'node:child_process';
import { allows, haveBubblewrap, netJail, DEFAULT_ALLOW } from './netjail.js';

/**
 * The allowlist, and the proxy that enforces it.
 *
 * The namespace half needs bubblewrap and is skipped where there is none — but
 * the DECISION half is pure and is tested everywhere, because that is the part
 * that says yes or no and the part a mistake would be invisible in.
 */

describe('the allowlist', () => {
  const allow = new Set(['registry.npmjs.org:443', 'github.com:443']);

  it('matches host and port together', () => {
    expect(allows(allow, 'registry.npmjs.org', 443)).toBe(true);
    // The same host on another port is a different destination. An entry with
    // no port would quietly permit 22 and 25 alongside 443.
    expect(allows(allow, 'registry.npmjs.org', 22)).toBe(false);
  });

  it('is case-insensitive on the host, because DNS is', () => {
    expect(allows(allow, 'GitHub.com', 443)).toBe(true);
  });

  it('does not do suffixes', () => {
    // `evil-github.com` and `github.com.attacker.net` both end or begin with an
    // allowed string. Neither is github.com.
    expect(allows(allow, 'evil-github.com', 443)).toBe(false);
    expect(allows(allow, 'github.com.attacker.net', 443)).toBe(false);
    expect(allows(allow, 'gist.github.com', 443)).toBe(false);
  });

  it('refuses an empty host rather than defaulting open', () => {
    expect(allows(allow, '', 443)).toBe(false);
  });

  it('ships defaults that are all host:port', () => {
    for (const entry of DEFAULT_ALLOW) {
      expect(entry, entry).toMatch(/^[a-z0-9.-]+:\d+$/);
    }
  });
});

/* The proxy, driven over its unix socket the way the in-namespace bridge does. */
const jail = haveBubblewrap() ? await netJail({ allow: ['127.0.0.1:1'] }) : null;
afterAll(async () => { await jail?.close(); });

describe.runIf(jail)('the proxy', () => {
  it('refuses CONNECT to a host that is not on the list', async () => {
    const reply = await speak(jail!, 'CONNECT evil.example:443 HTTP/1.1\r\nHost: evil.example:443\r\n\r\n');
    expect(reply).toContain('403');
    expect(jail!.denied()).toContain('evil.example:443');
  });

  it('opens a tunnel for one that is', async () => {
    const echo = createServer((_q, r) => { r.writeHead(200); r.end('ok'); });
    await new Promise<void>((r) => echo.listen(0, '127.0.0.1', () => r()));
    const port = (echo.address() as { port: number }).port;
    const j = (await netJail({ allow: [`127.0.0.1:${port}`] }))!;
    try {
      const reply = await speak(j, `CONNECT 127.0.0.1:${port} HTTP/1.1\r\nHost: x\r\n\r\n`);
      // 200 Connection Established, and no TLS was terminated to produce it.
      expect(reply).toContain('200');
      expect(j.denied()).toHaveLength(0);
    } finally {
      await j.close();
      echo.close();
    }
  });
});

/*
 * END TO END, in a real namespace, because everything above this line tests a
 * decision and none of it tests whether the jail actually holds.
 *
 * Four cases, and the fourth is the one that matters: a command that ignores
 * the proxy variables entirely still cannot reach anything, because there is
 * no route to ignore them towards. An allowlist that only works when the
 * program cooperates is documentation.
 */
describe.runIf(haveBubblewrap())('a command inside the jail', () => {
  it('reaches an allowed host, and nothing else', async () => {
    const body = 'HELLO-FROM-ALLOWED';
    const echo = createServer((_q, r) => { r.writeHead(200); r.end(body); });
    /* Not loopback: curl does not send localhost through a proxy, and inside
       the namespace 127.0.0.1 is the namespace's own loopback anyway. */
    const ip = hostAddress();
    await new Promise<void>((r) => echo.listen(0, ip, () => r()));
    const port = (echo.address() as { port: number }).port;
    const url = `http://${ip}:${port}/`;
    /* `-f`, so the proxy's 403 is an ERROR and not a successful empty body.
       Without it curl exits 0 on a refusal and the `||` never fires, which is
       how the first version of this test asserted on '' and passed nothing. */
    const fetchIt = `sleep 1; curl -sSf --max-time 8 ${url} || echo BLOCKED`;

    try {
      const shut = (await netJail({ allow: [] }))!;
      expect(await runIn(shut, fetchIt)).toContain('BLOCKED');
      expect(shut.denied()).toContain(`${ip}:${port}`);
      await shut.close();

      const open = (await netJail({ allow: [`${ip}:${port}`] }))!;
      expect(await runIn(open, fetchIt)).toContain(body);
      expect(open.denied()).toHaveLength(0);
      await open.close();

      const elsewhere = (await netJail({ allow: ['registry.npmjs.org:443'] }))!;
      expect(await runIn(elsewhere, fetchIt)).toContain('BLOCKED');
      await elsewhere.close();

      /* The whole design in one assertion. */
      const bypass = (await netJail({ allow: [`${ip}:${port}`] }))!;
      const out = await runIn(
        bypass,
        `sleep 1; curl -sSf --noproxy '*' --max-time 6 ${url} || echo NO-ROUTE`,
      );
      expect(out).toContain('NO-ROUTE');
      expect(out).not.toContain(body);
      await bypass.close();
    } finally {
      echo.close();
    }
  }, 90_000);
});

function hostAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const n of list ?? []) {
      if (n.family === 'IPv4' && !n.internal) return n.address;
    }
  }
  return '127.0.0.1';
}

function runIn(jail: { wrap(f: string, a: string[]): { file: string; args: string[] } }, cmd: string) {
  const { file, args } = jail.wrap('sh', ['-c', cmd]);
  return new Promise<string>((resolve) => {
    const c = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    c.stderr.on('data', (d: Buffer) => (out += d.toString('utf8')));
    c.on('close', () => resolve(out.trim()));
    setTimeout(() => c.kill('SIGKILL'), 25_000);
  });
}

function speak(j: { sockPath: string }, msg: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const c = connect(j.sockPath, () => c.write(msg));
    let buf = '';
    c.on('data', (d) => {
      buf += d.toString('utf8');
      if (buf.includes('\r\n\r\n')) {
        c.destroy();
        resolve(buf);
      }
    });
    c.on('error', reject);
    setTimeout(() => {
      c.destroy();
      resolve(buf);
    }, 3000);
  });
}
