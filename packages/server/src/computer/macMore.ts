/** macOS, for the pages of Settings. Most of it Apple lets a program read and only System Settings change. */
import type { AudioDevice, BluetoothDevice, Screen } from '@harness/core';
import { cups } from './cups.js';
import { soundKind, type ComputerMore } from './more.js';
import { CantDo, quietly, type Run } from './run.js';

type Row = Record<string, unknown>;
const rows = (json: string | null, key: string): Row[] => {
  try {
    return ((JSON.parse(json ?? '') as Record<string, Row[]>)[key] ?? []).flatMap((r) => (Array.isArray(r['_items']) ? (r['_items'] as Row[]) : [r]));
  } catch {
    return [];
  }
};
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const no = (what: string) => (): Promise<never> => Promise.reject(new CantDo(`macOS lets only System Settings ${what}.`));

/** `system_profiler SPDisplaysDataType -json`. It says how big each screen is, not where it sits. */
export function macScreens(json: string | null): Screen[] {
  let x = 0;
  return rows(json, 'SPDisplaysDataType')
    .flatMap((g) => (g['spdisplays_ndrvs'] as Row[] | undefined) ?? [])
    .map((d, i): Screen => {
      const m = /(\d+) x (\d+)(?: @ ([\d.]+))?/.exec(String(d['_spdisplays_resolution'] ?? ''));
      const [w, h, hz] = [Number(m?.[1] ?? 0), Number(m?.[2] ?? 0), Math.round(Number(m?.[3] ?? 60))];
      const builtIn = d['spdisplays_connection_type'] === 'spdisplays_internal';
      const s = { id: String(d['_spdisplays_displayID'] ?? i), name: builtIn ? 'Built-in Screen' : (text(d['_name']) ?? `Screen ${i + 1}`), main: d['spdisplays_main'] === 'spdisplays_yes', builtIn, x, y: 0, w, h, hz, rates: [hz] };
      x += w;
      return s;
    });
}

export function macSound(json: string | null): { out: AudioDevice[]; in: AudioDevice[] } {
  const all = rows(json, 'SPAudioDataType');
  const of = (key: string, on: string, input: boolean): AudioDevice[] => all.filter((d) => d[key] !== undefined).map((d) => ({ id: String(d['_name']), name: String(d['_name']), kind: soundKind(String(d['_name']), input), on: d[on] === 'spaudio_yes' }));
  return { out: of('coreaudio_device_output', 'coreaudio_default_audio_output_device', false), in: of('coreaudio_device_input', 'coreaudio_default_audio_input_device', true) };
}

const BT_KIND = (t: string): BluetoothDevice['kind'] => (/head/i.test(t) ? 'headphones' : /keyboard/i.test(t) ? 'keyboard' : /mouse|trackpad/i.test(t) ? 'mouse' : /speaker/i.test(t) ? 'speaker' : /phone/i.test(t) ? 'phone' : 'other');
export function macDevices(json: string | null): BluetoothDevice[] {
  const b = rows(json, 'SPBluetoothDataType')[0] ?? {};
  const of = (key: string, on: boolean): BluetoothDevice[] =>
    ((b[key] as Record<string, Row>[] | undefined) ?? []).flatMap((d) => Object.entries(d)).map(([name, v]) => ({ id: String(v['device_address'] ?? name), name, kind: BT_KIND(String(v['device_minorType'] ?? '')), on, battery: Number.parseInt(String(v['device_batteryLevelMain'] ?? v['device_batteryLevelLeft'] ?? ''), 10) || null }));
  return [...of('device_connected', true), ...of('device_not_connected', false)];
}

/** `pmset -g batt` and `pmset -g custom`. */
export function macBattery(batt: string | null): { percent: number; charging: boolean; plugged: boolean; minutes: number | null } | null {
  const pct = /(\d+)%/.exec(batt ?? '')?.[1];
  if (!pct) return null;
  const left = /(\d+):(\d+) remaining/.exec(batt!);
  const plugged = /AC Power/.test(batt!);
  return { percent: Number(pct), charging: /; charging;/.test(batt!), plugged, minutes: !plugged && left ? Number(left[1]) * 60 + Number(left[2]) : null };
}
const pm = (custom: string | null, key: string, battery: boolean): number | null => {
  const [onBattery = '', onPower = ''] = (custom ?? '').split(/AC Power:/);
  const v = new RegExp(`^\\s*${key}\\s+(\\d+)`, 'm').exec(battery ? onBattery : onPower || onBattery)?.[1];
  return v === undefined ? null : Number(v);
};

export function macMore(run: Run, port: () => Promise<string | null>): ComputerMore {
  const profile = (kind: string): Promise<string | null> => quietly(run('system_profiler', [kind, '-json'], { timeoutMs: 40_000 }));
  const printing = cups(run, '/System/Library/Frameworks/ApplicationServices.framework/Frameworks/PrintCore.framework/Resources/Printer Test Page.pdf');
  return {
    async about() {
      const [ver, chip, hard, gpu, cores] = await Promise.all([quietly(run('sw_vers', ['-productVersion'])), quietly(run('sysctl', ['-n', 'machdep.cpu.brand_string'])), profile('SPHardwareDataType'), profile('SPDisplaysDataType'), quietly(run('sysctl', ['-n', 'hw.physicalcpu', 'hw.logicalcpu']))]);
      const h = rows(hard, 'SPHardwareDataType')[0] ?? {};
      const [physical = 0, logical = 0] = (cores ?? '').trim().split('\n').map(Number);
      return {
        os: `macOS ${ver?.trim() ?? ''}`.trim(),
        cpu: chip ? { name: chip.trim(), cores: physical, threads: logical, ghz: null } : null,
        graphics: rows(gpu, 'SPDisplaysDataType').flatMap((g) => text(g['sppci_model']) ?? []),
        npu: /^Apple/.test(chip ?? '') ? 'Apple Neural Engine' : null,
        wireless: (await port()) ? 'Wi-Fi and Bluetooth' : null,
        serial: text(h['serial_number']),
        made: ['Apple', text(h['machine_name'])].filter(Boolean).join(' '),
      };
    },
    async screens() {
      return { screens: macScreens(await profile('SPDisplaysDataType')), mode: 'more', canSet: false };
    },
    setScreen: no('move screens'),
    screenMode: no('change what each screen shows'),
    async audio() {
      return { ...macSound(await profile('SPAudioDataType')), canSet: false };
    },
    setAudio: no('choose where sound plays'),
    async energy() {
      const [batt, custom, power] = await Promise.all([quietly(run('pmset', ['-g', 'batt'])), quietly(run('pmset', ['-g', 'custom'])), profile('SPPowerDataType')]);
      const b = macBattery(batt);
      const health = rows(power, 'SPPowerDataType').map((r) => r['sppower_battery_health_info'] as Row | undefined).find(Boolean);
      const low = pm(custom, 'lowpowermode', b !== null && !b.plugged);
      const onBattery = b !== null && !b.plugged;
      return {
        battery: b ? { ...b, health: Number.parseInt(String(health?.['sppower_battery_health_maximum_capacity'] ?? ''), 10) || null, cycles: Number(health?.['sppower_battery_cycle_count']) || null } : null,
        speed: low === null ? null : low ? 'save' : 'auto',
        screenOff: pm(custom, 'displaysleep', onBattery),
        sleep: pm(custom, 'sleep', onBattery),
        lid: b ? 'sleep' : null,
      };
    },
    setEnergy: no('change power'),
    awake: { file: 'caffeinate', args: ['-i', '-w', String(process.pid)] },
    async bluetooth() {
      return { mine: macDevices(await profile('SPBluetoothDataType')), found: [], can: { connect: false, forget: false, pair: false } };
    },
    bluetoothDo: no('connect, pair or forget devices'),
    async network() {
      const route = await quietly(run('route', ['-n', 'get', 'default']));
      const dev = /interface: (\S+)/.exec(route ?? '')?.[1] ?? null;
      const [ip, dns, nc, fw, ports, shared] = await Promise.all([dev ? quietly(run('ipconfig', ['getifaddr', dev])) : null, quietly(run('scutil', ['--dns'])), quietly(run('scutil', ['--nc', 'list'])), quietly(run('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate'])), quietly(run('networksetup', ['-listallhardwareports'])), quietly(run('sharing', ['-l']))]);
      const wire = /Hardware Port: (?:.*Ethernet|.*LAN)[^\n]*\nDevice: (\S+)/.exec(ports ?? '')?.[1];
      return {
        ip: ip?.trim() || null,
        router: /gateway: (\S+)/.exec(route ?? '')?.[1] ?? null,
        dns: [...new Set([...(dns ?? '').matchAll(/nameserver\[\d+\] : (\S+)/g)].map((m) => m[1]!))].slice(0, 3),
        security: null,
        band: null,
        ethernet: wire ? { on: wire === dev, name: 'Ethernet' } : null,
        vpns: [...(nc ?? '').matchAll(/^\*\s+\((\w[^)]*)\).*?"([^"]+)"/gm)].map((m) => ({ name: m[2]!, server: null, on: m[1] === 'Connected' })),
        canVpn: false,
        firewall: fw ? /enabled/i.test(fw) : null,
        shared: shared ? [...shared.matchAll(/^name:/gm)].length : null,
      };
    },
    async networkDo(ssid, what) {
      const p = await port();
      if (!p) throw new CantDo('This computer has no Wi-Fi.');
      if (what === 'leave') throw new CantDo('macOS lets only its own menu leave a network.');
      await run('networksetup', ['-removepreferredwirelessnetwork', p, ssid]);
    },
    async vpn(what, name) {
      if (what === 'add' || what === 'remove') throw new CantDo('macOS lets only System Settings add or remove a VPN.');
      await run('scutil', ['--nc', what === 'on' ? 'start' : 'stop', name]);
    },
    async printers() {
      return { printers: await printing.list(), scanners: [] };
    },
    printer: printing.printer,
    addPrinter: printing.addPrinter,
    print: printing.print,
    scan: no('scan. Image Capture can too'),
    async people() {
      const [users, admins, names, me] = await Promise.all([quietly(run('dscl', ['.', '-list', '/Users', 'UniqueID'])), quietly(run('dscl', ['.', '-read', '/Groups/admin', 'GroupMembership'])), quietly(run('dscl', ['.', '-list', '/Users', 'RealName'])), quietly(run('id', ['-un']))]);
      const real = new Map([...(names ?? '').matchAll(/^(\S+)\s+(.+)$/gm)].map((m) => [m[1]!, m[2]!.trim()]));
      const boss = new Set((admins ?? '').split(/\s+/));
      return [...(users ?? '').matchAll(/^(\S+)\s+(\d+)$/gm)].filter((m) => Number(m[2]) >= 501 && Number(m[2]) < 60_000 && m[1] !== me?.trim()).map((m) => ({ name: real.get(m[1]!) ?? m[1]!, admin: boss.has(m[1]!) }));
    },
    async ease() {
      const read = async (key: string): Promise<boolean | null> => {
        const v = await quietly(run('defaults', ['read', 'com.apple.universalaccess', key]));
        return v === null ? null : v.trim() === '1';
      };
      return { sticky: await read('stickyKey'), slow: await read('slowKey'), mono: await read('stereoAsMono'), balance: null };
    },
    setEase: no('change this'),
  };
}
