/**
 * The app's menu bar, as data.
 *
 * One model, three surfaces:
 *
 *   - Windows: an in-window bar (components/TitleBar.tsx) in a frameless window,
 *     the way Antigravity and VS Code do it.
 *   - Linux: the same bar under the system's own title bar. Undecorated GTK
 *     windows lose their resize edges on several window managers, so Linux
 *     keeps its frame.
 *   - macOS: the real menu bar at the top of the screen, built by the shell
 *     from this same list (`set_native_menu`), so a Mac gets ⌘Q, Hide and the
 *     system Edit menu that copy and paste depend on.
 *
 * Brandon, 2026-10-01: "In the top bar remove the Lobstack logo and wordmark and
 * add buttons with functions like Antigravity has."
 *
 * Every item is something the app can already do; nothing here is a promise.
 * Labels are Title Case, as desktop menu bars write them (Brandon: "capitalize
 * the menu items … Check For Updates, Sign Out, Create Workspace"); the rest
 * of the app stays in sentence case. They start with a verb where they act,
 * and end in "…" only when a dialog or page follows. Workspace names are the
 * user's own words and are never re-cased.
 */
import type { ThemeChoice } from '../state/app.js';
import { SECTIONS, type SectionId } from './sections.js';

/** Mod is ⌘ on a Mac and Ctrl elsewhere -- the same rule as lib/shortcuts.ts. */
export type Accel = string;

export type MenuItemSpec =
  | {
      kind: 'item';
      id: string;
      label: string;
      accel?: Accel;
      enabled?: boolean;
      checked?: boolean;
      /** Shown greyed after the label: a version, an address. */
      note?: string;
      /** Opens something outside the app. Drawn with ↗. */
      external?: boolean;
    }
  | { kind: 'sep' }
  | { kind: 'sub'; label: string; items: MenuItemSpec[] }
  /** A system item the Mac menu builds itself (copy, paste, hide…). */
  | { kind: 'role'; role: NativeRole; label: string; accel?: Accel };

export type NativeRole =
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'selectAll'
  | 'minimize'
  | 'zoom'
  | 'hide'
  | 'hideOthers'
  | 'showAll'
  | 'quit';

export interface MenuSpec {
  id: string;
  label: string;
  items: MenuItemSpec[];
}

export interface MenuContext {
  mac: boolean;
  version: string | null;
  workspaces: Array<{ id: string; name: string }>;
  activeWorkspaceId: string;
  theme: ThemeChoice;
  /** Signed in with a Lobstack account (a key the app holds). */
  signedIn: boolean;
  /** A thread is open. (New Conversation works everywhere since UX 11: elsewhere it makes a new agent.) */
  inThread: boolean;
  railCollapsed: boolean;
  desktop: boolean;
}

const item = (
  id: string,
  label: string,
  extra: Omit<Extract<MenuItemSpec, { kind: 'item' }>, 'kind' | 'id' | 'label'> = {},
): MenuItemSpec => ({ kind: 'item', id, label, ...extra });
const sep: MenuItemSpec = { kind: 'sep' };

export const CONSOLE_URL = 'https://www.lobstack.ai/dashboard';
export const DOCS_URL = 'https://www.lobstack.ai/docs';

export function buildMenus(ctx: MenuContext): MenuSpec[] {
  const sections: MenuItemSpec[] = SECTIONS.map((s) =>
    item(`go.section.${s.id}`, s.label, { note: s.holds }),
  );

  const lobstack: MenuSpec = {
    id: 'lobstack',
    label: 'Lobstack',
    items: [
      item('app.about', 'About Lobstack', ctx.version ? { note: `Version ${ctx.version}` } : {}),
      item('app.update', 'Check For Updates…', { enabled: ctx.desktop }),
      sep,
      item('app.settings', 'Settings…', { accel: 'Mod+,' }),
      ctx.signedIn ? item('app.signOut', 'Log Out') : item('app.signIn', 'Log In With Lobstack…'),
      item('app.account', 'AI Account…'),
      item('app.console', 'Open Console', { external: true }),
      sep,
      ...(ctx.mac
        ? ([
            { kind: 'role', role: 'hide', label: 'Hide Lobstack' },
            { kind: 'role', role: 'hideOthers', label: 'Hide Others' },
            { kind: 'role', role: 'showAll', label: 'Show All' },
            sep,
          ] as MenuItemSpec[])
        : []),
      ctx.mac
        ? { kind: 'role', role: 'quit', label: 'Quit Lobstack', accel: 'Mod+Q' }
        : item('app.quit', 'Quit Lobstack', { enabled: ctx.desktop }),
    ],
  };

  const file: MenuSpec = {
    id: 'file',
    label: 'File',
    items: [
      // ⌘N: with the agent you are talking to, or a new agent from anywhere else (UX 11).
      item('file.newThread', 'New Conversation', { accel: 'Mod+N' }),
      item('file.newBot', 'New Agent…', { accel: 'Mod+Shift+N' }),
      item('file.newChannel', 'New Team…'),
      sep,
      item('file.newWorkspace', 'Create Workspace…'),
      {
        kind: 'sub',
        label: 'Switch Workspace',
        items: ctx.workspaces.map((w) =>
          item(`file.workspace.${w.id}`, w.name.trim() || 'Workspace', { checked: w.id === ctx.activeWorkspaceId }),
        ),
      },
      sep,
      item('file.import', 'Import Agents From a File…'),
      item('file.export', 'Export Agents to a File…'),
      sep,
      item('file.close', 'Close Window', { accel: ctx.mac ? 'Mod+W' : 'Ctrl+W', enabled: ctx.desktop }),
    ],
  };

  const edit: MenuSpec = {
    id: 'edit',
    label: 'Edit',
    items: [
      { kind: 'role', role: 'undo', label: 'Undo', accel: 'Mod+Z' },
      { kind: 'role', role: 'redo', label: 'Redo', accel: ctx.mac ? 'Mod+Shift+Z' : 'Ctrl+Y' },
      sep,
      { kind: 'role', role: 'cut', label: 'Cut', accel: 'Mod+X' },
      { kind: 'role', role: 'copy', label: 'Copy', accel: 'Mod+C' },
      { kind: 'role', role: 'paste', label: 'Paste', accel: 'Mod+V' },
      { kind: 'role', role: 'selectAll', label: 'Select All', accel: 'Mod+A' },
      sep,
      item('view.palette', 'Find Anything…', { accel: 'Mod+K' }),
    ],
  };

  const view: MenuSpec = {
    id: 'view',
    label: 'View',
    items: [
      item('view.palette', 'Command Palette…', { accel: 'Mod+K' }),
      item('view.rail', ctx.railCollapsed ? 'Show Sidebar Panel' : 'Hide Sidebar Panel', { accel: 'Mod+B' }),
      // Ctrl+` on every platform, as in VS Code and Cursor (on a Mac ⌘` is the system's).
      item('view.terminal', 'Terminal', { accel: 'Ctrl+`' }),
      item('view.newTerminal', 'New Terminal'),
      item('view.canvas', 'Workbench', { accel: 'Mod+\\' }),
      sep,
      {
        kind: 'sub',
        label: 'Theme',
        items: (['system', 'light', 'dark'] as const).map((t) =>
          item(`view.theme.${t}`, t === 'system' ? 'Match System' : t === 'light' ? 'Light' : 'Dark', {
            checked: ctx.theme === t,
          }),
        ),
      },
      sep,
      item('view.zoomIn', 'Zoom In', { accel: 'Mod+=', enabled: ctx.desktop }),
      item('view.zoomOut', 'Zoom Out', { accel: 'Mod+-', enabled: ctx.desktop }),
      item('view.zoomReset', 'Actual Size', { accel: 'Mod+0', enabled: ctx.desktop }),
    ],
  };

  const go: MenuSpec = {
    id: 'go',
    label: 'Go',
    items: [
      item('go.home', 'Home', { accel: 'Mod+1' }),
      item('go.approvals', 'Approvals', { accel: 'Mod+2' }),
      item('go.library', 'Library', { accel: 'Mod+3' }),
      item('go.agents', 'Agents'),
      item('go.teams', 'Teams'),
      sep,
      item('go.apps', 'Apps & Skills', { note: 'Connect apps and add skills' }),
      ...sections,
      item('app.settings', 'Settings', { accel: 'Mod+,' }),
      sep,
      item('go.back', 'Back', { accel: 'Mod+[' }),
      item('go.forward', 'Forward', { accel: 'Mod+]' }),
    ],
  };

  const window: MenuSpec = {
    id: 'window',
    label: 'Window',
    items: ctx.mac
      ? [
          { kind: 'role', role: 'minimize', label: 'Minimise', accel: 'Mod+M' },
          { kind: 'role', role: 'zoom', label: 'Zoom' },
        ]
      : [
          item('window.minimize', 'Minimise', { enabled: ctx.desktop }),
          item('window.maximize', 'Maximise or Restore', { enabled: ctx.desktop }),
          sep,
          item('file.close', 'Close Window', { accel: 'Ctrl+W', enabled: ctx.desktop }),
        ],
  };

  const help: MenuSpec = {
    id: 'help',
    label: 'Help',
    items: [
      item('help.docs', 'Documentation', { external: true }),
      item('help.shortcuts', 'Keyboard Shortcuts', { accel: 'Mod+/' }),
      sep,
      item('help.report', 'Report a Problem…'),
    ],
  };

  return [lobstack, file, edit, view, go, window, help].map((m) => ({
    ...m,
    items: titleItems(m.items),
  }));
}

/**
 * Every word capitalised, as Brandon wrote it: "Check For Updates", "Sign
 * Out", "Create Workspace". Done here, once, so a label added later cannot
 * forget. "AI" and other all-caps words are left as they are.
 */
export function titleCase(label: string): string {
  return label.replace(/(^|[\s(])([a-z])/g, (_m, pre: string, c: string) => pre + c.toUpperCase());
}

function titleItems(items: MenuItemSpec[]): MenuItemSpec[] {
  return items.map((i) => {
    if (i.kind === 'sep') return i;
    if (i.kind === 'sub') {
      // A workspace's name is the user's own words; only the sub-menu's label is ours.
      const ours = !i.items.some((x) => x.kind === 'item' && x.id.startsWith('file.workspace.'));
      return { ...i, label: titleCase(i.label), items: ours ? titleItems(i.items) : i.items };
    }
    return { ...i, label: titleCase(i.label) };
  });
}

/** "⇧⌘N" on a Mac, "Ctrl+Shift+N" elsewhere. */
export function accelLabel(accel: Accel, mac: boolean): string {
  const parts = accel.split('+').filter(Boolean);
  // "Mod+=" splits fine; "Mod++" would not, so the zoom keys use "=".
  if (!mac) return parts.map((p) => (p === 'Mod' ? 'Ctrl' : p)).join('+');
  const glyph: Record<string, string> = { Mod: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃' };
  // The Mac's own order for modifiers, ⌃⌥⇧⌘, whatever order the accel names them in: ⇧⌘N, not ⌘⇧N.
  const order = ['Ctrl', 'Alt', 'Shift', 'Mod'];
  const mods = parts.filter((p) => order.includes(p)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const rest = parts.filter((p) => !order.includes(p));
  return [...mods, ...rest].map((p) => glyph[p] ?? p).join('');
}

/** The shell's accelerator syntax (Tauri's), for the Mac menu. */
export function accelNative(accel: Accel): string {
  return accel.replace(/\bMod\b/g, 'CmdOrCtrl');
}

/** Every command id a menu can send, so the handler can be checked for gaps. */
export function commandIds(menus: MenuSpec[]): string[] {
  const out = new Set<string>();
  const walk = (items: MenuItemSpec[]): void => {
    for (const i of items) {
      if (i.kind === 'item') out.add(i.id);
      else if (i.kind === 'sub') walk(i.items);
    }
  };
  for (const m of menus) walk(m.items);
  return [...out];
}

export type { SectionId };
