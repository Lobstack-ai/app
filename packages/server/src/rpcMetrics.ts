/**
 * Performance (core/src/metrics.ts): per agent and for the workspace. Thin:
 * the rows come from store/src/repos/metrics.ts, the arithmetic from core.
 * Everything is read on this computer and answered to this window; nothing is
 * sent anywhere.
 */

import {
  addDays,
  buildPerformance,
  buildWorkspacePerformance,
  dayRange,
  ErrorCodes,
  localDay,
  METRICS_WEEKS,
  nowIso,
  ProtocolError,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'metrics.agent' | 'metrics.workspace';

/** The first instant the window counts from: the first local day of its oldest week. */
function windowStart(today: string): string {
  return dayRange(addDays(today, -(7 * METRICS_WEEKS - 1))).from;
}

export const metricsHandlers: { [M in Methods]: Handler<M> } = {
  'metrics.agent': (p, deps) => {
    const bot = deps.store.bots.get(p.botId);
    if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent is not here.');
    const today = localDay(nowIso());
    return buildPerformance(deps.store.metrics.input(windowStart(today), bot.id), bot.id, today);
  },
  'metrics.workspace': (_p, deps) => {
    const today = localDay(nowIso());
    const bots = deps.store.bots.list({ includeArchived: true }).map((b) => b.id);
    return buildWorkspacePerformance(deps.store.metrics.input(windowStart(today), null), bots, today);
  },
};
