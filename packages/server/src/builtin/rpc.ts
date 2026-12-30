import { networkReason, type HttpOptions } from './tool.js';

/*
 * One JSON-RPC call against a list of public endpoints, first answer wins.
 *
 * Public endpoints are free, keyless and unreliable: rate limits (HTTP 429, or
 * a JSON-RPC error saying so), the odd outage, a CDN page instead of JSON. So
 * each endpoint gets one try, a failure moves to the next, and only when every
 * one has failed does the call fail -- with the reason from each, shortened,
 * so "Base: could not read it" says why.
 *
 * A JSON-RPC error that is about the request itself (bad params) is not the
 * endpoint's fault and would fail the same way on the next one, but retrying
 * costs one request and keeps this simple.
 */
export async function jsonRpc(urls: readonly string[], method: string, params: unknown[], http: HttpOptions): Promise<unknown> {
  const reasons: string[] = [];
  for (const url of urls) {
    const host = new URL(url).host;
    let res: Response;
    try {
      res = await http.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(http.timeoutMs),
      });
    } catch (err) {
      reasons.push(`${host}: ${networkReason(err, http.timeoutMs)}`);
      continue;
    }
    if (!res.ok) {
      reasons.push(`${host}: HTTP ${res.status}${res.status === 429 ? ' (rate limited)' : ''}`);
      await res.body?.cancel().catch(() => undefined);
      continue;
    }
    let body: { result?: unknown; error?: { message?: unknown } } | null;
    try {
      body = (await res.json()) as typeof body;
    } catch {
      reasons.push(`${host}: the answer was not JSON`);
      continue;
    }
    if (body && typeof body === 'object' && 'error' in body && body.error) {
      const message = typeof body.error.message === 'string' ? body.error.message : 'error';
      reasons.push(`${host}: ${message.replace(/\s+/g, ' ').slice(0, 120)}`);
      continue;
    }
    if (!body || !('result' in body)) {
      reasons.push(`${host}: the answer had no result`);
      continue;
    }
    return body.result;
  }
  throw new Error(reasons.join('; ') || 'no endpoint to ask');
}
