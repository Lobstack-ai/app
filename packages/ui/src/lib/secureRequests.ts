import { useSyncExternalStore } from 'react';
import type { SecureRequest } from '@harness/core';

/*
 * Agents waiting on a secure form for a key, a card or a bank account
 * (server/src/credentials.ts): each one a card in its conversation.
 *
 * The daemon holds the list and sends it whole on every change
 * (`secure.requests`); this window keeps what it last heard. A request is a
 * name, a sentence and whose run it is: what the person types goes straight
 * to the daemon and is not kept here.
 */
class SecureRequests {
  #list: readonly SecureRequest[] = [];
  #subs = new Set<() => void>();

  getSnapshot = (): readonly SecureRequest[] => this.#list;

  subscribe = (fn: () => void): (() => void) => {
    this.#subs.add(fn);
    return () => this.#subs.delete(fn);
  };

  set(list: readonly SecureRequest[]): void {
    this.#list = [...list];
    for (const fn of this.#subs) fn();
  }

  drop(id: string): void {
    this.set(this.#list.filter((r) => r.id !== id));
  }
}

export const secureRequests = new SecureRequests();

export function useSecureRequests(): readonly SecureRequest[] {
  return useSyncExternalStore(secureRequests.subscribe, secureRequests.getSnapshot, secureRequests.getSnapshot);
}

/** How a finished request_secret or request_payment_method call ended, read from its result. Never a value. */
export type FinishedSecureRequest =
  | { state: 'saved'; kind: 'secret'; name: string }
  | { state: 'saved'; kind: 'card'; nickname: string; brand: string; last4: string }
  | { state: 'saved'; kind: 'bank'; nickname: string; last4: string }
  | { state: 'skipped' | 'expired' | 'cancelled'; kind: 'secret' | 'card' | 'bank'; name: string | null };

const tools = new Set(['request_secret', 'request_payment_method']);

export const isSecureRequestTool = (tool: string): boolean => tools.has(tool.split(/[/.]/).pop() ?? tool);

export function finishedSecureRequest(tool: string, argsJson: string | null, resultJson: string | null): FinishedSecureRequest | null {
  if (!resultJson) return null;
  let args: { name?: unknown; kind?: unknown } = {};
  let result: Record<string, unknown> = {};
  try {
    args = (argsJson ? JSON.parse(argsJson) : {}) as typeof args;
    result = JSON.parse(resultJson) as Record<string, unknown>;
  } catch {
    return null;
  }
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const secret = (tool.split(/[/.]/).pop() ?? tool) === 'request_secret';
  const kind: 'secret' | 'card' | 'bank' = secret ? 'secret' : result.kind === 'bank' || args.kind === 'bank' ? 'bank' : 'card';
  if (result.outcome === 'saved') {
    if (kind === 'secret') return { state: 'saved', kind, name: str(result.name) || str(args.name) };
    if (kind === 'card') return { state: 'saved', kind, nickname: str(result.nickname), brand: str(result.brand), last4: str(result.last4) };
    return { state: 'saved', kind, nickname: str(result.nickname), last4: str(result.last4) };
  }
  if (result.outcome === 'skipped' || result.outcome === 'expired' || result.outcome === 'cancelled') {
    return { state: result.outcome, kind, name: str(result.name) || str(args.name) || null };
  }
  return null;
}
