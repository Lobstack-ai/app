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
export type SystemSettingsPage = 'wifi' | 'bluetooth' | 'sound' | 'display' | 'power';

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
