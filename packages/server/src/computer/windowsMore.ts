/**
 * Windows, for the pages of Settings. The same way as windows.ts: PowerShell
 * 5.1 with what Windows has, one line of JSON back, values in the environment.
 *
 * Two things here have no documented call: choosing the default speaker
 * (IPolicyConfig) and the speed slider's value (the overlay scheme). Windows'
 * own Settings and every sound switcher use the same ones; if a Windows takes
 * them away, the page opens Windows Settings.
 */
import type { AudioDevice, BluetoothDevice, PowerSpeed, Printer, Screen } from '@harness/core';
import { arrange, soundKind, type ComputerMore } from './more.js';
import { CantDo } from './run.js';

const SCREENS_CS = `Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct LobDev { public int cb; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Text; public int Flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Id; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Key; }
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct LobMode { [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Device; public ushort Spec, Driver, Size, Extra; public uint Fields; public int X, Y; public uint Turn, Fixed; public short Color, Duplex, YRes, TT, Collate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Form; public ushort Log; public uint Bits, W, H, Flags, Hz, I1, I2, Media, Dither, R1, R2, PW, PH; }
public static class LobScreens {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevicesW(string d, uint i, ref LobDev o, uint f);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string d, int i, ref LobMode m);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsExW(string d, ref LobMode m, IntPtr h, uint f, IntPtr p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "ChangeDisplaySettingsExW")] static extern int Apply(string d, IntPtr m, IntPtr h, uint f, IntPtr p);
  static LobMode New() { var m = new LobMode(); m.Size = (ushort)Marshal.SizeOf(typeof(LobMode)); return m; }
  static LobDev Dev() { var d = new LobDev(); d.cb = Marshal.SizeOf(typeof(LobDev)); return d; }
  public static string[] List() { var all = new List<string>(); var d = Dev();
    for (uint i = 0; EnumDisplayDevicesW(null, i, ref d, 0); i++, d = Dev()) { if ((d.Flags & 1) == 0) continue; var now = New(); if (!EnumDisplaySettingsW(d.Name, -1, ref now)) continue;
      var hz = new SortedSet<uint>(); var m = New(); for (int k = 0; EnumDisplaySettingsW(d.Name, k, ref m); k++) if (m.W == now.W && m.H == now.H && m.Hz > 1) hz.Add(m.Hz);
      var mon = Dev(); EnumDisplayDevicesW(d.Name, 0, ref mon, 1);
      all.Add(string.Join("\\t", new string[] { d.Name, (d.Flags & 4) != 0 ? "1" : "0", now.X.ToString(), now.Y.ToString(), now.W.ToString(), now.H.ToString(), now.Hz.ToString(), string.Join(",", hz), mon.Id ?? "", mon.Text ?? "" })); }
    return all.ToArray(); }
  public static void Set(string name, bool main, int x, int y, uint hz) { var m = New(); EnumDisplaySettingsW(name, -1, ref m); m.X = x; m.Y = y; m.Fields = 0x20; if (hz > 0 && hz != m.Hz) { m.Hz = hz; m.Fields |= 0x400000; }
    int r = ChangeDisplaySettingsExW(name, ref m, IntPtr.Zero, 0x10000001u | (main ? 0x10u : 0u), IntPtr.Zero); if (r != 0) throw new Exception("LOB_SCREEN_NO"); }
  public static void Done() { if (Apply(null, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero) != 0) throw new Exception("LOB_SCREEN_NO"); } }
'@
`;

const SOUND_CS = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ILobDevice { int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); int OpenPropertyStore(int a, out IntPtr s); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ILobDevices { int f(); int GetDefaultAudioEndpoint(int flow, int role, out ILobDevice device); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class LobDevicesClass { }
[Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ILobPolicy { int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j(); int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role); }
[ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] class LobPolicyClass { }
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ILobVolume { int a(); int b(); int GetChannelCount(out uint n); int d(); int e(); int f(); int GetMaster(out float v); int g(); int SetChannel(uint n, float v, Guid ctx); int h(); int GetChannel(uint n, out float v); }
public static class LobSound {
  static ILobDevice Dev(int flow) { ILobDevice d; Marshal.ThrowExceptionForHR(((ILobDevices)new LobDevicesClass()).GetDefaultAudioEndpoint(flow, 1, out d)); return d; }
  public static string Default(int flow) { string id; Marshal.ThrowExceptionForHR(Dev(flow).GetId(out id)); return id; }
  public static void Use(string id) { var p = (ILobPolicy)new LobPolicyClass(); for (int r = 0; r < 3; r++) Marshal.ThrowExceptionForHR(p.SetDefaultEndpoint(id, r)); }
  static ILobVolume Vol() { var id = typeof(ILobVolume).GUID; object o; Marshal.ThrowExceptionForHR(Dev(0).Activate(ref id, 23, IntPtr.Zero, out o)); return (ILobVolume)o; }
  public static int Balance { get { var v = Vol(); uint n; v.GetChannelCount(out n); if (n < 2) return 50; float l, r; v.GetChannel(0, out l); v.GetChannel(1, out r); float t = Math.Max(l, r); return t <= 0 ? 50 : (int)Math.Round(50 + 50 * (r - l) / t); }
    set { var v = Vol(); uint n; v.GetChannelCount(out n); if (n < 2) throw new Exception("LOB_ONE_EAR"); float t; v.GetMaster(out t); v.SetChannel(0, value > 50 ? t * (100 - value) / 50f : t, Guid.Empty); v.SetChannel(1, value < 50 ? t * value / 50f : t, Guid.Empty); } } }
'@
`;

const EASE_CS = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential)] public struct LobSticky { public uint cb, flags; }
[StructLayout(LayoutKind.Sequential)] public struct LobFilter { public uint cb, flags, wait, delay, repeat, bounce; }
public static class LobEase {
  [DllImport("user32.dll", SetLastError = true)] static extern bool SystemParametersInfoW(uint a, uint n, ref LobSticky s, uint f);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SystemParametersInfoW(uint a, uint n, ref LobFilter s, uint f);
  static LobSticky S() { var s = new LobSticky(); s.cb = 8; SystemParametersInfoW(0x3A, 8, ref s, 0); return s; }
  static LobFilter F() { var s = new LobFilter(); s.cb = 24; SystemParametersInfoW(0x32, 24, ref s, 0); return s; }
  public static bool Sticky { get { return (S().flags & 1) != 0; } set { var s = S(); s.flags = value ? s.flags | 1u : s.flags & ~1u; if (!SystemParametersInfoW(0x3B, 8, ref s, 3)) throw new Exception("LOB_EASE_NO"); } }
  public static bool Slow { get { var s = F(); return (s.flags & 1) != 0 && s.wait > 0; } set { var s = F(); s.flags = value ? s.flags | 1u : s.flags & ~1u; if (value) { s.bounce = 0; if (s.wait == 0) s.wait = 500; } if (!SystemParametersInfoW(0x33, 24, ref s, 3)) throw new Exception("LOB_EASE_NO"); } } }
'@
`;

const SPEED_CS = `Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class LobSpeed { [DllImport("powrprof.dll")] public static extern uint PowerGetActualOverlayScheme(out Guid g); [DllImport("powrprof.dll")] public static extern uint PowerSetActiveOverlayScheme(Guid g); }
'@
`;

/** The speed slider's own names for its three places. */
const SPEEDS: Record<PowerSpeed, string> = {
  save: '961cc777-2547-4f9d-8174-7d86181b8a7a',
  auto: '00000000-0000-0000-0000-000000000000',
  full: 'ded574b5-45a0-4f42-8737-46345c09c238',
};
const FASTER = '3af9b8d9-7c97-431d-ad78-34a8bfea439f';

const BT = `[Windows.Devices.Bluetooth.BluetoothDevice, Windows.Devices.Bluetooth, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Bluetooth.BluetoothLEDevice, Windows.Devices.Bluetooth, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceInformation, Windows.Devices.Enumeration, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceInformationCollection, Windows.Devices.Enumeration, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Enumeration.DeviceUnpairingResult, Windows.Devices.Enumeration, ContentType = WindowsRuntime] | Out-Null
function Lob-Find($sel) { Wait-Op ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($sel)) ([Windows.Devices.Enumeration.DeviceInformationCollection]) }
function Lob-Row($d, $le) { $r = @{ id = "$($d.Id)"; name = "$($d.Name)"; on = $false; major = ''; minor = '' }
  try { if ($le) { $b = Wait-Op ([Windows.Devices.Bluetooth.BluetoothLEDevice]::FromIdAsync($d.Id)) ([Windows.Devices.Bluetooth.BluetoothLEDevice]); $r.minor = "le$($b.Appearance.Category)/$($b.Appearance.SubCategory)" }
    else { $b = Wait-Op ([Windows.Devices.Bluetooth.BluetoothDevice]::FromIdAsync($d.Id)) ([Windows.Devices.Bluetooth.BluetoothDevice]); $r.major = "$($b.ClassOfDevice.MajorClass)"; $r.minor = "$($b.ClassOfDevice.MinorClass)" }
    $r.on = ("$($b.ConnectionStatus)" -eq 'Connected') } catch {}
  $r }
`;

export const windowsMoreScripts = (head: string, wifi: string) =>
  ({
    about: `$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$os = Get-CimInstance Win32_OperatingSystem; $v = (Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion').DisplayVersion
$c = Get-CimInstance Win32_Processor | Select-Object -First 1; $s = Get-CimInstance Win32_ComputerSystem
@{ os = ("$($os.Caption)".Replace('Microsoft ', '') + " $v").Trim(); cpu = "$($c.Name)"; cores = [int]$c.NumberOfCores; threads = [int]$c.NumberOfLogicalProcessors; mhz = [int]$c.MaxClockSpeed
  graphics = @(Get-CimInstance Win32_VideoController | Where-Object { $_.PNPDeviceID -like 'PCI*' } | ForEach-Object { "$($_.Name)" })
  npu = "$((Get-PnpDevice -Class ComputeAccelerator -Status OK | Select-Object -First 1).FriendlyName)"
  wireless = "$((Get-NetAdapter -Physical | Where-Object { $_.PhysicalMediaType -match '802.11' } | Select-Object -First 1).InterfaceDescription)"
  serial = "$((Get-CimInstance Win32_BIOS).SerialNumber)"; made = "$($s.Manufacturer) $($s.Model)" } | ConvertTo-Json -Compress -Depth 4
`,
    screens: `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
${SCREENS_CS}$mon = @(); try { $con = @{}; Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorConnectionParams | ForEach-Object { $con[$_.InstanceName] = [int64]$_.VideoOutputTechnology }
  $mon = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorID | Where-Object { $_.Active } | ForEach-Object { @{ id = $_.InstanceName; name = -join @($_.UserFriendlyName | Where-Object { $_ } | ForEach-Object { [char]$_ }); out = $con[$_.InstanceName] } }) } catch {}
@{ rows = @([LobScreens]::List()); monitors = $mon } | ConvertTo-Json -Compress -Depth 4
`,
    setScreens: `$ErrorActionPreference = 'Stop'
${SCREENS_CS}foreach ($l in $env:LOB_SCREENS.Split('|')) { $p = $l.Split(','); [LobScreens]::Set($p[0], ($p[1] -eq '1'), [int]$p[2], [int]$p[3], [uint32]$p[4]) }
[LobScreens]::Done()
'{}'
`,
    audio: `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
${SOUND_CS}$o = ''; $i = ''; try { $o = [LobSound]::Default(0) } catch {}; try { $i = [LobSound]::Default(1) } catch {}
@{ out = $o; in = $i; all = @(Get-PnpDevice -Class AudioEndpoint -PresentOnly | Where-Object { $_.Status -eq 'OK' } | ForEach-Object { @{ id = "$($_.InstanceId)".Split('\\')[-1]; name = "$($_.FriendlyName)" } }) } | ConvertTo-Json -Compress -Depth 4
`,
    setAudio: `$ErrorActionPreference = 'Stop'
${SOUND_CS}[LobSound]::Use($env:LOB_ID)
'{}'
`,
    energy: `$ErrorActionPreference = 'SilentlyContinue'
${SPEED_CS}$b = Get-CimInstance Win32_Battery | Select-Object -First 1; $o = @{ battery = $null; speed = $null }
if ($b) { $s = Get-CimInstance -Namespace root/wmi -ClassName BatteryStatus | Select-Object -First 1
  $o.battery = @{ percent = [int]$b.EstimatedChargeRemaining; charging = [bool]$s.Charging; plugged = [bool]$s.PowerOnline; minutes = [int64]$b.EstimatedRunTime
    full = [int64](Get-CimInstance -Namespace root/wmi -ClassName BatteryFullChargedCapacity | Select-Object -First 1).FullChargedCapacity
    design = [int64](Get-WmiObject -Namespace root/wmi -Class BatteryStaticData | Select-Object -First 1).DesignedCapacity
    cycles = [int](Get-CimInstance -Namespace root/wmi -ClassName BatteryCycleCount | Select-Object -First 1).CycleCount } }
try { $g = [Guid]::Empty; if ([LobSpeed]::PowerGetActualOverlayScheme([ref]$g) -eq 0) { $o.speed = "$g" } } catch {}
$o.screen = (powercfg /query SCHEME_CURRENT SUB_VIDEO VIDEOIDLE) -join "\`n"; $o.sleep = (powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE) -join "\`n"; $o.lid = (powercfg /query SCHEME_CURRENT SUB_BUTTONS LIDACTION) -join "\`n"
$o | ConvertTo-Json -Compress -Depth 4
`,
    speed: `$ErrorActionPreference = 'Stop'
${SPEED_CS}if ([LobSpeed]::PowerSetActiveOverlayScheme([Guid]$env:LOB_SPEED) -ne 0) { throw 'LOB_SPEED_NO' }
'{}'
`,
    awake: `Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class LobAwake { [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f); }'
[LobAwake]::SetThreadExecutionState([uint32]2147483649) | Out-Null
while (Get-Process -Id $env:LOB_PARENT -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 20 }
`,
    bluetooth: `${head}${BT}$mine = @(); foreach ($d in (Lob-Find ([Windows.Devices.Bluetooth.BluetoothDevice]::GetDeviceSelectorFromPairingState($true)))) { $mine += Lob-Row $d $false }
foreach ($d in (Lob-Find ([Windows.Devices.Bluetooth.BluetoothLEDevice]::GetDeviceSelectorFromPairingState($true)))) { if (-not ($mine | Where-Object { $_.name -eq $d.Name })) { $mine += Lob-Row $d $true } }
$found = @(); if ($env:LOB_LOOK) { foreach ($s in @([Windows.Devices.Bluetooth.BluetoothDevice]::GetDeviceSelectorFromPairingState($false), [Windows.Devices.Bluetooth.BluetoothLEDevice]::GetDeviceSelectorFromPairingState($false))) { foreach ($d in (Lob-Find $s)) { if ($d.Name -and -not ($found | Where-Object { $_.name -eq $d.Name })) { $found += @{ id = "$($d.Id)"; name = "$($d.Name)" } } } } }
$bat = @{}; try { foreach ($p in (Get-PnpDevice -Class Bluetooth -PresentOnly)) { $v = (Get-PnpDeviceProperty -InstanceId $p.InstanceId -KeyName '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2').Data; if ($null -ne $v) { $bat["$($p.FriendlyName)"] = [int]$v } } } catch {}
@{ mine = $mine; found = $found; battery = $bat } | ConvertTo-Json -Compress -Depth 5
`,
    unpair: `${head}${BT}$d = Wait-Op ([Windows.Devices.Enumeration.DeviceInformation]::CreateFromIdAsync($env:LOB_ID)) ([Windows.Devices.Enumeration.DeviceInformation])
$r = Wait-Op ($d.Pairing.UnpairAsync()) ([Windows.Devices.Enumeration.DeviceUnpairingResult])
@{ status = "$($r.Status)" } | ConvertTo-Json -Compress
`,
    network: `${head}$o = @{ dns = @(); vpns = @() }
$c = Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1
if ($c) { $o.ip = "$(@($c.IPv4Address)[0].IPAddress)"; $o.router = "$(@($c.IPv4DefaultGateway)[0].NextHop)"; try { $o.dns = @((Get-DnsClientServerAddress -InterfaceIndex $c.InterfaceIndex -AddressFamily IPv4).ServerAddresses) } catch {} }
try { $e = Get-NetAdapter -Physical | Where-Object { $_.PhysicalMediaType -eq '802.3' } | Sort-Object { $_.Status -ne 'Up' } | Select-Object -First 1; if ($e) { $o.ethernet = @{ on = ("$($e.Status)" -eq 'Up'); name = "$($e.Name)" } } } catch {}
try { $o.vpns = @(Get-VpnConnection | ForEach-Object { @{ name = "$($_.Name)"; server = "$($_.ServerAddress)"; on = ("$($_.ConnectionStatus)" -eq 'Connected') } }) } catch {}
try { $o.firewall = (@(Get-NetFirewallProfile -PolicyStore ActiveStore | Where-Object { "$($_.Enabled)" -ne 'True' }).Count -eq 0) } catch {}
try { $o.shared = @(Get-SmbShare -Special $false).Count } catch {}
try { ${wifi}$p = Wait-Op ($wifi.NetworkAdapter.GetConnectedProfileAsync()) ([Windows.Networking.Connectivity.ConnectionProfile]); $ssid = $p.WlanConnectionProfileDetails.GetConnectedSsid()
  $n = $wifi.NetworkReport.AvailableNetworks | Where-Object { $_.Ssid -eq $ssid } | Sort-Object SignalBars -Descending | Select-Object -First 1
  if ($n) { $o.auth = "$($n.SecuritySettings.NetworkAuthenticationType)"; $o.khz = [int64]$n.ChannelCenterFrequencyInKilohertz } } catch {}
$o | ConvertTo-Json -Compress -Depth 4
`,
    leave: `${head}${wifi}$wifi.Disconnect()
'{}'
`,
    vpnAdd: `$ErrorActionPreference = 'Stop'
Add-VpnConnection -Name $env:LOB_NAME -ServerAddress $env:LOB_SERVER -TunnelType Automatic -RememberCredential -Force -WarningAction SilentlyContinue
'{}'
`,
    vpnRemove: `$ErrorActionPreference = 'Stop'
Remove-VpnConnection -Name $env:LOB_NAME -Force
'{}'
`,
    /* What rasdial can't do alone, a name and password the first time, Windows asks for in its own box. */
    vpnOn: `$ErrorActionPreference = 'Stop'
rasdial.exe $env:LOB_NAME | Out-Null
if ($LASTEXITCODE -eq 0) { '{"on":true}' } else { Start-Process rasphone.exe -ArgumentList @('-d', ('"' + $env:LOB_NAME.Replace('"', '') + '"')); '{"on":false}' }
`,
    printers: `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$scan = @(); try { foreach ($i in (New-Object -ComObject WIA.DeviceManager).DeviceInfos) { if ($i.Type -eq 1) { $scan += @{ id = "$($i.DeviceID)"; name = "$($i.Properties.Item('Name').Value)" } } } } catch {}
@{ printers = @(Get-CimInstance Win32_Printer | ForEach-Object { @{ name = $_.Name; driver = $_.DriverName; port = $_.PortName; main = [bool]$_.Default; status = [int]$_.PrinterStatus; error = [int]$_.DetectedErrorState; offline = [bool]$_.WorkOffline; caps = @($_.Capabilities | ForEach-Object { [int]$_ }) } })
  jobs = @(Get-CimInstance Win32_PrintJob | ForEach-Object { @{ id = [int]$_.JobId; printer = ($_.Name -replace ', \\d+$', ''); name = $_.Document; status = "$($_.JobStatus)" } }); scanners = $scan } | ConvertTo-Json -Compress -Depth 4
`,
    printer: `$ErrorActionPreference = 'Stop'
$p = Get-CimInstance Win32_Printer | Where-Object { $_.Name -eq $env:LOB_ID } | Select-Object -First 1
if (-not $p) { throw 'LOB_PRINTER_GONE' }
switch ($env:LOB_WHAT) { 'main' { Invoke-CimMethod -InputObject $p -MethodName SetDefaultPrinter | Out-Null } 'test' { Invoke-CimMethod -InputObject $p -MethodName PrintTestPage | Out-Null } 'remove' { Remove-Printer -Name $p.Name } 'cancel' { Remove-PrintJob -PrinterName $p.Name -ID ([uint32]$env:LOB_JOB) } 'hold' { Suspend-PrintJob -PrinterName $p.Name -ID ([uint32]$env:LOB_JOB) } 'resume' { Resume-PrintJob -PrinterName $p.Name -ID ([uint32]$env:LOB_JOB) } }
'{}'
`,
    /* Windows prints no PDF by itself: each page is drawn by its own PDF reader, then goes to the printer as a picture. */
    print: `${head}Add-Type -AssemblyName System.Drawing
[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null
$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:LOB_FILE)) ([Windows.Storage.StorageFile])
$pdf = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$doc = New-Object System.Drawing.Printing.PrintDocument
$doc.PrinterSettings.PrinterName = $env:LOB_ID
if (-not $doc.PrinterSettings.IsValid) { throw 'LOB_PRINTER_GONE' }
$doc.DocumentName = $env:LOB_NAME
$doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
$doc.PrinterSettings.Copies = [int16]$env:LOB_COPIES
if ($doc.PrinterSettings.CanDuplex) { $doc.PrinterSettings.Duplex = $(if (-not $env:LOB_DUPLEX) { 'Simplex' } elseif ($env:LOB_LAND) { 'Horizontal' } else { 'Vertical' }) }
$doc.DefaultPageSettings.Color = [bool]$env:LOB_COLOR
$doc.DefaultPageSettings.Landscape = [bool]$env:LOB_LAND
$size = $doc.PrinterSettings.PaperSizes | Where-Object { "$($_.Kind)" -eq $env:LOB_PAPER } | Select-Object -First 1
if ($size) { $doc.DefaultPageSettings.PaperSize = $size }
$script:at = 0
$doc.add_PrintPage({ param($from, $e)
  $page = $pdf.GetPage([uint32]$script:at); $mem = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $how = New-Object Windows.Data.Pdf.PdfPageRenderOptions; $how.DestinationWidth = [uint32]($page.Size.Width * 300 / 96)
  Wait-Act ($page.RenderToStreamAsync($mem, $how))
  $img = [System.Drawing.Image]::FromStream([System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($mem))
  $b = $e.PageBounds; $k = [Math]::Min($b.Width / $img.Width, $b.Height / $img.Height); $w = $img.Width * $k; $h = $img.Height * $k
  $x = ($b.Width - $w) / 2 - $e.PageSettings.HardMarginX; $y = ($b.Height - $h) / 2 - $e.PageSettings.HardMarginY
  $e.Graphics.DrawImage($img, [single]$x, [single]$y, [single]$w, [single]$h); $img.Dispose(); $page.Dispose()
  $script:at++; $e.HasMorePages = $script:at -lt $pdf.PageCount })
$doc.Print()
'{}'
`,
    addPrinter: `$ErrorActionPreference = 'Stop'
Add-Printer -Name $env:LOB_NAME -IppURL $env:LOB_URI
'{}'
`,
    scan: `$ErrorActionPreference = 'Stop'
$jpg = '{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}'
$info = (New-Object -ComObject WIA.DeviceManager).DeviceInfos | Where-Object { $_.DeviceID -eq $env:LOB_ID } | Select-Object -First 1
if (-not $info) { throw 'LOB_SCANNER_GONE' }
$item = $info.Connect().Items.Item(1)
foreach ($set in @(@('6146', $(if ($env:LOB_COLOR) { 1 } else { 2 })), @('6147', 200), @('6148', 200))) { try { $item.Properties.Item($set[0]).Value = $set[1] } catch {} }
$img = $item.Transfer($jpg)
if ("$($img.FormatID)" -ne $jpg) { $conv = New-Object -ComObject WIA.ImageProcess; $conv.Filters.Add($conv.FilterInfos.Item('Convert').FilterID); $conv.Filters.Item(1).Properties.Item('FormatID').Value = $jpg; $img = $conv.Apply($img) }
$img.SaveFile($env:LOB_FILE)
'{}'
`,
    people: `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$admins = @(); try { $admins = @(Get-LocalGroupMember -SID 'S-1-5-32-544' | ForEach-Object { "$($_.SID)" }) } catch {}
$me = "$([Security.Principal.WindowsIdentity]::GetCurrent().User)"
@{ people = @(Get-LocalUser | Where-Object { $_.Enabled -and "$($_.SID)" -ne $me -and "$($_.SID)" -notmatch '-50\\d$' } | ForEach-Object { @{ name = $(if ($_.FullName) { $_.FullName } else { $_.Name }); admin = ($admins -contains "$($_.SID)") } }) } | ConvertTo-Json -Compress -Depth 4
`,
    ease: `$ErrorActionPreference = 'Stop'
${EASE_CS}${SOUND_CS}$b = $null; try { $b = [LobSound]::Balance } catch {}
@{ sticky = [LobEase]::Sticky; slow = [LobEase]::Slow; mono = ((Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Multimedia\\Audio' -ErrorAction SilentlyContinue).AccessibilityMonoMixState -eq 1); balance = $b } | ConvertTo-Json -Compress
`,
    setEase: `$ErrorActionPreference = 'Stop'
${EASE_CS}if ($env:LOB_STICKY) { [LobEase]::Sticky = ($env:LOB_STICKY -eq 'yes') }
if ($env:LOB_SLOW) { [LobEase]::Slow = ($env:LOB_SLOW -eq 'yes') }
if ($env:LOB_BALANCE) { ${SOUND_CS}[LobSound]::Balance = [int]$env:LOB_BALANCE }
'{}'
`,
  }) as const;

const list = <T>(v: T | T[] | null | undefined): T[] => (v === null || v === undefined ? [] : [v].flat() as T[]);
const said = (v: string | null | undefined): string | null => v?.trim() || null;

/** What a maker types into these when it has nothing to say. */
const NOTHING = /^(to be filled|default string|system (serial|manufacturer|product)|none|0+$|not specified|o\.e\.m)/i;
const real = (v: string | null | undefined): string | null => (v && !NOTHING.test(v.trim()) ? said(v.replace(/\s+/g, ' ')) : null);

export interface RawScreens {
  rows: string | string[];
  monitors?: { id: string; name: string; out: number | null }[] | { id: string; name: string; out: number | null };
}
/** `EnumDisplayDevices` gives `\\?\DISPLAY#GSM5B09#5&…#{guid}`; WMI calls the same one `DISPLAY\GSM5B09\5&…_0`. */
const plug = (id: string): string => id.replace(/^\\\\\?\\/, '').replace(/#\{.*$/, '').replace(/#/g, '\\').replace(/_\d+$/, '').toUpperCase();
export function readScreens(raw: RawScreens): { screens: Screen[]; mode: 'more' | 'same' } {
  const monitors = list(raw.monitors);
  /* 0x80000000 and 11: built in, on its own cable and on DisplayPort. */
  const builtIn = (out: number | null): boolean => out === 0x80000000 || out === -0x80000000 || out === 11;
  const used = new Set<string>();
  const screens = list(raw.rows).map((row, i): Screen => {
    const [id = '', main, x, y, w, h, hz, rates, path = '', text = ''] = row.split('\t');
    const m = monitors.find((k) => plug(k.id) === plug(path));
    if (m) used.add(m.id);
    const inside = builtIn(m?.out ?? null);
    const name = inside ? 'Built-in Screen' : (real(m?.name) ?? (/generic/i.test(text) ? null : said(text)) ?? `Screen ${i + 1}`);
    return { id, name, main: main === '1', builtIn: inside, x: Number(x), y: Number(y), w: Number(w), h: Number(h), hz: Number(hz), rates: (rates ?? '').split(',').map(Number).filter(Boolean) };
  });
  /* The same picture on two screens is one place with two monitors on it. */
  const extra = screens.length > 0 ? monitors.filter((m) => !used.has(m.id)) : [];
  const same = screens.length === 1 && extra.length > 0;
  return {
    mode: same ? 'same' : 'more',
    screens: same ? [...screens, ...extra.map((m, i) => ({ ...screens[0]!, id: `${screens[0]!.id}#${i + 2}`, main: false, builtIn: builtIn(m.out), name: builtIn(m.out) ? 'Built-in Screen' : (real(m.name) ?? `Screen ${i + 2}`) }))] : screens,
  };
}

/** The two values at the end of `powercfg /query`, whatever language it is in: plugged in, then on battery. */
export function powercfg(text: string): { ac: number; dc: number } | null {
  const all = [...text.matchAll(/0x([0-9a-f]{8})/gi)].map((m) => parseInt(m[1]!, 16));
  return all.length >= 2 ? { ac: all.at(-2)!, dc: all.at(-1)! } : null;
}

export function btKind(major: string, minor: string): BluetoothDevice['kind'] {
  if (/Keyboard/i.test(minor) || /^le15\/1$/.test(minor)) return 'keyboard';
  if (/Pointing/i.test(minor) || /^le15\/2$/.test(minor)) return 'mouse';
  if (/Head(phone|set)|HandsFree/i.test(minor)) return 'headphones';
  if (/Speaker|PortableAudio|HiFi/i.test(minor)) return 'speaker';
  if (/Phone/i.test(major) || /^le1\//.test(minor)) return 'phone';
  return 'other';
}

const AUTH: Record<string, string> = { Open80211: 'Open', Rsna: 'WPA2 Enterprise', RsnaPsk: 'WPA2 Personal', Wpa: 'WPA Enterprise', WpaPsk: 'WPA Personal', Wpa3: 'WPA3 Enterprise', Wpa3Enterprise: 'WPA3 Enterprise', Wpa3Enterprise192Bits: 'WPA3 Enterprise', Wpa3Sae: 'WPA3 Personal', Owe: 'Enhanced Open', SharedKey80211: 'WEP' };
/** "5 GHz · channel 44", from the middle of the channel. */
export function band(khz: number): string | null {
  const mhz = Math.round(khz / 1000);
  if (mhz >= 2400 && mhz < 2500) return `2.4 GHz · channel ${mhz === 2484 ? 14 : Math.round((mhz - 2407) / 5)}`;
  if (mhz >= 5100 && mhz < 5925) return `5 GHz · channel ${Math.round((mhz - 5000) / 5)}`;
  if (mhz >= 5925 && mhz < 7200) return `6 GHz · channel ${Math.round((mhz - 5950) / 5)}`;
  return null;
}

/** Printers that are a program, not a thing on a desk. */
const NOT_PAPER = /^(portprompt:|shrfax:|nul:|xpsport:|microsoft\.office\.onenote|onenote)/i;
export interface RawPrinter {
  name: string;
  driver: string;
  port: string;
  main: boolean;
  status: number;
  error: number;
  offline: boolean;
  /** Win32_Printer.Capabilities: 2 is color, 3 is both sides. */
  caps?: number[];
}
export function printerRow(r: RawPrinter, jobs: readonly { id: number; printer: string; name: string; status: string }[]): Printer {
  const trouble = r.offline || r.status === 7 || r.error === 9 ? 'Not answering' : ({ 4: 'Out of paper', 6: 'Out of ink', 7: 'A door is open', 8: 'Paper is stuck', 1: 'Needs a look' } as Record<number, string>)[r.error];
  return {
    id: r.name,
    name: r.name,
    where: /^(usb|dot4)/i.test(r.port) ? 'Plugged in with USB' : /^bth/i.test(r.port) ? 'On Bluetooth' : /^(com|lpt)\d/i.test(r.port) ? 'Plugged in' : 'On this network',
    status: trouble ?? (r.status === 4 ? 'Printing' : r.error === 3 ? 'Low on paper' : r.error === 5 ? 'Low on ink' : r.status === 6 ? 'Paused' : 'Ready'),
    bad: trouble !== undefined,
    main: r.main,
    ...(r.caps?.length ? { color: r.caps.includes(2), duplex: r.caps.includes(3) } : {}),
    jobs: jobs.filter((j) => j.printer === r.name).map((j) => ({ id: String(j.id), name: j.name, status: said(j.status) ?? 'Waiting' })),
  };
}

type Ps = <T>(script: string, env?: Record<string, string>, timeoutMs?: number) => Promise<T>;
export function windowsMore(ps: Ps, run: (file: string, args: string[]) => Promise<string>, head: string, wifi: string): ComputerMore {
  const S = windowsMoreScripts(head, wifi);
  const screens = async (): ReturnType<ComputerMore['screens']> => ({ ...readScreens(await ps<RawScreens>(S.screens)), canSet: true });
  return {
    async about() {
      const a = await ps<{ os: string; cpu: string; cores: number; threads: number; mhz: number; graphics?: string | string[]; npu?: string; wireless?: string; serial?: string; made?: string }>(S.about, undefined, 40_000);
      return {
        os: said(a.os) ?? 'Windows',
        cpu: a.cpu ? { name: a.cpu.replace(/\((R|TM)\)/g, '').replace(/\s+(CPU\s*)?@.*$|\s+\d+-Core Processor$/, '').replace(/\s+/g, ' ').trim(), cores: a.cores, threads: a.threads, ghz: a.mhz ? Math.round(a.mhz / 100) / 10 : null } : null,
        graphics: list(a.graphics).filter(Boolean),
        npu: said(a.npu),
        wireless: said(a.wireless),
        serial: real(a.serial),
        made: real(a.made),
      };
    },
    screens,
    async setScreen(id, change) {
      const now = await screens();
      if (!now.screens.some((s) => s.id === id)) throw new CantDo('That screen isn’t plugged in any more.');
      await ps(S.setScreens, { LOB_SCREENS: arrange(now.screens.filter((s) => !s.id.includes('#')), id, change).map((s) => [s.id, s.main ? 1 : 0, s.x, s.y, s.hz].join(',')).join('|') });
    },
    async screenMode(mode) {
      await run('DisplaySwitch.exe', [mode === 'same' ? '/clone' : '/extend']);
    },
    async audio() {
      const a = await ps<{ out: string; in: string; all?: { id: string; name: string } | { id: string; name: string }[] }>(S.audio);
      const row = (d: { id: string; name: string }, input: boolean): AudioDevice => ({ id: d.id.toLowerCase(), name: d.name.replace(/^(?:Speakers|Headphones|Headset|Microphone) \((?:\d+- )?(.+)\)$/, (whole, n: string) => (/^(realtek|high definition|usb audio)/i.test(n) ? whole.split(' (')[0]! : n)), kind: soundKind(d.name, input), on: d.id.toLowerCase() === (input ? a.in : a.out).toLowerCase() });
      const all = list(a.all);
      return { out: all.filter((d) => d.id.startsWith('{0.0.0')).map((d) => row(d, false)), in: all.filter((d) => d.id.startsWith('{0.0.1')).map((d) => row(d, true)), canSet: true };
    },
    async setAudio(id) {
      await ps(S.setAudio, { LOB_ID: id });
    },
    async energy() {
      const e = await ps<{ battery: { percent: number; charging: boolean; plugged: boolean; minutes: number; full: number; design: number; cycles: number } | null; speed: string | null; screen: string; sleep: string; lid: string }>(S.energy, undefined, 40_000);
      const b = e.battery;
      const now = (t: string): number | null => {
        const v = powercfg(t ?? '');
        return v ? (b && !b.plugged ? v.dc : v.ac) : null;
      };
      const mins = (t: string): number | null => {
        const s = now(t);
        return s === null ? null : Math.round(s / 60);
      };
      const lid = b ? now(e.lid) : null;
      return {
        /* 71582788 is how Windows says it can't tell. */
        battery: b ? { percent: Math.max(0, Math.min(100, b.percent)), charging: b.charging, plugged: b.plugged, minutes: !b.plugged && b.minutes > 0 && b.minutes < 100_000 ? b.minutes : null, health: b.full && b.design ? Math.min(100, Math.round((b.full / b.design) * 100)) : null, cycles: b.cycles || null } : null,
        speed: e.speed === null ? null : ((Object.keys(SPEEDS) as PowerSpeed[]).find((k) => SPEEDS[k] === e.speed) ?? (e.speed === FASTER ? 'full' : 'auto')),
        screenOff: mins(e.screen),
        sleep: mins(e.sleep),
        lid: lid === null ? null : lid === 0 ? 'work' : 'sleep',
      };
    },
    async setEnergy(c) {
      if (c.speed) await ps(S.speed, { LOB_SPEED: SPEEDS[c.speed] });
      const each = async (name: string, minutes: number | undefined): Promise<void> => {
        if (minutes !== undefined) for (const on of ['ac', 'dc']) await run('powercfg.exe', ['/change', `${name}-timeout-${on}`, String(minutes)]);
      };
      await each('monitor', c.screenOff);
      await each('standby', c.sleep);
      if (c.lid) {
        for (const on of ['/setacvalueindex', '/setdcvalueindex']) await run('powercfg.exe', [on, 'SCHEME_CURRENT', 'SUB_BUTTONS', 'LIDACTION', c.lid === 'work' ? '0' : '1']);
        await run('powercfg.exe', ['/setactive', 'SCHEME_CURRENT']);
      }
    },
    awake: { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(S.awake, 'utf16le').toString('base64')] },
    async bluetooth(look) {
      type Row = { id: string; name: string; on?: boolean; major?: string; minor?: string };
      const b = await ps<{ mine?: Row | Row[]; found?: Row | Row[]; battery?: Record<string, number> }>(S.bluetooth, { LOB_LOOK: look ? 'yes' : '' }, 75_000);
      const row = (d: Row): BluetoothDevice => ({ id: d.id, name: d.name, kind: btKind(d.major ?? '', d.minor ?? ''), on: d.on === true, battery: d.on ? (b.battery?.[d.name] ?? null) : null });
      return { mine: list(b.mine).filter((d) => d.name).map(row), found: list(b.found).map(row), can: { connect: false, forget: true, pair: false } };
    },
    async bluetoothDo(id, what) {
      if (what !== 'forget') throw new CantDo('Windows does that itself, in its own Bluetooth settings.');
      const { status } = await ps<{ status: string }>(S.unpair, { LOB_ID: id }, 40_000);
      if (status !== 'Unpaired' && status !== 'AlreadyUnpaired') throw new CantDo('Windows didn’t let go of that device. Try in Windows Settings.');
    },
    async network() {
      const n = await ps<{ ip?: string; router?: string; dns?: string | string[]; ethernet?: { on: boolean; name: string }; vpns?: { name: string; server: string; on: boolean }[] | { name: string; server: string; on: boolean }; firewall?: boolean; shared?: number; auth?: string; khz?: number }>(S.network, undefined, 45_000);
      return { ip: said(n.ip), router: said(n.router), dns: list(n.dns), security: n.auth ? (AUTH[n.auth] ?? null) : null, band: n.khz ? band(n.khz) : null, ethernet: n.ethernet ?? null, vpns: list(n.vpns).map((v) => ({ ...v, server: said(v.server) })), canVpn: true, firewall: n.firewall ?? null, shared: n.shared ?? null };
    },
    async networkDo(ssid, what) {
      if (what === 'leave') await ps(S.leave, undefined, 40_000);
      else await run('netsh.exe', ['wlan', 'delete', 'profile', `name=${ssid}`]);
    },
    async vpn(what, name, server) {
      if (what === 'off') await run('rasdial.exe', [name, '/disconnect']);
      else if (what === 'on') {
        const r = await ps<{ on: boolean }>(S.vpnOn, { LOB_NAME: name }, 60_000);
        if (!r.on) throw new CantDo('Windows asks for your name and password for it the first time, in a box of its own.');
      } else await ps(what === 'add' ? S.vpnAdd : S.vpnRemove, { LOB_NAME: name, LOB_SERVER: server ?? '' });
    },
    async printers() {
      type Job = { id: number; printer: string; name: string; status: string };
      const p = await ps<{ printers?: RawPrinter | RawPrinter[]; jobs?: Job | Job[]; scanners?: { id: string; name: string } | { id: string; name: string }[] }>(S.printers, undefined, 40_000);
      const jobs = list(p.jobs);
      return { printers: list(p.printers).filter((r) => !NOT_PAPER.test(r.port ?? '')).map((r) => printerRow(r, jobs)), scanners: list(p.scanners) };
    },
    async printer(id, what, job) {
      await ps(S.printer, { LOB_ID: id, LOB_WHAT: what, LOB_JOB: job ?? '' }, 40_000);
    },
    async addPrinter(p) {
      await ps(S.addPrinter, { LOB_NAME: p.name, LOB_URI: p.uri }, 90_000);
    },
    async print(id, file, h) {
      await ps(S.print, { LOB_ID: id, LOB_FILE: file, LOB_NAME: h.name, LOB_COPIES: String(h.copies), LOB_COLOR: h.color ? 'yes' : '', LOB_DUPLEX: h.duplex ? 'yes' : '', LOB_LAND: h.land ? 'yes' : '', LOB_PAPER: h.paper }, 170_000);
    },
    async scan(id, color, to) {
      await ps(S.scan, { LOB_ID: id, LOB_COLOR: color ? 'yes' : '', LOB_FILE: to }, 170_000);
    },
    async people() {
      return list((await ps<{ people?: { name: string; admin: boolean } | { name: string; admin: boolean }[] }>(S.people)).people);
    },
    async ease() {
      return ps(S.ease);
    },
    async setEase(c) {
      if (c.mono !== undefined) throw new CantDo('Windows keeps mono audio in its own settings.');
      const yes = (v: boolean | undefined): string => (v === undefined ? '' : v ? 'yes' : 'no');
      await ps(S.setEase, { LOB_STICKY: yes(c.sticky), LOB_SLOW: yes(c.slow), LOB_BALANCE: c.balance === undefined ? '' : String(c.balance) });
    },
  };
}
