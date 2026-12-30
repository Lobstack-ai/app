/**
 * Models and Plans (models/service.ts), for the person who runs this
 * computer: `models.*` and `plan.*`. What pays for the agents, and whose
 * login is used, is theirs alone, so every method here refuses anybody else,
 * reading included. No answer ever carries a key.
 */

import { ErrorCodes, ProtocolError, type Bot, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { ModelsService } from './models/service.js';
import type { ByokVendor } from './providers.js';
import type { RpcDeps } from './rpc.js';

type Methods = Extract<MethodName, `models.${string}` | `plan.${string}`>;
type Handlers = { [M in Methods]: (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M] };

function mine(deps: RpcDeps): ModelsService {
  if (deps.caller && deps.caller.kind !== 'owner') {
    throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person who runs this server can change its models and plans.');
  }
  if (!deps.runtime.plans) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'This daemon has no models and plans.');
  return deps.runtime.plans;
}

function tell(deps: RpcDeps, bots: ReadonlyArray<Bot | null>): void {
  for (const bot of bots) if (bot) deps.bus.emit('bot.updated', { bot });
}

export interface EngineKeyHooks {
  /** Forget a key the way Settings always has: the engine running on it is rebuilt without it. */
  forget: (deps: RpcDeps, vendor: ByokVendor) => Promise<void>;
  /** The key of the vendor the engine itself runs on was replaced: rebuild it on the new one. */
  replaced: (deps: RpcDeps, plan: string) => Promise<void>;
}

export function modelsHandlers(hooks: EngineKeyHooks): Handlers {
  return {
    'models.view': (_p, deps) => mine(deps).view(deps.store),
    'models.set': (p, deps) => {
      const s = mine(deps);
      tell(deps, [s.set(deps.store, p?.model, p?.botId)]);
      return s.view(deps.store);
    },
    'models.order': (p, deps) => {
      const s = mine(deps);
      s.order(p?.order);
      return s.view(deps.store);
    },
    'models.refresh': async (_p, deps) => {
      const s = mine(deps);
      await s.refresh();
      return s.view(deps.store);
    },
    'models.runOn': async (p, deps) => {
      const s = mine(deps);
      await s.runOn(p?.value);
      return s.view(deps.store);
    },
    'models.search': (p, deps) => mine(deps).search(p?.q),
    'models.catalog': (p, deps) => mine(deps).catalogPage(p ?? {}),
    'models.offers': (p, deps) => mine(deps).offersOf(p?.id),
    'models.sellerKey': async (p, deps) => {
      const s = mine(deps);
      await s.sellerKey(p?.seller, p?.key);
      return s.view(deps.store);
    },
    'plan.start': (p, deps) => mine(deps).connectPlan(p?.plan, p?.away === true),
    'plan.code': (p, deps) => {
      mine(deps).code(p?.plan, p?.code);
      return { ok: true };
    },
    'plan.cancel': async (p, deps) => {
      await mine(deps).cancel(p?.plan);
      return { ok: true };
    },
    'plan.finish': async (p, deps) => {
      const s = mine(deps);
      tell(deps, await s.finish(deps.store, p ?? {}));
      return s.view(deps.store);
    },
    'plan.key': async (p, deps) => {
      const s = mine(deps);
      await s.key(p?.plan, p?.key);
      await hooks.replaced(deps, p.plan);
      return s.view(deps.store);
    },
    'plan.logout': async (p, deps) => {
      const s = mine(deps);
      const { forgetVendor } = await s.logout(p?.plan);
      if (forgetVendor) await hooks.forget(deps, forgetVendor);
      return s.view(deps.store);
    },
  };
}
