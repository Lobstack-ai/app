/**
 * The person's two controls on a relay (relay.ts): carry on past a step that
 * did not finish (or run it again), and stop.
 *
 * Both act on the person's message, which is where the relay lives and where
 * the thread draws it.
 */

import type { MethodName, MethodParams, MethodResults } from '@harness/core';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (
  params: MethodParams[M],
  deps: RpcDeps,
) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'relay.continue' | 'relay.pause' | 'relay.stop';

export const relayHandlers: { [M in Methods]: Handler<M> } = {
  'relay.continue': (p, deps) => deps.dispatcher.continueRelay(p.messageId, Boolean(p.retry), Boolean(p.skip)),
  'relay.pause': (p, deps) => deps.dispatcher.pauseRelay(p.messageId),
  'relay.stop': (p, deps) => deps.dispatcher.stopRelay(p.messageId),
};
