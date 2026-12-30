/**
 * Logging in when the person's browser is on another computer than the
 * program that is waiting for the answer: a Lobstack Cloud computer, opened
 * from a laptop. A company's page sends the answer to `http://localhost`,
 * which is then the laptop, where nobody is listening (Brandon's first cloud
 * computer, 2026-12-30).
 *
 * Where a company has a way made for this, that is used: a code to type, or a
 * code to paste. Where it has none, the browser ends on an address that won't
 * open, the person pastes that address, and it is delivered here.
 */

/** What the person brings back, and where it goes. Rejects with why it is no good, and can be tried again. */
export interface Paste {
  what: 'code' | 'address';
  send: (text: string) => Promise<void>;
}

const HERE = new Set(['localhost', '127.0.0.1']);

/** Where a company's page will send the browser, when that is this computer. */
export function comesBackHere(page: string): URL | null {
  if (!URL.canParse(page)) return null;
  const q = new URL(page).searchParams;
  const to = q.get('redirect_uri') ?? q.get('callback_url');
  if (!to || !URL.canParse(to)) return null;
  const u = new URL(to);
  return u.protocol === 'http:' && HERE.has(u.hostname) && u.port ? u : null;
}

/**
 * Deliver a pasted address to the program that waits for it. Only ever to the
 * port and path the company was told, so a pasted address can't be used to
 * reach anything else on this computer.
 */
export function deliverTo(back: URL, f: typeof fetch = fetch): Paste {
  return {
    what: 'address',
    send: async (text) => {
      const raw = text.trim();
      const got = URL.canParse(raw) ? new URL(raw) : null;
      if (!got || raw.length > 8_000 || got.protocol !== 'http:' || !HERE.has(got.hostname) || got.port !== back.port || got.pathname !== back.pathname || !got.search) {
        throw new Error(`That isn’t the address. It starts with ${back.origin}${back.pathname}?`);
      }
      const to = new URL(back);
      to.search = got.search;
      const res = await f(to, { redirect: 'manual', signal: AbortSignal.timeout(30_000) }).catch(() => null);
      await res?.body?.cancel().catch(() => undefined);
      if (!res || res.status >= 400) throw new Error('The program that asked isn’t waiting any more. Start again.');
    },
  };
}
