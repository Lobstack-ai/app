import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { register } from 'tsx/esm/api';
register();
const { OutsideAgentCatalog } = await import('../packages/runtime/src/acpAgents.ts');
const top = mkdtempSync(join(tmpdir(), 'lob-probe-'));
const src = String.raw`
using System;using System.Text;using System.Runtime.InteropServices;
public class P{
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct SI{public int cb;public string r;public string d;public string t;public int x,y,xs,ys,xc,yc,fa,flags;public short sw;public short r2;public IntPtr r3,i,o,e;}
 [StructLayout(LayoutKind.Sequential)] struct SX{public SI s;public IntPtr list;}
 [StructLayout(LayoutKind.Sequential)] struct PI{public IntPtr p,t;public int a,b;}
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr l,int c,int f,ref IntPtr s);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr l,uint f,IntPtr a,IntPtr v,IntPtr s,IntPtr x,IntPtr y);
 [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateProcessW(string a,StringBuilder c,IntPtr p,IntPtr t,bool h,uint f,IntPtr e,string d,ref SX s,out PI i);
 [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int n);
 [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h,uint m);
 [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h,out int c);
 public static int Main(string[] a){
  var c=new StringBuilder(); foreach(var x in a) c.Append(c.Length>0?" ":"").Append('"').Append(x).Append('"');
  var s=new SX(); s.s.cb=Marshal.SizeOf(typeof(SX)); s.s.flags=0x100; s.s.i=GetStdHandle(-10); s.s.o=GetStdHandle(-11); s.s.e=GetStdHandle(-12);
  IntPtr z=IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref z); s.list=Marshal.AllocHGlobal(z); InitializeProcThreadAttributeList(s.list,1,0,ref z);
  IntPtr v=Marshal.AllocHGlobal(8); Marshal.WriteInt32(v,1); if(!UpdateProcThreadAttribute(s.list,0,(IntPtr)0x2000E,v,(IntPtr)4,IntPtr.Zero,IntPtr.Zero)){Console.Error.WriteLine("attr "+Marshal.GetLastWin32Error());return 90;}
  PI i; if(!CreateProcessW(null,c,IntPtr.Zero,IntPtr.Zero,true,0x80000,IntPtr.Zero,null,ref s,out i)){Console.Error.WriteLine("create "+Marshal.GetLastWin32Error());return 91;}
  WaitForSingleObject(i.p,0xFFFFFFFF); int r; GetExitCodeProcess(i.p,out r); return r; } }`;
const alone = join(top, 'alone.exe');
execFileSync('powershell', ['-NoProfile', '-Command', 'Add-Type -TypeDefinition $env:SRC -OutputAssembly $env:OUT -OutputType ConsoleApplication'], { env: { ...process.env, SRC: src, OUT: alone }, stdio: 'inherit' });
const ps = () => execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ? { $_.Name -match "msedge|chrome|firefox|rundll32|copilot|grok" } | % { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }'], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
const catalog = new OutsideAgentCatalog({ env: process.env, adapterDir: join(top, 'programs') });
const mask = (s) => s.replace(/\u001b\[[0-9;]*m/g, '').replace(/\?[^\s]+/g, '?…').replace(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/g, 'CODE-CODE');
for (const [id, args] of [['copilot', ['login', '--device-code']]]) {
  const find = async () => (await catalog.launches()).find((a) => a.id === id);
  let l = await find();
  if (l.installed === false) { await l.install.run(); catalog.refresh(); l = await find(); }
  console.log(`\n##### ${id}: program ${l.program} command ${l.command} args ${JSON.stringify(l.programArgs)}`);
  const base = l.program ? [l.program] : [l.command, ...(l.programArgs ?? [])];
  const ssh = { SSH_CONNECTION: '127.0.0.1 22 127.0.0.1 22' };
  const exe = join(top, 'programs', 'copilot-1.0.112', 'node_modules', '@github', 'copilot-win32-x64', 'copilot.exe');
  for (const [name, cmd, extra] of [['direct alone', [alone, exe], {}], ['direct', [exe], {}], ['direct alone again', [alone, exe], {}]]) {
    const home = join(top, `${id}-${name.replaceAll(' ', '-')}`); mkdirSync(home);
    for (const l of ps().filter((x) => /msedge|chrome|firefox/.test(x))) try { execFileSync('taskkill', ['/pid', l.split(' ')[0], '/F'], { stdio: 'ignore' }); } catch {}
    const before = new Set(ps());
    const env = { ...process.env, HOME: home, USERPROFILE: home, ...extra }; delete env.CI; delete env.GITHUB_ACTIONS;
    const child = spawn(cmd[0], [...cmd.slice(1), ...args], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = ''; child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d)); let code = 'running'; child.on('exit', (c) => (code = c)); child.on('error', (e) => (out += e.message));
    await new Promise((r) => setTimeout(r, 25000));
    const now = ps().filter((x) => !before.has(x));
    console.log(`--- ${name}: exit ${code}; new: ${now.map((x) => x.split(' ').slice(2).join(' ')).join(', ') || 'none'}\n${mask(out).slice(0, 700)}`);
    try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  }
}
process.exit(0);
