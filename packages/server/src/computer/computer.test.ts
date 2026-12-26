import { describe, expect, it } from 'vitest';
import type { Run } from './run.js';
import { computerFor } from './index.js';
import { linuxComputer, nmcliFields } from './linux.js';
import { macBluetooth, macComputer, macNetworks, wifiPort } from './mac.js';
import { SCRIPTS, tidy, windowsComputer, windowsSays } from './windows.js';

type Call = { file: string; args: string[]; env?: Record<string, string> };
/** A system that answers by program and first argument, and writes down what it was asked. */
function system(answers: Record<string, string | Error>): { run: Run; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    run: async (file, args, opts) => {
      calls.push({ file, args, ...(opts?.env ? { env: opts.env } : {}) });
      const got = answers[`${file} ${args[0]}`] ?? answers[file];
      if (got === undefined) throw new Error(`${file}: not found`);
      if (got instanceof Error) throw got;
      return got;
    },
  };
}
const scriptOf = (c: Call): string => Buffer.from(c.args.at(-1)!, 'base64').toString('utf16le');

describe('Windows', () => {
  it('reads what the computer has, and shows nothing it has not', async () => {
    const { run } = system({ 'powershell.exe': '{"wifi":{"on":true,"ssid":"Home"},"bluetooth":{"on":true,"connected":"Mouse"},"sound":{"level":43,"muted":false},"brightness":null}\r\n' });
    expect(await windowsComputer(run).state()).toEqual({
      platform: 'win32',
      wifi: { on: true, ssid: 'Home' },
      bluetooth: { on: true, connected: ['Mouse'], canSet: true },
      sound: { level: 43, muted: false },
      brightness: null,
    });
  });

  it('keeps a Wi-Fi name and password out of the script and the command line', async () => {
    const { run, calls } = system({ 'powershell.exe': '{"status":"Success"}' });
    await windowsComputer(run).join(`x'; Remove-Item *`, 'hunter2 secret');
    expect(calls[0]!.env).toEqual({ LOB_SSID: `x'; Remove-Item *`, LOB_PASSWORD: 'hunter2 secret' });
    expect(calls[0]!.args.join(' ')).not.toContain('hunter2');
    expect(scriptOf(calls[0]!)).toBe(SCRIPTS.join);
  });

  it('says why a network could not be joined', async () => {
    const { run } = system({ 'powershell.exe': '{"status":"InvalidCredential"}' });
    await expect(windowsComputer(run).join('Home', 'no')).rejects.toThrow('That password is wrong.');
    expect(windowsSays('LOB_WIFI_PRIVACY')).toMatch(/Location/);
  });

  it('marks networks joined before, one row a name, the joined one first', async () => {
    const { run } = system({
      'powershell.exe': '{"networks":[{"ssid":"Cafe","bars":2,"secure":false,"joined":false},{"ssid":"Home","bars":1,"secure":true,"joined":true},{"ssid":"Home","bars":4,"secure":true,"joined":false},{"ssid":"Work","bars":3,"secure":true,"joined":false}],"saved":["Work"]}',
    });
    expect(await windowsComputer(run).networks()).toEqual([
      { ssid: 'Home', bars: 4, secure: true, joined: true, known: true },
      { ssid: 'Work', bars: 3, secure: true, joined: false, known: true },
      { ssid: 'Cafe', bars: 2, secure: false, joined: false, known: false },
    ]);
  });

  it('turns off and restarts with Windows’ own command', async () => {
    const { run, calls } = system({ 'shutdown.exe': '' });
    const c = windowsComputer(run);
    await c.power('shutdown');
    await c.power('restart');
    expect(calls.map((x) => x.args)).toEqual([['/s', '/t', '0'], ['/r', '/t', '0']]);
  });

  it('checks a person with Windows Hello', async () => {
    const answer = (json: string): Promise<boolean> => windowsComputer(system({ 'powershell.exe': json }).run).checkPerson('Unlock');
    expect(await answer('{"can":"Available","result":"Verified"}')).toBe(true);
    expect(await answer('{"can":"Available","result":"Canceled"}')).toBe(false);
    await expect(answer('{"can":"DeviceNotPresent","result":""}')).rejects.toThrow('isn’t set up');
  });
});

describe('macOS', () => {
  it('finds the Wi-Fi port', () => {
    expect(wifiPort('Hardware Port: Ethernet\nDevice: en4\n\nHardware Port: Wi-Fi\nDevice: en0\nEthernet Address: aa')).toBe('en0');
    expect(wifiPort('Hardware Port: Ethernet\nDevice: en4')).toBeNull();
  });
  it('reads networks, leaving out the ones macOS hides', () => {
    const json = JSON.stringify({ SPAirPortDataType: [{ spairport_airport_interfaces: [{
      spairport_current_network_information: { _name: 'Home', spairport_security_mode: 'spairport_security_mode_wpa2_personal', spairport_signal_noise: '-50 dBm / -92 dBm' },
      spairport_airport_other_local_wireless_networks: [{ _name: 'Cafe', spairport_security_mode: 'spairport_security_mode_none', spairport_signal_noise: '-80 dBm / -92 dBm' }, { _name: '<redacted>' }],
    }] }] });
    expect(macNetworks(json, new Set())).toEqual([
      { ssid: 'Home', bars: 4, secure: true, known: true, joined: true },
      { ssid: 'Cafe', bars: 1, secure: false, known: false, joined: false },
    ]);
    expect(macNetworks('nope', new Set())).toEqual([]);
  });
  it('reads Bluetooth but says it can only be changed in System Settings', () => {
    expect(macBluetooth('{"SPBluetoothDataType":[{"controller_properties":{"controller_state":"attrib_on"},"device_connected":[{"AirPods":{}}]}]}')).toEqual({ on: true, connected: ['AirPods'], canSet: false });
  });
  it('hears networksetup say no though it ends well', async () => {
    const { run } = system({ 'networksetup -listallhardwareports': 'Hardware Port: Wi-Fi\nDevice: en0\n', 'networksetup -setairportnetwork': 'Failed to join network Home.\nError: -3900' });
    await expect(macComputer(run).join('Home', 'x')).rejects.toThrow('Check the password');
  });
});

describe('Linux', () => {
  it('splits nmcli lines on the colons that are not part of a name', () => {
    expect(nmcliFields('yes:My\\:Net\\\\1:80:WPA2')).toEqual(['yes', 'My:Net\\1', '80', 'WPA2']);
  });
  it('reads each part from its own tool and leaves out what is missing', async () => {
    const { run } = system({ 'nmcli -t': 'enabled:enabled\n', wpctl: 'Volume: 0.40 [MUTED]\n' });
    expect(await linuxComputer(run).state()).toMatchObject({ wifi: { on: true }, bluetooth: null, sound: { level: 40, muted: true }, brightness: null });
  });
  it('shows nothing on a computer with none of it', async () => {
    expect(await linuxComputer(system({}).run).state()).toEqual({ platform: 'linux', wifi: null, bluetooth: null, sound: null, brightness: null });
  });
});

it('has nothing for a system it does not know', () => {
  expect(computerFor('aix')).toBeNull();
  expect(tidy([{ ssid: '', bars: 1, secure: true, known: false, joined: false }])).toEqual([]);
});
