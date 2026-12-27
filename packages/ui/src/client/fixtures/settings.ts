import type { AudioDevices, BackupFile, BackupState, BluetoothDevices, ComputerAbout, EaseState, EnergyState, NetworkDetails, PersonHere, Printers, ScreensState } from '@harness/core';
import { feed } from './printing.js';

/** The pretend computer's settings, for sample mode. Every name and number is the design's own sample, and nothing here touches a real one. */

const refuse = (message: string): never => {
  throw new Error(message);
};
const GB = 1024 ** 3;

const about: ComputerAbout = {
  name: 'Northwind-Studio',
  os: 'Windows 11 Pro 24H2',
  cpu: { name: 'AMD Ryzen AI Max+ 395', cores: 16, threads: 32, ghz: 5.1 },
  memoryGb: 64,
  graphics: ['Radeon 8060S'],
  npu: 'AMD NPU',
  disk: { total: 2000 * GB, free: 412 * GB },
  wireless: 'MediaTek Wi-Fi 7',
  serial: 'NW-7Q2K-4410',
  made: 'Framework Desktop',
};
const screens: ScreensState = {
  mode: 'more',
  canSet: true,
  screens: [
    { id: 'one', name: 'Built-in Screen', main: true, builtIn: true, x: 0, y: 0, w: 2560, h: 1600, hz: 120, rates: [60, 120] },
    { id: 'two', name: 'Desk Monitor', main: false, builtIn: false, x: 2560, y: 160, w: 2560, h: 1440, hz: 60, rates: [60, 144] },
  ],
};
const audio: AudioDevices = {
  canSet: true,
  out: [
    { id: 'speakers', name: 'Speakers', kind: 'speaker', on: false },
    { id: 'pods', name: 'Dana’s AirPods Pro', kind: 'headphones', on: true },
    { id: 'desk', name: 'Desk Monitor', kind: 'monitor', on: false },
  ],
  in: [
    { id: 'mic', name: 'Built-in Microphone', kind: 'mic', on: true },
    { id: 'podsmic', name: 'Dana’s AirPods Pro', kind: 'mic', on: false },
  ],
};
const energy: EnergyState = { battery: { percent: 82, charging: false, plugged: false, minutes: 402, health: 96, cycles: 112 }, speed: 'auto', screenOff: 10, sleep: 30, lid: 'sleep', rules: { low: 'pause', awake: true } };
const bt: BluetoothDevices = {
  mine: [
    { id: 'pods', name: 'Dana’s AirPods Pro', kind: 'headphones', on: true, battery: 72 },
    { id: 'k3', name: 'Keyboard K3', kind: 'keyboard', on: true, battery: 80 },
    { id: 'mx', name: 'MX Master 3S', kind: 'mouse', on: false, battery: null },
  ],
  found: [],
  can: { connect: true, forget: true, pair: true },
};
const nearby: BluetoothDevices['found'] = [
  { id: 'jbl', name: 'JBL Flip 6', kind: 'speaker', on: false, battery: null },
  { id: 'pixel', name: 'Sam’s Pixel 9', kind: 'phone', on: false, battery: null },
];
const net: NetworkDetails = { ip: '192.168.1.42', router: '192.168.1.1', dns: ['192.168.1.1', '1.1.1.1'], security: 'WPA3 Personal', band: '5 GHz · channel 44', ethernet: { on: false, name: 'Ethernet' }, vpns: [{ name: 'Northwind Office', server: 'vpn.northwind.example', on: false }], canVpn: true, firewall: true, shared: 0 };
export const prints: Printers = {
  printers: [
    { id: 'office', name: 'Office Printer', where: 'On this network', status: 'Ready', bad: false, main: true, jobs: [], color: true, duplex: true, agents: true },
    { id: 'label', name: 'Label Printer', where: 'Plugged in with USB', status: 'Ready', bad: false, main: false, jobs: [], color: false, duplex: false, agents: false },
  ],
  scanners: [{ id: 'office', name: 'Office Printer' }],
};
const people: PersonHere[] = [{ name: 'Sam Okafor', admin: false }];
const ease: EaseState = { sticky: false, slow: false, mono: false, balance: 50 };

const ago = (days: number, hour = 3): string => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};
const backup: BackupState = {
  on: true,
  every: 'hour',
  place: 'drive',
  places: [
    { id: 'drive', name: 'Backup Drive', note: 'Plugged in to this computer', free: 1200 * GB },
    { id: 'here', name: 'This Computer', note: 'Good for mistakes. If this computer breaks, they go with it', free: 412 * GB },
  ],
  missing: false,
  running: null,
  problem: null,
  folders: ['Documents', 'Desktop', 'Pictures'],
  list: [
    { id: 'b4', at: ago(0), place: 'Backup Drive', files: 39, bytes: 184 * GB, why: null },
    { id: 'b3', at: ago(1), place: 'Backup Drive', files: 33, bytes: 183 * GB, why: null },
    { id: 'b2', at: ago(3), place: 'Backup Drive', files: 23, bytes: 183 * GB, why: null },
    { id: 'b1', at: ago(6, 18), place: 'This Computer', files: 21, bytes: 181 * GB, why: null },
  ],
};
const files: Array<[folder: string, name: string, days: number, kb: number, now: BackupFile['now']]> = [
  ['Documents', 'Fence quotes.pdf', 1, 240, 'gone'],
  ['Documents', 'Q4 plan.docx', 2, 88, 'changed'],
  ['Documents', 'Price list.xlsx', 9, 64, 'same'],
  ['Documents/Invoices', 'fly-4021.pdf', 3, 120, 'same'],
  ['Documents/Invoices', 'figma-118.pdf', 4, 96, 'same'],
  ['Desktop', 'Depot map.png', 5, 1400, 'same'],
];
export const demoComputer = (): string => about.name;
export const WORDS = 'sample words only these are not a real key and open no backup they fill the place of the twenty four you would see'.split(' ');

const later = <T>(ms: number, v: () => T): Promise<T> => new Promise((r) => setTimeout(() => r(v()), ms));

export function demoSettings(method: string, p: Record<string, unknown>, emit: (event: 'backup.changed', data: BackupState) => void): unknown {
  const copy = <T>(v: T): T => structuredClone(v);
  switch (method) {
    case 'machine.about':
      return copy(about);
    case 'machine.rename':
      about.name = String(p['name']).trim().replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 24) || refuse('A name needs a letter or a number.');
      return { name: about.name };
    case 'machine.screens':
      return copy(screens);
    case 'machine.screen': {
      const s = screens.screens.find((x) => x.id === p['id']) ?? refuse('That screen isn’t plugged in any more.');
      if (p['main']) screens.screens.forEach((x) => (x.main = x === s));
      if (p['x'] !== undefined) s.x = Number(p['x']);
      if (p['y'] !== undefined) s.y = Number(p['y']);
      if (p['hz'] !== undefined) s.hz = Number(p['hz']);
      const m = screens.screens.find((x) => x.main)!;
      const [dx, dy] = [m.x, m.y];
      for (const x of screens.screens) {
        x.x -= dx;
        x.y -= dy;
      }
      return copy(screens);
    }
    case 'machine.screenMode':
      screens.mode = p['mode'] as ScreensState['mode'];
      return copy(screens);
    case 'machine.audio':
      return copy(audio);
    case 'machine.setAudio': {
      const list = audio.out.some((d) => d.id === p['id']) ? audio.out : audio.in;
      for (const d of list) d.on = d.id === p['id'];
      return copy(audio);
    }
    case 'machine.energy':
      return copy(energy);
    case 'machine.setEnergy': {
      const { low, awake, ...rest } = p as { low?: 'pause' | 'go'; awake?: boolean };
      Object.assign(energy, rest);
      Object.assign(energy.rules, low ? { low } : {}, awake === undefined ? {} : { awake });
      return copy(energy);
    }
    case 'machine.bluetooth':
      if (!p['look']) return copy({ ...bt, found: [] });
      return later(1400, () => copy({ ...bt, found: nearby.filter((d) => !bt.mine.some((m) => m.id === d.id)) }));
    case 'machine.bluetoothDo': {
      const d = [...bt.mine, ...nearby].find((x) => x.id === p['id']);
      if (!d) return refuse('That device isn’t there any more.');
      if (p['what'] === 'forget') bt.mine = bt.mine.filter((x) => x !== d);
      else d.on = p['what'] !== 'disconnect';
      if (p['what'] === 'pair') bt.mine.push(d);
      return later(700, () => copy(bt));
    }
    case 'machine.network':
      return copy(net);
    case 'machine.ping':
      return later(500, () => ({ ms: 42 }));
    case 'machine.vpn': {
      const v = net.vpns.find((x) => x.name === p['name']);
      if (p['what'] === 'add') net.vpns.push({ name: String(p['name']), server: String(p['server']), on: false });
      else if (p['what'] === 'remove') net.vpns = net.vpns.filter((x) => x !== v);
      else for (const x of net.vpns) x.on = x === v && p['what'] === 'on';
      return later(p['what'] === 'on' ? 900 : 0, () => copy(net));
    }
    case 'machine.printers':
      return copy(prints);
    case 'machine.printer': {
      const x = prints.printers.find((y) => y.id === p['id']) ?? refuse('That printer isn’t there any more.');
      if (p['what'] === 'main') prints.printers.forEach((y) => (y.main = y === x));
      if (p['what'] === 'remove') prints.printers = prints.printers.filter((y) => y !== x);
      if (p['what'] === 'cancel') x.jobs = x.jobs.filter((j) => j.id !== p['job']);
      if (p['what'] === 'test') feed(x, 'Test page');
      if (p['what'] === 'agents' || p['what'] === 'noAgents') x.agents = p['what'] === 'agents';
      if (p['what'] === 'hold' || p['what'] === 'resume') for (const j of x.jobs) if (j.id === p['job']) j.status = p['what'] === 'hold' ? 'Paused' : 'Printing';
      return copy(prints);
    }
    case 'machine.findPrinters':
      return later(1500, () => ({ found: prints.printers.some((x) => x.id === 'front') ? [] : [{ name: 'Front Desk Printer', uri: 'ipp://192.168.1.30:631/ipp/print' }] }));
    case 'machine.addPrinter':
      prints.printers.push({ id: 'front', name: String(p['name']), where: 'On this network', status: 'Ready', bad: false, main: false, jobs: [] });
      return copy(prints);
    case 'machine.scan':
      return later(1700, () => ({ page: '0123456789abcdef', preview: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 612 792"><rect width="612" height="792" fill="#fff"/><text x="60" y="90" font-family="sans-serif" font-size="26">Sample page</text><text x="60" y="130" font-family="sans-serif" font-size="14" fill="#666">What your scanner sees shows here</text></svg>')}` }));
    case 'machine.scanPage':
      return { page: '0123456789abcdef' };
    case 'machine.saveScan':
      return refuse('This is a sample, so nothing is saved to your computer.');
    case 'machine.people':
      return { people: copy(people) };
    case 'machine.ease':
      return copy(ease);
    case 'machine.setEase':
      Object.assign(ease, p);
      return copy(ease);
    case 'backup.state':
      return copy(backup);
    case 'backup.set':
      Object.assign(backup, p);
      return copy(backup);
    case 'backup.now':
      return (async () => {
        for (let done = 0; done <= 39; done += 4) {
          backup.running = { done, total: 39 };
          emit('backup.changed', copy(backup));
          await later(180, () => undefined);
        }
        backup.running = null;
        backup.list.unshift({ id: `b${Date.now()}`, at: new Date().toISOString(), place: backup.places.find((x) => x.id === backup.place)!.name, files: 39, bytes: 184 * GB, why: null });
        emit('backup.changed', copy(backup));
        return copy(backup);
      })();
    case 'backup.look': {
      const folders = [...new Set(files.map((f) => f[0]))].sort();
      return {
        folders: folders.map((f) => ({ path: f, name: f.split('/').at(-1)!, differ: files.filter((x) => x[0] === f && x[4] !== 'same').length })),
        files: files.filter((f) => f[0] === p['path']).map(([folder, name, days, kb, now]) => ({ name, path: `${folder}/${name}`, modified: ago(days, 11), size: kb * 1024, now })),
      };
    }
    case 'backup.open':
      return refuse('This is a sample, so there is no file to open.');
    case 'backup.put':
      for (const f of files) if ((p['paths'] as string[]).includes(`${f[0]}/${f[1]}`)) f[4] = 'same';
      return { put: (p['paths'] as string[]).length, renamed: 0 };
    case 'backup.diff':
      return { gone: files.filter((f) => f[4] === 'gone').length, changed: files.filter((f) => f[4] === 'changed').length, newer: 2, agents: 1 };
    case 'backup.back':
      for (const f of files) f[4] = 'same';
      return later(1200, () => ({ ok: true }));
    case 'backup.words':
      return { words: WORDS };
    case 'backup.adopt':
      return refuse('This is a sample, so there are no backups in that folder.');
    default:
      return refuse(`Sample mode has no ${method}.`);
  }
}
