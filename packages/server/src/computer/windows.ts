/**
 * Windows, through what Windows already has: its WinRT radio, Wi-Fi and
 * Windows Hello classes and its audio interface, all from PowerShell 5.1,
 * which every Windows 10 and 11 has. Nothing to install and nothing read from
 * text that changes with the language Windows is in.
 *
 * Each script answers one line of JSON. Values go in through the environment
 * (`$env:LOB_*`), never into the script's text.
 */
import type { ComputerState, PowerAction, SystemSettingsPage, WifiNetwork } from '@harness/core';
import { windowsMore } from './windowsMore.js';
import { CantDo, level, quietly, run as realRun, type ComputerDriver, type Run } from './run.js';

const HEAD = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asOp = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$asAct = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Wait-Op($op, $type) { $t = $asOp.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
function Wait-Act($op) { $t = $asAct.Invoke($null, @($op)); $t.Wait(-1) | Out-Null }
`;

const RADIOS = `[Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioAccessStatus, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioState, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null
Wait-Op ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null
$radios = @(Wait-Op ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]))
`;

/** The default speaker's volume, through Windows' own audio interface. */
const AUDIO = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume { int a(); int b(); int c(); int d();
  int SetMasterVolumeLevelScalar(float level, Guid ctx); int e();
  int GetMasterVolumeLevelScalar(out float level); int f(); int g(); int h(); int i();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, Guid ctx); int GetMute(out bool mute); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }
public static class LobAudio {
  static IAudioEndpointVolume V() { IMMDevice d; Marshal.ThrowExceptionForHR(((IMMDeviceEnumerator)new MMDeviceEnumerator()).GetDefaultAudioEndpoint(0, 1, out d));
    var id = typeof(IAudioEndpointVolume).GUID; object o; Marshal.ThrowExceptionForHR(d.Activate(ref id, 23, IntPtr.Zero, out o)); return (IAudioEndpointVolume)o; }
  public static float Level { get { float f; Marshal.ThrowExceptionForHR(V().GetMasterVolumeLevelScalar(out f)); return f; } set { Marshal.ThrowExceptionForHR(V().SetMasterVolumeLevelScalar(value, Guid.Empty)); } }
  public static bool Mute { get { bool m; Marshal.ThrowExceptionForHR(V().GetMute(out m)); return m; } set { Marshal.ThrowExceptionForHR(V().SetMute(value, Guid.Empty)); } }
}
'@
`;

const WIFI = `[Windows.Devices.WiFi.WiFiAdapter, Windows.Devices.WiFi, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.WiFi.WiFiAccessStatus, Windows.Devices.WiFi, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.WiFi.WiFiConnectionResult, Windows.Devices.WiFi, ContentType = WindowsRuntime] | Out-Null
[Windows.Security.Credentials.PasswordCredential, Windows.Security.Credentials, ContentType = WindowsRuntime] | Out-Null
[Windows.Networking.Connectivity.ConnectionProfile, Windows.Networking.Connectivity, ContentType = WindowsRuntime] | Out-Null
$access = Wait-Op ([Windows.Devices.WiFi.WiFiAdapter]::RequestAccessAsync()) ([Windows.Devices.WiFi.WiFiAccessStatus])
if ("$access" -ne 'Allowed') { throw 'LOB_WIFI_PRIVACY' }
$adapters = @(Wait-Op ([Windows.Devices.WiFi.WiFiAdapter]::FindAllAdaptersAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.WiFi.WiFiAdapter]]))
if ($adapters.Count -eq 0) { throw 'LOB_WIFI_NONE' }
$wifi = $adapters[0]
`;

export const SCRIPTS = {
  state: `${HEAD}$o = @{ wifi = $null; bluetooth = $null; sound = $null; brightness = $null }
try { ${RADIOS}
  $w = $radios | Where-Object { "$($_.Kind)" -eq 'WiFi' } | Select-Object -First 1
  if ($w) { $ssid = $null
    try { [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType = WindowsRuntime] | Out-Null
      foreach ($p in [Windows.Networking.Connectivity.NetworkInformation]::GetConnectionProfiles()) { if ($p.IsWlanConnectionProfile -and "$($p.GetNetworkConnectivityLevel())" -ne 'None') { $ssid = $p.WlanConnectionProfileDetails.GetConnectedSsid(); if (-not $ssid) { $ssid = $p.ProfileName } } } } catch {}
    $o.wifi = @{ on = ("$($w.State)" -eq 'On'); ssid = $ssid } }
  $b = $radios | Where-Object { "$($_.Kind)" -eq 'Bluetooth' } | Select-Object -First 1
  if ($b) { $names = @()
    try { [Windows.Devices.Bluetooth.BluetoothDevice, Windows.Devices.Bluetooth, ContentType = WindowsRuntime] | Out-Null
      [Windows.Devices.Bluetooth.BluetoothConnectionStatus, Windows.Devices.Bluetooth, ContentType = WindowsRuntime] | Out-Null
      [Windows.Devices.Enumeration.DeviceInformation, Windows.Devices.Enumeration, ContentType = WindowsRuntime] | Out-Null
      [Windows.Devices.Enumeration.DeviceInformationCollection, Windows.Devices.Enumeration, ContentType = WindowsRuntime] | Out-Null
      $q = [Windows.Devices.Bluetooth.BluetoothDevice]::GetDeviceSelectorFromConnectionStatus([Windows.Devices.Bluetooth.BluetoothConnectionStatus]::Connected)
      foreach ($d in (Wait-Op ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($q)) ([Windows.Devices.Enumeration.DeviceInformationCollection]))) { $names += "$($d.Name)" } } catch {}
    $o.bluetooth = @{ on = ("$($b.State)" -eq 'On'); connected = $names } }
} catch {}
try { ${AUDIO} $o.sound = @{ level = [Math]::Round([LobAudio]::Level * 100); muted = [LobAudio]::Mute } } catch {}
try { $m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object -First 1; if ($m) { $o.brightness = @{ level = [int]$m.CurrentBrightness } } } catch {}
$o | ConvertTo-Json -Compress -Depth 5
`,
  networks: `${HEAD}${WIFI}Wait-Act ($wifi.ScanAsync())
$now = $null; try { $p = Wait-Op ($wifi.NetworkAdapter.GetConnectedProfileAsync()) ([Windows.Networking.Connectivity.ConnectionProfile]); if ($p -and $p.IsWlanConnectionProfile) { $now = $p.WlanConnectionProfileDetails.GetConnectedSsid() } } catch {}
$list = @($wifi.NetworkReport.AvailableNetworks | Where-Object { $_.Ssid } | ForEach-Object { @{ ssid = $_.Ssid; bars = [int]$_.SignalBars; secure = ("$($_.SecuritySettings.NetworkAuthenticationType)" -notin @('Open80211', 'None', 'Unknown')); joined = ($_.Ssid -eq $now) } })
$saved = @(); try { $dir = Join-Path $env:ProgramData 'Microsoft\\Wlansvc\\Profiles\\Interfaces'; Get-ChildItem $dir -Recurse -Filter *.xml -ErrorAction Stop | ForEach-Object { $saved += ([xml](Get-Content $_.FullName)).WLANProfile.SSIDConfig.SSID.name } } catch {}
@{ networks = $list; saved = $saved } | ConvertTo-Json -Compress -Depth 5
`,
  join: `${HEAD}${WIFI}Wait-Act ($wifi.ScanAsync())
$net = $wifi.NetworkReport.AvailableNetworks | Where-Object { $_.Ssid -eq $env:LOB_SSID } | Sort-Object SignalBars -Descending | Select-Object -First 1
if (-not $net) { throw 'LOB_WIFI_GONE' }
$keep = [Windows.Devices.WiFi.WiFiReconnectionKind]::Automatic
if ($env:LOB_PASSWORD) { $c = New-Object Windows.Security.Credentials.PasswordCredential; $c.Password = $env:LOB_PASSWORD; $r = Wait-Op ($wifi.ConnectAsync($net, $keep, $c)) ([Windows.Devices.WiFi.WiFiConnectionResult]) }
else { $r = Wait-Op ($wifi.ConnectAsync($net, $keep)) ([Windows.Devices.WiFi.WiFiConnectionResult]) }
@{ status = "$($r.ConnectionStatus)" } | ConvertTo-Json -Compress
`,
  radio: `${HEAD}${RADIOS}$r = $radios | Where-Object { "$($_.Kind)" -eq $env:LOB_KIND } | Select-Object -First 1
if (-not $r) { throw 'LOB_RADIO_NONE' }
$s = Wait-Op ($r.SetStateAsync([Windows.Devices.Radios.RadioState]$env:LOB_STATE)) ([Windows.Devices.Radios.RadioAccessStatus])
@{ status = "$s" } | ConvertTo-Json -Compress
`,
  sound: `$ErrorActionPreference = 'Stop'
${AUDIO}if ($env:LOB_LEVEL) { [LobAudio]::Level = [float]([double]::Parse($env:LOB_LEVEL, [Globalization.CultureInfo]::InvariantCulture) / 100) }
if ($env:LOB_MUTED) { [LobAudio]::Mute = ($env:LOB_MUTED -eq 'yes') }
'{}'
`,
  brightness: `$ErrorActionPreference = 'Stop'
$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1
if (-not $m) { throw 'LOB_BRIGHTNESS_NONE' }
Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$env:LOB_LEVEL } | Out-Null
'{}'
`,
  sleep: `Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false) | Out-Null
'{}'
`,
  screenOff: `Add-Type -Namespace Lob -Name Screen -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'
[Lob.Screen]::PostMessage([IntPtr]0xffff, 0x0112, [IntPtr]0xF170, [IntPtr]2) | Out-Null
'{}'
`,
  hello: `${HEAD}[Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime] | Out-Null
[Windows.Security.Credentials.UI.UserConsentVerifierAvailability, Windows.Security.Credentials.UI, ContentType = WindowsRuntime] | Out-Null
[Windows.Security.Credentials.UI.UserConsentVerificationResult, Windows.Security.Credentials.UI, ContentType = WindowsRuntime] | Out-Null
$can = Wait-Op ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
if ("$can" -ne 'Available') { @{ can = "$can"; result = '' } | ConvertTo-Json -Compress; exit 0 }
$r = Wait-Op ([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync($env:LOB_WHY)) ([Windows.Security.Credentials.UI.UserConsentVerificationResult])
@{ can = 'Available'; result = "$r" } | ConvertTo-Json -Compress
`,
} as const;

/** The system's own reasons, as the person should read them. */
export function windowsSays(message: string): string {
  if (message.includes('LOB_WIFI_PRIVACY')) return 'Windows is keeping Wi-Fi names private. Turn on Location in Windows Settings, then try again.';
  if (message.includes('LOB_WIFI_NONE')) return 'This computer has no Wi-Fi.';
  if (message.includes('LOB_WIFI_GONE')) return 'That network is out of range now.';
  if (message.includes('LOB_RADIO_NONE')) return 'This computer doesn’t have that.';
  if (message.includes('LOB_SCREEN_NO')) return 'Windows didn’t take that for this screen.';
  if (message.includes('LOB_ONE_EAR')) return 'What sound plays on now has only one side.';
  if (message.includes('LOB_PRINTER_GONE')) return 'That printer isn’t there any more.';
  if (message.includes('LOB_SCANNER_GONE')) return 'That scanner isn’t answering. Check that it’s on.';
  if (/LOB_(SPEED|EASE)_NO/.test(message)) return 'Windows isn’t letting LobstackOS change that.';
  if (message.includes('LOB_BRIGHTNESS_NONE')) return 'This screen’s brightness is set on the screen itself.';
  return message;
}

const JOIN_SAYS: Record<string, string> = {
  InvalidCredential: 'That password is wrong.',
  NetworkNotAvailable: 'That network is out of range now.',
  Timeout: 'The network didn’t answer. Try again.',
  AccessRevoked: 'Windows isn’t letting LobstackOS change Wi-Fi.',
  UnsupportedAuthenticationProtocol: 'This network logs in in a way that only Windows Settings can do.',
};

const PAGES: Record<SystemSettingsPage, string> = {
  wifi: 'ms-settings:network-wifi',
  bluetooth: 'ms-settings:bluetooth',
  sound: 'ms-settings:sound',
  display: 'ms-settings:display',
  power: 'ms-settings:powersleep',
  battery: 'ms-settings:batterysaver-usagedetails',
  printers: 'ms-settings:printers',
  vpn: 'ms-settings:network-vpn',
  firewall: 'windowsdefender://network',
  people: 'ms-settings:otherusers',
  reader: 'ms-settings:easeofaccess-narrator',
  captions: 'ms-settings:easeofaccess-closedcaptioning',
  voice: 'ms-settings:easeofaccess-speechrecognition',
  language: 'ms-settings:regionlanguage',
  apps: 'ms-settings:startupapps',
};

export function windowsComputer(run: Run = realRun): ComputerDriver {
  const ps = async <T>(script: string, env?: Record<string, string>, timeoutMs?: number): Promise<T> => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    try {
      const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-EncodedCommand', encoded], {
        ...(env ? { env } : {}),
        ...(timeoutMs ? { timeoutMs } : {}),
      });
      return JSON.parse(out.trim().split('\n').at(-1) || '{}') as T;
    } catch (err) {
      throw new CantDo(windowsSays(err instanceof Error ? err.message : String(err)));
    }
  };
  const radio = async (kind: 'WiFi' | 'Bluetooth', on: boolean): Promise<void> => {
    const { status } = await ps<{ status: string }>(SCRIPTS.radio, { LOB_KIND: kind, LOB_STATE: on ? 'On' : 'Off' });
    if (status !== 'Allowed') throw new CantDo('Windows isn’t letting LobstackOS change that. You can still change it in Windows Settings.');
  };
  return {
    more: windowsMore(ps, run, HEAD, WIFI),
    deviceCheck: 'Windows Hello',
    async state() {
      const s = await ps<Partial<ComputerState>>(SCRIPTS.state, undefined, 30_000);
      return {
        platform: 'win32',
        wifi: s.wifi ? { on: Boolean(s.wifi.on), ssid: s.wifi.ssid || null } : null,
        bluetooth: s.bluetooth ? { on: Boolean(s.bluetooth.on), connected: [s.bluetooth.connected ?? []].flat().filter(Boolean), canSet: true } : null,
        sound: s.sound ? { level: level(s.sound.level), muted: Boolean(s.sound.muted) } : null,
        brightness: s.brightness ? { level: level(s.brightness.level) } : null,
      };
    },
    async networks() {
      const got = await ps<{ networks?: WifiNetwork[] | WifiNetwork; saved?: string[] | string }>(SCRIPTS.networks, undefined, 40_000);
      const saved = new Set([got.saved ?? []].flat());
      return tidy([got.networks ?? []].flat().map((n) => ({ ssid: n.ssid, bars: Number(n.bars) || 0, secure: Boolean(n.secure), joined: Boolean(n.joined), known: Boolean(n.joined) || saved.has(n.ssid) })));
    },
    async join(ssid, password) {
      const { status } = await ps<{ status: string }>(SCRIPTS.join, { LOB_SSID: ssid, LOB_PASSWORD: password ?? '' }, 60_000);
      if (status !== 'Success') throw new CantDo(JOIN_SAYS[status] ?? 'This computer couldn’t join that network.');
    },
    setWifi: (on) => radio('WiFi', on),
    setBluetooth: (on) => radio('Bluetooth', on),
    async setSound(change) {
      await ps(SCRIPTS.sound, { LOB_LEVEL: change.level === undefined ? '' : String(level(change.level)), LOB_MUTED: change.muted === undefined ? '' : change.muted ? 'yes' : 'no' });
    },
    async setBrightness(to) {
      await ps(SCRIPTS.brightness, { LOB_LEVEL: String(level(to)) });
    },
    async power(action: PowerAction) {
      if (action === 'sleep') await ps(SCRIPTS.sleep);
      else await run('shutdown.exe', [action === 'restart' ? '/r' : '/s', '/t', '0']);
    },
    async openSettings(page) {
      await run('cmd.exe', ['/d', '/c', 'start', '', PAGES[page]]);
    },
    screenOff: async () => void (await ps(SCRIPTS.screenOff)),
    /* Its lock screen lists everybody with an account here. */
    switchPerson: async () => void (await run('rundll32.exe', ['user32.dll,LockWorkStation'])),
    async checkPerson(why) {
      const r = await ps<{ can: string; result: string }>(SCRIPTS.hello, { LOB_WHY: why }, 120_000);
      if (r.can !== 'Available') throw new CantDo('Windows Hello isn’t set up on this computer.');
      return r.result === 'Verified';
    },
  };
}

/** One row a name, the strongest first, the joined one on top. */
export function tidy(list: readonly WifiNetwork[]): WifiNetwork[] {
  const best = new Map<string, WifiNetwork>();
  for (const n of list) {
    if (!n.ssid) continue;
    const had = best.get(n.ssid);
    best.set(n.ssid, had ? { ...had, bars: Math.max(had.bars, n.bars), joined: had.joined || n.joined, known: had.known || n.known } : { ...n, bars: Math.max(0, Math.min(4, Math.round(n.bars))) });
  }
  return [...best.values()].sort((a, b) => Number(b.joined) - Number(a.joined) || b.bars - a.bars || a.ssid.localeCompare(b.ssid));
}

export { quietly };
