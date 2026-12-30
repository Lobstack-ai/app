import { spawn } from 'node:child_process';

export interface RunOptions {
  /** Handed over in the environment, so a password is never on a command line. */
  env?: Record<string, string>;
  timeoutMs?: number;
}
export type Run = (file: string, args: string[], opts?: RunOptions) => Promise<string>;

/** Run one of the system's own programs. The first line of what went wrong becomes the error. */
export const run: Run = (file, args, { env, timeoutMs = 20_000 } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C', ...env } });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('This computer took too long to answer.'));
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(err.trim().split('\n')[0]?.trim() || out.trim().split('\n').at(-1)?.trim() || `${file} stopped with code ${code}.`));
    });
  });

/** The answer, or null when the program isn't there or says no. */
export const quietly = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

export const level = (n: unknown): number => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

/** How a system says no, in words for the person in front of it. */
export class CantDo extends Error {}

export interface ComputerDriver {
  state(): Promise<import('@harness/core').ComputerState>;
  networks(): Promise<import('@harness/core').WifiNetwork[]>;
  join(ssid: string, password?: string): Promise<void>;
  setWifi(on: boolean): Promise<void>;
  setBluetooth(on: boolean): Promise<void>;
  setSound(change: { level?: number; muted?: boolean }): Promise<void>;
  setBrightness(level: number): Promise<void>;
  power(action: import('@harness/core').PowerAction): Promise<void>;
  openSettings(page: import('@harness/core').SystemSettingsPage): Promise<void>;
  /** Off until somebody touches it. The computer stays on. */
  screenOff(): Promise<void>;
  /** To the system's own login screen, where another person can log in. */
  switchPerson(): Promise<void>;
  /** Its own check that this is the person it belongs to. Null: it has none we can ask. */
  deviceCheck: string | null;
  /** True: it was them. */
  checkPerson(why: string): Promise<boolean>;
  /** The rest, for the pages of Settings (more.ts). */
  more: import('./more.js').ComputerMore;
}
