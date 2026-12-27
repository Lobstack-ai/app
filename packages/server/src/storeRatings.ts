/**
 * Star ratings in the Store, from lobstack.ai (/api/store/ratings).
 *
 * The totals carry no key and name nobody. A person's own rating is sent with
 * their Lobstack login, and only when they press a star. When the site has no
 * ratings to give, the Store shows none: a number is never made up here.
 */
import { STORE_LISTING_RE, type StarCounts } from '@harness/core';
import { lobstackDeviceHeaders } from './device.js';

const FRESH_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;

export class RatingRefused extends Error {}

export class StoreRatings {
  private seen: { at: number; on: boolean; ratings: Record<string, StarCounts> } | null = null;

  constructor(
    private readonly site: () => Promise<{ origin: string; apiKey: string | null }>,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async totals(): Promise<{ on: boolean; ratings: Record<string, StarCounts> }> {
    if (this.seen && this.now() - this.seen.at < FRESH_MS) return this.seen;
    let on = false;
    const ratings: Record<string, StarCounts> = {};
    try {
      const { origin } = await this.site();
      const res = await this.fetchImpl(`${origin}/api/store/ratings`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const body = res.ok ? ((await res.json()) as { ratings?: unknown }) : null;
      if (body?.ratings && typeof body.ratings === 'object') {
        on = true;
        for (const [listing, c] of Object.entries(body.ratings)) {
          if (STORE_LISTING_RE.test(listing) && Array.isArray(c) && c.length === 5 && c.every((n) => Number.isInteger(n) && n >= 0)) ratings[listing] = c as StarCounts;
        }
      }
    } catch {
      /* Offline, or an older site: the Store simply shows no ratings. */
    }
    this.seen = { at: this.now(), on, ratings };
    return this.seen;
  }

  private async mine(method: 'GET' | 'PUT' | 'DELETE', listing: string, body?: unknown): Promise<number | null> {
    if (!STORE_LISTING_RE.test(listing)) throw new RatingRefused('There is nothing in the Store by that name.');
    const { origin, apiKey } = await this.site();
    if (!apiKey) throw new RatingRefused('Log in to Lobstack to rate.');
    let res: Response;
    try {
      res = await this.fetchImpl(`${origin}/api/store/ratings/${encodeURIComponent(listing)}`, {
        method,
        headers: { authorization: `Bearer ${apiKey}`, ...lobstackDeviceHeaders(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new RatingRefused('lobstack.ai could not be reached. Check the connection and try again.');
    }
    const got = (await res.json().catch(() => null)) as { stars?: unknown; error?: unknown } | null;
    if (!res.ok) throw new RatingRefused(typeof got?.error === 'string' ? got.error : `lobstack.ai answered ${res.status}. Try again later.`);
    return typeof got?.stars === 'number' ? got.stars : null;
  }

  read(listing: string): Promise<number | null> {
    return this.mine('GET', listing);
  }

  async rate(listing: string, stars: number | null): Promise<number | null> {
    const now = stars === null ? await this.mine('DELETE', listing) : await this.mine('PUT', listing, { stars });
    this.seen = null;
    return now;
  }
}
