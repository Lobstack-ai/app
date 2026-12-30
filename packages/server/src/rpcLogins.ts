/**
 * Saved logins over the socket (logins.ts). Every method answers for the
 * caller's own logins only. `login.reveal` is the one answer with a password
 * in it; it goes to the asking window only -- it is a reply, not an event --
 * and nothing here logs a parameter.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { LoginVault } from './logins.js';
import type { RpcDeps } from './rpc.js';

type Methods = 'login.list' | 'login.save' | 'login.remove' | 'login.deleted' | 'login.restore' | 'login.check' | 'login.reveal' | 'login.requests' | 'login.submit' | 'login.skip';
type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

function vaultOf(deps: RpcDeps): LoginVault {
  if (!deps.logins) throw new ProtocolError(ErrorCodes.CONFLICT, 'Saved logins are not available on this daemon.');
  return deps.logins;
}

const idOf = (v: unknown): string => {
  if (typeof v !== 'string' || !v.trim()) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Which login?');
  return v.trim();
};

/**
 * Whoever is at the keyboard is the person: their PIN, when the lock screen
 * has one. Good for a minute, so filling a form after looking a password up
 * does not ask twice. Without a PIN there is nothing to prove with.
 */
const proved = new WeakMap<object, number>();
export async function provePerson(deps: Pick<RpcDeps, 'lock' | 'caller'>, pin: unknown): Promise<void> {
  const { lock } = deps;
  if (!lock?.hasPin || (deps.caller !== undefined && deps.caller.kind !== 'owner')) return;
  if (typeof pin !== 'string' || !pin) {
    if (Date.now() - (proved.get(lock) ?? 0) < 60_000) return;
    throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Type your PIN first');
  }
  const got = await lock.tryPin(pin);
  if (got.ok) proved.set(lock, Date.now());
  else throw new ProtocolError(ErrorCodes.FORBIDDEN, got.reason === 'wait' ? `Too many tries. Wait ${Math.ceil(got.waitMs / 1000)} seconds` : `That isn’t your PIN. ${got.left} ${got.left === 1 ? 'try' : 'tries'} left`);
}

export const loginHandlers: { [M in Methods]: Handler<M> } = {
  'login.list': (_p, deps) => vaultOf(deps).list(deps.caller ?? null),
  'login.save': (p, deps) => vaultOf(deps).save(deps.caller ?? null, p ?? { site: '', username: '' }),
  'login.remove': async (p, deps) => ({ ok: await vaultOf(deps).remove(deps.caller ?? null, idOf(p?.id), p?.keep === true) }),
  'login.deleted': (_p, deps) => vaultOf(deps).deleted(deps.caller ?? null),
  'login.restore': (p, deps) => vaultOf(deps).restore(deps.caller ?? null, idOf(p?.id)),
  'login.check': (_p, deps) => vaultOf(deps).check(deps.caller ?? null),
  'login.reveal': async (p, deps) => {
    const id = idOf(p?.id);
    await provePerson(deps, p?.pin);
    return { password: await vaultOf(deps).reveal(deps.caller ?? null, id) };
  },
  'login.requests': (_p, deps) => deps.logins?.requests() ?? [],
  'login.submit': async (p, deps) => {
    if (!p || typeof p.requestId !== 'string') throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Which request?');
    return {
      login: await vaultOf(deps).submit(deps.caller ?? null, {
        requestId: p.requestId,
        site: String(p.site ?? ''),
        username: String(p.username ?? ''),
        password: typeof p.password === 'string' ? p.password : '',
        includeSubdomains: p.includeSubdomains === true,
        allowUnattended: p.allowUnattended === true,
      }),
    };
  },
  'login.skip': (p, deps) => ({ ok: vaultOf(deps).skip(deps.caller ?? null, idOf(p?.requestId), p?.done === true) }),
};
