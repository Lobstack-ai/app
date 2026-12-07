/**
 * Keys, cards and bank accounts over the socket (credentials.ts). Every
 * method answers for the caller's own only. The three `*.reveal` answers are
 * the only ones with a value in them: they answer the workspace owner only,
 * go to the asking window only (a reply, not an event), and nothing here logs
 * a parameter.
 */

import {
  ErrorCodes,
  ProtocolError,
  approveRefusal,
  isCheckoutTarget,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import type { CredentialVault } from './credentials.js';
import type { RpcDeps } from './rpc.js';

type Methods =
  | 'secret.list' | 'secret.save' | 'secret.remove' | 'secret.reveal'
  | 'card.list' | 'card.save' | 'card.remove' | 'card.reveal'
  | 'bank.list' | 'bank.save' | 'bank.remove' | 'bank.reveal'
  | 'secure.requests' | 'secure.submit' | 'secure.skip' | 'secure.cvc';
type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

function vaultOf(deps: RpcDeps): CredentialVault {
  if (!deps.credentials) throw new ProtocolError(ErrorCodes.CONFLICT, 'Saved keys and cards are not available on this daemon.');
  return deps.credentials;
}

const idOf = (v: unknown): string => {
  if (typeof v !== 'string' || !v.trim()) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Which one?');
  return v.trim();
};

/**
 * Reveal is the workspace owner's. Decided by `kind`, never by whether a
 * caller is present: the owner's window arrives with a caller too (lesson 47).
 */
function ownerOnly(deps: RpcDeps): void {
  if (deps.caller && deps.caller.kind !== 'owner') {
    throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person who runs this workspace can see a saved value.');
  }
}

export const credentialHandlers: { [M in Methods]: Handler<M> } = {
  'secret.list': (_p, deps) => vaultOf(deps).listSecrets(deps.caller ?? null),
  'secret.save': (p, deps) => vaultOf(deps).saveSecret(deps.caller ?? null, p ?? { name: '' }),
  'secret.remove': async (p, deps) => ({ ok: await vaultOf(deps).removeSecret(deps.caller ?? null, idOf(p?.id)) }),
  'secret.reveal': async (p, deps) => {
    ownerOnly(deps);
    return { value: await vaultOf(deps).revealSecret(deps.caller ?? null, idOf(p?.id)) };
  },

  'card.list': (_p, deps) => vaultOf(deps).listCards(deps.caller ?? null),
  'card.save': (p, deps) => vaultOf(deps).saveCard(deps.caller ?? null, p ?? { nickname: '' }),
  'card.remove': async (p, deps) => ({ ok: await vaultOf(deps).removeCard(deps.caller ?? null, idOf(p?.id)) }),
  'card.reveal': async (p, deps) => {
    ownerOnly(deps);
    return vaultOf(deps).revealCard(deps.caller ?? null, idOf(p?.id));
  },

  'bank.list': (_p, deps) => vaultOf(deps).listBanks(deps.caller ?? null),
  'bank.save': (p, deps) => vaultOf(deps).saveBank(deps.caller ?? null, p ?? { nickname: '' }),
  'bank.remove': async (p, deps) => ({ ok: await vaultOf(deps).removeBank(deps.caller ?? null, idOf(p?.id)) }),
  'bank.reveal': async (p, deps) => {
    ownerOnly(deps);
    return vaultOf(deps).revealBank(deps.caller ?? null, idOf(p?.id));
  },

  /* Only the caller's own: on a shared server, the requests from runs they started. */
  'secure.requests': (_p, deps) => deps.credentials?.requests(deps.caller ?? null) ?? [],
  'secure.submit': async (p, deps) => {
    if (!p || typeof p.requestId !== 'string') throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Which request?');
    return { ok: await vaultOf(deps).submit(deps.caller ?? null, p) };
  },
  'secure.skip': (p, deps) => ({ ok: vaultOf(deps).skip(deps.caller ?? null, idOf(p?.requestId)) }),

  /*
   * The security code for one checkout fill. Only for a checkout card still
   * waiting, and only from somebody who could approve it -- the same check
   * `decideApproval` makes, so a code cannot be planted on somebody else's
   * purchase.
   */
  'secure.cvc': (p, deps) => {
    const approval = deps.store.approvals.get(idOf(p?.approvalId));
    if (!approval || approval.kind !== 'payment' || !isCheckoutTarget(approval.target)) {
      throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That is not a payment waiting for a security code.');
    }
    if (approval.state !== 'pending') throw new ProtocolError(ErrorCodes.CONFLICT, 'That payment has already been decided.');
    if (deps.caller) {
      const run = deps.store.runs.get(approval.runId);
      const refusal = approveRefusal(run ? (run.startedBy ?? null) : (approval.startedBy ?? null), deps.caller);
      if (refusal) throw new ProtocolError(ErrorCodes.FORBIDDEN, refusal);
    }
    vaultOf(deps).holdCvc(approval.id, approval.botId, approval.target, String(p?.cvc ?? ''));
    return { ok: true };
  },
};
