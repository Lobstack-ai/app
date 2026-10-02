/**
 * The live browser view's protocol (E8.1). See liveBrowser.ts.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { LiveBrowserHub } from './liveBrowser.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods = 'browser.watch' | 'browser.unwatch' | 'browser.control' | 'browser.input' | 'browser.helpRequests' | 'browser.declineHelp' | 'computer.stop' | 'computer.resume' | 'computer.status' | 'computer.audit';

function hub(deps: RpcDeps): LiveBrowserHub {
  if (!deps.liveBrowser) throw new ProtocolError(ErrorCodes.CONFLICT, 'Watching a browser is not available on this daemon.');
  return deps.liveBrowser;
}

function bot(deps: RpcDeps, botId: unknown): string {
  const b = typeof botId === 'string' ? deps.store.bots.get(botId) : undefined;
  if (!b) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That bot is not there.');
  return b.id;
}

const KEY = /^(Enter|Tab|Backspace|Delete|Escape|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Space|[ -~])$/;

export const browserHandlers: { [M in Methods]: Handler<M> } = {
  /* Request for help (B2): built in the canvas update. */
  'browser.helpRequests': () => [],
  'browser.declineHelp': () => ({ ok: false }),
  'browser.watch': async (p, deps) => ({ ok: await hub(deps).watch(bot(deps, p.botId)) }),
  'browser.unwatch': (p, deps) => {
    hub(deps).unwatch(bot(deps, p.botId));
    return { ok: true };
  },
  'browser.control': (p, deps) => {
    if (p.action !== 'takeover' && p.action !== 'handback') throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Take over or hand back.');
    return { ok: hub(deps).control(bot(deps, p.botId), p.action) };
  },
  'browser.input': (p, deps) => {
    const e = p.event;
    const ok =
      (e?.kind === 'click' && Number.isFinite(e.x) && Number.isFinite(e.y)) ||
      (e?.kind === 'key' && typeof e.key === 'string' && KEY.test(e.key)) ||
      (e?.kind === 'type' && typeof e.text === 'string' && e.text.length <= 2000) ||
      (e?.kind === 'scroll' && Number.isFinite(e.dy));
    if (!ok) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That input is not one the browser takes.');
    return { ok: hub(deps).input(bot(deps, p.botId), e) };
  },

  /* Desktop control (E8.2): the kill switch, and the audit. See desktop/service.ts. */
  'computer.stop': async (_p, deps) => (deps.desktop ? deps.desktop.stop() : { stopped: 0 }),
  'computer.resume': (_p, deps) => {
    deps.desktop?.resume();
    return { ok: true };
  },
  'computer.status': (_p, deps) => ({
    supported: deps.desktopSupported === true,
    platform: process.platform,
    halted: deps.desktop?.isHalted ?? false,
  }),
  'computer.audit': (p, deps) =>
    deps.store.computerActions.list({ ...(p.runId ? { runId: p.runId } : {}), limit: Math.max(1, Math.min(500, p.limit ?? 100)) }),
};
