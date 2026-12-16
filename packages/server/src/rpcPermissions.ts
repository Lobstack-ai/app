/**
 * Settings › Permissions › Without asking (core standing.ts): every standing
 * yes across agents, "Ask again" to take one back, and Undo for a moment
 * after.
 *
 * Undo is held HERE, by a one-time token, and never rebuilt from what the
 * window sends: putting a yes back is granting one, and a window that could
 * name any folder, login or permission to restore could grant itself
 * anything without a card. The token restores exactly what "Ask again" took,
 * for the person who took it, for ASK_AGAIN_UNDO_MS.
 */

import { randomBytes } from 'node:crypto';
import {
  ASK_AGAIN_UNDO_MS,
  hardAskOfShapeKey,
  ErrorCodes,
  isLiveGrant,
  parseStandingId,
  ProtocolError,
  samePerson,
  standingId,
  type FolderGrant,
  type MethodName,
  type MethodParams,
  type MethodResults,
  type StandingGrant,
} from '@harness/core';
import { revokeGrant } from './autonomy.js';
import type { LoginStanding } from './logins.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

type Methods = 'permissions.standing' | 'permissions.askAgain' | 'permissions.undoAskAgain';

type Taken =
  | { kind: 'folder'; grant: FolderGrant }
  | { kind: 'earned'; grantId: string }
  | { kind: 'login'; was: LoginStanding };

interface Held {
  taken: Taken;
  removed: StandingGrant;
  by: string | null;
  until: number;
}

const held = new Map<string, Held>();

/** For the tests: forget every held Undo. */
export function forgetHeldUndos(): void {
  held.clear();
}

function sweep(now: number): void {
  for (const [k, h] of held) if (h.until <= now) held.delete(k);
}

const fromFolder = (g: FolderGrant): StandingGrant => ({
  id: standingId.folder(g.id),
  kind: 'folder',
  botId: g.botId,
  subject: g.path,
  since: g.createdAt,
  uses: g.uses ?? 0,
});

const fromLogin = (l: LoginStanding): StandingGrant => ({
  id: standingId.login(l.loginId, l.botId),
  kind: 'login',
  botId: l.botId,
  subject: `${l.site} · ${l.username}`,
  since: l.since,
  uses: l.uses,
});

/** Every standing yes on agents still here, oldest first: the order they were given in. */
export function listStanding(deps: Pick<RpcDeps, 'store' | 'logins' | 'caller'>, now = Date.now()): StandingGrant[] {
  const bots = deps.store.bots.list().filter((b) => !b.archived);
  const here = new Set(bots.map((b) => b.id));
  const out: StandingGrant[] = [];
  for (const g of deps.store.folderGrants.list()) if (here.has(g.botId)) out.push(fromFolder(g));
  for (const bot of bots) {
    for (const g of deps.store.grants.listByBot(bot.id)) {
      if (!isLiveGrant(g, now)) continue;
      out.push({ id: standingId.earned(g.id), kind: 'earned', botId: g.botId, subject: g.label, since: g.grantedAt, uses: g.uses, stillAsks: hardAskOfShapeKey(g.fingerprint) });
    }
  }
  for (const l of deps.logins?.standing(deps.caller ?? null) ?? []) if (here.has(l.botId)) out.push(fromLogin(l));
  return out.sort((a, b) => (a.since ?? '￿').localeCompare(b.since ?? '￿') || a.id.localeCompare(b.id));
}

export const permissionHandlers: { [M in Methods]: Handler<M> } = {
  'permissions.standing': (_p, deps) => listStanding(deps),

  'permissions.askAgain': (p, deps) => {
    const id = typeof p?.id === 'string' ? p.id : '';
    const parsed = parseStandingId(id);
    if (!parsed) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Which permission?');
    const removed = listStanding(deps).find((s) => s.id === id);
    if (!removed) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That permission is not here any more.');

    let taken: Taken;
    if (parsed.kind === 'folder') {
      const grant = deps.store.folderGrants.revoke(parsed.grantId);
      if (!grant) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That folder is not allowed for anyone.');
      deps.bus.emit('folders.updated', { botId: grant.botId });
      taken = { kind: 'folder', grant };
    } else if (parsed.kind === 'earned') {
      if (!revokeGrant({ store: deps.store, bus: deps.bus }, parsed.grantId, 'revoked', null)) {
        throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That permission is not here any more.');
      }
      taken = { kind: 'earned', grantId: parsed.grantId };
    } else {
      const was = deps.logins?.forgetAgent(deps.caller ?? null, parsed.loginId, parsed.botId) ?? null;
      if (!was) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That login is not allowed for that agent.');
      taken = { kind: 'login', was };
    }

    const now = Date.now();
    sweep(now);
    const undo = randomBytes(16).toString('hex');
    held.set(undo, { taken, removed, by: deps.caller?.name ?? null, until: now + ASK_AGAIN_UNDO_MS });
    return { removed, undo };
  },

  'permissions.undoAskAgain': (p, deps) => {
    const token = typeof p?.undo === 'string' ? p.undo : '';
    const now = Date.now();
    sweep(now);
    const h = held.get(token);
    if (!h || !samePerson(h.by, deps.caller?.name ?? null)) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'It is too late to undo that. Say yes on the agent’s next card instead.');
    }
    held.delete(token);
    const t = h.taken;
    if (t.kind === 'folder') {
      const back = deps.store.folderGrants.restore(t.grant);
      deps.bus.emit('folders.updated', { botId: back.botId });
      return fromFolder(back);
    }
    if (t.kind === 'earned') {
      const back = deps.store.grants.unrevoke(t.grantId);
      if (!back) throw new ProtocolError(ErrorCodes.CONFLICT, 'That permission changed since, so it was not put back.');
      deps.bus.emit('autonomy.updated', { botId: back.botId });
      return { ...h.removed, uses: back.uses };
    }
    const back = deps.logins?.restoreAgent(deps.caller ?? null, t.was) ?? null;
    if (!back) throw new ProtocolError(ErrorCodes.CONFLICT, 'That login changed since, so it was not put back.');
    return fromLogin(back);
  },
};
