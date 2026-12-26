import type { AppId } from './windows.js';
import { DOCK_APPS } from './apps.js';
import { kept } from './kept.js';

/** How this LobstackOS looks and behaves, as chosen in Settings. Each is kept on this computer (kept.ts). */

export type Accent = 'blue' | 'sea' | 'clay' | 'moss' | 'stone';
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
  dock: [...DOCK_APPS] as AppId[],
  dockSize: 'm' as Size,
  dockHide: false,
  dockAgents: true,
  accent: 'blue' as Accent,
});

export type WidgetId = 'clock' | 'today' | 'waiting' | 'agents' | 'money' | 'note';
export const widgets = kept('harness.widgets', { list: [] as { id: WidgetId; x: number; y: number }[], note: '' });

/** Personalization › Lock Screen and Screen Saver. `after`: minutes, 0 is never. */
export type SaverId = 'work' | 'drift' | 'clock';
export const saverPrefs = kept('harness.saver', { style: 'work' as SaverId, after: 0, pin: true, hideDetails: true });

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
});

/** Time and Language. `region`: '' is this computer's own. */
export const regionPrefs = kept('harness.region', { region: '', week: 'auto' as 'auto' | 'mon' | 'sun' });

/** System › Apps and Startup, and Privacy › Clipboard. */
export const appPrefs = kept('harness.apps', { web: 'browser' as 'browser' | 'yours', start: ['lobstack'] as AppId[] });

/** The theme's own third choice: light by day, dark at night. */
export const autoTheme = kept('harness.theme.auto', { on: false });

/** Your picture and color on this computer. The name and email are your account's. */
export const mePrefs = kept('harness.me', { name: '', color: 5, photo: '' });
