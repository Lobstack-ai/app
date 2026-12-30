import { useSyncExternalStore } from 'react';
import type { LoginRequest } from '@harness/core';

/*
 * Agents waiting on the secure form (server/src/logins.ts): each one a card
 * in its conversation, "Sign in to <site> — Opens a secure form".
 *
 * The daemon holds the list and sends it whole on every change
 * (`login.requests`); this window keeps what it last heard. A request is
 * never more than a site, a sentence and whose run it is: the password the
 * person types goes straight to the daemon and is not kept here.
 */
class LoginRequests {
  #list: readonly LoginRequest[] = [];
  #subs = new Set<() => void>();

  getSnapshot = (): readonly LoginRequest[] => this.#list;

  subscribe = (fn: () => void): (() => void) => {
    this.#subs.add(fn);
    return () => this.#subs.delete(fn);
  };

  set(list: readonly LoginRequest[]): void {
    this.#list = [...list];
    for (const fn of this.#subs) fn();
  }

  drop(id: string): void {
    this.set(this.#list.filter((r) => r.id !== id));
  }
}

export const loginRequests = new LoginRequests();

export function useLoginRequests(): readonly LoginRequest[] {
  return useSyncExternalStore(loginRequests.subscribe, loginRequests.getSnapshot, loginRequests.getSnapshot);
}

/** How a finished `request_login` call ended, read from its result. Never a password: the result has none. */
export type FinishedLoginRequest =
  | { state: 'saved'; site: string; username: string }
  | { state: 'skipped' | 'expired' | 'cancelled'; site: string };

export function finishedLoginRequest(argsJson: string | null, resultJson: string | null): FinishedLoginRequest | null {
  if (!resultJson) return null;
  let args: { site?: unknown } = {};
  let result: { outcome?: unknown; site?: unknown; username?: unknown } = {};
  try {
    args = (argsJson ? JSON.parse(argsJson) : {}) as typeof args;
    result = JSON.parse(resultJson) as typeof result;
  } catch {
    return null;
  }
  const site = typeof result.site === 'string' ? result.site : typeof args.site === 'string' ? args.site : 'the site';
  if (result.outcome === 'saved') return { state: 'saved', site, username: typeof result.username === 'string' ? result.username : '' };
  if (result.outcome === 'skipped' || result.outcome === 'expired' || result.outcome === 'cancelled') return { state: result.outcome, site };
  return null;
}
