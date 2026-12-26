/**
 * The Mail app's protocol: the person's own email (mail/service.ts).
 *
 * OWNER ONLY, exactly as Files and the terminal are: somebody who reached
 * this workspace from another computer is refused every method. Nothing here
 * is a tool an agent has. Sending is the person pressing Send, so it needs
 * no approval; an agent sending goes through a connector, which asks.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { MailService } from './mail/service.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]>;
type Methods = Extract<MethodName, `mail.${string}`>;

function mail(deps: RpcDeps): MailService {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') {
    throw new ProtocolError(ErrorCodes.FORBIDDEN, "This workspace runs on someone else's computer. Its owner's mail opens only there.");
  }
  if (!deps.mail) throw new ProtocolError(ErrorCodes.CONFLICT, 'Mail isn’t available here.');
  return deps.mail;
}
/** Rules, and agents writing into the box. Asked after `mail`, which refuses everyone but the owner. */
function desk(deps: RpcDeps): import('./mail/desk.js').MailDesk {
  mail(deps);
  if (!deps.mailDesk) throw new ProtocolError(ErrorCodes.CONFLICT, 'Rules aren’t available here.');
  return deps.mailDesk;
}
const ok = { ok: true } as const;

export const mailHandlers: { [M in Methods]: Handler<M> } = {
  'mail.accounts': async (_p, deps) => ({ accounts: mail(deps).accounts() }),
  'mail.test': async (p, deps) => mail(deps).test(p.account),
  'mail.add': async (p, deps) => ({ account: await mail(deps).add(p.account) }),
  'mail.password': async (p, deps) => ({ account: await mail(deps).password(p.accountId, p.password) }),
  'mail.remove': async (p, deps) => (await mail(deps).remove(p.accountId), ok),
  'mail.folders': async (p, deps) => mail(deps).folders(p.accountId),
  'mail.list': async (p, deps) => (mail(deps), deps.mailDesk ? deps.mailDesk.list(p) : mail(deps).list(p)),
  'mail.thread': async (p, deps) => mail(deps).thread(p.accountId, p.id, p.images === true),
  'mail.read': async (p, deps) => (await mail(deps).read(p.accountId, p.ids, p.read), ok),
  'mail.flag': async (p, deps) => (await mail(deps).flag(p.accountId, p.ids, p.flagged), ok),
  'mail.move': async (p, deps) => ({ ids: await mail(deps).move(p.accountId, p.ids, p.to) }),
  'mail.send': async (p, deps) => ({ ok: true, waits: !(await mail(deps).send(p.accountId, p.message)) }),
  'mail.draft': async (p, deps) => ({ id: await mail(deps).draft(p.accountId, p.message) }),
  'mail.saveAttachment': async (p, deps) => mail(deps).saveAttachment(p.accountId, p.id, p.part, { dir: p.dir, open: p.open }),
  'mail.picture': async (p, deps) => mail(deps).picture(p.accountId, p.id, p.part),
  'mail.people': async (_p, deps) => ({ people: await mail(deps).people() }),
  'mail.write': async (p, deps) => ({ text: await desk(deps).write(p) }),
  'mail.rules': async (p, deps) => desk(deps).rules(p.accountId),
  'mail.ruleTry': async (p, deps) => desk(deps).try(p.accountId, p.when),
  'mail.ruleSave': async (p, deps) => desk(deps).ruleSave(p.accountId, p.rule, p.now === true),
  'mail.ruleDelete': async (p, deps) => desk(deps).ruleDelete(p.accountId, p.id, p.back === true),
};
