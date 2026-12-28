/**
 * macOS, through the commands it ships with. What Apple gives no command for
 * (Bluetooth on and off, screen brightness) is read where it can be and
 * otherwise opens the right page of System Settings.
 */
import type { SystemSettingsPage, WifiNetwork } from '@harness/core';
import { CantDo, level, quietly, run as realRun, type ComputerDriver, type Run } from './run.js';
import { macMore } from './macMore.js';
import { tidy } from './windows.js';

const PAGES: Record<SystemSettingsPage, string> = {
  wifi: 'x-apple.systempreferences:com.apple.wifi-settings-extension',
  bluetooth: 'x-apple.systempreferences:com.apple.BluetoothSettings',
  sound: 'x-apple.systempreferences:com.apple.Sound-Settings.extension',
  display: 'x-apple.systempreferences:com.apple.Displays-Settings.extension',
  power: 'x-apple.systempreferences:com.apple.Battery-Settings.extension',
  battery: 'x-apple.systempreferences:com.apple.Battery-Settings.extension',
  printers: 'x-apple.systempreferences:com.apple.Print-Scan-Settings.extension',
  vpn: 'x-apple.systempreferences:com.apple.NetworkExtensionSettingsUI.NESettingsUIExtension',
  firewall: 'x-apple.systempreferences:com.apple.Network-Settings.extension?Firewall',
  people: 'x-apple.systempreferences:com.apple.Users-Groups-Settings.extension',
  reader: 'x-apple.systempreferences:com.apple.Accessibility-Settings.extension?Seeing_VoiceOver',
  captions: 'x-apple.systempreferences:com.apple.Accessibility-Settings.extension?LiveSpeech',
  voice: 'x-apple.systempreferences:com.apple.Accessibility-Settings.extension?SpeakableItems',
  language: 'x-apple.systempreferences:com.apple.Localization-Settings.extension',
  apps: 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension',
};

/** The Wi-Fi port's name ("en0") in `networksetup -listallhardwareports`. */
export function wifiPort(text: string): string | null {
  return /Hardware Port: (?:Wi-Fi|AirPort)\s*\nDevice: (\S+)/.exec(text)?.[1] ?? null;
}

/** `system_profiler SPAirPortDataType -json`. Recent macOS hides names until Location is allowed: those rows are dropped. */
export function macNetworks(json: string, saved: ReadonlySet<string>): WifiNetwork[] {
  type Net = { _name?: string; spairport_security_mode?: string; spairport_signal_noise?: string };
  type Port = { spairport_current_network_information?: Net; spairport_airport_other_local_wireless_networks?: Net[] };
  let ports: Port[] = [];
  try {
    const doc = JSON.parse(json) as { SPAirPortDataType?: { spairport_airport_interfaces?: Port[] }[] };
    ports = (doc.SPAirPortDataType ?? []).flatMap((a) => a.spairport_airport_interfaces ?? []);
  } catch {
    return [];
  }
  const row = (n: Net | undefined, joined: boolean): WifiNetwork[] => {
    const ssid = n?._name ?? '';
    if (!ssid || ssid === '<redacted>') return [];
    const dbm = Number(/-?\d+/.exec(n?.spairport_signal_noise ?? '')?.[0] ?? -70);
    const bars = dbm >= -55 ? 4 : dbm >= -65 ? 3 : dbm >= -75 ? 2 : dbm >= -85 ? 1 : 0;
    return [{ ssid, bars, secure: !/none/i.test(n?.spairport_security_mode ?? ''), known: joined || saved.has(ssid), joined }];
  };
  return tidy(ports.flatMap((p) => [...row(p.spairport_current_network_information, true), ...(p.spairport_airport_other_local_wireless_networks ?? []).flatMap((n) => row(n, false))]));
}

/** `system_profiler SPBluetoothDataType -json`. */
export function macBluetooth(json: string): { on: boolean; connected: string[]; canSet: boolean } | null {
  try {
    const doc = JSON.parse(json) as { SPBluetoothDataType?: { controller_properties?: { controller_state?: string }; device_connected?: Record<string, unknown>[] }[] };
    const b = doc.SPBluetoothDataType?.[0];
    if (!b?.controller_properties) return null;
    return { on: b.controller_properties.controller_state === 'attrib_on', connected: (b.device_connected ?? []).flatMap((d) => Object.keys(d)), canSet: false };
  } catch {
    return null;
  }
}

export function macComputer(run: Run = realRun): ComputerDriver {
  const osa = (script: string): Promise<string> => run('osascript', ['-e', script]);
  let portKnown: Promise<string | null> | null = null;
  const port = (): Promise<string | null> => (portKnown ??= quietly(run('networksetup', ['-listallhardwareports'])).then((t) => (t ? wifiPort(t) : null)));
  const needPort = async (): Promise<string> => {
    const p = await port();
    if (!p) throw new CantDo('This computer has no Wi-Fi.');
    return p;
  };
  return {
    more: macMore(run, port),
    deviceCheck: null,
    async state() {
      const p = await port();
      const [power, summary, volume, muted, bt] = await Promise.all([
        p ? quietly(run('networksetup', ['-getairportpower', p])) : null,
        p ? quietly(run('ipconfig', ['getsummary', p])) : null,
        quietly(osa('output volume of (get volume settings)')),
        quietly(osa('output muted of (get volume settings)')),
        quietly(run('system_profiler', ['SPBluetoothDataType', '-json'])),
      ]);
      const ssid = /^\s*SSID : (.+)$/m.exec(summary ?? '')?.[1]?.trim() ?? null;
      const vol = Number(volume?.trim());
      return {
        platform: 'darwin',
        wifi: p && power !== null ? { on: /: On/i.test(power), ssid: ssid === '<redacted>' ? null : ssid } : null,
        bluetooth: bt ? macBluetooth(bt) : null,
        sound: volume && Number.isFinite(vol) ? { level: level(vol), muted: muted?.trim() === 'true' } : null,
        brightness: null,
      };
    },
    async networks() {
      const p = await needPort();
      const [json, saved] = await Promise.all([
        run('system_profiler', ['SPAirPortDataType', '-json'], { timeoutMs: 40_000 }),
        quietly(run('networksetup', ['-listpreferredwirelessnetworks', p])),
      ]);
      return macNetworks(json, new Set((saved ?? '').split('\n').slice(1).map((l) => l.trim()).filter(Boolean)));
    },
    async join(ssid, password) {
      /* networksetup says no on standard output and still ends well, so its words are read. It takes the password only as an argument: Apple gives no other way. */
      const said = await run('networksetup', ['-setairportnetwork', await needPort(), ssid, ...(password ? [password] : [])], { timeoutMs: 60_000 });
      if (/could not find/i.test(said)) throw new CantDo('That network is out of range now.');
      if (/failed|error/i.test(said)) throw new CantDo('This computer couldn’t join that network. Check the password.');
    },
    async setWifi(on) {
      await run('networksetup', ['-setairportpower', await needPort(), on ? 'on' : 'off']);
    },
    async setBluetooth() {
      throw new CantDo('macOS lets only System Settings turn Bluetooth on or off.');
    },
    async setSound({ level: to, muted }) {
      if (to !== undefined) await osa(`set volume output volume ${level(to)}`);
      if (muted !== undefined) await osa(`set volume output muted ${muted ? 'true' : 'false'}`);
    },
    async setBrightness() {
      throw new CantDo('macOS lets only its own keys and System Settings change the brightness.');
    },
    async power(action) {
      if (action === 'sleep') await run('pmset', ['sleepnow']);
      else await osa(`tell application "System Events" to ${action === 'restart' ? 'restart' : 'shut down'}`);
    },
    async openSettings(page) {
      await run('open', [PAGES[page]]);
    },
    screenOff: async () => void (await run('pmset', ['displaysleepnow'])),
    async switchPerson() {
      throw new CantDo('Choose Lock Screen in the Apple menu, then pick who logs in.');
    },
    async checkPerson() {
      throw new CantDo('This computer has no check LobstackOS can ask for.');
    },
  };
}
