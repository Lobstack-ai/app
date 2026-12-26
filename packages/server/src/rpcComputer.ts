/**
 * This computer's own controls, and the lock screen.
 *
 * OWNER ONLY, as the terminal and the files are: somebody who reached this
 * workspace from another computer can't touch this one's Wi-Fi, sound or
 * power, nor lock or open its screen. None of it is a tool an agent has.
 */
import {
  ErrorCodes,
  POWER_ACTIONS,
  ProtocolError,
  type LockState,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import { CantDo, type ComputerDriver } from './computer/index.js';
import type { MachineWatch } from './computer/load.js';
import type { ScreenLock } from './lock.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]>;
type Methods = Extract<MethodName, `machine.${string}` | `lock.${string}`>;

const no = (code: (typeof ErrorCodes)[keyof typeof ErrorCodes], message: string): ProtocolError => new ProtocolError(code, message);

function owner(deps: RpcDeps): void {
  if (deps.caller !== undefined && deps.caller.kind !== 'owner') {
    throw no(ErrorCodes.FORBIDDEN, "This workspace runs on someone else's computer. Its controls work only there.");
  }
}
function computer(deps: RpcDeps): ComputerDriver {
  owner(deps);
  if (!deps.computer) throw no(ErrorCodes.CONFLICT, 'LobstackOS can’t control this computer.');
  return deps.computer;
}
function watch(deps: RpcDeps): MachineWatch {
  owner(deps);
  if (!deps.machineWatch) throw no(ErrorCodes.CONFLICT, 'LobstackOS can’t see what this computer is running.');
  return deps.machineWatch;
}
function lockOf(deps: RpcDeps): ScreenLock {
  owner(deps);
  if (!deps.lock) throw no(ErrorCodes.CONFLICT, 'This computer has no lock screen.');
  return deps.lock;
}
async function plainly<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof CantDo) throw no(ErrorCodes.CONFLICT, err.message);
    throw err;
  }
}
const percent = (n: unknown): number => {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100) throw no(ErrorCodes.BAD_REQUEST, 'That is not between 0 and 100.');
  return Math.round(n);
};

function seen(deps: RpcDeps, lock: ScreenLock): LockState {
  let approvals = 0;
  let working = 0;
  try {
    approvals = deps.store.approvals.listPending().length;
    working = deps.store.presence().filter((x) => x.activeRuns > 0).length;
  } catch {
    /* A workspace that will not open still has a lock screen. */
  }
  return { hasPin: lock.hasPin, locked: lock.locked, waitMs: lock.waitMs, deviceCheck: deps.computer?.deviceCheck ?? null, approvals, working };
}

const waitWords = (ms: number): string => {
  const s = Math.ceil(ms / 1000);
  return s < 90 ? `${s} seconds` : `${Math.ceil(s / 60)} minutes`;
};
function refused(t: { reason: string; waitMs: number; left: number }): ProtocolError {
  if (t.reason === 'wait') return no(ErrorCodes.CONFLICT, `Too many tries. Wait ${waitWords(t.waitMs)}`);
  return no(ErrorCodes.NOT_AUTHENTICATED, `That PIN isn’t right. ${t.left === 1 ? '1 try' : `${t.left} tries`} left before a short wait`);
}

function told(deps: RpcDeps, lock: ScreenLock): LockState {
  const state = seen(deps, lock);
  deps.bus.emit('lock.changed', { locked: state.locked });
  return state;
}

export const computerHandlers: { [M in Methods]: Handler<M> } = {
  'machine.state': (_p, deps) => plainly(computer(deps).state()),
  'machine.networks': async (_p, deps) => ({ networks: await plainly(computer(deps).networks()) }),
  'machine.join': async (p, deps) => {
    if (typeof p.ssid !== 'string' || !p.ssid || p.ssid.startsWith('-')) throw no(ErrorCodes.BAD_REQUEST, 'Which network?');
    await plainly(computer(deps).join(p.ssid, p.password || undefined));
    return { ok: true };
  },
  'machine.set': async (p, deps) => {
    const c = computer(deps);
    if (p.wifi !== undefined) await plainly(c.setWifi(p.wifi === true));
    if (p.bluetooth !== undefined) await plainly(c.setBluetooth(p.bluetooth === true));
    if (p.volume !== undefined || p.muted !== undefined) {
      await plainly(c.setSound({ ...(p.volume !== undefined ? { level: percent(p.volume) } : {}), ...(p.muted !== undefined ? { muted: p.muted === true } : {}) }));
    }
    if (p.brightness !== undefined) await plainly(c.setBrightness(percent(p.brightness)));
    return { ok: true };
  },
  'machine.power': async (p, deps) => {
    const c = computer(deps);
    if (!POWER_ACTIONS.includes(p.action)) throw no(ErrorCodes.BAD_REQUEST, 'Sleep, restart or shut down?');
    /* It comes back to the lock screen, never to an open desktop. */
    if (deps.lock?.hasPin) {
      deps.lock.lock();
      told(deps, deps.lock);
    }
    await plainly(c.power(p.action));
    return { ok: true };
  },
  'machine.openSettings': async (p, deps) => {
    await plainly(computer(deps).openSettings(p.page));
    return { ok: true };
  },

  'machine.load': async (_p, deps) => plainly(watch(deps).load()),
  'machine.end': async (p, deps) => {
    await plainly(watch(deps).end(String(p.name ?? '')));
    return { ok: true };
  },
  'machine.storage': async (_p, deps) => plainly(watch(deps).storage()),

  'lock.state': async (_p, deps) => seen(deps, lockOf(deps)),
  'lock.lock': async (_p, deps) => {
    const lock = lockOf(deps);
    lock.lock();
    return told(deps, lock);
  },
  'lock.unlock': async (p, deps) => {
    const lock = lockOf(deps);
    if (p.device) {
      if (!deps.computer?.deviceCheck) throw no(ErrorCodes.CONFLICT, 'This computer has no check LobstackOS can ask for.');
      if (!(await plainly(deps.computer.checkPerson('Unlock LobstackOS')))) throw no(ErrorCodes.NOT_AUTHENTICATED, `${deps.computer.deviceCheck} didn’t recognize you. Use your PIN`);
    } else {
      const tried = await lock.tryPin(String(p.pin ?? ''));
      if (!tried.ok) throw refused(tried);
    }
    lock.open();
    return told(deps, lock);
  },
  'lock.setPin': async (p, deps) => {
    const lock = lockOf(deps);
    const done = await lock.setPin(p.pin === null ? null : String(p.pin), p.current);
    if (!done.ok) {
      if (done.reason === 'digits') throw no(ErrorCodes.BAD_REQUEST, 'A PIN is six digits.');
      if (done.reason === 'weak') throw no(ErrorCodes.BAD_REQUEST, 'That one is easy to guess. Pick another.');
      throw refused(done);
    }
    return seen(deps, lock);
  },
};
