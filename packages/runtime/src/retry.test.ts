import { describe, expect, it } from 'vitest';
import { describeRefusal, fetchRetrying, retryAfterMs } from './retry.js';

const reply = (status: number, body = '{}', headers: Record<string, string> = {}): Response =>
  new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } });

/** A send() that answers from a script, and records how often it was called. */
function script(...answers: Array<Response | Error>): { send: () => Promise<Response>; calls: () => number } {
  let n = 0;
  return {
    send: async () => {
      const a = answers[Math.min(n, answers.length - 1)]!;
      n += 1;
      if (a instanceof Error) throw a;
      return a.clone();
    },
    calls: () => n,
  };
}
const waits: number[] = [];
const sleep = async (ms: number): Promise<void> => {
  waits.push(ms);
};

describe('asking a busy host again', () => {
  it('retries "Service temporarily unavailable" and returns the answer that worked', async () => {
    waits.length = 0;
    const s = script(reply(503, '{"error":{"message":"Service temporarily unavailable; retry later"}}'), reply(200, 'ok'));
    const { res, attempts } = await fetchRetrying(s.send, undefined, { sleep });
    expect(res.status).toBe(200);
    expect(attempts).toBe(2);
    expect(waits).toEqual([1000]);
  });

  it('gives up after four tries and hands back the host’s last answer', async () => {
    waits.length = 0;
    const s = script(reply(529));
    const { res, attempts } = await fetchRetrying(s.send, undefined, { sleep });
    expect(res.status).toBe(529);
    expect(attempts).toBe(4);
    expect(s.calls()).toBe(4);
    expect(waits).toEqual([1000, 3000, 8000]);
  });

  it('does not retry what a second try cannot fix', async () => {
    for (const status of [400, 401, 403, 404, 422]) {
      const s = script(reply(status));
      const { attempts } = await fetchRetrying(s.send, undefined, { sleep });
      expect(attempts, String(status)).toBe(1);
    }
  });

  it('waits as long as Retry-After asks, and reports at once when that is too long', async () => {
    waits.length = 0;
    const s = script(reply(429, '{}', { 'retry-after': '5' }), reply(200));
    await fetchRetrying(s.send, undefined, { sleep });
    expect(waits).toEqual([5000]);
    const long = script(reply(429, '{}', { 'retry-after': '120' }));
    const { attempts } = await fetchRetrying(long.send, undefined, { sleep });
    expect(attempts).toBe(1);
  });

  it('retries a dropped connection, and rethrows it when it never recovers', async () => {
    const s = script(new TypeError('fetch failed'), reply(200));
    expect((await fetchRetrying(s.send, undefined, { sleep })).attempts).toBe(2);
    const dead = script(new TypeError('fetch failed'));
    await expect(fetchRetrying(dead.send, undefined, { sleep })).rejects.toThrow('fetch failed');
    expect(dead.calls()).toBe(4);
  });

  it('stops when the run is stopped', async () => {
    const ctl = new AbortController();
    const s = script(reply(503));
    const p = fetchRetrying(s.send, ctl.signal);
    ctl.abort();
    await expect(p).rejects.toThrow(/abort/i);
    expect(s.calls()).toBe(1);
  });

  it('names the host that refused', () => {
    expect(describeRefusal('https://api.oneprovider.dev/v1/messages', 503, 'Service temporarily unavailable; retry later', 4)).toBe(
      'api.oneprovider.dev answered 503 after 4 tries: Service temporarily unavailable; retry later',
    );
    expect(describeRefusal('https://api.openai.com/v1/chat/completions', 500, 'HTTP 500', 1)).toBe('api.openai.com answered 500');
    expect(retryAfterMs(reply(503, '{}', { 'retry-after': 'nonsense' }))).toBeNull();
  });
});

describe('a refusal the caller says is final', () => {
  it('is returned on the first answer even with a retryable status', async () => {
    let sent = 0;
    const { res, attempts } = await fetchRetrying(
      async () => {
        sent += 1;
        return new Response('{}', { status: 503 });
      },
      undefined,
      { sleep: async () => undefined, final: () => true },
    );
    expect(res.status).toBe(503);
    expect(attempts).toBe(1);
    expect(sent).toBe(1);
  });

  it('is not consulted for a success or a status that is never retried', async () => {
    let asked = 0;
    await fetchRetrying(async () => new Response('ok'), undefined, { final: () => (asked++, true) });
    await fetchRetrying(async () => new Response('', { status: 401 }), undefined, { final: () => (asked++, true) });
    expect(asked).toBe(0);
  });
});
