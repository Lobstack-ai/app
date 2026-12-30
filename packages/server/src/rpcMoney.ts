/**
 * The person's own wallet and money they move (payments/mine.ts).
 *
 * The owner only, at this computer or on a page they opened: not a teammate,
 * not an admin, and not an agent, which has no tool for any of it.
 */
import { ErrorCodes, normalisePayee, ProtocolError, SPENDING_CEILING, type MethodName, type MethodParams, type MethodResults, type MoneyFrom, type MoneyTo } from '@harness/core';
import type { MyMoney } from './payments/mine.js';
import { PaymentService } from './payments/service.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]>;
type Methods = Extract<MethodName, `money.${string}`>;

const bad = (message: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, message);

function mine(deps: RpcDeps): MyMoney {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person who owns this computer can move money.');
  if (!deps.money) throw new ProtocolError(ErrorCodes.CONFLICT, 'Your wallet can’t be opened on this computer.');
  return deps.money;
}
const agents = (deps: RpcDeps): PaymentService => new PaymentService(deps.store, deps.vault, {}, undefined, () => deps.money?.frozen === true, (usd, except) => deps.money?.overDay(usd, except) ?? null);
const plainly = <T>(work: Promise<T>): Promise<T> =>
  work.catch((err: unknown) => {
    throw err instanceof ProtocolError ? err : bad(err instanceof Error ? err.message : String(err));
  });

function addressOf(deps: RpcDeps, at: MoneyFrom | MoneyTo): string {
  if (at.who === 'address') return String(at.address).trim();
  if (at.who === 'me') {
    const own = mine(deps).address;
    if (!own) throw bad('Make your wallet first.');
    return own;
  }
  const wallet = agents(deps).wallet(at.botId);
  if (!wallet) throw bad('That agent has no wallet yet.');
  return wallet.address;
}

/** The person's PIN, when they made one. `else_`: what stays true when it is wrong. */
export async function pinFor(deps: RpcDeps, pin: string | undefined, else_: string): Promise<void> {
  if (!deps.lock?.hasPin) return;
  const tried = await deps.lock.tryPin(String(pin ?? ''));
  if (tried.ok) return;
  if (tried.reason === 'wait') throw new ProtocolError(ErrorCodes.CONFLICT, `Too many tries. Wait ${Math.ceil(tried.waitMs / 1000)} seconds. ${else_}`);
  throw new ProtocolError(ErrorCodes.NOT_AUTHENTICATED, `That PIN isn’t right. ${else_}`);
}

export const moneyHandlers: { [M in Methods]: Handler<M> } = {
  'money.get': (_p, deps) => mine(deps).view(),
  'money.create': async (_p, deps) => {
    await plainly(mine(deps).create());
    return mine(deps).view();
  },
  'money.freeze': async (p, deps) => {
    /* Stopping is one press. Starting again is what somebody at an unlocked computer might want. */
    if (p.on !== true) await pinFor(deps, p.pin, 'Payments are still frozen');
    mine(deps).freeze(p.on === true);
    return { frozen: mine(deps).frozen };
  },
  'money.rates': async (_p, deps) => {
    if (deps.caller !== undefined && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person who owns this computer can ask it for rates.');
    return { list: (await deps.rates?.today()) ?? null };
  },
  'money.approved': async (_p, deps) => ({ payees: mine(deps).approved }),
  'money.approve': async (p, deps) => {
    const money = mine(deps);
    const id = normalisePayee(String(p.payee));
    if (!id) throw bad('That isn’t a site or a wallet address.');
    const usd = Number(p.mostUsd);
    if (!Number.isFinite(usd) || usd <= 0) throw bad('Say the most it may ask for.');
    await pinFor(deps, p.pin, 'Nobody new was approved');
    money.approve({ id, name: String(p.name ?? '').slice(0, 80), usd: Math.min(usd, SPENDING_CEILING.perPaymentUsd) });
    return { payees: money.approved };
  },
  'money.unapprove': async (p, deps) => {
    mine(deps).unapprove(String(p.id));
    return { payees: mine(deps).approved };
  },
  'money.spending': async (_p, deps) => mine(deps).spending(),
  'money.limit': async (p, deps) => {
    const money = mine(deps);
    /* Tighter is one press. Looser is what somebody at an unlocked computer might want. */
    if (Number(p.dayUsd) > money.dayLimitUsd) await pinFor(deps, p.pin, 'The limit is the same as before');
    await plainly(Promise.resolve().then(() => money.setDayLimit(Number(p.dayUsd))));
    return money.spending();
  },
  'money.plan': async (p, deps) => {
    const money = mine(deps);
    if ((p.from.who as string) === 'address') throw bad('Money can only leave a wallet that is here.');
    return plainly(money.plan({ from: p.from, to: p.to, kind: p.kind === 'fees' ? 'fees' : 'usd', amount: String(p.amount), fromAddress: addressOf(deps, p.from) as `0x${string}`, toAddress: addressOf(deps, p.to), ...(p.network ? { network: String(p.network) } : {}) }));
  },
  'money.send': async (p, deps) => {
    const money = mine(deps);
    const move = money.planned(p.id);
    if (!move) throw bad('That was already sent, or was too long ago. Start again.');
    /* Money leaving for somewhere else asks for the PIN, when there is one. Between the person's own wallets it doesn't. */
    if (move.to.who === 'address') await pinFor(deps, p.pin, 'Nothing was sent');
    return plainly(money.send(p.id, move.from.who === 'me' ? await money.account() : await agents(deps).account(move.from.botId)));
  },
};
