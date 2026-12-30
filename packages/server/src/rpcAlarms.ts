/** Alarms, as the desktop asks for them (alarms.ts, core alarms.ts). */
import { ErrorCodes, ProtocolError, type MethodName, type MethodParams, type MethodResults } from '@harness/core';
import type { Alarms } from './alarms.js';
import type { RpcDeps } from './rpc.js';

type Methods = 'alarm.list' | 'alarm.set' | 'alarm.stop' | 'alarm.seen' | 'alarm.snooze';
type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => MethodResults[M];

const clock = (deps: RpcDeps): Alarms => {
  if (!deps.alarms) throw new ProtocolError(ErrorCodes.CONFLICT, 'Alarms aren’t running yet. Try again in a moment.');
  return deps.alarms;
};

export const alarmHandlers: { [M in Methods]: Handler<M> } = {
  'alarm.list': (_p, deps) => ({ alarms: deps.alarms?.list() ?? [] }),
  'alarm.set': (p, deps) => clock(deps).set({ label: String(p.label ?? ''), at: new Date(String(p.at ?? '')), ...(p.repeat ? { repeat: p.repeat } : {}) }),
  'alarm.stop': (p, deps) => {
    clock(deps).off(p.id);
    return { ok: true };
  },
  'alarm.seen': (p, deps) => {
    clock(deps).seen(p.id);
    return { ok: true };
  },
  'alarm.snooze': (p, deps) => clock(deps).snooze(p.id, Number(p.minutes)),
};
