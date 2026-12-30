/**
 * Speed and memory (core/src/perf.ts): how long this daemon took to start,
 * what its requests and database calls cost, what a run costs, and the memory
 * it holds. Everything is measured on this computer and answered to this
 * window; nothing is sent anywhere.
 */

import { LAUNCH_WINDOW_MS, perf, UI_MARKS, type MethodName, type MethodParams, type MethodResults, type StartupMark } from '@harness/core';
import { perfSnapshot } from './perf.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'perf.snapshot' | 'perf.mark';

export const perfHandlers: { [M in Methods]: Handler<M> } = {
  'perf.snapshot': (_p, deps) => perfSnapshot({ daemonVersion: deps.daemonVersion, engine: deps.runtime.engine }),
  /*
   * A window's two moments. Only those two names, only the first of each, and
   * only soon after this daemon started listening: a window cannot rewrite the
   * daemon's own marks, and a tab opened an hour later is not the launch.
   */
  'perf.mark': (p) => {
    const name = p?.name as StartupMark;
    const at = Number(p?.at);
    const listening = perf.markedAt('daemon.listening');
    if (
      UI_MARKS.includes(name) &&
      Number.isFinite(at) &&
      listening !== undefined &&
      at >= listening - LAUNCH_WINDOW_MS &&
      at <= listening + LAUNCH_WINDOW_MS
    ) {
      perf.mark(name, at);
    }
    return { ok: true };
  },
};
