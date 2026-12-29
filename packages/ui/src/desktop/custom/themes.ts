import { applyTheme } from '../../state/app.js';
import { autoTheme, cursorPrefs, deskPrefs, pointerPrefs, type Accent, type CursorShape, type Pointer } from '../prefs.js';
import { setWall } from '../wallpaper.js';

/** Everything at once: wallpaper, light or dark, accent, your pointer and your agents' cursors. */
export interface Theme {
  id: string;
  name: string;
  line: string;
  wall: string;
  look: 'light' | 'dark';
  accent: Accent;
  hue?: number;
  cursor: CursorShape;
  pointer: Pointer;
}
export const THEMES: readonly Theme[] = [
  { id: 'drift', name: 'Drift', line: 'How LobstackOS arrives', wall: 'fold', look: 'dark', accent: 'blue', cursor: 'arrow', pointer: 'system' },
  { id: 'mainframe', name: 'Mainframe', line: 'Falling code, green on black', wall: 'live-rain', look: 'dark', accent: 'hue', hue: 150, cursor: 'pixel', pointer: 'pixel' },
  { id: 'deep-space', name: 'Deep Space', line: 'One ringed planet, and quiet', wall: 'ringed-world', look: 'dark', accent: 'stone', cursor: 'comet', pointer: 'comet' },
  { id: 'last-train', name: 'Last Train', line: 'An anime evening, after rain', wall: 'after-rain', look: 'dark', accent: 'hue', hue: 285, cursor: 'spark', pointer: 'ink' },
  { id: 'black-ink', name: 'Black Ink', line: 'Manga, on white paper', wall: 'ink-storm', look: 'light', accent: 'stone', cursor: 'comet', pointer: 'ink' },
  { id: 'clay-studio', name: 'Clay Studio', line: 'Soft shapes in morning light', wall: 'clay-forms', look: 'light', accent: 'clay', cursor: 'ring', pointer: 'ring' },
  { id: 'arcade', name: 'Arcade', line: 'A pixel harbor at night', wall: 'pixel-harbor', look: 'dark', accent: 'hue', hue: 345, cursor: 'pixel', pointer: 'pixel' },
  { id: 'workshop', name: 'Workshop', line: 'For people who build robots', wall: 'steady-hand', look: 'dark', accent: 'clay', cursor: 'ring', pointer: 'ink' },
  { id: 'glasshouse', name: 'Glasshouse', line: 'Code, etched in glass', wall: 'glass-code', look: 'dark', accent: 'sea', cursor: 'spark', pointer: 'ring' },
  { id: 'open-water', name: 'Open Water', line: 'A train across the shallows', wall: 'sea-train', look: 'light', accent: 'hue', hue: 235, cursor: 'arrow', pointer: 'system' },
  { id: 'signal', name: 'Signal', line: 'Lines that move while you work', wall: 'live-tide', look: 'dark', accent: 'hue', hue: 200, cursor: 'ring', pointer: 'ring' },
  { id: 'high-country', name: 'High Country', line: 'Ridges in the mist', wall: 'low-cloud', look: 'dark', accent: 'moss', cursor: 'arrow', pointer: 'system' },
];
export function wearTheme(t: Theme): void {
  autoTheme.set({ on: false });
  applyTheme(t.look);
  setWall(t.wall);
  deskPrefs.set({ accent: t.accent, ...(t.hue === undefined ? {} : { hue: t.hue }) });
  cursorPrefs.set({ shape: t.cursor });
  pointerPrefs.set({ shape: t.pointer });
}
export const isTheme = (t: Theme, now: { wall: string; look: string; accent: Accent; hue: number; cursor: CursorShape; pointer: Pointer }): boolean =>
  t.wall === now.wall && t.look === now.look && t.accent === now.accent && (t.accent !== 'hue' || t.hue === now.hue) && t.cursor === now.cursor && t.pointer === now.pointer;
