/**
 * A local site for the tests to drive.
 *
 * Served from `node:http` on an ephemeral port, because a test suite that
 * reaches the public internet is a test suite that fails on a train. Two
 * hostnames resolve to it -- `127.0.0.1` and `localhost` -- which is what lets
 * the domain-policy tests prove a refusal without needing DNS or a second
 * machine.
 *
 * This file lives in `src` rather than a `__fixtures__` folder so it is
 * typechecked with everything else; nothing in the shipped tools imports it.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Fixture {
  /** Base URL on 127.0.0.1. */
  base: string;
  /** The same server, reached by a hostname the policy tests can refuse. */
  altBase: string;
  port: number;
  close(): Promise<void>;
}

/**
 * The home page needs the live port to build its off-site link, which is what
 * the interceptor test clicks. Hence a function rather than a constant.
 */
const home = (port: number): string => `<!doctype html>
<html><head>
  <title>Fixture Home</title>
  <style>.tucked-away { display: none } body { color: #222222 }</style>
  <script>window.__ready = true; var noise = "SCRIPTNOISE_MARKER";</script>
</head>
<body>
  <nav><a href="/form">jump to form</a> NAVJUNK_MARKER</nav>
  <main>
    <h1>Widget catalogue</h1>
    <p>The blue widget costs 40 dollars.</p>
    <p class="tucked-away">HIDDENJUNK_MARKER</p>
    <a href="/form" id="to-form">Open the search form</a>
    <a href="http://localhost:${port}/" id="offsite">Leave for another host</a>
    <button type="button" id="noop">Do nothing at all</button>
  </main>
  <footer>FOOTERJUNK_MARKER</footer>
</body></html>`;

const FORM = `<!doctype html>
<html><head><title>Search</title></head>
<body><main>
  <h1>Search the catalogue</h1>
  <form action="/result" method="get">
    <label for="q">Query</label>
    <input id="q" name="q" type="text" placeholder="What are you looking for?">
    <label for="pw">Password</label>
    <input id="pw" name="pw" type="password" value="hunter2-NEVER-SHOW-THIS">
    <label for="size">Size</label>
    <select id="size" name="size">
      <option value="s">Small</option>
      <option value="l">Large</option>
    </select>
    <button type="submit">Run the search</button>
  </form>
</main></body></html>`;

export async function startFixtureServer(): Promise<Fixture> {
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const html = (body: string, status = 200, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
      response.end(body);
    };

    switch (url.pathname) {
      case '/':
        return html(home((server.address() as AddressInfo).port));

      case '/form':
        return html(FORM);

      case '/result': {
        // Only `q` is echoed. The form also submits a password field, and a
        // fixture that reflected it would make every later assertion about
        // secrets meaningless.
        const q = url.searchParams.get('q') ?? '';
        return html(
          `<!doctype html><html><head><title>Results</title></head><body><main>` +
            `<h1>Results</h1><p>You searched for: ${escapeHtml(q)}</p></main></body></html>`,
        );
      }

      case '/setcookie':
        // Max-Age matters: a session cookie would not survive a browser
        // restart, so testing with one would prove nothing about persistence.
        return html(
          `<!doctype html><html><head><title>Signed in</title></head><body><main>` +
            `<h1>Signed in</h1></main></body></html>`,
          200,
          { 'set-cookie': 'harness_session=abc123; Max-Age=3600; Path=/' },
        );

      case '/whoami':
        return html(
          `<!doctype html><html><head><title>Who am I</title></head><body><main>` +
            `<h1>Who am I</h1><p>cookies: ${escapeHtml(request.headers.cookie ?? '(none)')}</p>` +
            `</main></body></html>`,
        );

      case '/redirect-offsite': {
        // Redirects to the *other* hostname for this same server, so a policy
        // that allows only 127.0.0.1 has something real to refuse.
        const port = (server.address() as AddressInfo).port;
        response.writeHead(302, { location: `http://localhost:${port}/` });
        return response.end();
      }

      case '/long': {
        const paragraphs = Array.from(
          { length: 400 },
          (_, index) => `<p>Paragraph ${index} of filler text about widgets and their prices.</p>`,
        ).join('');
        return html(
          `<!doctype html><html><head><title>Long</title></head><body><main>` +
            `<h1>Long page</h1>${paragraphs}</main></body></html>`,
        );
      }

      default:
        return html('<!doctype html><html><body><main>Not found</main></body></html>', 404);
    }
  });

  // Bound on every interface rather than just 127.0.0.1 so that `localhost`
  // reaches it too, whichever of ::1 and 127.0.0.1 the resolver prefers. The
  // allowed-domain tests need both names to actually work; a refusal that was
  // really a connection failure would prove nothing.
  await new Promise<void>((resolve) => {
    server.listen(0, resolve);
  });
  const { port } = server.address() as AddressInfo;

  return {
    base: `http://127.0.0.1:${port}`,
    altBase: `http://localhost:${port}`,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
