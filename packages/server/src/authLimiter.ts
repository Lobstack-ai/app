/**
 * Slows down anybody guessing tokens.
 *
 * A shared server listens on a network, so its sign-in is reachable by anyone
 * who can reach the port. A token is 32 random bytes and cannot be guessed in
 * any useful time -- but a server that answers "no" as fast as it can be asked
 * is a server whose logs fill with somebody trying, and whose CPU does the
 * hashing for them. So a place that keeps presenting wrong tokens is told to
 * wait, and the wait doubles each time it happens again.
 *
 * KEYED BY REMOTE ADDRESS. Behind a reverse proxy every request comes from the
 * proxy, so one person guessing would lock everybody out; `--trust-proxy` makes
 * the daemon read `X-Forwarded-For` instead, and should only be set when a
 * proxy you control is the only way in.
 *
 * WHAT COUNTS. Only a token that was presented and was wrong. A connection
 * with no token at all is not a guess -- the dev UI and the desktop shell on
 * loopback make those -- and is refused or allowed exactly as before.
 *
 * WHAT A LOCKOUT DOES. While a place is locked out, every token it presents is
 * refused without being checked, the right one included. Otherwise the lockout
 * would stop nothing: the guesser's next try would still be answered.
 */

export interface AuthLimiterOptions {
  /** Wrong tokens allowed inside `windowMs` before the first lockout. */
  maxFailures?: number;
  windowMs?: number;
  /** The first lockout. Each later one doubles, up to `maxLockoutMs`. */
  baseLockoutMs?: number;
  maxLockoutMs?: number;
  /** How many places are remembered at once, so the table itself cannot be flooded. */
  maxEntries?: number;
  now?: () => number;
}

interface Entry {
  /** Times of recent wrong tokens, oldest first. */
  failures: number[];
  /** How many lockouts so far; the next one is base * 2^strikes. */
  strikes: number;
  lockedUntil: number;
  lastSeen: number;
}

export type LimitVerdict = { allowed: true } | { allowed: false; retryAfterMs: number };

export class AuthLimiter {
  private readonly entries = new Map<string, Entry>();
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly baseLockoutMs: number;
  private readonly maxLockoutMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(opts: AuthLimiterOptions = {}) {
    this.maxFailures = opts.maxFailures ?? 5;
    this.windowMs = opts.windowMs ?? 60_000;
    this.baseLockoutMs = opts.baseLockoutMs ?? 30_000;
    this.maxLockoutMs = opts.maxLockoutMs ?? 15 * 60_000;
    this.maxEntries = opts.maxEntries ?? 10_000;
    this.now = opts.now ?? Date.now;
  }

  /** May this place present a token right now? */
  check(key: string): LimitVerdict {
    const entry = this.entries.get(key);
    if (!entry) return { allowed: true };
    const now = this.now();
    if (entry.lockedUntil > now) return { allowed: false, retryAfterMs: entry.lockedUntil - now };
    return { allowed: true };
  }

  /** A wrong token. Returns the lockout it earned, if it earned one. */
  fail(key: string): LimitVerdict {
    const now = this.now();
    let entry = this.entries.get(key);
    if (!entry) {
      this.makeRoom(now);
      entry = { failures: [], strikes: 0, lockedUntil: 0, lastSeen: now };
      this.entries.set(key, entry);
    }
    entry.lastSeen = now;
    entry.failures = entry.failures.filter((t) => now - t < this.windowMs);
    entry.failures.push(now);
    if (entry.failures.length < this.maxFailures) return { allowed: true };

    const lockout = Math.min(this.maxLockoutMs, this.baseLockoutMs * 2 ** entry.strikes);
    entry.strikes += 1;
    entry.failures = [];
    entry.lockedUntil = now + lockout;
    return { allowed: false, retryAfterMs: lockout };
  }

  /** A right token: this place is forgiven. */
  succeed(key: string): void {
    this.entries.delete(key);
  }

  get size(): number {
    return this.entries.size;
  }

  /**
   * Forget places nobody has heard from in a while, and if the table is still
   * full, the quietest one that is not locked out -- forgetting a lockout early
   * would be a way out of it. Only when every entry is a live lockout (ten
   * thousand addresses guessing at once) is the one closest to expiry dropped,
   * because memory that grows without bound is the worse failure.
   */
  private makeRoom(now: number): void {
    if (this.entries.size < this.maxEntries) return;
    const stale = Math.max(this.windowMs, this.maxLockoutMs);
    for (const [key, e] of this.entries) {
      if (e.lockedUntil <= now && now - e.lastSeen > stale) this.entries.delete(key);
    }
    if (this.entries.size < this.maxEntries) return;
    let oldest: [string, number] | null = null;
    for (const [key, e] of this.entries) {
      if (e.lockedUntil > now) continue;
      if (!oldest || e.lastSeen < oldest[1]) oldest = [key, e.lastSeen];
    }
    if (oldest) {
      this.entries.delete(oldest[0]);
      return;
    }
    let soonest: [string, number] | null = null;
    for (const [key, e] of this.entries) {
      if (!soonest || e.lockedUntil < soonest[1]) soonest = [key, e.lockedUntil];
    }
    if (soonest) this.entries.delete(soonest[0]);
  }
}

/**
 * The place a request came from, for the limiter.
 *
 * `X-Forwarded-For` is read only when the daemon was told a proxy it trusts
 * sits in front of it; otherwise any caller could put a fresh address in that
 * header on every attempt and never be slowed down at all.
 */
export function remoteKey(
  req: { socket?: { remoteAddress?: string | undefined }; headers: Record<string, string | string[] | undefined> },
  trustProxy: boolean,
): string {
  if (trustProxy) {
    const raw = req.headers['x-forwarded-for'];
    const first = (Array.isArray(raw) ? raw[0] : raw)?.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket?.remoteAddress ?? 'unknown';
}
