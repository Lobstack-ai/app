/**
 * This computer's own controls, its backups, and the lock screen.
 *
 * OWNER ONLY, as the terminal and the files are: somebody who reached this
 * workspace from another computer can't touch this one's Wi-Fi, sound or
 * power, nor lock or open its screen. None of it is a tool an agent has.
 */
import {
  COMPUTER_NAME_MAX,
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
import { cpus, homedir, hostname, totalmem } from 'node:os';
import { statfs, writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { ScreenChange } from './computer/more.js';
import type { EnergyRules, EnergyState } from '@harness/core';
import { computerNameOrNull } from './device.js';
import { findPrinters } from './findPrinters.js';
import type { ScreenLock } from './lock.js';
import { plainName } from './rpcFiles.js';
import { jpegSize, Scans } from './scans.js';
import { onScreen } from './pinned.js';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]>;
type Methods = Exclude<Extract<MethodName, `machine.${string}` | `lock.${string}` | `agents.${string}` | `backup.${string}`>, 'lock.forgot' | 'machine.switchPerson' | 'machine.screenOff'>;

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

const more = (deps: RpcDeps): ComputerDriver['more'] => computer(deps).more;
const need = (v: unknown, what: string): string => {
  /* A leading dash would be read as an option by the programs these go to. */
  if (typeof v !== 'string' || !v.trim() || v.startsWith('-') || v.length > 400) throw no(ErrorCodes.BAD_REQUEST, what);
  return v;
};
const minutes = (v: number | undefined): number | undefined => {
  if (v === undefined) return undefined;
  if (!Number.isInteger(v) || v < 0 || v > 24 * 60) throw no(ErrorCodes.BAD_REQUEST, 'How many minutes?');
  return v;
};
const given = <T extends object>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as never;
const scans = new Scans();
const MAX_PAGE = 30 * 1024 * 1024;
const printers = async (deps: RpcDeps): Promise<import('@harness/core').Printers> => {
  const now = await plainly(more(deps).printers());
  return { ...now, printers: now.printers.map((x) => ({ ...x, agents: deps.printing?.agents.may(x.id) === true })) };
};

async function energy(deps: RpcDeps): Promise<EnergyState> {
  const rules: EnergyRules = deps.energy?.rules ?? { low: 'go', awake: false };
  return { ...(await plainly(more(deps).energy())), rules };
}

function backups(deps: RpcDeps): import('./backup.js').Backups {
  owner(deps);
  if (!deps.backups) throw no(ErrorCodes.CONFLICT, 'Backups aren’t available here.');
  return deps.backups;
}
/** Its errors are already in words for the person. */
async function said<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof ProtocolError) throw err;
    const code = (err as NodeJS.ErrnoException).code;
    throw no(ErrorCodes.CONFLICT, code === 'ENOENT' ? 'That isn’t there any more.' : code === 'EACCES' || code === 'EPERM' ? 'This computer doesn’t let LobstackOS write there.' : code === 'ENOSPC' ? 'There isn’t enough room on that drive.' : err instanceof Error ? err.message : String(err));
  }
}
async function withPin(deps: RpcDeps, pin: string | undefined): Promise<void> {
  if (!deps.lock?.hasPin) return;
  const tried = await deps.lock.tryPin(String(pin ?? ''));
  if (!tried.ok) throw refused(tried);
}

function told(deps: RpcDeps, lock: ScreenLock): LockState {
  const state = seen(deps, lock);
  onScreen(deps).bus.emit('lock.changed', { locked: state.locked });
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
  'machine.about': async (_p, deps) => {
    const [a, room] = await Promise.all([plainly(more(deps).about()), statfs(homedir()).catch(() => null)]);
    const chip = cpus();
    return {
      ...a,
      name: deps.names?.name ?? hostname(),
      cpu: a.cpu ?? { name: chip[0]?.model.trim() ?? 'Unknown', cores: chip.length, threads: chip.length, ghz: null },
      memoryGb: Math.round(totalmem() / 1024 ** 3),
      disk: room ? { total: room.blocks * room.bsize, free: room.bavail * room.bsize } : null,
    };
  },
  'machine.rename': async (p, deps) => {
    owner(deps);
    /* As typed: "My cloud computer" stays that, here, on the phone and on lobstack.ai. */
    const name = computerNameOrNull(String(p.name ?? ''), '')?.slice(0, COMPUTER_NAME_MAX).trim();
    if (!name || !/[\p{L}\p{N}]/u.test(name)) throw no(ErrorCodes.BAD_REQUEST, 'A name needs a letter or a number, and no @.');
    deps.names?.set(name);
    return { name };
  },
  'machine.screens': (_p, deps) => plainly(more(deps).screens()),
  'machine.screen': async (p, deps) => {
    for (const n of [p.x, p.y, p.hz]) if (n !== undefined && (!Number.isInteger(n) || Math.abs(n) > 100_000)) throw no(ErrorCodes.BAD_REQUEST, 'That isn’t a place for a screen.');
    const change: ScreenChange = given({ main: p.main === true ? true : undefined, x: p.x, y: p.y, hz: p.hz });
    await plainly(more(deps).setScreen(need(p.id, 'Which screen?'), change));
    return plainly(more(deps).screens());
  },
  'machine.screenMode': async (p, deps) => {
    if (p.mode !== 'more' && p.mode !== 'same') throw no(ErrorCodes.BAD_REQUEST, 'More space, or the same on both?');
    await plainly(more(deps).screenMode(p.mode));
    return plainly(more(deps).screens());
  },
  'machine.audio': (_p, deps) => plainly(more(deps).audio()),
  'machine.setAudio': async (p, deps) => {
    await plainly(more(deps).setAudio(need(p.id, 'Which one?')));
    return plainly(more(deps).audio());
  },
  'machine.energy': (_p, deps) => energy(deps),
  'machine.setEnergy': async (p, deps) => {
    if (p.speed !== undefined && !['save', 'auto', 'full'].includes(p.speed)) throw no(ErrorCodes.BAD_REQUEST, 'How fast?');
    if (p.lid !== undefined && p.lid !== 'sleep' && p.lid !== 'work') throw no(ErrorCodes.BAD_REQUEST, 'What should closing the lid do?');
    const change = given({ speed: p.speed, screenOff: minutes(p.screenOff), sleep: minutes(p.sleep), lid: p.lid });
    if (Object.keys(change).length > 0) await plainly(more(deps).setEnergy(change));
    if (p.low !== undefined || p.awake !== undefined) deps.energy?.set(given({ low: p.low === undefined ? undefined : p.low === 'go' ? 'go' : 'pause', awake: p.awake === undefined ? undefined : p.awake === true }));
    return energy(deps);
  },
  'machine.bluetooth': (p, deps) => plainly(more(deps).bluetooth(p.look === true)),
  'machine.bluetoothDo': async (p, deps) => {
    if (!['connect', 'disconnect', 'forget', 'pair'].includes(p.what)) throw no(ErrorCodes.BAD_REQUEST, 'Do what with it?');
    await plainly(more(deps).bluetoothDo(need(p.id, 'Which device?'), p.what));
    return plainly(more(deps).bluetooth(false));
  },
  'machine.network': (_p, deps) => plainly(more(deps).network()),
  'machine.networkDo': async (p, deps) => {
    if (p.what !== 'leave' && p.what !== 'forget') throw no(ErrorCodes.BAD_REQUEST, 'Leave it, or forget it?');
    await plainly(more(deps).networkDo(need(p.ssid, 'Which network?'), p.what));
    return { ok: true };
  },
  'machine.ping': async (_p, deps) => {
    owner(deps);
    const start = performance.now();
    try {
      await fetch('https://lobstack.ai/', { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8_000) });
    } catch {
      throw no(ErrorCodes.CONFLICT, 'Nothing answered. This computer may be offline.');
    }
    return { ms: Math.round(performance.now() - start) };
  },
  'machine.vpn': async (p, deps) => {
    if (!['on', 'off', 'add', 'remove'].includes(p.what)) throw no(ErrorCodes.BAD_REQUEST, 'Do what with it?');
    const server = p.what === 'add' ? need(p.server, 'Which server?') : undefined;
    if (server && !/^[\w.:-]+$/.test(server)) throw no(ErrorCodes.BAD_REQUEST, 'A server looks like vpn.example.com');
    await plainly(more(deps).vpn(p.what, need(p.name, 'Which VPN?'), server));
    return plainly(more(deps).network());
  },
  'machine.printers': (_p, deps) => printers(deps),
  'machine.printer': async (p, deps) => {
    if (!['main', 'test', 'remove', 'cancel', 'hold', 'resume', 'agents', 'noAgents'].includes(p.what)) throw no(ErrorCodes.BAD_REQUEST, 'Do what with it?');
    if (p.what === 'agents' || p.what === 'noAgents') {
      owner(deps);
      deps.printing?.agents.set(need(p.id, 'Which printer?'), p.what === 'agents');
    } else await plainly(more(deps).printer(need(p.id, 'Which printer?'), p.what, p.job));
    return printers(deps);
  },
  'machine.findPrinters': async (_p, deps) => {
    owner(deps);
    return { found: await findPrinters() };
  },
  'machine.addPrinter': async (p, deps) => {
    if (!/^ipps?:\/\/[\w.:[\]-]+\/[\w./-]*$/.test(String(p.uri))) throw no(ErrorCodes.BAD_REQUEST, 'That isn’t a printer’s address.');
    await plainly(more(deps).addPrinter({ name: need(p.name, 'What is it called?').replace(/[\\,]/g, ' '), uri: p.uri }));
    return printers(deps);
  },
  'machine.scan': (p, deps) => {
    const m = more(deps);
    return plainly(scans.page((to) => m.scan(need(p.id, 'Which scanner?'), p.color === true, to)));
  },
  'machine.scanPage': async (p, deps) => {
    owner(deps);
    const jpeg = Buffer.from(String(p.jpeg ?? ''), 'base64');
    if (jpeg.length < 4 || jpeg.length > MAX_PAGE || !jpegSize(jpeg)) throw no(ErrorCodes.BAD_REQUEST, 'That page could not be read.');
    return { page: (await scans.page((to) => writeFile(to, jpeg, { mode: 0o600 }))).page };
  },
  'machine.saveScan': async (p, deps) => {
    owner(deps);
    if (typeof p.path !== 'string' || !isAbsolute(p.path)) throw no(ErrorCodes.BAD_REQUEST, 'Which folder?');
    return { path: await said(scans.save(p.pages, p.as === 'photo' ? 'photo' : 'pdf', p.path, plainName(p.name))) };
  },
  'machine.people': async (_p, deps) => ({ people: await plainly(more(deps).people()) }),
  'machine.ease': (_p, deps) => plainly(more(deps).ease()),
  'machine.setEase': async (p, deps) => {
    await plainly(more(deps).setEase(given({ sticky: p.sticky, slow: p.slow, mono: p.mono, balance: p.balance === undefined ? undefined : percent(p.balance) })));
    return plainly(more(deps).ease());
  },

  'backup.state': (_p, deps) => said(backups(deps).state()),
  'backup.set': (p, deps) => said(backups(deps).set(given({ on: p.on, every: p.every, place: p.place }))),
  'backup.now': async (_p, deps) => {
    const b = backups(deps);
    await said(b.make(null));
    return said(b.state());
  },
  'backup.look': (p, deps) => said(backups(deps).look(p.id, p.path)),
  'backup.open': async (p, deps) => ({ path: await said(backups(deps).open(p.id, p.path)) }),
  'backup.put': (p, deps) => said(backups(deps).put(p.id, p.paths)),
  'backup.diff': (p, deps) => said(backups(deps).diff(p.id)),
  'backup.back': async (p, deps) => {
    const b = backups(deps);
    await withPin(deps, p.pin);
    await said(b.back(p.id, { files: p.files === true, agents: p.agents === true }));
    return { ok: true };
  },
  'backup.words': async (p, deps) => {
    const b = backups(deps);
    await withPin(deps, p.pin);
    return { words: await said(b.words()) };
  },
  'backup.adopt': (p, deps) => {
    if (typeof p.folder !== 'string' || !isAbsolute(p.folder)) throw no(ErrorCodes.BAD_REQUEST, 'Which folder?');
    return said(backups(deps).adopt(p.folder, String(p.words ?? '')));
  },

  /* Anyone connected may know why nothing answers. Only the owner turns it. */
  'agents.paused': async (_p, deps) => ({ on: deps.agentPause?.on ?? false }),
  'agents.pause': async (p, deps) => {
    owner(deps);
    if (!deps.agentPause) throw no(ErrorCodes.CONFLICT, 'Agents can’t be paused here.');
    if (typeof p.on !== 'boolean') throw no(ErrorCodes.BAD_REQUEST, 'Paused, or not?');
    if (deps.agentPause.set(p.on)) onScreen(deps).bus.emit('agents.paused', { on: p.on });
    return { on: deps.agentPause.on };
  },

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
