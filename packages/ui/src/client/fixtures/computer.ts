import { MONAD_TESTNET, type ComputerState, type LockState, type MachineLoad, type MachineProgram, type MoneyMove, type MoneySpending, type MyMoneyView, type PrivacyReport, type StarCounts, type WifiNetwork } from '@harness/core';

/**
 * A pretend computer for sample mode: networks that aren't there, a volume
 * that moves nothing, a wallet with nothing real in it. Every name is the
 * design's own sample.
 */

const refuse = (message: string): never => {
  throw new Error(message);
};

const machine: ComputerState = {
  platform: 'win32',
  wifi: { on: true, ssid: 'Northwind' },
  bluetooth: { on: true, connected: ['Headphones', 'Mouse'], canSet: true },
  sound: { level: 60, muted: false },
  brightness: { level: 90 },
};
const nets: WifiNetwork[] = [
  { ssid: 'Northwind', bars: 4, secure: true, known: true, joined: true },
  { ssid: 'Northwind Guest', bars: 3, secure: true, known: true, joined: false },
  { ssid: 'Harbor Street', bars: 2, secure: true, known: false, joined: false },
  { ssid: 'CoffeeLab', bars: 1, secure: false, known: false, joined: false },
];
const GB = 1e9;
const MB = 1e6;
const program = (name: string, kind: MachineProgram['kind'], cpu: number, memory: number, gpu: number, disk: number): MachineProgram => ({ name, kind, pids: [1], cpu, memory: memory * GB, gpu, disk: disk * MB });
const running: MachineProgram[] = [
  program('Nemotron 3.5 Lightning', 'model', 6, 21.2, 58, 0.1),
  program('Lobstack Core', 'lobstack', 2, 0.5, 0, 0.3),
  program('Google Chrome', 'app', 5, 1.4, 3, 0.1),
  program('Spotify', 'app', 1, 0.3, 1, 0),
  program('Figma', 'app', 2, 0.9, 4, 0),
  program('Desktop Window Manager', 'system', 2, 0.4, 6, 0),
  program('Windows Defender', 'system', 1, 0.3, 0, 0.2),
];
/** Moves a little each time it is asked, as a real one does. */
function load(): MachineLoad {
  const near = (v: number): number => Math.max(0, v + (Math.random() - 0.5) * (v > 10 ? 6 : 1.5));
  const now = running.map((x) => ({ ...x, cpu: near(x.cpu), gpu: x.gpu ? near(x.gpu) : 0 }));
  const sum = (of: (x: MachineProgram) => number): number => now.reduce((n, x) => n + of(x), 0);
  return {
    cpu: { percent: sum((x) => x.cpu), model: 'AMD Ryzen AI Max+ 395', threads: 32, ghz: 4.6 },
    memory: { used: sum((x) => x.memory) + 6.1 * GB, total: 64 * GB },
    gpu: { percent: Math.min(100, sum((x) => x.gpu ?? 0)), name: 'Radeon 8060S' },
    disk: { read: 2.1 * MB, write: sum((x) => x.disk ?? 0), free: 412 * GB, total: 2000 * GB },
    net: { up: near(0.4) * MB, down: near(2.2) * MB, name: 'Northwind' },
    upFor: 3 * 86_400 + 4 * 3600,
    programs: now,
  };
}
let pin: string | null = null;
let locked = false;
let wrong = 0;

const mine: { address: `0x${string}` | null; frozen: boolean; limitUsd: number; moves: MoneyMove[]; usd: number } = { address: '0x1D96F2f6BeF1202E4Ce1Ff6Dad0c2CB002861d3e', frozen: false, limitUsd: 500, moves: [], usd: 250 };
let plan: MoneyMove | null = null;
let staysHere = false;
const rated = new Map<string, number>();

export interface ComputerWorld {
  emit: (event: 'lock.changed', data: { locked: boolean }) => void;
  approvals: number;
  working: number;
  agents: ReadonlyArray<{ id: string; name: string; address: `0x${string}` | null }>;
}

const lockState = (w: ComputerWorld): LockState => ({ hasPin: pin !== null, locked, waitMs: 0, deviceCheck: 'Windows Hello', approvals: w.approvals, working: w.working });
const money = (): MyMoneyView => ({
  address: mine.address,
  network: MONAD_TESTNET,
  balances: mine.address ? { usd: String(mine.usd), fees: '0.8' } : { usd: null, fees: null },
  frozen: mine.frozen,
  moves: [...mine.moves],
});

/* The month the design draws, ending today. */
const PAID = [120, 0, 45, 240, 0, 0, 0, 480, 85, 31, 0, 412, 0, 0, 240, 60, 0, 0, 45, 0, 0, 240, 0, 60, 0, 31, 0, 0, 45, 0];
const spending = (w: ComputerWorld): MoneySpending => {
  const now = new Date().toISOString();
  const today = w.agents.slice(0, 1).map((a) => ({ id: 'pay_sample', botId: a.id, botName: a.name, to: 'api.harborlabs.example', usd: 240, at: now, unattended: false, approved: true }));
  const todayUsd = today.reduce((n, x) => n + x.usd, 0);
  const n = new Date().getUTCDate();
  const days = Array.from({ length: n }, (_, i) => ({ day: `${now.slice(0, 8)}${String(i + 1).padStart(2, '0')}`, usd: i === n - 1 ? todayUsd : PAID[i % PAID.length]! }));
  return { frozen: mine.frozen, limitUsd: mine.limitUsd, todayUsd, monthUsd: days.reduce((a, d) => a + d.usd, 0), days, today };
};

export const isLocked = (): boolean => locked;

export function demoComputer(method: string, p: Record<string, unknown>, w: ComputerWorld): unknown {
  switch (method) {
    case 'machine.state':
      return structuredClone(machine);
    case 'machine.networks':
      return { networks: structuredClone(nets) };
    case 'machine.join': {
      const n = nets.find((x) => x.ssid === p['ssid']);
      if (!n) return refuse('That network is out of range now.');
      if (n.secure && !n.known && p['password'] !== 'sample') return refuse('That password is wrong. In sample mode it is “sample”.');
      for (const x of nets) x.joined = x === n;
      n.known = true;
      machine.wifi = { on: true, ssid: n.ssid };
      return { ok: true };
    }
    case 'machine.set':
      if (p['wifi'] !== undefined) machine.wifi = { on: p['wifi'] === true, ssid: p['wifi'] ? (nets.find((n) => n.joined)?.ssid ?? null) : null };
      if (p['bluetooth'] !== undefined) machine.bluetooth!.on = p['bluetooth'] === true;
      if (p['volume'] !== undefined) machine.sound!.level = Number(p['volume']);
      if (p['muted'] !== undefined) machine.sound!.muted = p['muted'] === true;
      if (p['brightness'] !== undefined) machine.brightness!.level = Number(p['brightness']);
      return { ok: true };
    case 'machine.load':
      return load();
    case 'machine.end': {
      const i = running.findIndex((x) => x.name === p['name']);
      if (i < 0) return refuse('That isn’t running any more');
      if (running[i]!.kind === 'system' || running[i]!.kind === 'lobstack') return refuse('The computer needs that one');
      running.splice(i, 1);
      return { ok: true };
    }
    case 'machine.storage':
      return {
        free: 412 * GB,
        total: 2000 * GB,
        counting: false,
        places: [
          { kind: 'models', bytes: 158.4 * GB, path: '/library' },
          { kind: 'home', bytes: 612 * GB, path: '~' },
          { kind: 'agents', bytes: 3.6 * GB, path: '/agents' },
          { kind: 'trash', bytes: 0.3 * GB, path: null },
          { kind: 'system', bytes: 813.7 * GB, path: null },
        ],
      };
    case 'machine.power':
    case 'machine.openSettings':
      return refuse('This is a sample, so your real computer stays as it is.');
    case 'lock.state':
      return lockState(w);
    case 'lock.lock':
      locked = true;
      w.emit('lock.changed', { locked });
      return lockState(w);
    case 'lock.unlock':
      if (pin !== null && !p['device'] && p['pin'] !== pin) {
        wrong += 1;
        return refuse(`That PIN isn’t right. ${Math.max(1, 5 - wrong)} tries left before a short wait`);
      }
      wrong = 0;
      locked = false;
      w.emit('lock.changed', { locked });
      return lockState(w);
    case 'lock.setPin':
      if (pin !== null && p['current'] !== pin) return refuse('That PIN isn’t right. 4 tries left before a short wait');
      pin = (p['pin'] as string | null) ?? null;
      return lockState(w);
    case 'money.get':
      return money();
    case 'money.create':
      mine.address ??= '0x1D96F2f6BeF1202E4Ce1Ff6Dad0c2CB002861d3e';
      return money();
    case 'money.freeze':
      mine.frozen = p['on'] === true;
      return { frozen: mine.frozen };
    case 'money.spending':
      return spending(w);
    case 'money.limit':
      if (Number(p['dayUsd']) > mine.limitUsd && pin !== null && p['pin'] !== pin) return refuse('That PIN isn’t right. The limit is the same as before');
      mine.limitUsd = Number(p['dayUsd']);
      return spending(w);
    case 'money.plan': {
      const from = p['from'] as MoneyMove['from'];
      const to = p['to'] as MoneyMove['to'];
      const at = (x: MoneyMove['to']): string | null => (x.who === 'me' ? mine.address : x.who === 'agent' ? (w.agents.find((a) => a.id === x.botId)?.address ?? null) : x.address);
      if (!/^0x[0-9a-fA-F]{40}$/.test(at(to) ?? '')) return refuse('That isn’t a wallet address. It starts with 0x and has 42 characters. If you typed it, check each letter.');
      const amount = Number(p['amount']);
      if (!(amount > 0)) return refuse('Type an amount, like 12.50');
      if (from.who === 'me' && p['kind'] === 'usd' && amount > mine.usd) return refuse(`There is ${mine.usd} in that wallet.`);
      plan = { id: `mov_${mine.moves.length + 1}`, from, to, fromAddress: at(from) as `0x${string}`, toAddress: at(to) as `0x${string}`, kind: p['kind'] as MoneyMove['kind'], amount: String(amount), fee: '0.0069', network: MONAD_TESTNET.id, status: 'planned', note: null, txHash: null, createdAt: new Date().toISOString() };
      return plan;
    }
    case 'money.send': {
      if (!plan || plan.id !== p['id']) return refuse('That was already sent, or was too long ago. Start again.');
      const done: MoneyMove = { ...plan, status: 'done', txHash: `0x${'ab'.repeat(32)}` };
      plan = null;
      if (done.kind === 'usd') mine.usd += done.to.who === 'me' ? Number(done.amount) : done.from.who === 'me' ? -Number(done.amount) : 0;
      mine.moves.unshift(done);
      return done;
    }
    case 'store.ratings': {
      /* Only what you rate here. Ratings are never made up, samples included. */
      const ratings: Record<string, StarCounts> = {};
      for (const [listing, n] of rated) (ratings[listing] ??= [0, 0, 0, 0, 0])[n - 1]! += 1;
      return { on: true, ratings };
    }
    case 'store.myRating':
      return { stars: rated.get(String(p['listing'])) ?? null };
    case 'store.rate':
      if (p['stars'] === null) rated.delete(String(p['listing']));
      else rated.set(String(p['listing']), Number(p['stars']));
      return { stars: p['stars'] };
    default:
      return refuse(`Sample mode has no ${method}.`);
  }
}

/** The sample day's report, from the sample agents. */
export function demoPrivacy(set: boolean | null, agents: ReadonlyArray<{ id: string; notes: number }>, runs: ReadonlyArray<{ id: string; botId: string }>): PrivacyReport {
  if (set !== null) staysHere = set;
  const at = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  const say = [
    { kind: 'model', where: 'Claude Sonnet 5', times: 4, tokens: 18_400 },
    { kind: 'app', where: 'GitHub', times: 3, tokens: null },
    { kind: 'site', where: 'example.com', times: 2, tokens: null },
    { kind: 'model', where: 'Astacor', times: 9, tokens: 41_200 },
  ] as const;
  const left = runs.slice(0, 8).map((r, i) => ({ at: at(6 + i * 17), botId: r.botId, runId: r.id, ...say[i % say.length]! }));
  const sitesOf = (id: string): number => (left.some((l) => l.botId === id && l.kind === 'site') ? 1 : 0);
  return {
    since: since.toISOString(),
    left,
    agents: agents.map((a, i) => ({ botId: a.id, folders: i % 3, sites: sitesOf(a.id), notes: a.notes })),
    folders: 2,
    sites: left.some((l) => l.kind === 'site') ? 1 : 0,
    screen: 0,
    modelsStayHere: staysHere,
    modelsAreHere: false,
  };
}
