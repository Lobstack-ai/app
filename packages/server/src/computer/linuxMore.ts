/** Linux, for the pages of Settings, through the tools its desktops share. A tool that isn't there leaves its part out. */
import type { AudioDevice, BluetoothDevice, PowerSpeed, Screen } from '@harness/core';
import { cups } from './cups.js';
import { nmcliFields } from './linux.js';
import { arrange, soundKind, type ComputerMore } from './more.js';
import { CantDo, quietly, type Run } from './run.js';

const lines = (t: string | null): string[] => (t ?? '').split('\n').filter(Boolean);
const field = (t: string | null, name: string): string | null => new RegExp(`^\\s*${name}\\s*[:=]\\s*(.+)$`, 'm').exec(t ?? '')?.[1]?.trim().replace(/^"|"$/g, '') ?? null;

/** `xrandr --query`. */
export function readXrandr(text: string): Screen[] {
  const out: Screen[] = [];
  for (const block of text.split(/^(?=\S+ (?:connected|disconnected))/m)) {
    const h = /^(\S+) connected (primary )?(\d+)x(\d+)\+(-?\d+)\+(-?\d+)/.exec(block);
    if (!h) continue;
    const mode = block.split('\n').find((l) => l.includes('*')) ?? '';
    const builtIn = /^(eDP|LVDS|DSI)/i.test(h[1]!);
    out.push({
      id: h[1]!,
      name: builtIn ? 'Built-in Screen' : h[1]!,
      main: Boolean(h[2]),
      builtIn,
      w: Number(h[3]),
      h: Number(h[4]),
      x: Number(h[5]),
      y: Number(h[6]),
      hz: Math.round(Number(/([\d.]+)\*/.exec(mode)?.[1] ?? 60)),
      rates: [...new Set([...mode.replace(/^\s*\S+/, '').matchAll(/([\d.]+)/g)].map((m) => Math.round(Number(m[1]))))].sort((a, b) => a - b),
    });
  }
  if (out.length > 0 && !out.some((s) => s.main)) out[0]!.main = true;
  return out;
}

const BT_ICON: Record<string, BluetoothDevice['kind']> = { 'audio-headphones': 'headphones', 'audio-headset': 'headphones', 'audio-card': 'speaker', 'input-keyboard': 'keyboard', 'input-mouse': 'mouse', phone: 'phone' };
export function readBtInfo(id: string, text: string): BluetoothDevice {
  return { id, name: field(text, 'Alias') ?? field(text, 'Name') ?? id, kind: BT_ICON[field(text, 'Icon') ?? ''] ?? 'other', on: /Connected: yes/.test(text), battery: Number(/Battery Percentage: .*\((\d+)\)/.exec(text)?.[1]) || null };
}

const SPEED: Record<PowerSpeed, string> = { save: 'power-saver', auto: 'balanced', full: 'performance' };
const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/i;

export function linuxMore(run: Run): ComputerMore {
  const gsettings = (...a: string[]): Promise<string | null> => quietly(run('gsettings', a));
  const printing = cups(run, '/usr/share/cups/data/default-testpage.pdf');
  const sound = async (what: 'sinks' | 'sources', now: string | null): Promise<AudioDevice[]> => {
    try {
      const all = JSON.parse((await quietly(run('pactl', ['-f', 'json', 'list', what]))) ?? '[]') as { name: string; description: string }[];
      return all.filter((d) => !d.name.endsWith('.monitor')).map((d) => ({ id: d.name, name: d.description, kind: soundKind(d.description, what === 'sources'), on: d.name === now }));
    } catch {
      return [];
    }
  };
  const screens = async (): ReturnType<ComputerMore['screens']> => {
    const got = readXrandr((await quietly(run('xrandr', ['--query']))) ?? '');
    /* On Wayland the names are XWAYLAND0 and nothing set there sticks. */
    const own = got.length > 0 && !got.some((s) => /^XWAYLAND/i.test(s.id));
    return { screens: got, mode: got.length > 1 && got.every((s) => s.x === got[0]!.x && s.y === got[0]!.y) ? 'same' : 'more', canSet: own };
  };
  return {
    async about() {
      const [os, cpu, pci, nm] = await Promise.all([quietly(run('cat', ['/etc/os-release'])), quietly(run('lscpu', [])), quietly(run('lspci', [])), quietly(run('hostnamectl', []))]);
      const cores = Number(field(cpu, 'Core\\(s\\) per socket') ?? 0) * Number(field(cpu, 'Socket\\(s\\)') ?? 1);
      const mhz = Number(field(cpu, 'CPU max MHz') ?? 0);
      return {
        os: field(os, 'PRETTY_NAME') ?? 'Linux',
        cpu: field(cpu, 'Model name') ? { name: field(cpu, 'Model name')!.replace(/\((R|TM)\)/g, ''), cores, threads: Number(field(cpu, 'CPU\\(s\\)') ?? 0), ghz: mhz ? Math.round(mhz / 100) / 10 : null } : null,
        graphics: lines(pci).flatMap((l) => /(?:VGA compatible|3D|Display) controller: (.+?)(?: \(rev|$)/.exec(l)?.[1] ?? []),
        npu: null,
        wireless: lines(pci).map((l) => /(?:Network controller|Wireless).*?: (.+?)(?: \(rev|$)/.exec(l)?.[1]).find(Boolean) ?? null,
        serial: null,
        made: [field(nm, 'Hardware Vendor'), field(nm, 'Hardware Model')].filter(Boolean).join(' ') || null,
      };
    },
    screens,
    async setScreen(id, change) {
      const now = await screens();
      if (!now.canSet) throw new CantDo('This desktop lets only its own settings move screens.');
      await run('xrandr', arrange(now.screens, id, change).flatMap((s) => ['--output', s.id, '--pos', `${s.x}x${s.y}`, ...(s.main ? ['--primary'] : []), ...(s.id === id && change.hz ? ['--mode', `${s.w}x${s.h}`, '--rate', String(change.hz)] : [])]));
    },
    async screenMode(mode) {
      const now = await screens();
      if (!now.canSet) throw new CantDo('This desktop lets only its own settings do that.');
      const main = now.screens.find((s) => s.main)!;
      await run('xrandr', now.screens.filter((s) => s !== main).flatMap((s) => ['--output', s.id, '--auto', mode === 'same' ? '--same-as' : '--right-of', main.id]));
    },
    async audio() {
      const info = await quietly(run('pactl', ['info']));
      return { out: await sound('sinks', field(info, 'Default Sink')), in: await sound('sources', field(info, 'Default Source')), canSet: true };
    },
    async setAudio(id) {
      const out = (await sound('sinks', null)).some((d) => d.id === id);
      await run('pactl', [out ? 'set-default-sink' : 'set-default-source', id]);
    },
    async energy() {
      const [bat, speed, idle, acSleep, lid] = await Promise.all([quietly(run('upower', ['-i', '/org/freedesktop/UPower/devices/battery_BAT0'])), quietly(run('powerprofilesctl', ['get'])), gsettings('get', 'org.gnome.desktop.session', 'idle-delay'), gsettings('get', 'org.gnome.settings-daemon.plugins.power', 'sleep-inactive-ac-timeout'), gsettings('get', 'org.gnome.settings-daemon.plugins.power', 'sleep-inactive-battery-timeout')]);
      const pct = /percentage:\s*(\d+)%/.exec(bat ?? '')?.[1];
      const state = field(bat, 'state') ?? '';
      const left = /time to empty:\s*([\d.]+) (hours|minutes)/.exec(bat ?? '');
      const plugged = state !== 'discharging';
      const mins = (v: string | null): number | null => (v === null ? null : Math.round(Number(/(\d+)\s*$/.exec(v.trim())?.[1] ?? 0) / 60));
      return {
        battery: pct ? { percent: Number(pct), charging: state === 'charging', plugged, minutes: left ? Math.round(Number(left[1]) * (left[2] === 'hours' ? 60 : 1)) : null, health: Math.round(Number(field(bat, 'capacity')?.replace('%', ''))) || null, cycles: Number(field(bat, 'charge-cycles')) || null } : null,
        speed: speed ? ((Object.keys(SPEED) as PowerSpeed[]).find((k) => SPEED[k] === speed.trim()) ?? 'auto') : null,
        screenOff: mins(idle),
        sleep: mins(pct && !plugged ? lid : acSleep),
        lid: null,
      };
    },
    async setEnergy(c) {
      if (c.lid) throw new CantDo('This desktop lets only its own settings change the lid.');
      if (c.speed) await run('powerprofilesctl', ['set', SPEED[c.speed]]);
      if (c.screenOff !== undefined) await run('gsettings', ['set', 'org.gnome.desktop.session', 'idle-delay', `uint32 ${c.screenOff * 60}`]);
      if (c.sleep !== undefined) {
        for (const on of ['ac', 'battery']) {
          await run('gsettings', ['set', 'org.gnome.settings-daemon.plugins.power', `sleep-inactive-${on}-timeout`, String(c.sleep * 60)]);
          await run('gsettings', ['set', 'org.gnome.settings-daemon.plugins.power', `sleep-inactive-${on}-type`, c.sleep ? "'suspend'" : "'nothing'"]);
        }
      }
    },
    awake: { file: 'systemd-inhibit', args: ['--what=sleep:idle', '--who=LobstackOS', '--why=Agents are working', 'tail', `--pid=${process.pid}`, '-f', '/dev/null'] },
    async bluetooth(look) {
      if (look) await quietly(run('bluetoothctl', ['--timeout', '8', 'scan', 'on'], { timeoutMs: 15_000 }));
      const ids = (t: string | null): string[] => lines(t).flatMap((l) => /^Device (\S+)/.exec(l)?.[1] ?? []);
      const [paired, all] = await Promise.all([quietly(run('bluetoothctl', ['devices', 'Paired'])), look ? quietly(run('bluetoothctl', ['devices'])) : null]);
      const mine = ids(paired);
      const info = async (id: string): Promise<BluetoothDevice> => readBtInfo(id, (await quietly(run('bluetoothctl', ['info', id]))) ?? '');
      const found = await Promise.all(ids(all).filter((id) => !mine.includes(id)).slice(0, 30).map(info));
      return { mine: await Promise.all(mine.map(info)), found: found.filter((d) => d.name !== d.id && !/^[0-9A-F]{2}(-[0-9A-F]{2}){5}$/i.test(d.name)), can: { connect: true, forget: true, pair: true } };
    },
    async bluetoothDo(id, what) {
      if (!MAC.test(id)) throw new CantDo('That device isn’t there any more.');
      if (what === 'pair') await run('bluetoothctl', ['trust', id]).then(() => run('bluetoothctl', ['--agent', 'NoInputNoOutput', 'pair', id], { timeoutMs: 40_000 }));
      await run('bluetoothctl', [what === 'forget' ? 'remove' : what === 'disconnect' ? 'disconnect' : 'connect', id], { timeoutMs: 30_000 });
    },
    async network() {
      const [dev, wifi, cons, fw, share] = await Promise.all([quietly(run('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE', 'device'])), quietly(run('nmcli', ['-t', '-f', 'ACTIVE,SSID,CHAN,FREQ,SECURITY', 'device', 'wifi', 'list', '--rescan', 'no'])), quietly(run('nmcli', ['-t', '-f', 'NAME,TYPE,ACTIVE', 'connection', 'show'])), quietly(run('systemctl', ['is-active', 'ufw', 'firewalld'])), quietly(run('net', ['usershare', 'list']))]);
      const devices = lines(dev).map(nmcliFields);
      const on = devices.find((d) => d[2]?.startsWith('connected') && (d[1] === 'wifi' || d[1] === 'ethernet'));
      const ip = on ? await quietly(run('nmcli', ['-t', '-f', 'IP4.ADDRESS,IP4.GATEWAY,IP4.DNS', 'device', 'show', on[0]!])) : null;
      const got = (k: string): string[] => lines(ip).map(nmcliFields).filter((f) => f[0]!.startsWith(k)).map((f) => f[1]!).filter(Boolean);
      const w = lines(wifi).map(nmcliFields).find((f) => f[0] === 'yes');
      const mhz = Number(/\d+/.exec(w?.[3] ?? '')?.[0] ?? 0);
      const wire = devices.find((d) => d[1] === 'ethernet');
      return {
        ip: got('IP4.ADDRESS')[0]?.split('/')[0] ?? null,
        router: got('IP4.GATEWAY')[0] ?? null,
        dns: got('IP4.DNS'),
        security: w?.[4] || null,
        band: mhz ? `${mhz < 3000 ? '2.4' : mhz < 5925 ? '5' : '6'} GHz · channel ${w![2]}` : null,
        ethernet: wire ? { on: wire[2]!.startsWith('connected'), name: wire[0]! } : null,
        vpns: lines(cons).map(nmcliFields).filter((f) => f[1] === 'vpn' || f[1] === 'wireguard').map((f) => ({ name: f[0]!, server: null, on: f[2] === 'yes' })),
        canVpn: cons !== null,
        firewall: fw === null ? null : lines(fw).includes('active'),
        shared: share === null ? null : lines(share).length,
      };
    },
    async networkDo(ssid, what) {
      await run('nmcli', ['connection', what === 'leave' ? 'down' : 'delete', 'id', ssid]);
    },
    async vpn(what, name) {
      if (what === 'add') throw new CantDo('This desktop adds a VPN from its own settings, where it asks what kind it is.');
      await run('nmcli', ['connection', what === 'on' ? 'up' : what === 'off' ? 'down' : 'delete', 'id', name], { timeoutMs: 60_000 });
    },
    async printers() {
      const scan = await quietly(run('scanimage', ['-f', '%d\t%v %m%n'], { timeoutMs: 20_000 }));
      return { printers: await printing.list(), scanners: lines(scan).map((l) => l.split('\t')).filter((l) => l.length === 2).map(([id, name]) => ({ id: id!, name: name! })) };
    },
    printer: printing.printer,
    addPrinter: printing.addPrinter,
    print: printing.print,
    async scan(id, color, to) {
      await run('scanimage', ['-d', id, '--format=jpeg', '--resolution=200', `--mode=${color ? 'Color' : 'Gray'}`, '-o', to], { timeoutMs: 170_000 });
    },
    async people() {
      const [users, sudo, wheel, me] = await Promise.all([quietly(run('getent', ['passwd'])), quietly(run('getent', ['group', 'sudo'])), quietly(run('getent', ['group', 'wheel'])), quietly(run('id', ['-un']))]);
      const boss = new Set([sudo, wheel].flatMap((g) => (g?.trim().split(':')[3] ?? '').split(',')));
      return lines(users).map((l) => l.split(':')).filter((u) => Number(u[2]) >= 1000 && Number(u[2]) < 60_000 && u[0] !== me?.trim() && !/nologin|false$/.test(u[6] ?? '')).map((u) => ({ name: u[4]?.split(',')[0] || u[0]!, admin: boss.has(u[0]!) }));
    },
    async ease() {
      const read = async (path: string, key: string): Promise<boolean | null> => {
        const v = await gsettings('get', path, key);
        return v === null ? null : v.trim() === 'true';
      };
      return { sticky: await read('org.gnome.desktop.a11y.keyboard', 'stickykeys-enable'), slow: await read('org.gnome.desktop.a11y.keyboard', 'slowkeys-enable'), mono: null, balance: null };
    },
    async setEase(c) {
      if (c.mono !== undefined || c.balance !== undefined) throw new CantDo('This desktop lets only its own settings change that.');
      if (c.sticky !== undefined) await run('gsettings', ['set', 'org.gnome.desktop.a11y.keyboard', 'stickykeys-enable', String(c.sticky)]);
      if (c.slow !== undefined) await run('gsettings', ['set', 'org.gnome.desktop.a11y.keyboard', 'slowkeys-enable', String(c.slow)]);
    },
  };
}
