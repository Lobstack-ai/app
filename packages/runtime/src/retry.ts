/**
 * Retrying a model call that the host refused for a moment.
 *
 * A model host answers 503 ("Service temporarily unavailable; retry later"),
 * 529 (Anthropic: overloaded) or 429 when it is busy, and a reseller in front
 * of a vendor does it whenever the vendor does. Before this, one such answer
 * ended the run on its first step -- "Failed · 1 step · 1.5s", nothing done --
 * when the same request a few seconds later would have worked, which is
 * exactly what the message told the person to do by hand.
 *
 * Only the request is retried, and only before anything has been read from it:
 * a refused request produced no output and was not billed, so sending it again
 * cannot duplicate work. An error that will not change on a second try (a bad
 * key, a bad request, a model that does not exist) is returned at once, and so
 * is anything after the stop button.
 */

/** Statuses that mean "not now" rather than "not this". */
export const RETRYABLE_STATUS: ReadonlySet<number> = new Set([408, 425, 429, 500, 502, 503, 504, 520, 522, 524, 529]);

/** Waits before the second, third and fourth try. Four tries in about 12s. */
export const RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000, 8_000];

/** A Retry-After longer than this is not waited for; the run says why instead. */
const MAX_RETRY_AFTER_MS = 20_000;

export interface RetryOptions {
  delays?: readonly number[];
  /** Injected in tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Told before each wait, so a run can say it is retrying. */
  onRetry?: (info: { attempt: number; waitMs: number; reason: string }) => void;
  /**
   * A refusal with a retryable status that is nevertheless deliberate -- a
   * Gateway kill switch answering 503 -- and must be reported, not asked
   * again. Given the response before any retry; read a clone if it needs the
   * body, so the caller can still read the original.
   */
  final?: (res: Response) => Promise<boolean> | boolean;
}

export interface RetriedResponse {
  res: Response;
  /** How many requests were sent, 1 when the first one answered. */
  attempts: number;
}

function abortError(): Error {
  const e = new Error('The operation was aborted.');
  e.name = 'AbortError';
  return e;
}

export function sleepFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Retry-After in seconds or as an HTTP date, in ms; null when absent or unreadable. */
export function retryAfterMs(res: Response, now = Date.now()): number | null {
  const v = res.headers.get('retry-after');
  if (!v) return null;
  const secs = Number(v);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

function isAbort(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (err instanceof Error && err.name === 'AbortError');
}

/**
 * Send a request, and send it again while the host says "not now".
 *
 * Resolves with the last response, whatever its status, so the caller reports
 * the host's own words. Rejects only when the request never got an answer
 * after every try (a dropped connection, a DNS failure) or was stopped.
 */
export async function fetchRetrying(
  send: () => Promise<Response>,
  signal?: AbortSignal,
  opts: RetryOptions = {},
): Promise<RetriedResponse> {
  const delays = opts.delays ?? RETRY_DELAYS_MS;
  const sleep = opts.sleep ?? sleepFor;
  for (let attempt = 1; ; attempt++) {
    let res: Response | null = null;
    let failure: unknown = null;
    try {
      res = await send();
    } catch (err) {
      if (isAbort(err, signal)) throw err;
      failure = err;
    }
    if (res && (res.ok || !RETRYABLE_STATUS.has(res.status))) return { res, attempts: attempt };
    if (res && opts.final && (await opts.final(res))) return { res, attempts: attempt };

    const last = attempt > delays.length;
    let wait = delays[attempt - 1] ?? 0;
    if (res) {
      const after = retryAfterMs(res);
      if (after !== null) {
        // A host that asks for longer than we will wait gets its answer reported now.
        if (after > MAX_RETRY_AFTER_MS) return { res, attempts: attempt };
        wait = Math.max(wait, after);
      }
    }
    if (last) {
      if (res) return { res, attempts: attempt };
      throw failure;
    }
    // Let go of the refused response before asking again. Not awaited: a
    // body's cancel can wait on the other side of the connection, and the
    // next try must not depend on a host that is already misbehaving.
    void res?.body?.cancel().catch(() => undefined);
    opts.onRetry?.({
      attempt,
      waitMs: wait,
      reason: res ? `HTTP ${res.status}` : failure instanceof Error ? failure.message : String(failure),
    });
    await sleep(wait, signal);
  }
}

/**
 * "api.example.com answered 503 after 4 tries: Service temporarily unavailable".
 *
 * Says which host refused. A BYOK engine can point at a reseller, a proxy or
 * the vendor itself, and "Service temporarily unavailable" with no host named
 * reads as the app being down.
 */
export function describeRefusal(url: string, status: number, detail: string, attempts: number): string {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* keep the string as given */
  }
  const tries = attempts > 1 ? ` after ${attempts} tries` : '';
  const said = detail && detail !== `HTTP ${status}` ? `: ${detail}` : '';
  return `${host} answered ${status}${tries}${said}`;
}
