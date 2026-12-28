/**
 * The live browser view's protocol (E8.1). See liveBrowser.ts.
 */

import { ErrorCodes, ProtocolError, type KeyModifier, type LiveBrowserInput, type MethodName, type MethodParams, type MethodResults, type PagePoint } from '@harness/core';
import { log } from './logger.js';
import type { LiveBrowserHub } from './liveBrowser.js';
import type { LoginVault } from './logins.js';
import { provePerson } from './rpcLogins.js';
import { loginIsFor } from './webBrowsers.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];
type Methods0 = 'browser.watch' | 'browser.unwatch' | 'browser.control' | 'browser.input' | 'browser.helpRequests' | 'browser.declineHelp' | 'computer.stop' | 'computer.resume' | 'computer.status' | 'computer.audit';

function hub(deps: RpcDeps): LiveBrowserHub {
  if (!deps.liveBrowser) throw new ProtocolError(ErrorCodes.CONFLICT, 'Watching a browser is not available on this daemon.');
  return deps.liveBrowser;
}

function bot(deps: RpcDeps, botId: unknown): string {
  const b = typeof botId === 'string' ? deps.store.bots.get(botId) : undefined;
  if (!b) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent is not there.');
  return b.id;
}

/* ------------------------------------------------------------------ */
/* The person's input (B3)                                              */
/* ------------------------------------------------------------------ */

/** Keys the pane may send by name. Anything else is one printable character. */
const NAMED_KEY = /^(Enter|Tab|Backspace|Delete|Escape|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Space|Insert|F([1-9]|1[0-2]))$/;
const PRINTABLE = /^[ -~]$/;
const MODIFIERS: readonly KeyModifier[] = ['Alt', 'Control', 'Meta', 'Shift'];
/** Playwright presses modifiers in the order given; one order keeps "Shift+Control" and "Control+Shift" the same chord. */
const MODIFIER_ORDER: Record<KeyModifier, number> = { Control: 0, Alt: 1, Meta: 2, Shift: 3 };

/** As much as one `type` or `paste` carries. Matches MAX_LIVE_TEXT in the browser package. */
const MAX_TEXT = 2000;
/** A page this tall or wide is not one anybody is looking at; a coordinate past it is a bug or a probe. */
const MAX_COORD = 20_000;

function refuse(message: string): never {
  throw new ProtocolError(ErrorCodes.BAD_REQUEST, message);
}

function point(p: unknown): p is PagePoint {
  const q = p as PagePoint | null;
  return !!q && Number.isFinite(q.x) && Number.isFinite(q.y) && Math.abs(q.x) <= MAX_COORD && Math.abs(q.y) <= MAX_COORD;
}

function modifiers(raw: unknown): KeyModifier[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.some((m) => !MODIFIERS.includes(m as KeyModifier))) {
    refuse('Modifiers are Alt, Control, Meta and Shift.');
  }
  return [...new Set(raw as KeyModifier[])].sort((a, b) => MODIFIER_ORDER[a] - MODIFIER_ORDER[b]);
}

/**
 * A key and what is held with it, from either form the window may send:
 * `{ key: 'a', modifiers: ['Control'] }` or Playwright's `{ key: 'Control+a' }`.
 * A lone `+` is the plus key, and `Control++` is Control with it.
 */
function chord(key: string, held: KeyModifier[]): { key: string; modifiers: KeyModifier[] } {
  const parts = key === '+' ? ['+'] : key.endsWith('++') ? [...key.slice(0, -2).split('+'), '+'] : key.split('+');
  const base = parts.pop() ?? '';
  const named = modifiers(parts.length ? parts : undefined);
  return { key: base, modifiers: modifiers([...held, ...named]) };
}

/**
 * Chords that reach the browser or the computer rather than the page: closing
 * a tab or a window, quitting, the secure attention sequence, switching apps,
 * locking or hiding. A synthesised key mostly never gets as far as the OS --
 * but "mostly" is not a property to rest a signed-in browser on, and none of
 * these is something a person needs to do INSIDE a page.
 */
export function closesOrEscapes(key: string, mods: readonly KeyModifier[]): boolean {
  const has = (m: KeyModifier): boolean => mods.includes(m);
  const k = key.length === 1 ? key.toLowerCase() : key;
  const command = has('Control') || has('Meta');
  if (has('Control') && has('Alt') && (k === 'Delete' || k === 'Backspace')) return true; // the secure attention sequence; X's zap
  if (command && (k === 'w' || k === 'q' || k === 'F4')) return true; // close tab, quit, close window
  if (has('Alt') && k === 'F4') return true; // close window
  if (command && (k === 'n' || k === 't')) return true; // a new window or tab, outside the tab the bot works in
  if ((command || has('Alt')) && k === 'Tab') return true; // switching tabs or apps
  if (has('Meta') && (k === ' ' || k === 'Space' || k === 'h' || k === 'm' || k === 'l' || k === 'd')) return true; // Spotlight, hide, minimise, lock, desktop
  return false;
}

function http(raw: string): string {
  const value = raw.trim();
  if (!value || value.length > 2048) refuse('That address is empty or too long.');
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[^:/]+:\d+(\/|$)/.test(value) ? value : `https://${value}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    refuse('That is not an address the browser can open.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    refuse('Only http and https addresses open from here.');
  }
  return url.href;
}

/**
 * Check the person's input and put it in the one form the browser executes.
 * Every refusal says what was wrong in words the window can show as is.
 */
export function checkBrowserInput(raw: unknown): LiveBrowserInput {
  const e = raw as Record<string, unknown> | null;
  switch (e?.kind) {
    case 'click': {
      if (!point(e)) refuse('A click needs a point on the page.');
      const button = e.button ?? 'left';
      if (button !== 'left' && button !== 'right' && button !== 'middle') refuse('A click is left, right or middle.');
      const clicks = e.clicks ?? 1;
      if (clicks !== 1 && clicks !== 2) refuse('A click is single or double.');
      const mods = modifiers(e.modifiers);
      return { kind: 'click', x: Number(e.x), y: Number(e.y), button, clicks, ...(mods.length ? { modifiers: mods } : {}) };
    }
    case 'key': {
      if (typeof e.key !== 'string' || !e.key) refuse('That key is not one the browser takes.');
      const c = chord(e.key, modifiers(e.modifiers));
      if (!NAMED_KEY.test(c.key) && !PRINTABLE.test(c.key)) refuse('That key is not one the browser takes.');
      if (closesOrEscapes(c.key, c.modifiers)) {
        refuse('That key closes the browser or reaches the computer, so it is not sent.');
      }
      return { kind: 'key', key: c.key, ...(c.modifiers.length ? { modifiers: c.modifiers } : {}) };
    }
    case 'type':
    case 'paste': {
      if (typeof e.text !== 'string') refuse('There is no text to put in.');
      if (e.text.length > MAX_TEXT) refuse(`That is more than ${MAX_TEXT.toLocaleString('en-US')} characters. Put it in in parts.`);
      return { kind: e.kind, text: e.text };
    }
    case 'scroll': {
      const dx = e.dx ?? 0;
      if (!Number.isFinite(e.dy) || !Number.isFinite(dx)) refuse('A scroll needs a distance.');
      return { kind: 'scroll', dy: Number(e.dy), ...(dx ? { dx: Number(dx) } : {}) };
    }
    case 'drag': {
      if (!point(e.from) || !point(e.to)) refuse('A drag needs a start and an end on the page.');
      return { kind: 'drag', from: { x: e.from.x, y: e.from.y }, to: { x: e.to.x, y: e.to.y } };
    }
    case 'navigate': {
      if (typeof e.url !== 'string') refuse('That is not an address the browser can open.');
      return { kind: 'navigate', url: http(e.url) };
    }
    case 'history': {
      if (e.action !== 'back' && e.action !== 'forward' && e.action !== 'reload') refuse('Back, forward or reload.');
      return { kind: 'history', action: e.action };
    }
    default:
      return refuse('That input is not one the browser takes.');
  }
}

type Methods = Methods0 | 'browser.field' | 'browser.fill' | 'browser.view' | 'browser.continueHelp' | 'browser.window' | 'browser.checkNotes' | 'browser.dismissCheckNote';
/** Their own passwords, in an agent's browser they have taken over: only from the computer they are saved on. */
function mine(deps: RpcDeps): LoginVault {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') refuse('Saved logins are filled in only on the computer they are saved on.');
  if (!deps.logins) refuse('Saved logins are not available on this daemon.');
  return deps.logins;
}

export const browserHandlers: { [M in Methods]: Handler<M> } = {
  'browser.field': async (p, deps) => {
    const logins = mine(deps);
    const at = await hub(deps).field(bot(deps, p.botId));
    if (!at?.kind || !at.box) return { kind: null, asking: at?.asking === true };
    return { kind: at.kind, box: at.box, logins: logins.list(deps.caller ?? null).filter((l) => loginIsFor(l, at.url)) };
  },
  /* The agent sees neither this call nor the password: it is typed for the person, while they hold the browser. */
  'browser.fill': async (p, deps) => {
    const logins = mine(deps);
    const botId = bot(deps, p.botId);
    const login = logins.list(deps.caller ?? null).find((l) => l.id === p.loginId);
    if (!login) refuse('That login is not in your list.');
    await provePerson(deps, p.pin);
    const password = await logins.secret(login.id);
    if (!password) refuse('That password can’t be read any more. Type it again in Passwords');
    const out = await hub(deps).fill(botId, { site: login.site, includeSubdomains: login.includeSubdomains, username: login.username, password, submit: false, person: true });
    if (out?.ok) logins.touch(login.id);
    return { ok: out?.ok === true, text: out?.ok ? '' : 'That page has no log-in form for this login' };
  },
  /* Human checks (humanCheck.ts): Continue on the card, and the notes unattended runs left. */
  'browser.continueHelp': (p, deps) => ({ ok: hub(deps).help.proceed(bot(deps, p.botId)) }),
  /* The person's "Open in a window" / "Keep it in the canvas" (browser session.ts `moveBrowser`). */
  'browser.window': async (p, deps) => {
    if (typeof p.on !== 'boolean') throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Open in a window, or keep it in the canvas.');
    return hub(deps).window(bot(deps, p.botId), p.on);
  },
  'browser.checkNotes': (_p, deps) => deps.humanChecks?.list() ?? [],
  'browser.dismissCheckNote': (p, deps) => ({ ok: deps.humanChecks?.dismiss(String(p.id ?? '')) ?? false }),
  /* A bot's request for help (B2). See browserHelp.ts. */
  'browser.helpRequests': (_p, deps) => deps.liveBrowser?.help.list() ?? [],
  'browser.declineHelp': (p, deps) => ({ ok: hub(deps).help.decline(bot(deps, p.botId)) }),
  'browser.watch': async (p, deps) => ({ ok: await hub(deps).watch(bot(deps, p.botId)) }),
  'browser.unwatch': (p, deps) => {
    hub(deps).unwatch(bot(deps, p.botId));
    return { ok: true };
  },
  'browser.view': (p, deps) => {
    const { width, height } = p;
    if (typeof width !== 'number' || typeof height !== 'number' || !(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A view is a width and a height in pixels.');
    }
    return { ok: hub(deps).view(bot(deps, p.botId), width, height) };
  },
  'browser.control': (p, deps) => {
    if (p.action !== 'takeover' && p.action !== 'handback') throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Take over or hand back.');
    return { ok: hub(deps).control(bot(deps, p.botId), p.action) };
  },
  'browser.input': (p, deps) => {
    const event = checkBrowserInput(p.event);
    const botId = bot(deps, p.botId);
    /*
     * The person may open any http(s) address, not only the bot's domains:
     * they are driving, and the list exists to limit where a BOT can be
     * steered (session.ts, guardRoute). Logged by host -- never the whole
     * address, whose query string can carry a token.
     */
    if (event.kind === 'navigate') log().info('browser', 'the person opened an address in a bot’s browser', { botId, host: new URL(event.url).host });
    return { ok: hub(deps).input(botId, event) };
  },

  /* Desktop control (E8.2): the kill switch, and the audit. See desktop/service.ts. */
  'computer.stop': async (_p, deps) => (deps.workspaces ? deps.workspaces.stopComputer() : deps.desktop ? deps.desktop.stop() : { stopped: 0 }),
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
