import type { MethodName } from '@harness/core';
import type { Transport } from './transport.js';

/**
 * What this window asked for and was given, for Show It Once. One listener,
 * and only while the person has it on; the listener names the calls it wants,
 * so nothing else (a password, a PIN, the Wallet) ever reaches it.
 */
export interface Ear {
  calls: ReadonlySet<MethodName>;
  heard: (method: MethodName, params: unknown, result: unknown) => void;
}
let ear: Ear | null = null;
export const listen = (next: Ear | null): void => void (ear = next);

export function withEar(t: Transport): Transport {
  const ask = t.request.bind(t);
  t.request = (method, params) => {
    const answer = ask(method, params);
    if (ear?.calls.has(method)) {
      const mine = ear;
      answer.then((result) => ear === mine && mine.heard(method, params, result), () => undefined);
    }
    return answer;
  };
  return t;
}
