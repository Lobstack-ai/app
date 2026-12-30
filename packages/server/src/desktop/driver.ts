/**
 * Driving the person's desktop (E8.2): the screen, the mouse, the keyboard,
 * opening an app. One small interface, and one implementation per operating
 * system using what that system already has -- `screencapture`, AppleScript
 * and CoreGraphics through JXA on macOS; PowerShell, user32 and SendKeys on
 * Windows -- so there is nothing native to build or install.
 *
 * PERMISSIONS ARE THE OPERATING SYSTEM'S. macOS asks the person, through its
 * own dialogs, for Accessibility (to click and type) and Screen Recording (to
 * see the screen); nothing here works around either. Without Screen
 * Recording, macOS hands back a picture of the desktop with no windows on
 * it, which is what the bot will then see.
 *
 * Every value that reaches a script goes in as data -- an argument, or a
 * string escaped for that script's own quoting -- never spliced in raw.
 *
 * Linux is out of scope for now (the spec says so); there is no driver.
 */

import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WindowBounds } from '@harness/core';

export interface Screen {
  jpeg: Buffer;
  /** In the same units `click` takes. */
  width: number;
  height: number;
}

export interface DesktopDriver {
  readonly platform: 'darwin' | 'win32';
  /**
   * The app in front, its window's title, and its rectangle in the same
   * coordinates a screenshot and a click use (null when it cannot be read).
   */
  front(): Promise<{ app: string; title: string; bounds?: WindowBounds | null }>;
  screenshot(): Promise<Screen>;
  click(x: number, y: number, button: 'left' | 'right', double: boolean): Promise<void>;
  type(text: string): Promise<void>;
  /** "enter", "tab", "cmd+t", "ctrl+shift+s". */
  key(keys: string): Promise<void>;
  scroll(dy: number): Promise<void>;
  openApp(app: string): Promise<void>;
  cancel?(): void;
}

export type Exec = (file: string, args: string[], timeoutMs?: number, signal?: AbortSignal) => Promise<string>;

export const exec: Exec = (file, args, timeoutMs = 15_000, signal) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...(signal ? { signal } : {}) }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim().split('\n')[0] || 'The command failed.'));
      else resolve(String(stdout));
    });
  });

/**
 * "x,y,w,h" in desktop coordinates → a rectangle in screenshot coordinates
 * (minus the screenshot's origin). Null for anything unreadable.
 */
export function parseBounds(text: string, originX: number, originY: number): WindowBounds | null {
  const n = text.trim().split(',').map((v) => Number(v.trim()));
  if (n.length !== 4 || n.some((v) => !Number.isFinite(v))) return null;
  const [x, y, width, height] = n as [number, number, number, number];
  if (width <= 0 || height <= 0) return null;
  return { x: x - originX, y: y - originY, width, height };
}

/** A rectangle with its edges pulled in; never below one pixel wide or tall. */
export function insetBounds(b: WindowBounds, by: { left?: number; top?: number; right?: number; bottom?: number }): WindowBounds {
  const l = by.left ?? 0;
  const t = by.top ?? 0;
  return {
    x: b.x + l,
    y: b.y + t,
    width: Math.max(1, b.width - l - (by.right ?? 0)),
    height: Math.max(1, b.height - t - (by.bottom ?? 0)),
  };
}

/** The keys a bot may press, by name. */
const NAMED_KEYS = ['enter', 'return', 'tab', 'space', 'backspace', 'delete', 'escape', 'esc', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown'] as const;
const MODIFIERS = ['cmd', 'command', 'ctrl', 'control', 'shift', 'alt', 'option'] as const;

/** "cmd+shift+t" → modifiers and one key. Throws on anything else. */
export function parseKeys(keys: string): { mods: string[]; key: string } {
  const parts = keys.toLowerCase().split('+').map((p) => p.trim()).filter(Boolean);
  const key = parts.pop() ?? '';
  const mods = parts.map((m) => (m === 'command' ? 'cmd' : m === 'control' ? 'ctrl' : m === 'option' ? 'alt' : m));
  if (mods.some((m) => !(MODIFIERS as readonly string[]).includes(m))) throw new Error(`Unknown modifier in "${keys}". Use cmd, ctrl, shift or alt.`);
  if (!(NAMED_KEYS as readonly string[]).includes(key) && !/^[a-z0-9]$/.test(key) && !/^f([1-9]|1[0-2])$/.test(key)) {
    throw new Error(`Unknown key "${key}". Use a letter, a digit, F1-F12, or one of: ${NAMED_KEYS.join(', ')}.`);
  }
  return { mods: [...new Set(mods)], key };
}

/* ------------------------------------------------------------------ */
/* macOS                                                               */
/* ------------------------------------------------------------------ */

/** A string as an AppleScript literal. */
export const appleString = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const MAC_KEY_CODES: Record<string, number> = {
  enter: 36, return: 36, tab: 48, space: 49, backspace: 51, delete: 117, escape: 53, esc: 53,
  left: 123, right: 124, down: 125, up: 126, home: 115, end: 119, pageup: 116, pagedown: 121,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
};
const MAC_MODS: Record<string, string> = { cmd: 'command down', ctrl: 'control down', shift: 'shift down', alt: 'option down' };

export function macKeyScript(keys: string): string {
  const { mods, key } = parseKeys(keys);
  const using = mods.length ? ` using {${mods.map((m) => MAC_MODS[m]).join(', ')}}` : '';
  const code = MAC_KEY_CODES[key];
  return code !== undefined
    ? `tell application "System Events" to key code ${code}${using}`
    : `tell application "System Events" to keystroke ${appleString(key)}${using}`;
}

/** Text typed line by line, with Return between. */
export function macTypeScript(text: string): string {
  const lines = text.split('\n');
  const steps = lines.flatMap((l, i) => [...(l ? [`keystroke ${appleString(l)}`] : []), ...(i < lines.length - 1 ? ['key code 36'] : [])]);
  return `tell application "System Events"\n${steps.join('\n')}\nend tell`;
}

export function macClickJxa(x: number, y: number, button: 'left' | 'right', double: boolean): string {
  const [down, up, btn] = button === 'right' ? ['kCGEventRightMouseDown', 'kCGEventRightMouseUp', 'kCGMouseButtonRight'] : ['kCGEventLeftMouseDown', 'kCGEventLeftMouseUp', 'kCGMouseButtonLeft'];
  return [
    "ObjC.import('CoreGraphics');",
    `const p = $.CGPointMake(${Number(x)}, ${Number(y)});`,
    `function post(t, n) { const e = $.CGEventCreateMouseEvent(null, t, p, $.${btn}); if (n) $.CGEventSetIntegerValueField(e, $.kCGMouseEventClickState, n); $.CGEventPost($.kCGHIDEventTap, e); }`,
    'post($.kCGEventMouseMoved, 0);',
    `post($.${down}, 1); post($.${up}, 1);`,
    double ? `post($.${down}, 2); post($.${up}, 2);` : '',
  ].join('\n');
}

export function macDriver(run: Exec = exec): DesktopDriver {
  return {
    platform: 'darwin',
    async front() {
      const out = await run('osascript', [
        '-e', 'tell application "System Events"',
        '-e', 'set p to first application process whose frontmost is true',
        '-e', 'set n to name of p',
        '-e', 'set t to ""',
        '-e', 'set r to ""',
        '-e', 'try',
        '-e', 'set t to name of front window of p',
        '-e', 'end try',
        '-e', 'try',
        '-e', 'set {wx, wy} to position of front window of p',
        '-e', 'set {ww, wh} to size of front window of p',
        '-e', 'set r to (wx as text) & "," & (wy as text) & "," & (ww as text) & "," & (wh as text)',
        '-e', 'end try',
        '-e', 'return n & linefeed & t & linefeed & r',
        '-e', 'end tell',
      ]);
      const [app = '', title = '', rect = ''] = out.replace(/\r/g, '').split('\n');
      return { app: app.trim(), title: title.trim(), bounds: parseBounds(rect, 0, 0) };
    },
    async screenshot() {
      const dir = mkdtempSync(join(tmpdir(), 'lob-screen-'));
      try {
        const file = join(dir, 's.jpg');
        await run('screencapture', ['-x', '-t', 'jpg', file]);
        /* Clicks are in points, the capture is in pixels: bring it down to points. */
        const size = (await run('osascript', ['-l', 'JavaScript', '-e', "ObjC.import('AppKit'); const f = $.NSScreen.mainScreen.frame; `${f.size.width}x${f.size.height}`"])).trim();
        const [w, h] = size.split('x').map(Number);
        if (w && h) await run('sips', ['--resampleWidth', String(Math.round(w)), file]);
        return { jpeg: readFileSync(file), width: Math.round(w || 0), height: Math.round(h || 0) };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    async click(x, y, button, double) {
      await run('osascript', ['-l', 'JavaScript', '-e', macClickJxa(x, y, button, double)]);
    },
    async type(text) {
      await run('osascript', ['-e', macTypeScript(text)]);
    },
    async key(keys) {
      await run('osascript', ['-e', macKeyScript(keys)]);
    },
    async scroll(dy) {
      const lines = Math.max(-50, Math.min(50, Math.round(-dy / 40)));
      await run('osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); const e = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 1, ${lines}); $.CGEventPost($.kCGHIDEventTap, e);`]);
    },
    async openApp(app) {
      await run('open', ['-a', app]);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Windows                                                             */
/* ------------------------------------------------------------------ */

/** A string as a PowerShell single-quoted literal. */
export const psString = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/** SendKeys treats + ^ % ~ ( ) { } [ ] as commands; each becomes itself in braces. */
export const sendKeysEscape = (s: string): string => s.replace(/[+^%~(){}[\]]/g, (c) => `{${c}}`).replace(/\n/g, '{ENTER}');

const WIN_KEYS: Record<string, string> = {
  enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', space: ' ', backspace: '{BACKSPACE}', delete: '{DELETE}', escape: '{ESC}', esc: '{ESC}',
  up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}', home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}',
};
const WIN_MODS: Record<string, string> = { ctrl: '^', shift: '+', alt: '%', cmd: '^' };

export function winKeys(keys: string): string {
  const { mods, key } = parseKeys(keys);
  const k = WIN_KEYS[key] ?? (/^f\d+$/.test(key) ? `{${key.toUpperCase()}}` : key);
  return `${mods.map((m) => WIN_MODS[m]).join('')}${k}`;
}

const USER32 = `Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class LobU {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, UIntPtr e);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
}
"@`;

export function winClickScript(x: number, y: number, button: 'left' | 'right', double: boolean): string {
  const [down, up] = button === 'right' ? ['0x0008', '0x0010'] : ['0x0002', '0x0004'];
  const once = `[LobU]::mouse_event(${down},0,0,0,[UIntPtr]::Zero); [LobU]::mouse_event(${up},0,0,0,[UIntPtr]::Zero)`;
  return `${USER32}\n[LobU]::SetCursorPos(${Math.round(Number(x))}, ${Math.round(Number(y))}) | Out-Null\n${once}${double ? `\nStart-Sleep -Milliseconds 60\n${once}` : ''}`;
}

export function windowsDriver(run: Exec = exec): DesktopDriver {
  /** Where the screenshot's (0, 0) is on the desktop; read with the window in front. */
  let screenOrigin = { x: 0, y: 0 };
  const ps = (script: string, timeoutMs?: number): Promise<string> =>
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], timeoutMs);
  return {
    platform: 'win32',
    async front() {
      const out = await ps(
        `${USER32}\nAdd-Type -AssemblyName System.Windows.Forms\n$h = [LobU]::GetForegroundWindow(); $sb = New-Object System.Text.StringBuilder 512; [LobU]::GetWindowText($h, $sb, 512) | Out-Null; $p = 0; [LobU]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null; $n = ''; try { $n = (Get-Process -Id $p -ErrorAction Stop).ProcessName } catch {}; $r = New-Object LobU+RECT; [LobU]::GetWindowRect($h, [ref]$r) | Out-Null; $v = [System.Windows.Forms.SystemInformation]::VirtualScreen; Write-Output $n; Write-Output $sb.ToString(); Write-Output "$($r.L),$($r.T),$($r.R - $r.L),$($r.B - $r.T)"; Write-Output "$($v.Left),$($v.Top)"`,
      );
      const [app = '', title = '', rect = '', origin = ''] = out.replace(/\r/g, '').split('\n');
      const [ox = 0, oy = 0] = origin.split(',').map(Number);
      screenOrigin = { x: Number.isFinite(ox) ? ox : 0, y: Number.isFinite(oy) ? oy : 0 };
      /*
       * GetWindowRect includes Windows 10/11's invisible resize border (about
       * 8 px left, right and bottom), which on a maximized window reaches into
       * the taskbar. Taken off, in the same units as the screenshot and the
       * click -- the DWM frame would be in physical pixels, which differ from
       * these at any scaling but 100%.
       */
      const raw = parseBounds(rect, screenOrigin.x, screenOrigin.y);
      const bounds = raw ? insetBounds(raw, { left: 8, right: 8, bottom: 8 }) : null;
      return { app: app.trim(), title: title.trim(), bounds };
    },
    async screenshot() {
      const dir = mkdtempSync(join(tmpdir(), 'lob-screen-'));
      try {
        const file = join(dir, 's.jpg');
        const out = await ps(
          `Add-Type -AssemblyName System.Windows.Forms, System.Drawing\n$b = [System.Windows.Forms.SystemInformation]::VirtualScreen\n$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height\n$g = [System.Drawing.Graphics]::FromImage($bmp)\n$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)\n$bmp.Save(${psString(file)}, [System.Drawing.Imaging.ImageFormat]::Jpeg)\nWrite-Output "$($b.Width)x$($b.Height)"`,
        );
        const [w, h] = out.trim().split('x').map(Number);
        return { jpeg: readFileSync(file), width: w || 0, height: h || 0 };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    async click(x, y, button, double) {
      /* The screenshot starts at the virtual screen's corner, which is negative with a monitor to the left or above. */
      await ps(winClickScript(x + screenOrigin.x, y + screenOrigin.y, button, double));
    },
    async type(text) {
      await ps(`Add-Type -AssemblyName System.Windows.Forms\n[System.Windows.Forms.SendKeys]::SendWait(${psString(sendKeysEscape(text))})`);
    },
    async key(keys) {
      await ps(`Add-Type -AssemblyName System.Windows.Forms\n[System.Windows.Forms.SendKeys]::SendWait(${psString(winKeys(keys))})`);
    },
    async scroll(dy) {
      const notches = Math.max(-50, Math.min(50, Math.round(-dy / 40)));
      await ps(`${USER32}\n[LobU]::mouse_event(0x0800, 0, 0, ${notches * 120}, [UIntPtr]::Zero)`);
    },
    async openApp(app) {
      await ps(`Start-Process -FilePath ${psString(app)}`);
    },
  };
}

/** The driver for this computer, or null where desktop control is not built. */
export function driverForPlatform(platform: NodeJS.Platform = process.platform, run: Exec = exec): DesktopDriver | null {
  if (platform !== 'darwin' && platform !== 'win32') return null;
  const pending = new Set<AbortController>();
  const cancellable: Exec = async (file, args, timeoutMs) => {
    const controller = new AbortController();
    pending.add(controller);
    try {
      return await run(file, args, timeoutMs, controller.signal);
    } finally {
      pending.delete(controller);
    }
  };
  const driver = platform === 'darwin' ? macDriver(cancellable) : windowsDriver(cancellable);
  return {
    ...driver,
    cancel() {
      for (const controller of pending) controller.abort();
    },
  };
}
