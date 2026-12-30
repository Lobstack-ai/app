import { parseUsageCredit, type LobstackBalance } from '@harness/core';
import { DEFAULT_LOBSTACK_BASE_URL } from './providers.js';
import { lobstackDeviceHeaders } from './device.js';

/**
 * What the signed-in Lobstack account has left, for Settings › AI engine
 * (0.11.9). See core/lobstackCredit.ts for the model and why it is two lines.
 *
 * `/api/v1/usage` because it is the one route that answers to the Gateway key
 * the app holds and already carries the account's credit (the same read the
 * Gateway's wall makes). `range=1d` keeps the trace read it also does small:
 * only the `credit` block is used.
 *
 * Null, never zeros, on anything but a 200 with a credit block: a 403 is a key
 * minted without `usage:read` (still a good key), and a Gateway that did not
 * answer has told us nothing. The card then simply shows no balance.
 */
export async function fetchLobstackBalance(
  opts: { baseUrl: string; apiKey: string },
  f: typeof fetch = fetch,
): Promise<LobstackBalance | null> {
  if (!opts.apiKey) return null;
  const base = (opts.baseUrl || DEFAULT_LOBSTACK_BASE_URL).replace(/\/+$/, '');
  try {
    const res = await f(`${base}/api/v1/usage?range=1d`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${opts.apiKey}`, ...lobstackDeviceHeaders() },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    return parseUsageCredit(await res.json());
  } catch {
    return null;
  }
}
