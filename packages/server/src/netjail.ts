import { DEFAULT_SHELL_NETWORK_ALLOW } from '@harness/core';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * An egress allowlist for a command we did not write.
 *
 * ── THE PROBLEM ──────────────────────────────────────────────────────────
 *
 * `shellTool` runs a command in a thread's worktree, behind an approval gate
 * that shows a human the exact text first. That gate is real and it is the
 * product. What it cannot do is bound what the command reaches once approved:
 * `npm test` is a reasonable thing to approve and `npm test` runs whatever a
 * postinstall script in a transitive dependency feels like running, with this
 * machine's whole network.
 *
 * ── WHY NOT THE OBVIOUS THINGS ───────────────────────────────────────────
 *
 * A firewall rule needs root and is global; the daemon has neither. An
 * HTTP_PROXY environment variable is a request, not a constraint -- anything
 * can ignore it, and the things you most want to stop are exactly the things
 * that would. A MITM proxy with an injected CA means terminating TLS on the
 * user's machine and holding a certificate authority that can forge any site,
 * to protect them from a build script. That trade is not worth making.
 *
 * ── HOW THIS WORKS ───────────────────────────────────────────────────────
 *
 * The command runs in a network namespace with NO STACK AT ALL (`bwrap
 * --unshare-net`). Nothing inside can route anywhere, whatever it wants or
 * which env vars it reads, because there is no route.
 *
 * A unix socket is bind-mounted into that namespace, and a tiny bridge inside
 * it listens on 127.0.0.1 and forwards every byte over the socket to a proxy
 * running out here. The proxy checks host:port against the allowlist and, for
 * `CONNECT`, opens a raw TCP tunnel AFTER the check -- so TLS is negotiated
 * end to end between the command and the real server, and this process never
 * holds a key, never sees a plaintext byte, and never needs a CA in the
 * command's trust store.
 *
 * The net of it: no root, no iptables, no certificate, and the only way out is
 * one this code approved by name.
 *
 * ── WHAT IT IS NOT ───────────────────────────────────────────────────────
 *
 * LINUX ONLY. It needs `bwrap`, which is Linux, and the app's biggest platform
 * is Windows. `netJail()` returns null everywhere else and on any Linux without
 * bubblewrap, and the caller runs the command exactly as it did before. That is
 * stated rather than papered over, because a jail that silently does not exist
 * is worse than no jail: somebody would rely on it.
 *
 * It is also not a filesystem sandbox. This is about the network. The worktree
 * is still the honest boundary for files, and `shellTool` still says so.
 */

/** Hosts a build legitimately needs. Ports are explicit; 443 is not assumed. */
/*
 * The list lives in `@harness/core` now, because three places need the same
 * one: this jail, the store migration that gives an existing repo its first
 * allowlist, and the screen a person edits it on. Re-exported here so the name
 * this file's own comments and tests use still resolves.
 */
export const DEFAULT_ALLOW = DEFAULT_SHELL_NETWORK_ALLOW;

export interface NetJail {
  /** Wrap a command so it runs with no network except the allowlist. */
  wrap(file: string, args: string[]): { file: string; args: string[] };
  /**
   * The unix socket the in-namespace bridge forwards to.
   *
   * Exposed so the proxy's decisions can be tested by speaking to it directly,
   * rather than only through a namespace — the allowlist is the part a mistake
   * would be invisible in, and it should not need bubblewrap to exercise.
   */
  readonly sockPath: string;
  /** Host:port pairs refused during this jail's life, for the run record. */
  denied(): string[];
  close(): Promise<void>;
}

/** `bwrap`, once, because asking the filesystem per command is silly. */
let bwrapChecked = false;
let bwrapPath: string | null = null;
export function haveBubblewrap(): boolean {
  if (!bwrapChecked) {
    bwrapChecked = true;
    try {
      if (process.platform === 'linux') {
        bwrapPath = execFileSync('which', ['bwrap'], { encoding: 'utf8' }).trim() || null;
      }
    } catch {
      bwrapPath = null;
    }
  }
  return bwrapPath !== null;
}

/** Exposed so a test can prove the allowlist match, not just the plumbing. */
export function allows(allow: ReadonlySet<string>, host: string, port: number): boolean {
  if (!host) return false;
  /* Exact host:port only. No wildcards and no bare-host entries: "github.com"
     with no port would quietly permit 22 and 25 as well as 443, and a `*.`
     pattern permits whatever the other side chooses to name next. */
  return allow.has(`${host.toLowerCase()}:${port}`);
}

export interface NetJailOptions {
  allow?: readonly string[];
  /** Port the bridge listens on INSIDE the namespace. */
  port?: number;
}

/**
 * Stand up a jail, or return null if this machine cannot provide one.
 *
 * Returning null rather than throwing is deliberate: the caller decides
 * whether a machine without bubblewrap may still run commands, and that is a
 * policy question, not this module's.
 */
export async function netJail(opts: NetJailOptions = {}): Promise<NetJail | null> {
  if (!haveBubblewrap()) return null;

  const allow = new Set((opts.allow ?? DEFAULT_ALLOW).map((s) => s.toLowerCase()));
  const port = opts.port ?? 31337;
  const dir = mkdtempSync(join(tmpdir(), 'lobbot-netjail-'));
  const sock = join(dir, 'egress.sock');
  const bridge = join(dir, 'bridge.cjs');
  const denied: string[] = [];

  /*
   * The bridge runs INSIDE the namespace, so it may use nothing but node's own
   * standard library -- there is no network to fetch anything and the module
   * tree out here is not necessarily mounted in there.
   */
  writeFileSync(
    bridge,
    `const net = require('net');
const server = net.createServer((inbound) => {
  const out = net.connect(${JSON.stringify(sock)});
  out.on('error', () => inbound.destroy());
  inbound.on('error', () => out.destroy());
  inbound.pipe(out);
  out.pipe(inbound);
});
server.listen(${port}, '127.0.0.1');
`,
  );

  const proxy = await startProxy(sock, allow, denied);

  return {
    sockPath: sock,
    wrap(file, args) {
      const inner = [
        'node', bridge, '&',
        'exec', file, ...args.map(shellQuote),
      ].join(' ');
      return {
        file: bwrapPath as string,
        args: [
          /* Die with the daemon; no shared pids, ipc or hostname. */
          '--die-with-parent', '--new-session', '--unshare-pid', '--unshare-ipc', '--unshare-uts',
          /* The whole point: no network stack inside. */
          '--unshare-net',
          /* The host filesystem as it is -- this is a NETWORK jail, and
             pretending otherwise by half-binding a few paths would suggest a
             filesystem boundary that is not being enforced. */
          '--bind', '/', '/',
          '--dev', '/dev',
          '--proc', '/proc',
          /* The one hole, and it is a unix socket to a proxy that checks. */
          '--bind', sock, sock,
          /*
           * Point everything at the bridge, in BOTH cases.
           *
           * curl deliberately ignores uppercase `HTTP_PROXY` -- it is the one
           * variable it reads only in lowercase, because a CGI script's
           * `HTTP_` headers land in the environment under exactly that name
           * and honouring it would let a request choose its own proxy. Setting
           * only the uppercase form is why the first version of this appeared
           * to do nothing: curl connected direct, the proxy never saw a byte,
           * and the only reason nothing leaked is that there is no route.
           *
           * Any inherited `no_proxy` is cleared, because the one this machine
           * happens to carry is somebody else's policy and typically exempts
           * every private range there is.
           */
          '--unsetenv', 'ALL_PROXY', '--unsetenv', 'all_proxy',
          '--unsetenv', 'NO_PROXY', '--unsetenv', 'no_proxy',
          '--setenv', 'HTTP_PROXY', `http://127.0.0.1:${port}`,
          '--setenv', 'http_proxy', `http://127.0.0.1:${port}`,
          '--setenv', 'HTTPS_PROXY', `http://127.0.0.1:${port}`,
          '--setenv', 'https_proxy', `http://127.0.0.1:${port}`,
          'sh', '-c', inner,
        ],
      };
    },
    denied: () => [...denied],
    async close() {
      await new Promise<void>((r) => proxy.close(() => r()));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Single-quote for `sh -c`, the only quoting that has no escape sequences. */
function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function startProxy(sock: string, allow: ReadonlySet<string>, denied: string[]): Promise<Server> {
  const server = createServer();

  /*
   * CONNECT is the important one and the reason this design works: the check
   * happens on the host:port the client NAMES, and then the bytes are piped
   * through untouched. TLS is negotiated between the command and the real
   * server. Nothing here can read it, which is the correct amount of power for
   * a thing whose only job is to say yes or no to a destination.
   */
  server.on('connect', (req, client: Socket, head: Buffer) => {
    const [host, portText] = splitAuthority(req.url ?? '');
    const port = Number(portText || 443);
    if (!allows(allow, host, port)) {
      denied.push(`${host}:${port}`);
      client.end(
        `HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nX-Lobstack-Denied: ${host}:${port}\r\n\r\n`,
      );
      return;
    }
    const upstream = connect(port, host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      client.pipe(upstream);
      upstream.pipe(client);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });

  /* Plain http, checked the same way and forwarded rather than tunnelled. */
  server.on('request', (req, res) => {
    let host = '';
    let port = 80;
    try {
      const u = new URL(req.url ?? '', `http://${req.headers.host ?? ''}`);
      host = u.hostname;
      port = Number(u.port || 80);
    } catch {
      /* fall through to the refusal below */
    }
    if (!allows(allow, host, port)) {
      denied.push(`${host}:${port}`);
      res.writeHead(403, { 'content-length': '0', 'x-lobstack-denied': `${host}:${port}` });
      res.end();
      return;
    }
    const out = httpRequest(
      { host, port, method: req.method, path: new URL(req.url ?? '').pathname, headers: req.headers },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    out.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(out);
  });

  return new Promise((resolve) => server.listen(sock, () => resolve(server)));
}

function splitAuthority(authority: string): [string, string] {
  const i = authority.lastIndexOf(':');
  if (i < 0) return [authority.toLowerCase(), ''];
  return [authority.slice(0, i).toLowerCase(), authority.slice(i + 1)];
}
