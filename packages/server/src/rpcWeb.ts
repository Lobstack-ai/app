/**
 * The person's own browser, over the wire. See webBrowser.ts.
 *
 * OWNER ONLY, as the terminal and Files are: it holds the person's logins, so
 * somebody who reached this workspace from another computer is refused every
 * method. No event carries any of it: a window asks and is answered.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults, type WebInput, type WebModifier } from '@harness/core';
import type { RpcDeps } from './rpc.js';
import type { WebBrowser } from './webBrowser.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods = Extract<MethodName, `web.${string}`>;

const ELSEWHERE = "This workspace runs on someone else's computer. Its browser opens only there.";
const MODIFIERS: readonly string[] = ['Alt', 'Control', 'Meta', 'Shift'];
const NAMED = /^(Enter|Tab|Backspace|Delete|Escape|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Insert|F([1-9]|1[0-2])|Shift|Control|Alt|Meta|ContextMenu)$/;
const MAX_TEXT = 200_000;

const bad = (message: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, message);

function web(deps: RpcDeps): WebBrowser {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, ELSEWHERE);
  if (!deps.webBrowser) throw new ProtocolError(ErrorCodes.CONFLICT, 'This daemon has no browser.');
  return deps.webBrowser;
}

const num = (v: unknown, limit: number): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw bad('That is not a place on the page.');
  return Math.min(limit, Math.max(-limit, v));
};

/** The person's input, in the one form the browser takes. */
export function checkWebInput(raw: unknown): WebInput {
  const e = (raw ?? {}) as Record<string, unknown>;
  const held = e.modifiers ?? [];
  if (!Array.isArray(held) || held.some((m) => !MODIFIERS.includes(m as string))) throw bad('Those keys can’t be held together.');
  const modifiers = [...new Set(held as WebModifier[])];
  switch (e.kind) {
    case 'mouse': {
      const { type, button = 'left', clicks = 1 } = e;
      if (type !== 'move' && type !== 'down' && type !== 'up') throw bad('A mouse moves, presses or lets go.');
      if (button !== 'left' && button !== 'right' && button !== 'middle') throw bad('That button isn’t one the browser takes.');
      return { kind: 'mouse', type, x: num(e.x, 10_000), y: num(e.y, 10_000), button, clicks: Math.min(3, Math.max(1, Math.round(num(clicks, 3)))), modifiers };
    }
    case 'wheel':
      return { kind: 'wheel', x: num(e.x, 10_000), y: num(e.y, 10_000), dx: num(e.dx, 20_000), dy: num(e.dy, 20_000), modifiers };
    case 'key': {
      const { type, key } = e;
      if (type !== 'down' && type !== 'up') throw bad('A key goes down or up.');
      if (typeof key !== 'string' || !(NAMED.test(key) || /^[ -~]$/.test(key))) throw bad('That key isn’t one the browser takes.');
      return { kind: 'key', type, key: key === ' ' ? 'Space' : key, modifiers };
    }
    case 'text':
      if (typeof e.text !== 'string' || !e.text) throw bad('There is nothing to type.');
      if (e.text.length > MAX_TEXT) throw bad('That is too much to paste at once.');
      return { kind: 'text', text: e.text };
    default:
      throw bad('That input isn’t one the browser takes.');
  }
}

const OK = { ok: true as const };

export const webHandlers: { [M in Methods]: Handler<M> } = {
  'web.next': (p, deps) => web(deps).next({ ...(typeof p.rev === 'number' ? { rev: p.rev } : {}), ...(typeof p.frame === 'number' ? { frame: p.frame } : {}), pictures: p.pictures !== false }),
  'web.view': async (p, deps) => {
    await web(deps).fit(p);
    return OK;
  },
  'web.open': async (p, deps) => ({ id: await web(deps).open(p.url === undefined ? undefined : String(p.url), p.behind === true) }),
  'web.tab': async (p, deps) => {
    const w = web(deps);
    if (p.do === 'pick') await w.pick(p.id);
    else if (p.do === 'close') await w.shut(p.id);
    else if (p.do === 'move') w.move(p.id, Number(p.to));
    else throw bad('Pick a tab, close it or move it.');
    return OK;
  },
  'web.reopen': async (_p, deps) => {
    await web(deps).reopen();
    return OK;
  },
  'web.go': async (p, deps) => {
    await web(deps).go(p.id, String(p.to ?? ''));
    return OK;
  },
  'web.step': async (p, deps) => {
    if (!['back', 'forward', 'reload', 'stop'].includes(p.how)) throw bad('Back, forward, reload or stop.');
    await web(deps).step(p.id, p.how);
    return OK;
  },
  'web.zoom': async (p, deps) => {
    await web(deps).zoom(p.id, Number(p.zoom));
    return OK;
  },
  'web.input': (p, deps) => web(deps).input(p.id, checkWebInput(p.event)),
  'web.point': (p, deps) => web(deps).point(p.id, num(p.x, 10_000), num(p.y, 10_000)),
  'web.copy': async (p, deps) => ({ text: await web(deps).copy(p.id, p.cut === true) }),
  'web.find': (p, deps) => web(deps).find(p.id, String(p.text ?? ''), p.step === -1 ? -1 : p.step === 0 ? 0 : 1),
  'web.answer': async (p, deps) => {
    await web(deps).answer(String(p.askId), {
      ok: p.ok === true,
      ...(typeof p.value === 'string' ? { value: p.value.slice(0, 10_000) } : {}),
      ...(typeof p.index === 'number' ? { index: p.index } : {}),
      ...(Array.isArray(p.paths) ? { paths: p.paths } : {}),
      ...(Array.isArray(p.files) ? { files: p.files } : {}),
    });
    return OK;
  },
  'web.save': async (p, deps) => {
    if (p.as === 'pdf') return { path: await web(deps).pdf(p.id) };
    await web(deps).fetchTo(p.id, String(p.url ?? ''));
    return { path: null };
  },
  'web.download': async (p, deps) => {
    if (p.do === 'cancel') await web(deps).cancel(String(p.id));
    else if (p.do === 'forget') web(deps).forget(p.id === undefined ? null : String(p.id));
    else throw bad('Cancel a download, or take it off the list.');
    return OK;
  },
  'web.mark': (p, deps) => {
    const w = web(deps);
    if (p.do === 'add') w.mark(String(p.name ?? ''), String(p.url ?? ''));
    else if (p.do === 'remove') w.editMark(String(p.id), { remove: true });
    else if (p.do === 'change') w.editMark(String(p.id), { ...(typeof p.name === 'string' ? { name: p.name } : {}), ...(typeof p.to === 'number' ? { to: p.to } : {}) });
    else throw bad('Add a bookmark, change it or remove it.');
    return OK;
  },
  'web.history': (p, deps) => ({ visits: web(deps).history(String(p.q ?? ''), Math.min(500, Math.max(1, Number(p.limit) || 100))) }),
  'web.forget': async (p, deps) => {
    if (p.visit) web(deps).forgetVisit(String(p.visit));
    else await web(deps).clear({ history: p.history === true, cookies: p.cookies === true, cache: p.cache === true });
    return OK;
  },
  'web.set': (p, deps) => {
    web(deps).set(p);
    return OK;
  },
  'web.held': (p, deps) => {
    web(deps).letGo(p.open === true);
    return OK;
  },
  'web.retry': (_p, deps) => {
    web(deps).retry();
    return OK;
  },
  'web.agents': async (_p, deps) => {
    web(deps);
    const bots = deps.store.bots.list().filter((b) => !b.archived);
    const open = deps.liveBrowser ? await Promise.all(bots.map((b) => deps.liveBrowser!.isOpen(b.id))) : [];
    return { open: bots.filter((_, i) => open[i]).map((b) => b.id) };
  },
};
