/**
 * Bots that learn, step 4: what a bot does without asking now, and taking a
 * permission back (autonomy.ts). Earning one is an improvement, kept through
 * `improvements.keep`; this is the list and the off switch.
 */

import {
  ErrorCodes,
  isLiveGrant,
  ProtocolError,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import { revokeGrant } from './autonomy.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'autonomy.list' | 'autonomy.revoke';

export const autonomyHandlers: { [M in Methods]: Handler<M> } = {
  'autonomy.list': (p, deps) => {
    if (!deps.store.bots.get(p.botId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent is not here.');
    const now = Date.now();
    const all = deps.store.grants.listByBot(p.botId);
    return {
      live: all.filter((g) => isLiveGrant(g, now)),
      history: all.filter((g) => !isLiveGrant(g, now)).slice(0, 50),
    };
  },

  'autonomy.revoke': (p, deps) => {
    const g = deps.store.grants.get(p.grantId);
    if (!g) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That permission is not here.');
    return revokeGrant({ store: deps.store, bus: deps.bus }, g.id, 'revoked', null) ?? g;
  },
};
