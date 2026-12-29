import type { AppId } from './windows.js';
import { kept } from './kept.js';

/** How this LobstackOS looks and behaves, as chosen in Settings. Each is kept on this computer (kept.ts). */

/** The design's own five, or one from a hue (custom/colors.ts). */
export type Accent = 'blue' | 'sea' | 'clay' | 'moss' | 'stone' | 'hue';
export type Size = 's' | 'm' | 'l';

/** Personalization › Desktop and Dock. */
export const deskPrefs = kept('harness.desktop.look', {
  icons: true,
  size: 'm' as Size,
  names: true,
  inOrder: false,
  computer: true,
  home: true,
  trash: true,
  dockSize: 'm' as Size,
  dockHide: false,
  dockAgents: true,
  accent: 'blue' as Accent,
  hue: 300,
});

/** Where each icon on the desktop was put, by its column and row. */
export const deskCells = kept('harness.desktop.cells', { cells: {} as Record<string, readonly [col: number, row: number]> });

export type WidgetId = 'clock' | 'today' | 'waiting' | 'agents' | 'money' | 'note' | 'month' | 'ask' | 'spend' | 'next' | 'done' | 'mail' | 'computer' | 'timer' | 'shelf';
export const widgets = kept('harness.widgets', { list: [] as { id: WidgetId; x: number; y: number }[], note: '' });

/** Personalization › Lock Screen and Screen Saver. `after`: minutes, 0 is never. */
export type SaverId = 'work' | 'drift' | 'clock';
export const saverPrefs = kept('harness.saver', { style: 'work' as SaverId, after: lockedAfter() ?? 5, pin: true, hideDetails: true });
/** What "Lock after" was, before the screen saver did it. */
function lockedAfter(): number | null {
  try {
    const v = globalThis.localStorage?.getItem('harness.lock.after');
    return v ? ({ '0': 0, '1': 1, '5': 5, '15': 10, '60': 30 }[v] ?? null) : null;
  } catch {
    return null;
  }
}

/** System › Sound › Alerts. Where and when agents ask is tell.ts. */
export const tellSounds = kept('harness.sounds', { wait: true, approve: true, done: true });
/** System › Notifications › The Brief. */
export const briefPrefs = kept('harness.brief', { on: true });

/** System › Display › Night Light. */
export const nightPrefs = kept('harness.night', { on: false, when: 'sunset' as 'sunset' | 'always' | 'custom' });

/** Accessibility. */
export type Filter = 'none' | 'gray' | 'prot' | 'deut' | 'trit' | 'invert';
export const easePrefs = kept('harness.ease', {
  text: 0,
  pointer: 0,
  filter: 'none' as Filter,
  bold: false,
  focus: false,
  contrast: false,
  captions: false,
  flash: false,
  targets: false,
  dwell: false,
  hold: false,
  calm: false,
  still: false,
  aloud: false,
  steps: false,
  cursors: false,
  reader: false,
  zoom: 1,
});

/** Time and Language. `region`: '' is this computer's own. */
export const regionPrefs = kept('harness.region', { region: '', week: 'auto' as 'auto' | 'mon' | 'sun' });

/** System › Apps and Startup, and Privacy › Clipboard. */
export const appPrefs = kept('harness.apps', { web: 'browser' as 'browser' | 'yours', start: ['lobstack'] as AppId[] });

/** Personalization › Theme and Wallpaper › Agent Cursors. */
export type CursorShape = 'arrow' | 'comet' | 'ring' | 'pixel' | 'spark' | Charm;
/** What is on your shelf in the Store, each earned once (custom/shelf.ts). An agent can carry one instead of an arrow. */
export type Charm = 'bell' | 'sphere' | 'plane' | 'planet' | 'brush' | 'arch' | 'cube' | 'arm' | 'crane';
export const cursorPrefs = kept('harness.cursors', { show: 'away' as 'away' | 'always' | 'never', shape: 'arrow' as CursorShape, size: 'm' as Size, name: true, doing: true, trail: true });
/** Your own pointer. */
export type Pointer = 'system' | 'ink' | 'pixel' | 'comet' | 'ring';
export const pointerPrefs = kept('harness.pointer', { shape: 'system' as Pointer });

/** The theme's own third choice: light by day, dark at night. */
export const autoTheme = kept('harness.theme.auto', { on: false });

/** Your picture and color on this computer. The name and email are your account's. */
export const mePrefs = kept('harness.me', { name: '', color: 5, photo: '' });
