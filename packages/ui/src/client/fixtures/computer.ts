import { type AstacRule, type AstacRuleDraft, type AstacRulesView, type EventPayloads, BASE_SEPOLIA, MONAD_TESTNET, type LocalPullsView, type ApprovedPayee, type PaidService, type ComputerState, type LockState, type MachineLoad, type MachineProgram, type MoneyMove, type MoneySpending, type MyMoneyView, type PrivacyReport, type StarCounts, type WifiNetwork } from '@harness/core';

import { WORDS } from './settings.js';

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
let allPaused = false;
/* `?pin=273946` starts the sample with one, to see the lock screen as most people do. */
let pin: string | null = new URLSearchParams(globalThis.location?.search ?? '').get('pin');
let locked = false;
let wrong = 0;

/* The design's own sample services. */
const SERVICES: PaidService[] = [
  { url: 'https://lookup.harbor-labs.example/v1', host: 'lookup.harbor-labs.example', description: 'Who a company is, how big, and where', prices: ['0.02 USDC on Monad testnet'], usd: 0.02, payable: true },
  { url: 'https://weather.harbor-labs.example/v1', host: 'weather.harbor-labs.example', description: 'Any place, any day, since 1950', prices: ['0.001 USDC on Monad testnet'], usd: 0.001, payable: true },
  { url: 'https://pdf.studio-ten.example/v1', host: 'pdf.studio-ten.example', description: 'Turns any web page into a clean PDF', prices: ['0.01 USDC on Monad testnet'], usd: 0.01, payable: true },
  { url: 'https://address.studio-ten.example/v1', host: 'address.studio-ten.example', description: 'Fixes and confirms postal addresses', prices: ['0.005 USDC on Base'], usd: 0.005, payable: false },
];
/* Models: two are here, and one that is got takes eight seconds. */
const WEIGHS: Record<string, number> = { 'nemotron-3.5-lightning:30b': 18.9e9, 'nemotron-3.5-bolt:e4b': 5.1e9, 'muse-glimmer-1.5:30b': 15.7e9, 'gemma4:26b': 14.4e9, 'gemma4:12b': 7e9, 'gpt-oss:20b': 12.1e9, 'qwen3.8:27b': 16.6e9, 'mistral-5-nano': 36e9, 'nemotron-3.5-super:120b': 72.1e9, 'gpt-oss:120b': 63.4e9 };
const onHere = new Set(['nemotron-3.5-lightning:30b', 'nemotron-3.5-bolt:e4b']);
const coming = new Map<string, number>();
const pullsNow = (sizes: readonly string[]): LocalPullsView => ({
  pulls: [...coming].map(([model, since]) => {
    const total = WEIGHS[model] ?? 9e9;
    const share = Math.min(1, (Date.now() - since) / 8000);
    if (share === 1) onHere.add(model);
    return { model, state: share === 1 ? 'ready' : 'getting', received: Math.round(total * share), total, problem: null };
  }),
  sizes: Object.fromEntries(sizes.map((x) => [x, WEIGHS[x] ?? null])),
});
let payees: ApprovedPayee[] = [
  { id: 'fly.io', name: 'Fly.io', mostUsd: 240, approvedAt: '2026-12-02T14:00:00Z', lastPaidAt: '2026-12-26T14:40:00Z' },
  { id: 'lookup.harbor-labs.example', name: 'Company Lookup', mostUsd: 0.02, approvedAt: '2026-12-10T14:00:00Z', lastPaidAt: '2026-12-26T15:04:00Z' },
];

const mine: { address: `0x${string}` | null; frozen: boolean; limitUsd: number; moves: MoneyMove[]; usd: number } = { address: '0x1D96F2f6BeF1202E4Ce1Ff6Dad0c2CB002861d3e', frozen: false, limitUsd: 500, moves: [], usd: 250 };
let plan: MoneyMove | null = null;
let staysHere = false;
const rated = new Map<string, number>();

export interface ComputerWorld {
  emit: <E extends 'lock.changed' | 'agents.paused'>(event: E, data: EventPayloads[E]) => void;
  approvals: number;
  working: number;
  agents: ReadonlyArray<{ id: string; name: string; address: `0x${string}` | null }>;
}

/** Whether that is the sample's PIN. Without one, anything is. */
export const samplePin = (typed: unknown): boolean => pin === null || typed === pin;
const lockState = (w: ComputerWorld): LockState => ({ hasPin: pin !== null, locked, waitMs: 0, deviceCheck: 'Windows Hello', approvals: w.approvals, working: w.working });
const money = (): MyMoneyView => ({
  address: mine.address,
  network: MONAD_TESTNET,
  on: mine.address ? [{ network: MONAD_TESTNET, usdc: String(mine.usd), native: '0.8' }, { network: BASE_SEPOLIA, usdc: '0', native: '0' }] : [],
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

/* Rules for every agent. Nothing here reads a rule: every sentence comes back as the same one about email. */
const mailRule = (name: string): AstacRule => ({
  name,
  about: 'send email',
  lines: [{ refuse: true, words: 'anyone it’s going to isn’t at northwind.co, and it’s 6:00 pm or later', code: 'refuse when not all_at(to, "northwind.co") and clock.time() >= "18:00"' }],
  code: `rule "${name}" {\n  on mail.send(to)\n  refuse when not all_at(to, "northwind.co") and clock.time() >= "18:00"\n}`,
  over: ['Ledger', 'Chaser', 'Scout'],
  unseen: ['Smith', 'Watchtower'],
  stopped: 0,
});
let rules: AstacRule[] = [
  { ...mailRule('No email outside the company after 6 pm'), stopped: 3 },
  { name: 'Ask me before the contracts folder is opened', about: 'read a file', lines: [{ refuse: false, words: 'the file is in the folder “contracts”', code: 'ask when path.lower().starts_with("contracts/")' }], code: 'rule "Ask me before the contracts folder is opened" {\n  on files.read(path)\n  ask when path.lower().starts_with("contracts/")\n}', over: ['Ledger'], unseen: [], stopped: 0 },
];
function demoRules(method: string, p: Record<string, unknown>): AstacRulesView | AstacRuleDraft {
  const view = (): AstacRulesView => ({ rules, problem: null, holds: ['Ledger', 'Chaser', 'Scout', 'Smith', 'Watchtower'] });
  const named = /^\s*rule\s+"([^"]*)"/.exec(String(p['code'] ?? ''))?.[1];
  const commands: AstacRule = { name: named ?? '', about: 'run a command', lines: [{ refuse: false, words: 'always', code: 'ask always' }], code: String(p['code'] ?? ''), over: ['Smith', 'Watchtower'], unseen: [], stopped: 0 };
  const one = (): AstacRule => rules.find((r) => r.code === p['code']) ?? (/\bon code\.run\b/.test(String(p['code'] ?? '')) ? commands : null) ?? mailRule(named ?? String(p['say'] ?? ''));
  switch (method) {
    case 'astacRules.write':
    case 'astacRules.look':
      if (one().about === 'read a file') return { ok: true, rule: one(), runs: 41, refused: 0, asked: 2, such: ['oakline.txt', 'fly.txt'].map((f) => ({ who: 'Ledger', what: `Read contracts/${f}`, day: '2026-12-26', time: '16:00' })) };
      return {
        ok: true,
        rule: one(),
        runs: 41,
        refused: 3,
        asked: 0,
        such: [
          { who: 'Chaser', what: 'Email ana@oaklinefencing.com', day: '2026-12-28', time: '19:10' },
          { who: 'Chaser', what: 'Email billing@fly.io', day: '2026-12-28', time: '19:10' },
          { who: 'Scout', what: 'Email press@harbor.org', day: '2026-12-18', time: '21:32' },
        ],
      };
    case 'astacRules.set': {
      const next = one();
      rules = p['instead'] ? rules.map((r) => (r.name === p['instead'] ? next : r)) : [...rules, next];
      return view();
    }
    case 'astacRules.remove':
      rules = p['name'] === null ? [] : rules.filter((r) => r.name !== p['name']);
      return view();
    default:
      return view();
  }
}

export function demoComputer(method: string, p: Record<string, unknown>, w: ComputerWorld): unknown {
  switch (method) {
    case 'machine.state':
      return structuredClone(machine);
    case 'machine.networks':
      return { networks: structuredClone(nets) };
    case 'machine.networkDo':
      for (const x of nets) {
        if (x.ssid === p['ssid'] && p['what'] === 'forget') x.known = false;
        x.joined = false;
      }
      machine.wifi = { on: true, ssid: null };
      return { ok: true };
    case 'machine.join': {
      const n = nets.find((x) => x.ssid === p['ssid']);
      if (!n) return refuse('That network is out of range now.');
      if (n.secure && !n.known && p['password'] !== 'sample99') return refuse('That password is wrong. In sample mode it is “sample99”.');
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
    case 'agents.paused':
      return { on: allPaused };
    case 'agents.pause':
      allPaused = p['on'] === true;
      w.emit('agents.paused', { on: allPaused });
      return { on: allPaused };
    case 'money.rates':
      /* The bank's list for that day. Sample mode reads nothing from the web. */
      return { list: { date: '2026-12-24', source: 'European Central Bank', rates: { EUR: 1, USD: 1.0695, JPY: 173.21, GBP: 0.83718, CHF: 0.9249, CAD: 1.5362, AUD: 1.6412, INR: 99.3505, CNY: 7.1433, MXN: 21.322, DKK: 7.4748, SEK: 11.238, NOK: 10.664, BRL: 6.0418, KRW: 1427.52 } } };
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
    case 'lock.forgot':
      if (String(p['words']).trim().split(/\s+/).length !== 24) return refuse('A recovery key is 24 words');
      if (p['words'] !== WORDS.join(' ')) return refuse('Those are recovery words, but not this computer’s. In sample mode they are on the recovery step of setup');
      if (typeof p['pin'] === 'string') pin = p['pin'];
      return lockState(w);
    case 'money.get':
      return money();
    case 'money.create':
      mine.address ??= '0x1D96F2f6BeF1202E4Ce1Ff6Dad0c2CB002861d3e';
      return money();
    case 'money.freeze':
      mine.frozen = p['on'] === true;
      return { frozen: mine.frozen };
    case 'money.approved':
      return { payees };
    case 'money.approve':
      payees = [{ id: String(p['payee']), name: String(p['name'] ?? p['payee']), mostUsd: Number(p['mostUsd']), approvedAt: new Date().toISOString(), lastPaidAt: null }, ...payees.filter((x) => x.id !== p['payee'])];
      return { payees };
    case 'money.unapprove':
      payees = payees.filter((x) => x.id !== p['id']);
      return { payees };
    case 'local.detect':
      return {
        hardware: { platform: 'linux', arch: 'x64', ramMb: 65536, gpus: [{ vendor: 'amd', name: 'AMD Ryzen AI Max+', memoryMb: null }], vulkan: true, rocm: false, backend: 'vulkan', alternatives: ['cpu'], reason: '' },
        ollama: { running: true, url: 'http://127.0.0.1:11434', version: '0.14.2', models: [...onHere] },
      };
    case 'local.pull':
      if (!onHere.has(String(p['model']))) coming.set(String(p['model']), Date.now());
      return pullsNow([]);
    case 'local.pullStop':
      coming.delete(String(p['model']));
      return pullsNow([]);
    case 'local.remove':
      onHere.delete(String(p['model']));
      return pullsNow([]);
    case 'local.pulls':
      return pullsNow((p['sizes'] as string[] | undefined) ?? []);
    case 'astacRules.get':
    case 'astacRules.write':
    case 'astacRules.look':
    case 'astacRules.set':
    case 'astacRules.remove':
      return demoRules(method, p);
    case 'astac.check':
      return { ok: true, problem: null, can: [], asks: [] };
    case 'store.services': {
      const q = String(p['query'] ?? '').toLowerCase();
      return { services: SERVICES.filter((s) => !q || q === 'data' || `${s.host} ${s.description}`.toLowerCase().includes(q)) };
    }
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
      plan = { id: `mov_${mine.moves.length + 1}`, from, to, fromAddress: at(from) as `0x${string}`, toAddress: at(to) as `0x${string}`, kind: p['kind'] as MoneyMove['kind'], amount: String(amount), fee: '0.0069', network: typeof p['network'] === 'string' ? p['network'] : MONAD_TESTNET.id, status: 'planned', note: null, txHash: null, createdAt: new Date().toISOString() };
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
    case 'store.astac':
      return refuse('Sample mode installs nothing. This works on your own computer.');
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
