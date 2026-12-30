/**
 * Logging in on a company's own page, the way companies offer it to other
 * apps: OAuth with PKCE, and an answer that comes back to a listener on this
 * computer. The listener takes one answer, from the log in it was opened for,
 * and is gone. The page itself is shown by the sheet (ui PlanSheet.tsx).
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';

const WAIT_MS = 10 * 60_000;

const page = (title: string, line: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;display:grid;place-content:center;height:90vh;text-align:center"><h1 style="font-size:20px">${title}</h1><p>${line}</p>`;

const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export interface PageLogin {
  /** The company, as the sentences say it. */
  name: string;
  /** Where on this computer the answer comes to: `/openrouter`. */
  path: string;
  /** `localhost` or `127.0.0.1`, whichever the company was told. */
  host?: string;
  signal: AbortSignal;
  /** The page to open, made from where the answer goes. */
  url: (at: { redirect: string; challenge: string; state: string }) => URL;
  onUrl: (url: string) => void;
  /** The person brings the code from the page, which gets no address to come back to (`redirect` is empty): they are on another computer. */
  code?: Promise<string>;
}

/** What the company gave, and what proves it was this computer that asked. */
export async function askOnPage(o: PageLogin): Promise<{ code: string; verifier: string; redirect: string }> {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(24).toString('base64url');
  let server: Server | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let redirect = '';
  try {
    const code = await new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${o.name} didn’t answer in time. Start again.`)), WAIT_MS);
      timer.unref();
      const stop = (): void => reject(new Error('Cancelled.'));
      if (o.signal.aborted) return stop();
      o.signal.addEventListener('abort', stop, { once: true });
      if (o.code) {
        void o.code.then(resolve);
        return o.onUrl(o.url({ redirect, challenge, state }).toString());
      }
      server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const send = (status: number, title: string, line: string): void => {
          res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' });
          res.end(page(title, line));
        };
        if (req.method !== 'GET' || url.pathname !== o.path) return send(404, 'Nothing here', '');
        /* An answer to some other login is not ours to use. */
        const got = url.searchParams.get('code');
        const theirs = url.searchParams.get('state');
        /* OpenRouter sends no state back with a no. That ends this log in and gives nothing away. */
        if (!same(theirs ?? '', state) && (got || theirs)) return send(400, 'That didn’t match', 'Go back to Lobstack and start again.');
        if (!got) {
          send(200, 'Not allowed', 'Nothing was connected. You can close this page.');
          return reject(new Error(`${o.name} wasn’t allowed.`));
        }
        send(200, 'You’re logged in', 'Go back to Lobstack to finish. You can close this page.');
        resolve(got);
      });
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const at = server!.address();
        redirect = `http://${o.host ?? 'localhost'}:${at && typeof at === 'object' ? at.port : 0}${o.path}`;
        o.onUrl(o.url({ redirect, challenge, state }).toString());
      });
    });
    return { code, verifier, redirect };
  } finally {
    if (timer) clearTimeout(timer);
    (server as Server | null)?.close();
  }
}
