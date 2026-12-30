/**
 * The daemon's side of lobstack.ai's relay for phone approvals.
 *
 * Every call goes OUT from this computer, with the device key "Sign in with
 * Lobstack" stored (it needs the `relay` scope). Nothing connects in. The wire
 * contract is docs/specs/relay-protocol.md §4.1; this is a typed wrapper over
 * those eleven routes and nothing more -- what to send, and when, is service.ts.
 */
import type { SignedRelayDecision } from '@harness/core';
import { lobstackDeviceHeaders } from '../device.js';

export class RelayHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RelayHttpError';
  }
}

export interface RelayPairingPoll {
  status: 'open' | 'claimed' | 'confirmed' | 'cancelled' | 'expired';
  expiresAt: string;
  phone?: { phoneId: string; label: string; publicKeys: { ecdh: string; sign: string }; mac: string };
}

export interface RelayPhoneRow {
  phoneId: string;
  label: string;
  status: 'pending' | 'active' | 'removed';
  push: 'on' | 'off' | 'none';
}

export interface RelayDecisionRow {
  decisionId: string;
  cardId: string;
  approvalId: string | null;
  phoneId: string;
  signed: SignedRelayDecision | unknown;
}

export interface RelayClientOptions {
  /** The site: https://www.lobstack.ai, or a local one under development. */
  origin: string;
  apiKey: string;
  fetch?: typeof fetch;
  /** Sent as the User-Agent, so the site can tell the app from a script. */
  userAgent?: string;
}

export class RelayClient {
  readonly origin: string;
  private readonly key: string;
  private readonly fetchImpl: typeof fetch;
  private readonly ua: string;

  constructor(opts: RelayClientOptions) {
    this.origin = opts.origin.replace(/\/+$/, '');
    this.key = opts.apiKey;
    this.fetchImpl = opts.fetch ?? fetch;
    this.ua = opts.userAgent ?? 'lobstack-app';
  }

  private async call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal, timeoutMs = 15_000): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const res = await this.fetchImpl(`${this.origin}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.key}`,
        'user-agent': this.ua,
        ...lobstackDeviceHeaders(),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (res.status === 204) return undefined as T;
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      /* no body */
    }
    if (!res.ok) {
      const b = (json ?? {}) as { error?: unknown; message?: unknown };
      throw new RelayHttpError(
        res.status,
        typeof b.error === 'string' ? b.error : 'http_error',
        typeof b.message === 'string' ? b.message.slice(0, 300) : `lobstack.ai answered ${res.status}.`,
      );
    }
    return json as T;
  }

  /**
   * Open a pairing slot. With this computer's public key, a lobstack.ai from
   * 2026-10 also answers `shortCode`, a code a person can type on the phone;
   * an older one ignores the key and answers as before.
   */
  openPairing(computerPublicKey?: string): Promise<{ pairingId: string; expiresAt: string; shortCode?: string }> {
    return this.call('POST', '/api/relay/pairings', computerPublicKey ? { computerPublicKey } : {});
  }

  /** Whether lobstack.ai can buzz a phone. Null when it is too old to say (404). */
  async notifications(): Promise<boolean | null> {
    try {
      const r = await this.call<{ available?: unknown }>('GET', '/api/relay/notifications');
      return typeof r?.available === 'boolean' ? r.available : null;
    } catch (err) {
      if (err instanceof RelayHttpError && err.status === 404) return null;
      throw err;
    }
  }

  pollPairing(pairingId: string, waitS: number, signal?: AbortSignal): Promise<RelayPairingPoll> {
    return this.call('GET', `/api/relay/pairings/${encodeURIComponent(pairingId)}?wait=${waitS}`, undefined, signal, (waitS + 20) * 1000);
  }

  confirmPairing(pairingId: string, phoneId: string): Promise<{ phoneId: string }> {
    return this.call('POST', `/api/relay/pairings/${encodeURIComponent(pairingId)}/confirm`, { phoneId });
  }

  cancelPairing(pairingId: string, reason: 'user' | 'mac_failed' | 'expired'): Promise<unknown> {
    return this.call('POST', `/api/relay/pairings/${encodeURIComponent(pairingId)}/cancel`, { reason });
  }

  listPhones(): Promise<{ phones: RelayPhoneRow[] }> {
    return this.call('GET', '/api/relay/phones');
  }

  deletePhone(phoneId: string): Promise<void> {
    return this.call('DELETE', `/api/relay/phones/${encodeURIComponent(phoneId)}`);
  }

  postCards(body: {
    approvalId: string;
    expiresAt: string;
    buzz: boolean;
    copies: Array<{ phoneId: string; sealed: string }>;
  }): Promise<{ cards: Array<{ phoneId: string; cardId: string }> }> {
    return this.call('POST', '/api/relay/cards', body, undefined, 30_000);
  }

  withdraw(approvalIds: string[], reason: 'decided_on_computer' | 'run_ended' | 'expired'): Promise<{ withdrawn: number }> {
    return this.call('POST', '/api/relay/cards/withdraw', { approvalIds, reason });
  }

  pollDecisions(waitS: number, signal?: AbortSignal): Promise<{ decisions: RelayDecisionRow[]; removedPhones: string[]; serverTime: string }> {
    return this.call('GET', `/api/relay/decisions?wait=${waitS}`, undefined, signal, (waitS + 20) * 1000);
  }

  ack(acks: Array<{ decisionId: string; outcome: 'applied' | 'rejected'; reason?: string }>): Promise<unknown> {
    return this.call('POST', '/api/relay/decisions/ack', { acks });
  }
}
