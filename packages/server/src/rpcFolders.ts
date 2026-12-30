/**
 * Settings › Permissions › Folders: the folders on the computer each agent
 * reads without asking ("Allow this folder for <agent>" on a card, core
 * localFiles.ts), and taking one back.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'folders.list' | 'folders.revoke';

export const folderHandlers: { [M in Methods]: Handler<M> } = {
  'folders.list': (p, deps) => deps.store.folderGrants.list(p.botId, p.blocks === true),

  'folders.revoke': (p, deps) => {
    const g = deps.store.folderGrants.revoke(p.id);
    if (!g) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That folder is not allowed for anyone.');
    deps.bus.emit('folders.updated', { botId: g.botId });
    return g;
  },
};
