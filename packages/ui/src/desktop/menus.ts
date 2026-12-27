import type { MenuRow } from './parts.js';
import { mayKeep, type ItemKey } from './placed.js';
import { deskApp } from './apps.js';
import { isViewer } from './openFile.js';
import { printOf } from './printOf.js';
import type { AppId } from './windows.js';

/**
 * Every menu of the desktop itself, as the design has them: which items, in
 * what order, and what is off when. Plain data: a row says which command it
 * is, and `rowsOf` gives it to whoever runs commands (shell/commands.ts).
 */
export type Row = { label: string; cmd: string; note?: string; on?: boolean; off?: boolean } | null;
export const rowsOf = (rows: readonly Row[], run: (cmd: string) => void): MenuRow[] =>
  rows.map((r) => r && { label: r.label, note: r.note, ...(r.on === undefined ? {} : { on: r.on }), ...(r.off ? { disabled: true } : {}), run: () => run(r.cmd) });

const row = (label: string, cmd: string, note?: string, off?: boolean): Row => ({ label, cmd, ...(note ? { note } : {}), ...(off ? { off } : {}) });

export interface BarNow {
  front: AppId | null;
  dark: boolean;
  bigText: boolean;
  full: boolean;
  magnified: boolean;
  /** Approvals waiting. */
  pending: number;
  paused: boolean;
  /** A file is picked in the Files window. */
  picked: boolean;
  /** What is in front can go on paper (`printable`). */
  prints: boolean;
  /** Lobstack Code has files to save out. */
  changed: boolean;
  loggedIn: boolean;
  /** This computer has a lock screen to go to. */
  canLock: boolean;
  /** Only the installed app can quit. */
  canQuit: boolean;
  /** Workspaces other than this one. */
  others: ReadonlyArray<{ id: string; name: string }>;
  /** Windows open in this workspace, front first. */
  windows: ReadonlyArray<{ app: AppId; front: boolean }>;
}

const NEW: Partial<Record<AppId, readonly [string, string?]>> = {
  mail: ['New Email', 'Ctrl N'],
  files: ['New Folder', 'Ctrl Shift N'],
  calendar: ['New Event', 'Ctrl N'],
  browser: ['New Tab', 'Ctrl T'],
  terminal: ['Clear the Shell', 'Ctrl L'],
  agents: ['New Agent'],
  code: ['New Astac File', 'Ctrl N'],
};
/** What a window has that can go on paper. */
export const printable = (front: AppId | null, picked: boolean): boolean => (front === 'files' ? picked : front !== null && (isViewer(front) || printOf(front) !== null));

const moves = (others: BarNow['others']): Row[] => others.slice(0, 5).map((s) => row(`Move to ${s.name}`, `move:${s.id}`));

export function barMenus(s: BarNow): ReadonlyArray<readonly [string, readonly Row[]]> {
  const none = s.front === null;
  const [make, key] = (s.front && NEW[s.front]) || ['New Job', 'Ctrl Space'];
  return [
    [
      'File',
      [
        ...(s.front === 'code' ? [row('Open a Folder From Your Computer…', 'code:open'), row('Save Changed Files to Your Computer…', 'code:save', undefined, !s.changed), null] : []),
        row(make, 'new', key),
        row('Open…', 'search', 'Ctrl Space'),
        null,
        row('Print…', 'print', 'Ctrl P', !s.prints),
        row('Scan a Document…', 'scan'),
        row('Add Your Own Files…', 'addFiles'),
        null,
        row('Close Window', 'close', 'Ctrl W', none),
        null,
        ...(s.canLock ? [row('Lock Screen', 'lock', 'Ctrl L')] : []),
        s.loggedIn ? row('Log Out', 'logOut') : row('Log In', 'logIn'),
        ...(s.canQuit ? [row('Quit LobstackOS', 'quit')] : []),
      ],
    ],
    [
      'Edit',
      [
        row('Undo', 'undo', 'Ctrl Z'),
        row('Redo', 'redo', 'Ctrl Shift Z'),
        null,
        row('Cut', 'cut', 'Ctrl X'),
        row('Copy', 'copy', 'Ctrl C'),
        row('Paste', 'paste', 'Ctrl V'),
        row('Paste from History…', 'clipboard', 'Ctrl Shift V'),
        row('Select All', 'selectAll', 'Ctrl A'),
        null,
        row('Find…', 'find', 'Ctrl F'),
        row('Emoji and Symbols…', 'emoji', 'Ctrl .'),
      ],
    ],
    [
      'View',
      [
        { label: 'Light', cmd: 'light', on: !s.dark },
        { label: 'Dark', cmd: 'dark', on: s.dark },
        null,
        { label: 'Larger Text', cmd: 'bigText', on: s.bigText },
        null,
        row('Zoom Window', 'zoom', undefined, none),
        row(s.full ? 'Leave Full Screen' : 'Enter Full Screen', 'fullScreen', 'F11'),
        row('Overview', 'overview', 'F3'),
        null,
        row(s.magnified ? 'Stop Magnifying' : 'Magnify the Screen', 'magnify', 'Ctrl Alt +'),
        row('Record the Screen…', 'record', 'Ctrl Shift R'),
      ],
    ],
    [
      'Agents',
      [
        row('Ask Lobstack…', 'search', 'Ctrl Space'),
        row('Ask About This…', 'askAbout', 'Ctrl Shift A'),
        row('Approvals', 'approvals', s.pending > 0 ? String(s.pending) : undefined),
        row('Receipts', 'receipts'),
        null,
        row('Work', 'work', 'Ctrl Shift Esc'),
        row(s.paused ? 'Resume All Agents' : 'Pause All Agents', 'pauseAll'),
        null,
        row('Manage Agents', 'agents'),
        row('What Agents Can Touch', 'access'),
        row('Automations', 'automations'),
        row('New Agent', 'newAgent'),
        row('Get Agents in the Store', 'storeAgents'),
        row('Write an Agent in Astac', 'astac'),
      ],
    ],
    [
      'Window',
      [
        row('New Window', 'newWindow', 'Ctrl Shift N', !(s.front === 'files' && s.picked)),
        null,
        row('Minimize', 'minimize', 'Ctrl M', none),
        row('Zoom', 'zoom', undefined, none),
        null,
        row('Snap Left', 'snap:left', 'Ctrl ←', none),
        row('Snap Right', 'snap:right', 'Ctrl →', none),
        row('Overview and Workspaces', 'overview', 'F3'),
        row('Switch Windows', 'switch', 'Alt `'),
        row('Next Workspace', 'nextSpace', 'Ctrl Alt →', s.others.length === 0),
        row('New Workspace…', 'newSpace'),
        ...(none ? [] : moves(s.others)),
        ...(s.windows.length > 0 ? [null] : []),
        ...s.windows.map((w): Row => ({ label: deskApp(w.app).name, cmd: `open:${w.app}`, on: w.front })),
      ],
    ],
    [
      'Help',
      [
        row('Keyboard Shortcuts', 'keys', 'Ctrl /'),
        row('Lobstack Shell Commands', 'shellHelp'),
        row('Learn Astac', 'learnAstac'),
        row('Try a Problem', 'problem'),
        row('Run Setup Again', 'setup'),
        null,
        row('About LobstackOS', 'about'),
      ],
    ],
  ];
}

/** Right-click on the wallpaper. */
export const deskMenu = (dark: boolean): Row[] => [
  row('Ask Lobstack…', 'search', 'Ctrl Space'),
  row('New Folder', 'desk:newFolder'),
  row('Add Your Own Files…', 'desk:addFiles'),
  null,
  row('Add an App…', 'desk:addApp'),
  row('Add a Widget…', 'set:desktop'),
  row('Sort Icons by Name', 'desk:sort'),
  null,
  row('Customize Desktop…', 'set:desktop'),
  row('Change Wallpaper', 'set:look'),
  row('Display Settings', 'set:display'),
  dark ? row('Light Mode', 'light') : row('Dark Mode', 'dark'),
  null,
  row('Show Desktop', 'showDesktop'),
  row('New Workspace…', 'newSpace'),
  row('Overview and Workspaces', 'overview', 'F3'),
];

/** Right-click in a window, where it has no menu of its own. */
export const windowMenu = (s: { selected: boolean; filled: boolean; others: BarNow['others'] }): Row[] => [
  row('Copy', 'copy', 'Ctrl C', !s.selected),
  row('Select All', 'selectWindow', 'Ctrl A'),
  null,
  row('Ask About This Window…', 'askWindow', 'Ctrl Shift A'),
  null,
  row('Snap Left', 'snap:left', 'Ctrl ←'),
  row('Snap Right', 'snap:right', 'Ctrl →'),
  row(s.filled ? 'Restore Size' : 'Zoom', 'zoom'),
  ...moves(s.others),
  null,
  row('Minimize', 'minimize', 'Ctrl M'),
  row('Close Window', 'close', 'Ctrl W'),
];

/** An app, an app from the Store, or an agent: the same choices wherever it is. */
export interface ItemNow {
  key: ItemKey;
  name: string;
  onDesk: boolean;
  inDock: boolean;
  pinned: boolean;
  /** Its window is open. */
  up?: boolean;
  /** An agent the person paused, and one that is a coding program of its own. */
  paused?: boolean;
  outside?: boolean;
  /** Lobstack Code's newest projects. */
  projects?: ReadonlyArray<{ id: string; name: string }>;
}
const OWN: Partial<Record<AppId, readonly Row[]>> = {
  lobstack: [row('Approvals', 'approvals'), row('Receipts', 'receipts')],
  agents: [row('New Agent…', 'newAgent')],
  files: [row('Open Downloads', 'files:downloads'), row('Open Trash', 'files:trash')],
  store: [row('See Updates', 'store:updates')],
  mail: [row('Write an Email', 'mail:new')],
  calendar: [row('Go to Today', 'calendar:today')],
  settings: [row('Models and Plans', 'set:models'), row('Network', 'set:network'), row('Desktop and Dock', 'set:desktop')],
};
export function itemMenu(it: ItemNow): Row[] {
  const agent = it.key.startsWith('ag:');
  const store = it.key.startsWith('st:');
  const app = agent || store ? null : (it.key as AppId);
  const desk = it.onDesk ? row('Remove from Desktop', 'item:offDesk') : row('Add to Desktop', 'item:onDesk');
  if (agent)
    return [
      row(`Talk to ${it.name}`, 'item:open', 'Enter'),
      row('Give It a File…', 'agent:give'),
      row(`Open ${it.name}’s Page`, 'agent:page'),
      row(it.outside ? 'Open in Lobstack Code' : 'Show the Code', 'agent:code'),
      row('Show Receipts', 'agent:receipts'),
      null,
      row(it.paused ? 'Resume' : 'Pause', 'agent:pause'),
      null,
      desk,
    ];
  if (!mayKeep(it.key)) return [row(it.up ? 'Show' : 'Open', 'item:open', 'Enter'), ...(it.up ? [row('Close', 'item:close')] : [])];
  return [
    row(it.up ? 'Show' : 'Open', 'item:open', 'Enter'),
    ...((app && OWN[app]) ?? []),
    ...(app === 'code' ? (it.projects ?? []).slice(0, 3).map((x) => row(x.name, `project:${x.id}`)) : []),
    ...(it.up ? [row('Close', 'item:close')] : []),
    null,
    desk,
    it.inDock ? row('Remove from Dock', 'item:offDock') : row('Keep in Dock', 'item:onDock'),
    it.pinned ? row('Unpin from Start', 'item:offStart') : row('Pin to Start', 'item:onStart'),
    ...(store ? [null, row('App Info', 'item:info'), row('Uninstall…', 'item:remove')] : app !== 'lobstack' && app !== 'settings' ? [null, row('What Agents Can Do Here', 'access')] : []),
  ];
}

export const dockMenu = (s: { hides: boolean; agents: boolean }): Row[] => [
  row('Desktop and Dock Settings', 'set:desktop'),
  row(s.hides ? 'Always Show the Dock' : 'Hide the Dock Until I Need It', 'dock:hide'),
  row(s.agents ? 'Hide Agents Here' : 'Show Agents Here', 'dock:agents'),
];
export const startMenu = (all: boolean): Row[] => [row(all ? 'Show Pinned' : 'Show All Apps', 'start:all'), row('Get More Apps', 'store:apps')];

/** What is picked on the desktop. */
export interface PickedNow {
  files: number;
  folders: number;
  apps: number;
  /** This Computer, Home and Trash: they always stay. */
  fixed: number;
}
export function iconMenu(s: PickedNow): Row[] {
  const n = s.files + s.folders + s.apps + s.fixed;
  if (n === 1) {
    if (s.fixed) return [row('Open', 'icon:open', 'Enter')];
    if (s.apps) return [row('Open', 'icon:open', 'Enter'), null, row('Remove from Desktop', 'icon:trash', 'Delete')];
    if (s.folders) return [row('Open', 'icon:open', 'Enter'), row('Agents Who Can Use It…', 'icon:access'), row('Move To…', 'icon:move'), null, row('Move to Trash', 'icon:trash', 'Delete')];
    return [row('Open', 'icon:open', 'Enter'), row('Open in New Window', 'icon:newWindow'), row('Give to an Agent', 'icon:give'), null, row('Move to Trash', 'icon:trash', 'Delete')];
  }
  const things = s.files + s.folders;
  return [
    row(`Open ${n} Items`, 'icon:open', 'Enter'),
    ...(s.files ? [row(`Give ${s.files} ${s.files === 1 ? 'File' : 'Files'} to an Agent`, 'icon:give')] : []),
    null,
    row(`Move ${things || n} to Trash`, 'icon:trash', 'Delete'),
  ];
}

/** Every key the design's own list names, in its order. */
export const KEYS: ReadonlyArray<readonly [readonly string[], string]> = [
  [['Ctrl', 'Space'], 'Ask Lobstack or search'],
  [['Ctrl', 'Shift', 'A'], 'Ask about anything on screen, or take a picture of it'],
  [['Ctrl', 'K'], 'Search inside the Lobstack app'],
  [['Ctrl', 'Shift', 'Esc'], 'Work: what agents are doing'],
  [['F3'], 'Overview and Workspaces'],
  [['Ctrl', '←'], 'Snap the window left (→ for right)'],
  [['Ctrl', 'Alt', '→'], 'Next workspace (or a number)'],
  [['Ctrl', 'L'], 'Lock'],
  [['Tab'], 'Next button or field'],
  [['Enter'], 'Press the button you’re on'],
  [['Esc'], 'Close'],
  [['Ctrl', '/'], 'This list'],
];
