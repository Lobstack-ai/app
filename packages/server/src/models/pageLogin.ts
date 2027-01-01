/**
 * Logging in on a company's own page, the way companies offer it to other
 * apps: OAuth with PKCE, and an answer that comes back to a listener on this
 * computer. The listener takes one answer, from the log in it was opened for,
 * and is gone. The page itself is shown by the sheet (ui PlanSheet.tsx).
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { ARRIVAL_CSP, arrivalHtml } from '../connectors/arrival.js';
import { deliverTo, type Paste } from '@harness/runtime';

const WAIT_MS = 10 * 60_000;

const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export interface PageLogin {
  /** The company, as the sentences say it. */
  name: string;
  /** Where on this computer the answer comes to: `/openrouter`. */
  path: string;
  /** `localhost` or `127.0.0.1`, whichever the company was told. */
  host?: string;
  /**
   * The person's browser is on another computer (runtime awayLogin.ts).
   * `through`: this app's own https address, for a company that will send the
   * answer there. Without it the person pastes the address they end on.
   */
  away?: { through: string | null } | null;
  signal: AbortSignal;
  /** The page to open, made from where the answer goes. */
  url: (at: { redirect: string; challenge: string; state: string }) => URL;
  onUrl: (url: string, paste?: Paste) => void;
}

interface Said {
  status: number;
  title: string;
  message: string;
  ok: boolean;
  company?: string;
}
/** Log ins whose answer comes to this app's own address, by the state only they know. */
const waiting = new Map<string, (q: URLSearchParams) => Said>();

/** An answer that came to this app's own address, or null when no log in here is waiting for it. */
export function pageAnswer(q: URLSearchParams): Said | null {
  return waiting.get(q.get('state') ?? '')?.(q) ?? null;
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
      const answer = (q: URLSearchParams): Said => {
        /* An answer to some other login is not ours to use. OpenRouter sends no state back with a no: that ends this one and gives nothing away. */
        const theirs = q.get('state');
        if (!same(theirs ?? '', state) && (q.get('code') || theirs)) return { status: 400, title: 'That didn’t match', message: 'Go back to Lobstack and start again.', ok: false, company: o.name };
        const got = q.get('code');
        if (!got) {
          reject(new Error(`${o.name} wasn’t allowed.`));
          return { status: 200, title: 'Not allowed', message: 'Nothing was connected. You can close this page.', ok: false, company: o.name };
        }
        resolve(got);
        return { status: 200, title: 'You’re logged in', message: 'Go back to Lobstack to finish. You can close this page.', ok: true, company: o.name };
      };
      if (o.away?.through) {
        redirect = o.away.through;
        waiting.set(state, answer);
        return o.onUrl(o.url({ redirect, challenge, state }).toString());
      }
      server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const said = req.method !== 'GET' || url.pathname !== o.path ? { status: 404, title: 'Nothing here', message: '', ok: false } : answer(url.searchParams);
        res.writeHead(said.status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': ARRIVAL_CSP, connection: 'close' });
        res.end(arrivalHtml(said));
      });
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const at = server!.address();
        redirect = `http://${o.host ?? 'localhost'}:${at && typeof at === 'object' ? at.port : 0}${o.path}`;
        o.onUrl(o.url({ redirect, challenge, state }).toString(), o.away ? deliverTo(new URL(redirect)) : undefined);
      });
    });
    return { code, verifier, redirect };
  } finally {
    if (timer) clearTimeout(timer);
    waiting.delete(state);
    (server as Server | null)?.close();
  }
}
