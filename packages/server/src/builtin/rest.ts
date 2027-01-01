import { ToolError, intArg, networkReason, str, type HttpOptions } from './tool.js';

/*
 * What the connectors that call a company's own API have in common: QuickBooks,
 * eBay, Facebook Pages and Instagram. None has a server a new app may log in
 * to, so Lobstack asks the company's API directly, from this computer, with the
 * person's own log-in (lobstack.ai holds only the secret a log-in is made and
 * renewed with). Each offers a few tools and no general "call anything".
 *
 * Every failure is said in our own words, so neither a token nor an address
 * reaches the model or a log.
 */

/** A company's refusal: the status, what it said (already safe to show), and its own number for the request. */
export interface Refusal {
  status: number;
  said: string;
  /** The company's own code for it. */
  code?: number | string;
}
export class Refused extends ToolError {
  constructor(
    message: string,
    readonly refusal: Refusal,
  ) {
    super(message);
  }
}

export interface RestOptions {
  name: string;
  token: string;
  http: HttpOptions;
  /** Sent with every request, beside the token. */
  headers?: Record<string, string>;
  /** What a refusal says, from the company's own error shape. */
  said?(body: unknown): { text: string; code?: number | string };
  /** The header with the company's number for a request, for its support team. */
  trace?: string;
  /** Codes that mean the log-in has ended, where the status doesn't say so. */
  ended?(code: number | string | undefined): boolean;
}

export interface Rest {
  /** JSON, or text when the answer isn't JSON. */
  ask(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<unknown>;
}

export function rest(o: RestOptions): Rest {
  const clean = (s: string): string => s.split(o.token).join('[token]').replace(/\s+/g, ' ').trim().slice(0, 300);
  return {
    async ask(url, init = {}) {
      let res: Response;
      try {
        res = await o.http.fetch(url, {
          method: init.method ?? 'GET',
          headers: { accept: 'application/json', authorization: `Bearer ${o.token}`, ...o.headers, ...init.headers },
          ...(init.body !== undefined ? { body: init.body } : {}),
          // A redirect would carry the token to wherever it points.
          redirect: 'error',
          signal: AbortSignal.timeout(Math.max(o.http.timeoutMs, 30_000)),
        });
      } catch (err) {
        throw new ToolError(`${o.name} did not answer: ${networkReason(err, Math.max(o.http.timeoutMs, 30_000))}.`);
      }
      const text = await res.text().catch(() => '');
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        /* eBay's older calls answer in XML */
      }
      if (res.ok) return body;
      const { text: said = '', code } = o.said?.(body) ?? {};
      const trace = o.trace ? (res.headers.get(o.trace) ?? '').replace(/[^\w.-]/g, '').slice(0, 80) : '';
      // The status and the company's number for it, and nothing anybody's books or messages say.
      console.error(`[lobstack-builtin] ${o.name} ${res.status}${code !== undefined ? ` code ${String(code).replace(/[^\w.-]/g, '').slice(0, 20)}` : ''}${trace ? ` ref ${trace}` : ''}`);
      const ref = trace ? ` (${o.name}’s reference for this: ${trace})` : '';
      const why = clean(said);
      const refusal: Refusal = { status: res.status, said: why, ...(code !== undefined ? { code } : {}) };
      if (res.status === 401 || o.ended?.(code)) {
        throw new Refused(`${o.name} did not accept the log-in. A log-in is renewed when a task starts, so try once more; if it says this again, log in to ${o.name} again in the Store.${ref}`, refusal);
      }
      if (res.status === 403) throw new Refused(`${o.name} says this log-in isn’t allowed to do that${why ? `: ${why}` : '.'}${ref}`, refusal);
      if (res.status === 429) throw new Refused(`${o.name} says there have been too many requests. Wait a minute, then try again.${ref}`, refusal);
      if (res.status >= 500) throw new Refused(`${o.name} is having trouble (HTTP ${res.status}). Try again in a few minutes.${ref}`, refusal);
      throw new Refused(`${o.name} refused that${why ? `: ${why}` : ` (HTTP ${res.status})`}${ref}`, refusal);
    },
  };
}

/** A day as YYYY-MM-DD that exists, or the fallback when none was given. */
export function dayArg(v: unknown, fallback: string, name: string): string {
  const s = str(v);
  if (!s) return fallback;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new ToolError(`${name} must be a date like 2026-01-31.`);
  return s;
}

/** Today on this computer's clock. */
export function today(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export const limitArg = (v: unknown, fallback = 25, max = 100): number => intArg(v, fallback, 1, max);

/** Somebody's id at the company: what goes in an address, so only its own characters. */
export function idArg(v: unknown, name: string, shape = /^[A-Za-z0-9_-]{1,80}$/): string {
  const s = typeof v === 'number' ? String(v) : str(v);
  if (!shape.test(s)) throw new ToolError(`${name} isn’t right. Use one from a list this connection gave you.`);
  return s;
}

export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(obj) : []);
export const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');

/** Only the fields that hold something, so an answer is short. */
export function trim<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0))) as Partial<T>;
}
export const show = (v: unknown): string => JSON.stringify(v, null, 1);
