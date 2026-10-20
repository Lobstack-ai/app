import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { oauthConfirmCode } from '@harness/core';
import { DeviceSignIn, deviceBaseUrl, friendlyDeviceName, type DeviceOutcome } from './engineSignIn.js';

/*
 * "Sign in with Lobstack", against a fake site that behaves like the contract
 * (lobstack/tasks/2026-09-28-lobbot-signin-contract.md) says the real one does.
 */

const BASE = 'https://site.test';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/** Advance fake time by `ms`, in steps, letting each tick's promises settle. */
async function flush(ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 50) await vi.advanceTimersByTimeAsync(50);
}

interface Site {
  fetch: typeof fetch;
  started: Array<Record<string, unknown>>;
  polled: string[];
  /** What `/poll` says next; called with the poll count so far. */
  poll: (n: number) => Response | Promise<Response>;
  /** Override the start answer's code, to play a site that disagrees. */
  code?: (hash: string) => string;
}

function site(poll: Site['poll'], patch: Partial<Site> = {}): Site {
  const s: Site = {
    started: [],
    polled: [],
    poll,
    ...patch,
    fetch: (async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (url === `${BASE}/api/device/start`) {
        s.started.push(body);
        const hash = String(body.claim_hash);
        return json({
          user_code: s.code ? s.code(hash) : oauthConfirmCode(hash),
          verification_url: `${BASE}/device?claim=${hash}`,
          expires_in: 600,
          interval: 3,
        });
      }
      if (url === `${BASE}/api/device/poll`) {
        s.polled.push(String(body.claim));
        return s.poll(s.polled.length);
      }
      return json({ error: 'not found' }, 404);
    }) as typeof fetch,
  };
  return s;
}

function signIn(s: Site, extra: Partial<ConstructorParameters<typeof DeviceSignIn>[0]> = {}): DeviceSignIn {
  return new DeviceSignIn({ clientVersion: '0.6.0', fetch: s.fetch, ...extra });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Sign in with Lobstack', () => {
  it('sends only the claim’s hash, shows the same code as the site, and polls with the claim', async () => {
    vi.useFakeTimers();
    const s = site(() => json({ status: 'pending' }));
    const device = signIn(s);
    const started = await device.start({ baseUrl: BASE, deviceName: 'Studio' }, () => undefined);

    const sent = s.started[0]!;
    expect(sent).toMatchObject({ client: 'lob-bot', client_version: '0.6.0', device_name: 'Studio' });
    const hash = String(sent.claim_hash);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(started.url).toBe(`${BASE}/device?claim=${hash}`);
    expect(started.code).toBe(oauthConfirmCode(hash));

    await flush(3100);
    expect(s.polled.length).toBe(1);
    const claim = s.polled[0]!;
    expect(claim).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(claim).not.toBe(hash);
    expect(createHash('sha256').update(claim).digest('hex')).toBe(hash);
    device.stopAll();
  });

  it('still calls itself lob-bot to the site after the rename to Lobstack', async () => {
    // `client` is the site's DEVICE_CLIENTS key, a wire contract since 0.7.0 --
    // not the display name, which is now "Lobstack". See engineSignIn.ts.
    vi.useFakeTimers();
    const s = site(() => json({ status: 'pending' }));
    const device = signIn(s);
    await device.start({ baseUrl: BASE, deviceName: 'Studio' }, () => undefined);
    expect(s.started[0]!.client).toBe('lob-bot');
    device.stopAll();
  });

  it('pins the contract’s test vector for the code', () => {
    expect(oauthConfirmCode('00ff7a1b9c3de45f' + '0'.repeat(48))).toBe('26D-ZK8');
  });

  it('hands over the key once, with the org and credit, then stops asking', async () => {
    vi.useFakeTimers();
    const s = site((n) =>
      n < 3
        ? json({ status: 'pending' })
        : json({
            status: 'ready',
            api_key: 'lsk_live_from_the_site',
            key_id: 'k1',
            org_id: 'o1',
            org_name: 'Northwind',
            credit: { usd: 5, expires_at: '2026-10-28T00:00:00.000Z' },
          }),
    );
    const outcomes: DeviceOutcome[] = [];
    await signIn(s).start({ baseUrl: BASE, deviceName: 'Studio' }, (o) => void outcomes.push(o));
    await flush(10_000);
    expect(outcomes).toEqual([
      {
        status: 'ready',
        apiKey: 'lsk_live_from_the_site',
        orgName: 'Northwind',
        credit: { usd: 5, expiresAt: '2026-10-28T00:00:00.000Z' },
      },
    ]);
    const after = s.polled.length;
    await flush(10_000);
    expect(s.polled.length).toBe(after);
  });

  it('reports a null credit when the site grants none', async () => {
    vi.useFakeTimers();
    const s = site(() => json({ status: 'ready', api_key: 'lsk_live_x', org_name: 'Acme', credit: null }));
    const outcomes: DeviceOutcome[] = [];
    await signIn(s).start({ baseUrl: BASE, deviceName: 'Studio' }, (o) => void outcomes.push(o));
    await flush(3100);
    expect(outcomes).toEqual([{ status: 'ready', apiKey: 'lsk_live_x', orgName: 'Acme', credit: null }]);
  });

  it('refuses a site whose code is not the one this claim produces', async () => {
    const s = site(() => json({ status: 'pending' }), { code: () => 'AAA-AAA' });
    await expect(signIn(s).start({ baseUrl: BASE, deviceName: 'Studio' }, () => undefined)).rejects.toThrow(
      /confirmation code/,
    );
    expect(s.polled).toEqual([]);
  });

  it('opens the page it expects, not one on another host', async () => {
    const s = site(() => json({ status: 'pending' }));
    const evil = { ...s };
    evil.fetch = (async (url: string, init?: RequestInit) => {
      const res = await s.fetch(url, init);
      if (!url.endsWith('/start')) return res;
      const body = (await res.json()) as Record<string, unknown>;
      return json({ ...body, verification_url: 'https://elsewhere.test/device?claim=x' });
    }) as typeof fetch;
    const device = signIn(evil);
    const started = await device.start({ baseUrl: BASE, deviceName: 'Studio' }, () => undefined);
    expect(started.url.startsWith(`${BASE}/device?claim=`)).toBe(true);
    device.stopAll();
  });

  it('reports a denial once', async () => {
    vi.useFakeTimers();
    const s = site(() => json({ status: 'denied' }));
    const outcomes: DeviceOutcome[] = [];
    await signIn(s).start({ baseUrl: BASE, deviceName: 'Studio' }, (o) => void outcomes.push(o));
    await flush(10_000);
    expect(outcomes).toEqual([{ status: 'denied' }]);
    expect(s.polled.length).toBe(1);
  });

  it('reports the site’s expiry, and its own at the deadline', async () => {
    vi.useFakeTimers();
    const said = site(() => json({ status: 'expired' }));
    const a: DeviceOutcome[] = [];
    await signIn(said).start({ baseUrl: BASE, deviceName: 'Studio' }, (o) => void a.push(o));
    await flush(3100);
    expect(a).toEqual([{ status: 'expired' }]);

    const silent = site(() => json({ status: 'pending' }));
    const b: DeviceOutcome[] = [];
    await signIn(silent, { ttlMs: 5000 }).start({ baseUrl: BASE, deviceName: 'Studio' }, (o) => void b.push(o));
    await flush(4000);
    expect(b).toEqual([]);
    await flush(4000);
    expect(b).toEqual([{ status: 'expired' }]);
  });

  it('keeps polling through a network error and a server error', async () => {
    vi.useFakeTimers();
    const s = site((n) => {
      if (n === 1) throw new Error('ECONNRESET');
      if (n === 2) return json({ error: 'boom' }, 502);
      return json({ status: 'ready', api_key: 'lsk_live_eventually', org_name: 'Acme', credit: null });
    });
    const outcomes: DeviceOutcome[] = [];
    await signIn(s).start({ baseUrl: BASE, deviceName: 'Studio' }, (o) => void outcomes.push(o));
    await flush(3100);
    expect(outcomes).toEqual([]);
    await flush(6100);
    expect(outcomes.map((o) => o.status)).toEqual(['ready']);
  });

  it('stops polling when cancelled, and never reports', async () => {
    vi.useFakeTimers();
    const s = site(() => json({ status: 'pending' }));
    const outcomes: DeviceOutcome[] = [];
    const device = signIn(s);
    const started = await device.start({ baseUrl: BASE, deviceName: 'Studio' }, (o) => void outcomes.push(o));
    expect(device.cancel(started.claimId)).toBe(true);
    await flush(20_000);
    expect(s.polled).toEqual([]);
    expect(outcomes).toEqual([]);
    expect(device.cancel(started.claimId)).toBe(false);
  });

  it('never polls faster than every two seconds, whatever the site asks', async () => {
    vi.useFakeTimers();
    const s = site(() => json({ status: 'pending' }));
    const fast = { ...s };
    fast.fetch = (async (url: string, init?: RequestInit) => {
      const res = await s.fetch(url, init);
      if (!url.endsWith('/start')) return res;
      const body = (await res.json()) as Record<string, unknown>;
      return json({ ...body, interval: 0.1 });
    }) as typeof fetch;
    const device = signIn(fast);
    await device.start({ baseUrl: BASE, deviceName: 'Studio' }, () => undefined);
    await flush(1900);
    expect(s.polled.length).toBe(0);
    await flush(200);
    expect(s.polled.length).toBe(1);
    device.stopAll();
  });

  it('says so when the site refuses to start', async () => {
    const limited = signIn({ ...site(() => json({})), fetch: (async () => json({}, 429)) as typeof fetch });
    await expect(limited.start({ baseUrl: BASE, deviceName: 'x' }, () => undefined)).rejects.toThrow(/Too many/);
    const down = signIn({
      ...site(() => json({})),
      fetch: (async () => {
        throw new Error('ENOTFOUND');
      }) as typeof fetch,
    });
    await expect(down.start({ baseUrl: BASE, deviceName: 'x' }, () => undefined)).rejects.toThrow(/Could not reach/);
  });
});

describe('where the sign-in may go', () => {
  it('does not follow redirects while starting or polling a device claim', async () => {
    vi.useFakeTimers();
    const s = site(() => json({ status: 'pending' }));
    const original = s.fetch;
    const redirects: Array<RequestInit['redirect']> = [];
    s.fetch = (async (url, init) => {
      redirects.push(init?.redirect);
      return original(url, init);
    }) as typeof fetch;
    const device = signIn(s);
    await device.start({ baseUrl: BASE, deviceName: 'Studio' }, () => undefined);
    await flush(3100);
    device.stopAll();
    expect(redirects).toEqual(['error', 'error']);
  });

  it.each(['https://user:pass@site.test', 'https://site.test?key=secret', 'https://site.test#fragment'])(
    'refuses ambiguous sign-in base %s', (baseUrl) => {
      expect(deviceBaseUrl(baseUrl)).toBeNull();
    },
  );

  it('takes https anywhere, and http only on this machine', () => {
    expect(deviceBaseUrl('https://www.lobstack.ai/')).toBe('https://www.lobstack.ai');
    expect(deviceBaseUrl('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    expect(deviceBaseUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(deviceBaseUrl('http://lobstack.ai')).toBeNull();
    expect(deviceBaseUrl('not a url')).toBeNull();
  });

  it('refuses a cleartext site before sending anything', async () => {
    const s = site(() => json({}));
    await expect(signIn(s).start({ baseUrl: 'http://example.com', deviceName: 'x' }, () => undefined)).rejects.toThrow(
      /https/,
    );
    expect(s.started).toEqual([]);
  });
});

describe('the name the site shows for this computer', () => {
  it('is the hostname, tidied', () => {
    expect(friendlyDeviceName('Studio-Mac.local', 'dan', 'darwin')).toBe('Studio-Mac');
    expect(friendlyDeviceName('build01.corp.example.com', 'dan', 'linux')).toBe('build01');
    expect(friendlyDeviceName('x'.repeat(100), 'dan', 'linux')).toHaveLength(64);
  });

  it('is never a username or an email', () => {
    expect(friendlyDeviceName('dan', 'dan', 'darwin')).toBe('Mac');
    expect(friendlyDeviceName('dan@example.com', 'dan', 'win32')).toBe('Windows PC');
    expect(friendlyDeviceName('localhost', 'dan', 'linux')).toBe('Linux computer');
    expect(friendlyDeviceName('', '', 'linux')).toBe('Linux computer');
    expect(friendlyDeviceName('10.0.0.4', '', 'linux')).toBe('Linux computer');
  });
});
