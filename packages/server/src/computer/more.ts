/**
 * The rest of this computer, for the pages of Settings: what it is made of,
 * its screens, sound devices, battery, Bluetooth, networks, printers, people
 * and accessibility. Each system does what it can (windowsMore, macMore,
 * linuxMore); what it will not let a program do throws CantDo, and the window
 * opens the system's own page instead.
 */
import type {
  AudioDevices, BluetoothDevices, ComputerAbout, EaseState, EnergyState, FoundPrinter, NetworkDetails, PaperName, PersonHere, PowerSpeed, Printers, Screen, ScreensState,
} from '@harness/core';

export interface ScreenChange {
  main?: boolean;
  x?: number;
  y?: number;
  hz?: number;
}
export interface EnergyChange {
  speed?: PowerSpeed;
  screenOff?: number;
  sleep?: number;
  lid?: 'sleep' | 'work';
}

export interface PrintHow {
  name: string;
  copies: number;
  color: boolean;
  duplex: boolean;
  paper: PaperName;
  land: boolean;
}
export interface ComputerMore {
  about(): Promise<Pick<ComputerAbout, 'os' | 'graphics' | 'npu' | 'wireless' | 'serial' | 'made'> & { cpu: ComputerAbout['cpu'] | null }>;
  screens(): Promise<ScreensState>;
  setScreen(id: string, change: ScreenChange): Promise<void>;
  screenMode(mode: ScreensState['mode']): Promise<void>;
  audio(): Promise<AudioDevices>;
  setAudio(id: string): Promise<void>;
  energy(): Promise<Omit<EnergyState, 'rules'>>;
  setEnergy(change: EnergyChange): Promise<void>;
  /** Keep the computer from sleeping while a program runs, and stop by itself if we do. Null: no way to. */
  awake: { file: string; args: string[]; env?: Record<string, string> } | null;
  bluetooth(look: boolean): Promise<BluetoothDevices>;
  bluetoothDo(id: string, what: 'connect' | 'disconnect' | 'forget' | 'pair'): Promise<void>;
  network(): Promise<NetworkDetails>;
  networkDo(ssid: string, what: 'leave' | 'forget'): Promise<void>;
  vpn(what: 'on' | 'off' | 'add' | 'remove', name: string, server?: string): Promise<void>;
  printers(): Promise<Printers>;
  printer(id: string, what: 'main' | 'test' | 'remove' | 'cancel' | 'hold' | 'resume', job?: string): Promise<void>;
  addPrinter(p: FoundPrinter): Promise<void>;
  /** Put a PDF in the printer's line. */
  print(id: string, file: string, how: PrintHow): Promise<void>;
  /** One page, saved as a JPEG at `to`. */
  scan(id: string, color: boolean, to: string): Promise<void>;
  people(): Promise<PersonHere[]>;
  ease(): Promise<EaseState>;
  setEase(change: { sticky?: boolean; slow?: boolean; mono?: boolean; balance?: number }): Promise<void>;
}

/** Every screen's new place. The main one is always at 0, 0, so the rest are counted from it. */
export function arrange(screens: readonly Screen[], id: string, change: ScreenChange): Screen[] {
  const moved = screens.map((s) => ({
    ...s,
    ...(s.id === id ? { x: change.x ?? s.x, y: change.y ?? s.y, hz: change.hz ?? s.hz } : {}),
    main: change.main ? s.id === id : s.main,
  }));
  const main = moved.find((s) => s.main) ?? moved[0];
  return main ? moved.map((s) => ({ ...s, x: s.x - main.x, y: s.y - main.y })) : moved;
}

/** What a sound device is, from what it is called. */
export function soundKind(name: string, input = false): 'speaker' | 'headphones' | 'monitor' | 'mic' {
  if (input) return 'mic';
  if (/head(phone|set)|airpod|buds|earphone|wh-\d|wf-\d/i.test(name)) return 'headphones';
  if (/display|monitor|hdmi|nvidia|displayport|\btv\b/i.test(name)) return 'monitor';
  return 'speaker';
}
