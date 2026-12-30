/**
 * lobstack.ai's account and device routes, in process, for tests.
 *
 * Built to the Phase 0 contract (`claude/2026-12-02-phase0-accounts-devices-spec.md`),
 * in the shape of sync/__fixtures__/fakeLobstack.ts: `fetch` is what the
 * daemon is given, `requests` records every call, `offline` makes every call
 * fail as if the network were down.
 *
 *   GET    /api/v1/me             the person, the org, this key's device --
 *                                 made from `X-Lobstack-Device` on first call
 *   GET    /api/v1/devices        the person's devices that are not revoked
 *   PATCH  /api/v1/devices/{id}   rename; only the owner
 *   DELETE /api/v1/devices/{id}   revoke the device and its key
 *
 * A revoked key gets 401 `key_revoked` on every call. `missing` turns all of
 * it into today's site: an HTML 404 for every route.
 */

import { parseDeviceHeader, type DeviceKind, type DevicePlatform } from '@harness/core';

interface FakeDevice {
  id: string;
  userId: string;
  kind: DeviceKind;
  platform: DevicePlatform;
  name: string;
  appVersion: string | null;
  key: string | null;
  lastSeenAt: string;
  revokedAt: string | null;
}

interface FakeUser {
  id: string;
  email: string;
  name: string;
  keys: Set<string>;
}

export interface FakeAccountSite {
  fetch: typeof fetch;
  requests: Array<{ method: string; path: string; device: string | null; auth: string | null }>;
  offline: boolean;
  /** Today's lobstack.ai: no account routes at all. */
  missing: boolean;
  /** Add a person. Returns their key (which has no device row yet). */
  user(email: string, name?: string): string;
  /** Another device of the person who holds `key`: a phone, another computer. */
  device(key: string, d: { kind: DeviceKind; platform: DevicePlatform; name: string; appVersion?: string }): string;
  devices(key: string): FakeDevice[];
  /** Revoke a key from somewhere else (the Console, another device). */
  revokeKey(key: string): void;
  revokedKeys: Set<string>;
}

export function fakeAccountSite(opts: { plan?: 'free' | 'team'; org?: string } = {}): FakeAccountSite {
  const users = new Map<string, FakeUser>();
  const devices = new Map<string, FakeDevice>();
  const revokedKeys = new Set<string>();
  let n = 0;
  const now = () => new Date().toISOString();
  const json = (body: unknown, status = 200) =>
    new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fail = (status: number, error: string, code?: string) => json({ error, ...(code ? { code } : {}) }, status);
  const byKey = (key: string | null) => [...users.values()].find((u) => key !== null && u.keys.has(key)) ?? null;

  const wire = (d: FakeDevice, key: string) => ({
    id: d.id,
    kind: d.kind,
    platform: d.platform,
    name: d.name,
    appVersion: d.appVersion,
    lastSeenAt: d.lastSeenAt,
    current: d.key === key,
  });

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const auth = req.headers.get('authorization');
    const key = auth?.startsWith('Bearer ') ? auth.slice(7) : null;
    site.requests.push({ method: req.method, path: url.pathname, device: req.headers.get('x-lobstack-device'), auth });
    if (site.missing) return new Response('<!DOCTYPE html><title>404</title>', { status: 404, headers: { 'content-type': 'text/html' } });
    if (key && revokedKeys.has(key)) return fail(401, 'this API key has been revoked', 'key_revoked');
    const who = byKey(key);
    if (!who || !key) return fail(401, 'Invalid API key', 'unauthorized');

    if (url.pathname === '/api/v1/me' && req.method === 'GET') {
      let mine = [...devices.values()].find((d) => d.key === key);
      if (!mine) {
        const h = parseDeviceHeader(req.headers.get('x-lobstack-device'));
        mine = {
          id: `dev_${String(++n).padStart(4, '0')}`,
          userId: who.id,
          kind: (h.kind as DeviceKind) || 'desktop',
          platform: (h.platform as DevicePlatform) || 'web',
          name: h.name || 'Unnamed device',
          appVersion: h.version ?? null,
          key,
          lastSeenAt: now(),
          revokedAt: null,
        };
        devices.set(mine.id, mine);
      }
      mine.lastSeenAt = now();
      return json({
        user: { id: who.id, email: who.email, name: who.name, avatarUrl: null },
        org: { id: 'org_1', name: opts.org ?? 'Northwind', plan: opts.plan ?? 'team' },
        device: { id: mine.id, kind: mine.kind, platform: mine.platform, name: mine.name },
      });
    }
    if (url.pathname === '/api/v1/devices' && req.method === 'GET') {
      return json([...devices.values()].filter((d) => d.userId === who.id && !d.revokedAt).map((d) => wire(d, key)));
    }
    const m = /^\/api\/v1\/devices\/([^/]+)$/.exec(url.pathname);
    if (m) {
      const d = devices.get(decodeURIComponent(m[1]!));
      if (!d || d.userId !== who.id || d.revokedAt) return fail(404, 'Device not found', 'not_found');
      if (req.method === 'PATCH') {
        const body = (await req.json()) as { name?: unknown };
        if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 80) return fail(400, 'Name is required', 'VALIDATION_ERROR');
        d.name = body.name.trim();
        return json(wire(d, key));
      }
      if (req.method === 'DELETE') {
        d.revokedAt = now();
        if (d.key) revokedKeys.add(d.key);
        return json({ ok: true });
      }
    }
    return new Response('<!DOCTYPE html><title>404</title>', { status: 404, headers: { 'content-type': 'text/html' } });
  }

  const site: FakeAccountSite = {
    requests: [],
    offline: false,
    missing: false,
    revokedKeys,
    fetch: (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (site.offline) throw new TypeError('fetch failed');
      return handle(new Request(input as string, init));
    }) as typeof fetch,
    user(email, name = email.split('@')[0] ?? email) {
      const id = `usr_${String(++n).padStart(4, '0')}`;
      const key = `lsk_live_${id}_${'x'.repeat(16)}`;
      users.set(id, { id, email, name, keys: new Set([key]) });
      return key;
    },
    device(key, d) {
      const who = byKey(key)!;
      const id = `dev_${String(++n).padStart(4, '0')}`;
      const own = `lsk_live_${id}_${'y'.repeat(16)}`;
      who.keys.add(own);
      devices.set(id, { id, userId: who.id, kind: d.kind, platform: d.platform, name: d.name, appVersion: d.appVersion ?? null, key: own, lastSeenAt: new Date(Date.now() - 3 * 3600_000).toISOString(), revokedAt: null });
      return id;
    },
    devices(key) {
      const who = byKey(key);
      return [...devices.values()].filter((d) => d.userId === who?.id && !d.revokedAt);
    },
    revokeKey(key) {
      revokedKeys.add(key);
    },
  };
  return site;
}
