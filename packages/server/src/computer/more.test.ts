import { describe, expect, it } from 'vitest';
import type { Screen } from '@harness/core';
import { readCups } from './cups.js';
import { linuxComputer } from './linux.js';
import { readXrandr } from './linuxMore.js';
import { macComputer } from './mac.js';
import { macBattery, macDevices, macScreens, macSound } from './macMore.js';
import { arrange, soundKind } from './more.js';
import type { Run } from './run.js';
import { windowsComputer } from './windows.js';
import { band, btKind, powercfg, printerRow, readScreens } from './windowsMore.js';

type Call = { file: string; args: string[]; env?: Record<string, string> };
function system(answers: Record<string, string>): { run: Run; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    run: async (file, args, opts) => {
      calls.push({ file, args, ...(opts?.env ? { env: opts.env } : {}) });
      const got = answers[`${file} ${args.join(' ')}`] ?? answers[`${file} ${args[0]}`] ?? answers[file];
      if (got === undefined) throw new Error(`${file}: not found`);
      return got;
    },
  };
}
const screen = (id: string, over: Partial<Screen>): Screen => ({ id, name: id, main: false, builtIn: false, x: 0, y: 0, w: 1920, h: 1080, hz: 60, rates: [60], ...over });

describe('screens', () => {
  it('counts every place from the main screen, whichever that is', () => {
    const now = [screen('A', { main: true }), screen('B', { x: 1920 })];
    expect(arrange(now, 'B', { main: true }).map((s) => [s.id, s.main, s.x])).toEqual([['A', false, -1920], ['B', true, 0]]);
    expect(arrange(now, 'B', { x: 0, y: -1080, hz: 144 }).at(1)).toMatchObject({ x: 0, y: -1080, hz: 144 });
    /* Moving the main one moves the others round it. */
    expect(arrange(now, 'A', { x: 3840 }).map((s) => s.x)).toEqual([0, -1920]);
  });
  const rows = ['\\\\.\\DISPLAY1\t1\t0\t0\t2560\t1600\t120\t60,120\t\\\\?\\DISPLAY#BOE0A1C#4&1b2c&0&UID8388688#{e6f07b5f}\tGeneric PnP Monitor', '\\\\.\\DISPLAY2\t0\t2560\t0\t3840\t2160\t60\t30,60\t\\\\?\\DISPLAY#GSM5B09#4&1b2c&0&UID4357#{e6f07b5f}\tGeneric PnP Monitor'];
  const monitors = [{ id: 'DISPLAY\\BOE0A1C\\4&1b2c&0&UID8388688_0', name: '', out: 2147483648 }, { id: 'DISPLAY\\GSM5B09\\4&1b2c&0&UID4357_0', name: 'LG HDR 4K', out: 10 }];
  it('reads what Windows says, with each monitor’s own name', () => {
    const got = readScreens({ rows, monitors });
    expect(got.mode).toBe('more');
    expect(got.screens.map((s) => [s.name, s.main, s.builtIn, s.x, s.w, s.hz, s.rates])).toEqual([['Built-in Screen', true, true, 0, 2560, 120, [60, 120]], ['LG HDR 4K', false, false, 2560, 3840, 60, [30, 60]]]);
  });
  it('sees the same picture on two screens', () => {
    const got = readScreens({ rows: rows[0]!, monitors });
    expect(got.mode).toBe('same');
    expect(got.screens.map((s) => s.name)).toEqual(['Built-in Screen', 'LG HDR 4K']);
  });
  it('sends Windows every screen’s place at once', async () => {
    const { run, calls } = system({ 'powershell.exe': JSON.stringify({ rows, monitors }) });
    await windowsComputer(run).more.setScreen('\\\\.\\DISPLAY2', { main: true });
    expect(calls.at(-1)!.env).toEqual({ LOB_SCREENS: '\\\\.\\DISPLAY1,0,-2560,0,120|\\\\.\\DISPLAY2,1,0,0,60' });
    await expect(windowsComputer(run).more.setScreen('gone', { hz: 60 })).rejects.toThrow('isn’t plugged in');
  });
  it('reads xrandr and a Mac', () => {
    const x = readXrandr('Screen 0: minimum 320 x 200\neDP-1 connected primary 1920x1200+0+0 (normal left) 301mm x 188mm\n   1920x1200     60.00*+  48.00\n   1600x1000     60.00\nHDMI-1 disconnected (normal)\nDP-1 connected 2560x1440+1920+0 (normal) 597mm x 336mm\n   2560x1440     59.95 + 143.97*\n');
    expect(x.map((s) => [s.id, s.main, s.builtIn, s.x, s.hz, s.rates])).toEqual([['eDP-1', true, true, 0, 60, [48, 60]], ['DP-1', false, false, 1920, 144, [60, 144]]]);
    expect(macScreens('{"SPDisplaysDataType":[{"spdisplays_ndrvs":[{"_name":"Color LCD","_spdisplays_displayID":"1","_spdisplays_resolution":"1512 x 982 @ 120.00Hz","spdisplays_main":"spdisplays_yes","spdisplays_connection_type":"spdisplays_internal"}]}]}')[0]).toMatchObject({ name: 'Built-in Screen', main: true, w: 1512, h: 982, hz: 120 });
    expect(macScreens(null)).toEqual([]);
  });
});

describe('sound devices', () => {
  it('tells what each is from its name', () => {
    expect([soundKind('Dana’s AirPods Pro'), soundKind('LG HDR 4K (NVIDIA High Definition Audio)'), soundKind('Speakers (Realtek)'), soundKind('Headset', true)]).toEqual(['headphones', 'monitor', 'speaker', 'mic']);
  });
  it('lists Windows’ outputs and inputs apart, with the one in use marked', async () => {
    const all = [{ id: '{0.0.0.00000000}.{AA}', name: 'Speakers (Realtek(R) Audio)' }, { id: '{0.0.0.00000000}.{bb}', name: 'Headphones (WH-1000XM5)' }, { id: '{0.0.1.00000000}.{cc}', name: 'Microphone (2- Blue Yeti)' }];
    const { run, calls } = system({ 'powershell.exe': JSON.stringify({ out: '{0.0.0.00000000}.{aa}', in: '{0.0.1.00000000}.{cc}', all }) });
    const got = await windowsComputer(run).more.audio();
    expect(got.out.map((d) => [d.name, d.kind, d.on])).toEqual([['Speakers', 'speaker', true], ['WH-1000XM5', 'headphones', false]]);
    expect(got.in).toEqual([{ id: '{0.0.1.00000000}.{cc}', name: 'Blue Yeti', kind: 'mic', on: true }]);
    await windowsComputer(run).more.setAudio('{x}');
    expect(calls.at(-1)!.env).toEqual({ LOB_ID: '{x}' });
  });
  it('reads a Mac’s, and says only System Settings may choose', async () => {
    expect(macSound('{"SPAudioDataType":[{"_items":[{"_name":"MacBook Pro Speakers","coreaudio_device_output":2,"coreaudio_default_audio_output_device":"spaudio_yes"},{"_name":"MacBook Pro Microphone","coreaudio_device_input":1}]}]}')).toMatchObject({ out: [{ on: true, kind: 'speaker' }], in: [{ kind: 'mic', on: false }] });
    await expect(macComputer(system({}).run).more.setAudio('x')).rejects.toThrow('System Settings');
  });
});

describe('power', () => {
  const query = (ac: string, dc: string): string => `GUID du sous-groupe\n  Index minimal possible : 0x00000000\n  Index maximal possible : 0xffffffff\n  Index actuel sur secteur : 0x${ac}\n  Index actuel sur batterie : 0x${dc}\n`;
  it('reads powercfg in any language, for what the computer runs on now', async () => {
    expect(powercfg(query('00000258', '0000012c'))).toEqual({ ac: 600, dc: 300 });
    expect(powercfg('nothing')).toBeNull();
    const raw = { battery: { percent: 82, charging: false, plugged: false, minutes: 402, full: 48000, design: 50000, cycles: 112 }, speed: '961cc777-2547-4f9d-8174-7d86181b8a7a', screen: query('00000258', '0000012c'), sleep: query('00000000', '00000708'), lid: query('00000000', '00000001') };
    expect(await windowsComputer(system({ 'powershell.exe': JSON.stringify(raw) }).run).more.energy()).toEqual({ battery: { percent: 82, charging: false, plugged: false, minutes: 402, health: 96, cycles: 112 }, speed: 'save', screenOff: 5, sleep: 30, lid: 'sleep' });
    expect(await windowsComputer(system({ 'powershell.exe': JSON.stringify({ ...raw, battery: null }) }).run).more.energy()).toMatchObject({ battery: null, screenOff: 10, sleep: 0, lid: null });
  });
  it('changes it plugged in and on battery', async () => {
    const { run, calls } = system({ 'powercfg.exe': '' });
    await windowsComputer(run).more.setEnergy({ screenOff: 5, lid: 'work' });
    expect(calls.map((c) => c.args.join(' '))).toEqual(['/change monitor-timeout-ac 5', '/change monitor-timeout-dc 5', '/setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0', '/setdcvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0', '/setactive SCHEME_CURRENT']);
  });
  it('reads a Mac’s battery', () => {
    expect(macBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t82%; discharging; 6:42 remaining present: true")).toEqual({ percent: 82, charging: false, plugged: false, minutes: 402 });
    expect(macBattery("Now drawing from 'AC Power'")).toBeNull();
  });
});

describe('Bluetooth', () => {
  it('knows a device by its class', () => {
    expect([btKind('AudioVideo', 'Headphones'), btKind('Peripheral', 'PeripheralKeyboard'), btKind('', 'le15/2'), btKind('Phone', 'PhoneSmartPhone'), btKind('Computer', '')]).toEqual(['headphones', 'keyboard', 'mouse', 'phone', 'other']);
  });
  it('lets Windows itself connect and pair, and forgets a device when asked', async () => {
    const { run } = system({ 'powershell.exe': '{"status":"Unpaired"}' });
    await windowsComputer(run).more.bluetoothDo('id', 'forget');
    await expect(windowsComputer(run).more.bluetoothDo('id', 'connect')).rejects.toThrow('Bluetooth settings');
  });
  it('reads a Mac’s and Linux’s devices', async () => {
    expect(macDevices('{"SPBluetoothDataType":[{"device_connected":[{"AirPods":{"device_minorType":"Headphones","device_address":"AA","device_batteryLevelMain":"72%"}}],"device_not_connected":[{"MX":{"device_minorType":"Mouse"}}]}]}')).toEqual([{ id: 'AA', name: 'AirPods', kind: 'headphones', on: true, battery: 72 }, { id: 'MX', name: 'MX', kind: 'mouse', on: false, battery: null }]);
    const { run } = system({ 'bluetoothctl devices Paired': 'Device AA:BB:CC:DD:EE:FF Keyboard K3\n', 'bluetoothctl info': '\tName: Keyboard K3\n\tAlias: Keyboard K3\n\tIcon: input-keyboard\n\tConnected: yes\n\tBattery Percentage: 0x50 (80)\n' });
    expect((await linuxComputer(run).more.bluetooth(false)).mine).toEqual([{ id: 'AA:BB:CC:DD:EE:FF', name: 'Keyboard K3', kind: 'keyboard', on: true, battery: 80 }]);
    await expect(linuxComputer(run).more.bluetoothDo('--help', 'forget')).rejects.toThrow();
  });
});

describe('networks', () => {
  it('names a channel', () => {
    expect([band(2437000), band(5220000), band(6115000), band(900000)]).toEqual(['2.4 GHz · channel 6', '5 GHz · channel 44', '6 GHz · channel 33', null]);
  });
  it('puts what Windows found into words, one VPN or many', async () => {
    const { run } = system({ 'powershell.exe': '{"ip":"192.168.1.42","router":"192.168.1.1","dns":"1.1.1.1","vpns":{"name":"Office","server":"vpn.example.com","on":true},"auth":"Wpa3Sae","khz":5220000,"firewall":true,"shared":0}' });
    expect(await windowsComputer(run).more.network()).toEqual({ ip: '192.168.1.42', router: '192.168.1.1', dns: ['1.1.1.1'], security: 'WPA3 Personal', band: '5 GHz · channel 44', ethernet: null, vpns: [{ name: 'Office', server: 'vpn.example.com', on: true }], canVpn: true, firewall: true, shared: 0 });
  });
  it('says so when Windows has to ask for a VPN’s password', async () => {
    const { run, calls } = system({ 'powershell.exe': '{"on":false}' });
    await expect(windowsComputer(run).more.vpn('on', 'Office"; rm')).rejects.toThrow('name and password');
    expect(calls[0]!.env).toEqual({ LOB_NAME: 'Office"; rm' });
  });
});

describe('printers', () => {
  const raw = { name: 'HP', driver: '', port: 'IP_10.0.0.4', main: true, status: 3, error: 2, offline: false };
  it('says what each needs', () => {
    expect(printerRow(raw, [{ id: 7, printer: 'HP', name: 'Offer.pdf', status: '' }])).toEqual({ id: 'HP', name: 'HP', where: 'On this network', status: 'Ready', bad: false, main: true, jobs: [{ id: '7', name: 'Offer.pdf', status: 'Waiting' }] });
    expect(printerRow({ ...raw, port: 'USB001', error: 4 }, [])).toMatchObject({ where: 'Plugged in with USB', status: 'Out of paper', bad: true });
  });
  it('leaves out the ones that are only a program', async () => {
    const { run } = system({ 'powershell.exe': JSON.stringify({ printers: [raw, { ...raw, name: 'Microsoft Print to PDF', port: 'PORTPROMPT:' }], scanners: { id: 's', name: 'HP Scan' } }) });
    const got = await windowsComputer(run).more.printers();
    expect(got.printers.map((x) => x.name)).toEqual(['HP']);
    expect(got.scanners).toEqual([{ id: 's', name: 'HP Scan' }]);
  });
  it('reads CUPS', () => {
    expect(readCups('printer Office_Printer is idle.  enabled since Mon\nprinter Label disabled since Tue -\nsystem default destination: Office_Printer\ndevice for Office_Printer: ipp://10.0.0.4/ipp/print\ndevice for Label: usb://Zebra/X\n', 'Office_Printer-12 dana 1024 Mon\n')).toEqual([
      { id: 'Office_Printer', name: 'Office Printer', where: 'On this network', status: 'Ready', bad: false, main: true, jobs: [{ id: 'Office_Printer-12', name: 'Job 12', status: 'Waiting' }] },
      { id: 'Label', name: 'Label', where: 'Plugged in with USB', status: 'Not answering', bad: true, main: false, jobs: [] },
    ]);
  });
});

it('describes the computer without the maker’s filler', async () => {
  const { run } = system({ 'powershell.exe': '{"os":"Windows 11 Pro 24H2","cpu":"Intel(R) Core(TM) i7-1185G7 @ 3.00GHz","cores":4,"threads":8,"mhz":2995,"graphics":"Iris Xe","npu":"","wireless":"Intel(R) Wi-Fi 6","serial":"To be filled by O.E.M.","made":"LENOVO 20XW"}' });
  expect(await windowsComputer(run).more.about()).toEqual({ os: 'Windows 11 Pro 24H2', cpu: { name: 'Intel Core i7-1185G7', cores: 4, threads: 8, ghz: 3 }, graphics: ['Iris Xe'], npu: null, wireless: 'Intel(R) Wi-Fi 6', serial: null, made: 'LENOVO 20XW' });
});

it('answers every page on a Linux with none of the tools', async () => {
  const m = linuxComputer(system({}).run).more;
  expect((await m.screens()).screens).toEqual([]);
  expect(await m.audio()).toEqual({ out: [], in: [], canSet: true });
  expect(await m.energy()).toEqual({ battery: null, speed: null, screenOff: null, sleep: null, lid: null });
  expect(await m.bluetooth(false)).toMatchObject({ mine: [], found: [] });
  expect(await m.network()).toMatchObject({ ip: null, vpns: [], canVpn: false, firewall: null });
  expect(await m.printers()).toEqual({ printers: [], scanners: [] });
  expect(await m.people()).toEqual([]);
  expect((await m.about()).os).toBe('Linux');
});
