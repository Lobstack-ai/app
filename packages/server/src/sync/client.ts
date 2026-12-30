/**
 * The lobstack.ai side of shared workspaces, as calls.
 *
 * One function per route in docs/specs/shared-sync-protocol.md §4, plus the
 * three the app needs around them (teams, members, invite). Every call carries
 * the Lobstack key this computer got from Sign in with Lobstack and the
 * `X-Lobstack-Device` line every Lobstack call carries (device.ts: kind,
 * platform, the computer's name, the app version), and nothing else: no
 * workspace path, no analytics.
 *
 * A non-2xx answer becomes a `SharedHttpError` carrying the status and the
 * site's JSON, so the engine can tell a conflict (409, with both versions)
 * from "sharing was stopped" (410) from "sign in again" (401). A network
 * failure is a `SharedOffline`: the edit stays queued and the next pass tries
 * again.
 */

import type { PackItemKind, SharedRole, SharedWireItem } from '@harness/core';
import { lobstackDeviceHeaders } from '../device.js';

export interface SharedSite {
  /** `https://www.lobstack.ai`, or a staging host. No trailing slash. */
  baseUrl: string;
  apiKey: string;
}

export class SharedHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(typeof body.error === 'string' ? body.error : `lobstack.ai answered ${status}`);
    this.name = 'SharedHttpError';
  }
}

export class SharedOffline extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SharedOffline';
  }
}

export interface WireWorkspace {
  id: string;
  name: string;
  org: { id: string; name: string; slug: string };
  role: SharedRole;
  createdBy: string;
  createdAt: string;
  items: number;
  cursor: string;
}

export interface PushBody {
  baseVersion: number | null;
  kind: PackItemKind;
  data: Record<string, unknown>;
}

export interface Conflict409 {
  error: string;
  conflict: 'stale' | 'exists' | 'deleted';
  theirs: SharedWireItem;
}

/** How long one call may take before it counts as offline. */
const TIMEOUT_MS = 20_000;

export class SharedClient {
  constructor(
    private readonly site: SharedSite,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const url = `${this.site.baseUrl}/api/v1/shared${path}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: {
          authorization: `Bearer ${this.site.apiKey}`,
          ...lobstackDeviceHeaders(),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new SharedOffline(err instanceof Error ? err.message : String(err));
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text().catch(() => '');
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      // A proxy's HTML error page, a 502 from a deploy: offline, not an answer.
      if (res.status >= 500 && res.status !== 503) throw new SharedOffline(`lobstack.ai answered ${res.status}`);
      throw new SharedHttpError(res.status, obj);
    }
    return parsed as T;
  }

  list(): Promise<{ workspaces: WireWorkspace[] }> {
    return this.call('GET', '');
  }

  teams(): Promise<{ teams: Array<{ id: string; name: string; slug: string; role: SharedRole; canShare: boolean }> }> {
    return this.call('GET', '/teams');
  }

  share(input: {
    orgId: string;
    name: string;
    items: unknown[];
  }): Promise<{ workspace: WireWorkspace; items: SharedWireItem[]; cursor: string }> {
    return this.call('POST', '', input);
  }

  changes(
    ws: string,
    since: string,
    limit = 200,
  ): Promise<{
    workspace: { id: string; name: string; role: SharedRole; stoppedAt: string | null };
    items: SharedWireItem[];
    cursor: string;
    more: boolean;
  }> {
    return this.call('GET', `/${encodeURIComponent(ws)}/changes?since=${encodeURIComponent(since)}&limit=${limit}`);
  }

  put(ws: string, id: string, body: PushBody): Promise<{ item: SharedWireItem; cursor: string }> {
    return this.call('PUT', `/${encodeURIComponent(ws)}/items/${encodeURIComponent(id)}`, body);
  }

  remove(ws: string, id: string, baseVersion: number): Promise<{ item: SharedWireItem; cursor: string }> {
    return this.call('DELETE', `/${encodeURIComponent(ws)}/items/${encodeURIComponent(id)}`, { baseVersion });
  }

  history(
    ws: string,
    id: string,
  ): Promise<{
    versions: Array<{ version: number; deleted: boolean; editedBy: string | null; editedAt: string; data: Record<string, unknown> }>;
  }> {
    return this.call('GET', `/${encodeURIComponent(ws)}/items/${encodeURIComponent(id)}/history`);
  }

  restore(ws: string, id: string, version: number, baseVersion: number): Promise<{ item: SharedWireItem; cursor: string }> {
    return this.call('POST', `/${encodeURIComponent(ws)}/items/${encodeURIComponent(id)}/restore`, { version, baseVersion });
  }

  leave(ws: string): Promise<void> {
    return this.call('POST', `/${encodeURIComponent(ws)}/leave`);
  }

  stop(ws: string): Promise<void> {
    return this.call('POST', `/${encodeURIComponent(ws)}/stop`);
  }

  members(ws: string): Promise<{
    team: { id: string; name: string; slug: string } | null;
    role: SharedRole;
    canInvite: boolean;
    members: Array<{ name: string; email: string | null; role: SharedRole; you: boolean }>;
    invites: Array<{ email: string; role: string; expiresAt: string }>;
  }> {
    return this.call('GET', `/${encodeURIComponent(ws)}/members`);
  }

  invite(ws: string, email: string, role: 'admin' | 'member' | 'viewer'): Promise<{ emailDelivered: boolean }> {
    return this.call('POST', `/${encodeURIComponent(ws)}/invites`, { email, role });
  }
}
