/**
 * Premium Astac packages, from lobstack.ai (/api/v1/store/astac/{id}).
 *
 * What a package says about itself is in the app, for anybody to read. The
 * program is not: this app is open source, so it is handed over only to a
 * computer logged in to a workspace whose plan has it.
 *
 * A package has a few blanks (`{{signed}}`), filled in with what the person
 * typed BEFORE the program is checked. So the card they say yes to is written
 * from the program that will really run, and nothing typed in a blank may
 * close a quote or open a brace: a name can never become code.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lobstackDeviceHeaders } from './device.js';

const TIMEOUT_MS = 15_000;
const FRESH_MS = 10 * 60_000;
const NAME = /^[a-z][a-z0-9-]{1,40}$/;
/** The books that come with one go in its own folder, and nowhere else. */
const BOOK = /^(cookbook|skillbook)\/[a-z0-9][a-z0-9-]{0,60}\.(astc|md)$/;

export class PremiumRefused extends Error {}
interface Setting {
  id: string;
  ask: string;
  kind: string;
  default: string;
  min?: number;
  max?: number;
}
export interface Premium {
  version: string;
  settings: Setting[];
  program: string;
  files: Record<string, string>;
}
export type Got = { locked: 'login' | 'team'; says: string } | { locked: null; pack: Premium };

export class PremiumStore {
  private readonly seen = new Map<string, { at: number; who: string; pack: Premium }>();

  constructor(
    private readonly site: () => Promise<{ origin: string; apiKey: string | null }>,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async get(id: string): Promise<Got> {
    if (!NAME.test(id)) throw new PremiumRefused('There’s no package by that name.');
    const { origin, apiKey } = await this.site();
    if (!apiKey) return { locked: 'login', says: 'Log in to Lobstack to get this package.' };
    /* Another account asks again for itself. In memory only, like the key it came from. */
    const who = `${origin} ${apiKey}`;
    const had = this.seen.get(id);
    if (had && had.who === who && this.now() - had.at < FRESH_MS) return { locked: null, pack: had.pack };
    let res: Response;
    try {
      res = await this.fetchImpl(`${origin}/api/v1/store/astac/${id}`, { headers: { authorization: `Bearer ${apiKey}`, ...lobstackDeviceHeaders() }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new PremiumRefused('lobstack.ai could not be reached. Check the connection and try again.');
    }
    const body = (await res.json().catch(() => null)) as (Partial<Premium> & { error?: { message?: unknown } }) | null;
    const said = typeof body?.error?.message === 'string' ? body.error.message.slice(0, 300) : null;
    if (res.status === 401) return { locked: 'login', says: said ?? 'Log in to Lobstack to get this package.' };
    if (res.status === 402) return { locked: 'team', says: said ?? 'Premium packages come with Team.' };
    if (!res.ok) throw new PremiumRefused(said ?? (res.status === 404 ? 'lobstack.ai doesn’t have this package yet. Try again later.' : `lobstack.ai answered ${res.status}. Try again later.`));
    if (typeof body?.program !== 'string' || !body.program.trim() || typeof body.version !== 'string') throw new PremiumRefused('That package didn’t arrive whole. Try again.');
    const pack: Premium = {
      version: body.version,
      program: body.program,
      settings: Array.isArray(body.settings) ? body.settings.filter((s) => typeof s?.id === 'string' && typeof s.kind === 'string') : [],
      files: Object.fromEntries(Object.entries(body.files ?? {}).filter(([name, text]) => BOOK.test(name) && typeof text === 'string')),
    };
    this.seen.set(id, { at: this.now(), who, pack });
    return { locked: null, pack };
  }
}

const bad = (s: Setting, why: string): never => {
  throw new PremiumRefused(`${String(s.ask ?? s.id).replace(/[?.]$/, '')}: ${why}`);
};
/** What was typed, as the program can hold it. */
function value(s: Setting, typed: string): string {
  const v = typed.trim();
  if (!v) return bad(s, 'fill this in');
  if (/["\\{}`\p{Cc}\u2028\u2029]/u.test(v)) return bad(s, 'leave out quotes, backslashes, braces and new lines');
  switch (s.kind) {
    case 'number': {
      const n = Number(v);
      const [min, max] = [s.min ?? 0, s.max ?? 1_000_000];
      return /^\d+$/.test(v) && n >= min && n <= max ? String(n) : bad(s, `a whole number from ${min} to ${max}`);
    }
    case 'money': {
      const m = /^\$?\s*(\d{1,3}(?:,?\d{3})*)(\.\d{2})?$/.exec(v);
      const whole = Number(m?.[1]?.replace(/,/g, '') ?? 0);
      return m && whole > 0 && whole <= 1_000_000 ? `$${whole.toLocaleString('en-US')}${m[2] ?? ''}` : bad(s, 'an amount in dollars, like $500');
    }
    case 'page': {
      const text = /^https?:\/\//i.test(v) ? v : `https://${v}`;
      const url = URL.canParse(text) ? new URL(text) : null;
      if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/i.test(url.hostname)) return bad(s, 'a page that starts with https://');
      return url.href.replace(/["\\{}`]/g, encodeURIComponent);
    }
    case 'command':
      return v.length <= 160 ? v : bad(s, 'keep it under 160 letters');
    case 'text':
      return v.length <= 80 ? v : bad(s, 'keep it under 80 letters');
    default:
      throw new PremiumRefused('This package needs a newer LobstackOS.');
  }
}

/** The whole program, with the person's own answers in it. */
export function filled(pack: Pick<Premium, 'program' | 'settings'>, typed: Record<string, unknown> = {}): string {
  const v: Record<string, string> = {};
  for (const s of pack.settings) v[s.id] = value(s, typeof typed[s.id] === 'string' ? (typed[s.id] as string) : String(s.default ?? ''));
  /* A page it may open is one website: where that page is. */
  for (const s of pack.settings) if (s.kind === 'page') v['site'] = new URL(v[s.id]!).host;
  return pack.program.replace(/\{\{([a-z]+)\}\}/g, (_all, k: string) => {
    if (!Object.hasOwn(v, k)) throw new PremiumRefused('This package needs a newer LobstackOS.');
    return v[k]!;
  });
}

/** Its cookbook and skillbook, in the agent's own folder. A page the person changed stays as they left it. */
export function putBooks(folder: string, files: Record<string, string>): number {
  let n = 0;
  for (const [name, text] of Object.entries(files)) {
    if (!BOOK.test(name)) continue;
    const at = join(folder, ...name.split('/'));
    if (existsSync(at)) continue;
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
    n++;
  }
  return n;
}
