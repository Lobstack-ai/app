/**
 * Settings › Permissions › Outside agents: the yeses an outside agent's cards
 * remembered (runtime acpConsent.ts), listed in plain words, each with a
 * Forget (Brandon, 2026-11-27).
 *
 * What goes to the window is display fields only. The stored key carries a
 * hash of the project's agent settings or of its allowed-sites list, and the
 * entry carries its signature; neither leaves the daemon. A row's `id` is a
 * digest of its key, which names the row and nothing else.
 *
 * Forget takes effect at once: the engine reads the same file on every check,
 * so the next time that agent starts there it asks again. A session already
 * running keeps going; its settings are still checked every turn against what
 * was approved.
 */

import { createHash } from 'node:crypto';
import { ErrorCodes, ProtocolError, isOutsideAgentModel, type MethodName, type MethodParams, type MethodResults, type OutsideAgentConsent, type RuntimeSetupOutcome } from '@harness/core';
import { OUTSIDE_AGENTS, parseConsentKey, type ConsentStore } from '@harness/runtime';
import type { RpcDeps } from './rpc.js';
import { terminalLine } from './outsideAgentGuards.js';
import { homedir } from 'node:os';
import { log } from './logger.js';
import { openSignInWindow } from './signInWindow.js';
import { redact } from './vault.js';
import type { TerminalHub } from './terminal.js';

/** Each terminal hub's open sign-in terminal per agent, so a second press replaces the first. */
const signInTerminals = new WeakMap<TerminalHub, Map<string, string>>();

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'outsideAgents.consents.list' | 'outsideAgents.consents.forget' | 'runtimes.setup';

/** A row's id: stable while the yes is remembered, and no use for anything but naming it. */
export function consentId(key: string): string {
  return createHash('sha256').update(`outside-agent-consent\0${key}`).digest('hex').slice(0, 20);
}

/** Where a project key points, in words: the repository's name, or the agent's own folder. */
function placeName(project: string, deps: RpcDeps): string {
  const cut = project.indexOf(':');
  const kind = cut > 0 ? project.slice(0, cut) : '';
  const id = cut > 0 ? project.slice(cut + 1) : '';
  if (kind === 'repo') {
    const repo = deps.store.repos.get(id);
    if (repo) return repo.name;
  }
  if (kind === 'bot') {
    const bot = deps.store.bots.get(id);
    if (bot) return `${bot.name}’s folder`;
  }
  return 'a project that isn’t in this workspace';
}

/** Every remembered yes as Settings shows it, oldest first. */
export function listConsents(store: ConsentStore, deps: RpcDeps): Array<OutsideAgentConsent & { key: string }> {
  const out: Array<OutsideAgentConsent & { key: string }> = [];
  for (const { key, at } of store.list()) {
    const parsed = parseConsentKey(key);
    if (!parsed) continue;
    const entry = OUTSIDE_AGENTS.find((a) => a.id === parsed.agent);
    out.push({
      key,
      id: consentId(key),
      kind: parsed.kind,
      agentName: entry?.name ?? parsed.agent,
      place: placeName(parsed.project, deps),
      at: Number.isNaN(Date.parse(at)) ? null : at,
    });
  }
  return out.sort((a, b) => (a.at ?? '').localeCompare(b.at ?? '') || a.id.localeCompare(b.id));
}

/** The display fields alone: the key stays here. */
const shown = ({ key: _key, ...view }: OutsideAgentConsent & { key: string }): OutsideAgentConsent => view;

/** The daemon's store; a harness without one has nothing remembered. */
function storeOf(deps: RpcDeps): ConsentStore | null {
  return deps.outsideAgentConsents ?? null;
}

export const outsideAgentHandlers: { [M in Methods]: Handler<M> } = {
  'outsideAgents.consents.list': (_p, deps) => {
    const store = storeOf(deps);
    return store ? listConsents(store, deps).map(shown) : [];
  },

  /*
   * Settings › Runtime: the row's own Install, Sign in and
   * Check again (runtime acp.ts `setupAgent`). Installing writes into the
   * app's data and signing in starts a program, so on a shared server it's
   * the owner's. A terminal sign-in opens in the terminal panel, as it does
   * from a conversation.
   */
  'runtimes.setup': async (p, deps) => {
    if (deps.caller && deps.caller.role !== 'admin') {
      throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only an admin can set up agent programs on this computer.');
    }
    const runtime = typeof p?.runtime === 'string' ? p.runtime : '';
    const action = p?.action;
    if (!isOutsideAgentModel(runtime) || (action !== 'check' && action !== 'install' && action !== 'sign_in')) {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That isn’t an agent program Lobstack can set up.');
    }
    const hub = deps.terminal;
    const panel = Boolean(hub && hub.available());
    log().info('runtimes.setup', 'pressed', { runtime, action, terminalPanel: panel, platform: process.platform });
    let terminalId: string | undefined;
    let window = false;
    const outcome = await deps.runtime.setupAgent(runtime, action, {
      openTerminal: async (command: string, args: readonly string[], title: string) => {
        if (hub && panel) {
          // One sign-in terminal per agent: a second press replaces the first rather than piling up tabs.
          // Its login is stopped before the new one starts, so the two never wait on the same sign-in port.
          const earlier = signInTerminals.get(hub)?.get(runtime);
          if (earlier && hub.list().some((t) => t.terminalId === earlier)) await hub.close(earlier);
          const t = hub.open({ cwd: homedir(), title, signIn: true });
          const line = terminalLine(command, args);
          hub.input(t.terminalId, `${line}\r`);
          terminalId = t.terminalId;
          let mine = signInTerminals.get(hub);
          if (!mine) signInTerminals.set(hub, (mine = new Map()));
          mine.set(runtime, t.terminalId);
          log().info('runtimes.setup', 'terminal opened for sign-in', { runtime, terminalId: t.terminalId, shell: t.shell, line });
          return true;
        }
        // No terminal panel in this build: a console window of its own, where there is one (Windows).
        window = await openSignInWindow(command, args, title);
        log()[window ? 'info' : 'warn']('runtimes.setup', window ? 'sign-in opened in its own window' : 'no terminal panel and no window for the sign-in', { runtime, command, args });
        return window;
      },
    });
    const answer: RuntimeSetupOutcome = {
      ...outcome,
      ...(outcome.state === 'signing_in' && terminalId ? { terminalId } : {}),
      ...(outcome.state === 'signing_in' && window ? { window: true } : {}),
      ...(outcome.detail ? { detail: redact(outcome.detail) } : {}),
    };
    log()[answer.ok ? 'info' : 'warn']('runtimes.setup', 'answered', { runtime, action, state: answer.state, message: answer.message, terminalId: answer.terminalId ?? null, window: answer.window ?? false });
    const models = await deps.runtime.models().catch(() => []);
    return { ...answer, models };
  },

  'outsideAgents.consents.forget': (p, deps) => {
    // Forgetting only ever makes an agent ask again, but on a shared server the yeses are the owner's to manage.
    if (deps.caller && deps.caller.role !== 'admin') {
      throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only an admin can forget what outside agents were allowed.');
    }
    const store = storeOf(deps);
    const id = typeof p?.id === 'string' ? p.id : '';
    const row = store ? listConsents(store, deps).find((c) => c.id === id) : undefined;
    if (!store || !row) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That isn’t remembered any more.');
    store.revoke(row.key, true);
    return listConsents(store, deps).map(shown);
  },
};
