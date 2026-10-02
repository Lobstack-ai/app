/**
 * Designs in the canvas: their size, palette and options, and restoring a
 * version. See core/src/canvas.ts.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods = 'artifact.design' | 'artifact.restore';

const notYet = (): never => {
  throw new ProtocolError(ErrorCodes.CONFLICT, 'Not built yet.');
};

export const designHandlers: { [M in Methods]: Handler<M> } = {
  'artifact.design': notYet,
  'artifact.restore': notYet,
};
