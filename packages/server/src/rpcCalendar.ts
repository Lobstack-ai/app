/**
 * The Calendar app's protocol: the person's own calendars
 * (calendar/service.ts). Owner only, like Mail, and no agent has any of it.
 */

import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { CalendarStore } from './calendar/service.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]>;
type Methods = Extract<MethodName, `calendar.${string}`>;

function cal(deps: RpcDeps): CalendarStore {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') {
    throw new ProtocolError(ErrorCodes.FORBIDDEN, "This workspace runs on someone else's computer. Its owner's calendar opens only there.");
  }
  if (!deps.calendar) throw new ProtocolError(ErrorCodes.CONFLICT, 'Calendar isn’t available here.');
  return deps.calendar;
}

export const calendarHandlers: { [M in Methods]: Handler<M> } = {
  'calendar.list': async (_p, deps) => cal(deps).list(),
  'calendar.events': async (p, deps) => ({ events: await cal(deps).events(p.from, p.to) }),
  'calendar.save': async (p, deps) => cal(deps).saveEvent(p.event),
  'calendar.delete': async (p, deps) => cal(deps).deleteEvent(p.id, p.scope === 'all' ? 'all' : 'this'),
  'calendar.undo': async (p, deps) => (await cal(deps).undo(p.token), { ok: true } as const),
  'calendar.add': async (p, deps) => cal(deps).add(p.name, p.color),
  'calendar.change': async (p, deps) => cal(deps).change(p),
  'calendar.remove': async (p, deps) => cal(deps).remove(p.id),
  'calendar.addAccount': async (p, deps) => cal(deps).addAccount(p.account),
  'calendar.removeAccount': async (p, deps) => cal(deps).removeAccount(p.accountId),
  'calendar.addLink': async (p, deps) => cal(deps).addLink(p.url, p.name),
  'calendar.refresh': async (_p, deps) => cal(deps).refresh(),
};
