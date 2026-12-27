/** Linux, through the tools its desktops share: NetworkManager, BlueZ, PipeWire or PulseAudio, brightnessctl and systemd. A missing tool means that control isn't shown. */
import type { WifiNetwork } from '@harness/core';
import { CantDo, level, quietly, run as realRun, type ComputerDriver, type Run } from './run.js';
import { linuxMore } from './linuxMore.js';
import { tidy } from './windows.js';

/** One line of `nmcli -t`: fields split on ":", with "\:" and "\\" standing for themselves. */
export function nmcliFields(line: string): string[] {
  const out = [''];
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i]!;
    if (c === '\\' && i + 1 < line.length) out[out.length - 1] += line[(i += 1)]!;
    else if (c === ':') out.push('');
    else out[out.length - 1] += c;
  }
  return out;
}

const lines = (t: string | null): string[] => (t ?? '').split('\n').filter(Boolean);

export function linuxComputer(run: Run = realRun): ComputerDriver {
  return {
    more: linuxMore(run),
    deviceCheck: null,
    async state() {
      const [radio, active, btShow, btOn, wp, sink, mute, bright] = await Promise.all([
        quietly(run('nmcli', ['-t', '-f', 'WIFI-HW,WIFI', 'radio'])),
        quietly(run('nmcli', ['-t', '-f', 'ACTIVE,SSID', 'device', 'wifi', 'list', '--rescan', 'no'])),
        quietly(run('bluetoothctl', ['show'])),
        quietly(run('bluetoothctl', ['devices', 'Connected'])),
        quietly(run('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@'])),
        quietly(run('pactl', ['get-sink-volume', '@DEFAULT_SINK@'])),
        quietly(run('pactl', ['get-sink-mute', '@DEFAULT_SINK@'])),
        quietly(run('brightnessctl', ['-m', '-c', 'backlight'])),
      ]);
      const [hw, on] = nmcliFields(radio?.trim() ?? '');
      const wpVol = /Volume:\s*([\d.]+)/.exec(wp ?? '')?.[1];
      const paVol = /(\d+)%/.exec(sink ?? '')?.[1];
      const percent = /(\d+)%/.exec(bright ?? '')?.[1];
      return {
        platform: 'linux',
        wifi: hw === 'enabled' ? { on: on === 'enabled', ssid: lines(active).map(nmcliFields).find((f) => f[0] === 'yes')?.[1] || null } : null,
        bluetooth: /Controller/.test(btShow ?? '')
          ? { on: /Powered: yes/.test(btShow!), connected: lines(btOn).flatMap((l) => /^Device \S+ (.+)$/.exec(l)?.[1] ?? []), canSet: true }
          : null,
        sound: wpVol !== undefined ? { level: level(Number(wpVol) * 100), muted: /MUTED/.test(wp!) } : paVol !== undefined ? { level: level(paVol), muted: /yes/.test(mute ?? '') } : null,
        brightness: percent !== undefined ? { level: level(percent) } : null,
      };
    },
    async networks() {
      const [seen, saved] = await Promise.all([
        run('nmcli', ['-t', '-f', 'ACTIVE,SSID,SIGNAL,SECURITY', 'device', 'wifi', 'list', '--rescan', 'yes'], { timeoutMs: 40_000 }),
        quietly(run('nmcli', ['-t', '-f', 'NAME,TYPE', 'connection', 'show'])),
      ]);
      const known = new Set(lines(saved).map(nmcliFields).filter((f) => f[1] === '802-11-wireless').map((f) => f[0]!));
      return tidy(
        lines(seen).map(nmcliFields).map(([active, ssid = '', signal, security = '']): WifiNetwork => ({
          ssid,
          bars: Math.ceil((Number(signal) || 0) / 25),
          secure: security !== '' && security !== '--',
          joined: active === 'yes',
          known: active === 'yes' || known.has(ssid),
        })),
      );
    },
    async join(ssid, password) {
      try {
        if (!password && (await quietly(run('nmcli', ['connection', 'up', 'id', ssid], { timeoutMs: 60_000 }))) !== null) return;
        await run('nmcli', ['device', 'wifi', 'connect', ssid, ...(password ? ['password', password] : [])], { timeoutMs: 60_000 });
      } catch (err) {
        const said = err instanceof Error ? err.message : '';
        if (/secrets were required|password/i.test(said)) throw new CantDo('That password is wrong.');
        if (/no network with ssid/i.test(said)) throw new CantDo('That network is out of range now.');
        throw new CantDo('This computer couldn’t join that network.');
      }
    },
    setWifi: async (on) => void (await run('nmcli', ['radio', 'wifi', on ? 'on' : 'off'])),
    setBluetooth: async (on) => void (await run('bluetoothctl', ['power', on ? 'on' : 'off'])),
    async setSound({ level: to, muted }) {
      const pipewire = (await quietly(run('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@']))) !== null;
      if (to !== undefined) await (pipewire ? run('wpctl', ['set-volume', '@DEFAULT_AUDIO_SINK@', `${level(to)}%`]) : run('pactl', ['set-sink-volume', '@DEFAULT_SINK@', `${level(to)}%`]));
      if (muted !== undefined) await (pipewire ? run('wpctl', ['set-mute', '@DEFAULT_AUDIO_SINK@', muted ? '1' : '0']) : run('pactl', ['set-sink-mute', '@DEFAULT_SINK@', muted ? '1' : '0']));
    },
    /* Never fully dark: a screen at 0 can leave nothing to turn it back up with. */
    setBrightness: async (to) => void (await run('brightnessctl', ['-c', 'backlight', 'set', `${Math.max(1, level(to))}%`])),
    power: async (action) => void (await run('systemctl', [action === 'sleep' ? 'suspend' : action === 'restart' ? 'reboot' : 'poweroff'])),
    async openSettings(page) {
      const names: Record<typeof page, string> = { wifi: 'wifi', bluetooth: 'bluetooth', sound: 'sound', display: 'display', power: 'power', battery: 'power', printers: 'printers', vpn: 'network', firewall: 'network', people: 'user-accounts', reader: 'universal-access', captions: 'universal-access', voice: 'universal-access', language: 'region', apps: 'applications' };
      /* Left running by itself: `run` ends what it starts. */
      if ((await quietly(run('sh', ['-c', 'command -v gnome-control-center >/dev/null || exit 1; setsid gnome-control-center "$0" >/dev/null 2>&1 &', names[page]]))) === null) throw new CantDo('Open your system’s own settings to change this.');
    },
    async screenOff() {
      /* GNOME on Wayland has its own way; the rest take X's. */
      const gnome = ['--session', '--dest', 'org.gnome.ScreenSaver', '--object-path', '/org/gnome/ScreenSaver', '--method', 'org.gnome.ScreenSaver.SetActive', 'true'];
      if ((await quietly(run('xset', ['dpms', 'force', 'off']))) === null && (await quietly(run('gdbus', ['call', ...gnome]))) === null) throw new CantDo('This computer doesn’t let LobstackOS turn its screen off.');
    },
    async switchPerson() {
      for (const [file, ...args] of [['gdmflexiserver'], ['dm-tool', 'switch-to-greeter'], ['loginctl', 'lock-session']] as const) if ((await quietly(run(file, args))) !== null) return;
      throw new CantDo('Log out of this computer to let somebody else log in.');
    },
    async checkPerson() {
      throw new CantDo('This computer has no check LobstackOS can ask for.');
    },
  };
}
