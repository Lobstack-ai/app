/**
 * Settings for "Use this agent from another app" (outsideMcp.ts): whether the
 * agent's door is on, when it was last used and by which app, and the command
 * an outside app runs. A key is returned once, by `outsideAccess.create`, and
 * is never stored, logged or returned again.
 */

import { ErrorCodes, ProtocolError, type Id, type MethodName, type MethodParams, type MethodResults, type OutsideAccessView } from '@harness/core';
import { makeAgentKey } from './outsideMcp.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'outsideAccess.get' | 'outsideAccess.create' | 'outsideAccess.revoke';

function botIdOf(p: { botId?: unknown } | undefined, deps: RpcDeps): Id {
  const botId = typeof p?.botId === 'string' ? p.botId : '';
  if (!botId || !deps.store.bots.get(botId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent isn’t in this workspace.');
  return botId;
}

/** Making or turning off a key changes who can act as the agent: the owner's to decide on a shared server. */
function adminOnly(deps: RpcDeps): void {
  if (deps.caller && deps.caller.role !== 'admin') {
    throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only an admin can let other apps use an agent.');
  }
}

export function outsideAccessView(botId: Id, deps: RpcDeps): OutsideAccessView {
  const row = deps.store.outsideAccess.get(botId);
  const door = deps.outsideDoor ?? null;
  return {
    botId,
    on: Boolean(row?.keyHash),
    hint: row?.keyHash ? row.keyHint : null,
    createdAt: row?.keyHash ? row.createdAt : null,
    lastUsedAt: row?.lastUsedAt ?? null,
    lastClient: row?.lastClient ?? null,
    available: Boolean(door),
    command: door?.node ?? null,
    script: door?.script ?? null,
  };
}

export const outsideAccessHandlers: { [M in Methods]: Handler<M> } = {
  'outsideAccess.get': (p, deps) => outsideAccessView(botIdOf(p, deps), deps),

  'outsideAccess.create': (p, deps) => {
    adminOnly(deps);
    const botId = botIdOf(p, deps);
    const bot = deps.store.bots.require(botId);
    if (bot.archived) throw new ProtocolError(ErrorCodes.CONFLICT, `${bot.name} is archived.`);
    const { key, hash, hint } = makeAgentKey();
    deps.store.outsideAccess.setKey(botId, hash, hint);
    /* The old key stops working now, live connections included. */
    deps.outsideDoor?.closeFor(botId, 'A new key was made in Lobstack, so this one stopped working.');
    return { ...outsideAccessView(botId, deps), key };
  },

  'outsideAccess.revoke': (p, deps) => {
    adminOnly(deps);
    const botId = botIdOf(p, deps);
    deps.store.outsideAccess.revoke(botId);
    deps.outsideDoor?.closeFor(botId, 'This key was turned off in Lobstack.');
    return outsideAccessView(botId, deps);
  },
};
