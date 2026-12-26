/** The computer LobstackOS runs on: its Wi-Fi, sound, screen and power. See server/src/computer/. */

export interface WifiNetwork {
  ssid: string;
  /** 0 to 4 bars. */
  bars: number;
  /** Needs a password. */
  secure: boolean;
  /** This computer has joined it before, so no password is asked for. */
  known: boolean;
  joined: boolean;
}

/** `null` for a part means this computer has no such thing, or its system gives no way to reach it. */
export interface ComputerState {
  platform: 'win32' | 'darwin' | 'linux' | 'other';
  wifi: { on: boolean; ssid: string | null } | null;
  bluetooth: { on: boolean; connected: string[]; /** False: it can be read here but only changed in the system's own settings. */ canSet: boolean } | null;
  sound: { level: number; muted: boolean } | null;
  brightness: { level: number } | null;
}

export type PowerAction = 'sleep' | 'restart' | 'shutdown';
export const POWER_ACTIONS: readonly PowerAction[] = ['sleep', 'restart', 'shutdown'];

/** Pages of the computer's own settings LobstackOS can open when it can't do the thing itself. */
export type SystemSettingsPage = 'wifi' | 'bluetooth' | 'sound' | 'display' | 'power' | 'battery' | 'printers' | 'vpn' | 'firewall' | 'people' | 'reader' | 'captions' | 'voice' | 'language' | 'apps';

/** What this computer is made of, for About. Null where it doesn't say. */
export interface ComputerAbout {
  /** What LobstackOS calls it. Its own name until the person gives it another. */
  name: string;
  os: string;
  cpu: { name: string; cores: number; threads: number; ghz: number | null };
  memoryGb: number;
  graphics: string[];
  npu: string | null;
  disk: { total: number; free: number } | null;
  wireless: string | null;
  serial: string | null;
  made: string | null;
}

export interface Screen {
  id: string;
  name: string;
  main: boolean;
  builtIn: boolean;
  /** Where it sits beside the others, in its own dots. */
  x: number;
  y: number;
  w: number;
  h: number;
  hz: number;
  rates: number[];
}
export interface ScreensState {
  screens: Screen[];
  /** `same`: every screen shows the same picture. */
  mode: 'more' | 'same';
  /** False: they can be read here but only changed in the system's own settings. */
  canSet: boolean;
}

export interface AudioDevice {
  id: string;
  name: string;
  kind: 'speaker' | 'headphones' | 'monitor' | 'mic';
  /** The one in use. */
  on: boolean;
}
export interface AudioDevices {
  out: AudioDevice[];
  in: AudioDevice[];
  canSet: boolean;
}

export type PowerSpeed = 'save' | 'auto' | 'full';
/** What agents do when the battery runs low, and whether they keep the computer awake. LobstackOS's own (server/src/energy.ts). */
export interface EnergyRules {
  /** Below 20% on battery, new jobs wait for power. */
  low: 'pause' | 'go';
  awake: boolean;
}
export interface EnergyState {
  battery: { percent: number; charging: boolean; plugged: boolean; minutes: number | null; health: number | null; cycles: number | null } | null;
  speed: PowerSpeed | null;
  /** Minutes. 0: never. Null: this computer doesn't say. */
  screenOff: number | null;
  sleep: number | null;
  lid: 'sleep' | 'work' | null;
  rules: EnergyRules;
}

export interface BluetoothDevice {
  id: string;
  name: string;
  kind: 'headphones' | 'keyboard' | 'mouse' | 'speaker' | 'phone' | 'other';
  on: boolean;
  battery: number | null;
}
export interface BluetoothDevices {
  mine: BluetoothDevice[];
  /** Nearby and not paired. Only after looking. */
  found: BluetoothDevice[];
  /** What LobstackOS may do itself. The rest opens the system's own page. */
  can: { connect: boolean; forget: boolean; pair: boolean };
}

export interface Vpn {
  name: string;
  server: string | null;
  on: boolean;
}
export interface NetworkDetails {
  ip: string | null;
  router: string | null;
  dns: string[];
  security: string | null;
  band: string | null;
  ethernet: { on: boolean; name: string } | null;
  vpns: Vpn[];
  canVpn: boolean;
  /** Whether connections from outside are blocked. Null: this computer doesn't say. */
  firewall: boolean | null;
  /** Folders other computers here can open. */
  shared: number | null;
}

export interface PrintJob {
  id: string;
  name: string;
  status: string;
}
export interface Printer {
  id: string;
  name: string;
  /** "Plugged in with USB", "On this network". */
  where: string;
  status: string;
  /** It needs somebody. */
  bad: boolean;
  main: boolean;
  jobs: PrintJob[];
  /** What it can do, when it says. */
  color?: boolean;
  duplex?: boolean;
  /** Agents may ask to print on it (Settings › Printers and Scanners). */
  agents?: boolean;
}
export interface Printers {
  printers: Printer[];
  scanners: { id: string; name: string }[];
}
/** A printer that answered on this network. `uri` is where it takes pages. */
export interface FoundPrinter {
  name: string;
  uri: string;
}

/** Somebody else with an account on this computer. Each has a LobstackOS of their own. */
export interface PersonHere {
  name: string;
  admin: boolean;
}

/** What the computer's own accessibility does. Null: it doesn't say. */
export interface EaseState {
  sticky: boolean | null;
  slow: boolean | null;
  mono: boolean | null;
  /** 0 is all left, 100 all right. */
  balance: number | null;
}

/* Backups (server/src/backup.ts). */
export type BackupEvery = 'hour' | 'day' | 'week';
export interface BackupPlace {
  id: string;
  name: string;
  note: string;
  free: number | null;
}
export interface BackupRow {
  id: string;
  at: string;
  place: string;
  files: number;
  bytes: number;
  /** Why it was made, when nobody asked and no clock did. */
  why: string | null;
}
export interface BackupState {
  on: boolean;
  every: BackupEvery;
  place: string;
  places: BackupPlace[];
  /** Its place isn't there now: a drive that was unplugged. */
  missing: boolean;
  running: { done: number; total: number } | null;
  problem: string | null;
  list: BackupRow[];
  /** The folders it copies. */
  folders: string[];
}
export interface BackupFile {
  name: string;
  path: string;
  modified: string;
  size: number;
  /** Against what is there now. */
  now: 'same' | 'gone' | 'changed';
}
export interface BackupLook {
  folders: { path: string; name: string; differ: number }[];
  files: BackupFile[];
}
export interface BackupDiff {
  gone: number;
  changed: number;
  newer: number;
  agents: number;
}

export interface LockState {
  /** Someone made a PIN. Without one the screen still locks, and opens with a press. */
  hasPin: boolean;
  locked: boolean;
  /** Milliseconds until another PIN can be tried. 0: now. */
  waitMs: number;
  /** What this computer can check instead of the PIN, by its own name: "Windows Hello". Null: nothing. */
  deviceCheck: string | null;
  /** For the lock screen: how much waits, never what. */
  approvals: number;
  working: number;
}

/** A PIN is six digits. */
export const PIN_RE = /^\d{6}$/;

/** Easy to guess: one digit repeated, or a run up or down. */
export function weakPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true;
  const step = pin.charCodeAt(1) - pin.charCodeAt(0);
  if (step !== 1 && step !== -1) return false;
  for (let i = 1; i < pin.length; i += 1) if (pin.charCodeAt(i) - pin.charCodeAt(i - 1) !== step) return false;
  return true;
}

/** What is running on the computer, and what it uses. `null`: this system gives no way to know. */
export interface MachineLoad {
  cpu: { percent: number; model: string; threads: number; ghz: number | null };
  memory: { used: number; total: number };
  gpu: { percent: number; name: string } | null;
  disk: { read: number; write: number; free: number; total: number } | null;
  net: { up: number; down: number; name: string | null } | null;
  /** Seconds since it was started. */
  upFor: number;
  /** The busiest and the biggest, not all of them. */
  programs: MachineProgram[];
}
/** One program: every process of its name together. */
export interface MachineProgram {
  name: string;
  pids: number[];
  /** `lobstack`: LobstackOS itself. `model`: a model running here. `system`: the computer's own. */
  kind: 'app' | 'model' | 'lobstack' | 'system';
  cpu: number;
  memory: number;
  gpu: number | null;
  /** Bytes a second, read and written. */
  disk: number | null;
}
/** Where the space went. */
export interface MachineStorage {
  free: number;
  total: number;
  places: Array<{ kind: 'models' | 'home' | 'agents' | 'trash' | 'system'; bytes: number; path: string | null }>;
  /** True while it is still being added up: ask again. */
  counting: boolean;
}
