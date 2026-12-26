import { setShellZoom } from './platform.js';

/**
 * Page zoom for the desktop app: View → Zoom In / Zoom Out / Actual Size.
 *
 * The same steps a browser uses, so ⌘= feels the way it does everywhere else,
 * remembered per device, and applied by the shell (the whole webview scales,
 * text and layout together). In a browser tab the browser's own zoom is the
 * right one, so nothing here runs.
 */
const STEPS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;
const KEY = 'harness.zoom';

function read(): number {
  try {
    const v = Number(globalThis.localStorage?.getItem(KEY));
    if (STEPS.includes(v as (typeof STEPS)[number])) return v;
  } catch {
    /* private mode */
  }
  return 1;
}

let current = read();

export function zoomLevel(): number {
  return current;
}

/** The next step up or down from a level, or the same level at either end. */
export function stepZoom(level: number, dir: 1 | -1): number {
  const i = STEPS.findIndex((s) => s >= level - 1e-6);
  const at = i < 0 ? STEPS.length - 1 : i;
  const next = Math.min(STEPS.length - 1, Math.max(0, at + dir));
  return STEPS[next]!;
}

async function apply(level: number): Promise<void> {
  if (!(await setShellZoom(level))) return;
  current = level;
  try {
    globalThis.localStorage?.setItem(KEY, String(level));
  } catch {
    /* nothing to do */
  }
}

export const zoomIn = (): Promise<void> => apply(stepZoom(current, 1));
export const zoomOut = (): Promise<void> => apply(stepZoom(current, -1));
/** Straight to one of the steps. */
export const setZoom = (level: number): Promise<void> => (STEPS.includes(level as (typeof STEPS)[number]) ? apply(level) : Promise.resolve());
export const zoomReset = (): Promise<void> => apply(1);
/** On boot: put back the level the person last chose. */
export const restoreZoom = (): Promise<void> => (current === 1 ? Promise.resolve() : apply(current));
