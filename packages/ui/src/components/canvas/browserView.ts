/*
 * How big a bot's page is shown, and how sharp (BrowserTab.tsx).
 *
 * Arithmetic only, so tests can hold it. The page keeps its aspect; the
 * question is where the step strip goes so the page is as big as the pane
 * allows -- beside it in a wide pane, under it in a tall one, nowhere when the
 * person hid it -- and how many pixels to ask the browser for, so the picture
 * is drawn 1:1 on the screen it is on rather than stretched.
 */

export type BrowserLayout = 'beside' | 'under' | 'alone';

/** The step strip beside the page: its width (13rem), border included. */
export const STEPS_BESIDE_W = 209;
/** The step strip under the page: the least height it is given (its title and three steps). */
export const STEPS_UNDER_H = 148;
/** The stage's padding round the page, each side (--s-3). */
export const STAGE_PAD = 12;

export interface Area {
  width: number;
  height: number;
}

/** How wide the page is shown in each layout, for an area and a page aspect (width / height). */
export function pageWidthIn(layout: BrowserLayout, area: Area, ratio: number): number {
  const pad = STAGE_PAD * 2;
  const r = ratio > 0 && Number.isFinite(ratio) ? ratio : 1280 / 900;
  const fit = (w: number, h: number): number => Math.max(0, Math.min(w, h * r));
  switch (layout) {
    case 'beside':
      return fit(area.width - STEPS_BESIDE_W - pad, area.height - pad);
    case 'under':
      return fit(area.width - pad, area.height - STEPS_UNDER_H - pad);
    default:
      return fit(area.width - pad, area.height - pad);
  }
}

/**
 * Where the step strip goes: wherever it costs the page least. Beside wins a
 * tie -- the strip has the pane's full height there -- so a short, wide pane
 * keeps it at the side and a tall one (a pane half a window wide) puts it
 * under the page, where the space the page's aspect leaves empty is anyway.
 */
export function chooseLayout(area: Area, ratio: number, steps: boolean): BrowserLayout {
  if (!steps) return 'alone';
  if (area.width <= 0 || area.height <= 0) return 'beside';
  return pageWidthIn('beside', area, ratio) >= pageWidthIn('under', area, ratio) - 1 ? 'beside' : 'under';
}

/**
 * The pixels to ask the browser for: the picture as shown, times the
 * screen's pixel ratio (which counts the window's zoom too). Null for a
 * picture with no size yet.
 */
export function viewFor(shown: Area, devicePixelRatio: number): Area | null {
  const dpr = devicePixelRatio > 0 && Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  if (!(shown.width > 0 && shown.height > 0)) return null;
  return { width: Math.round(shown.width * dpr), height: Math.round(shown.height * dpr) };
}

/** Whether a new view is worth telling the browser: it moved by more than a few pixels. */
export function viewChanged(before: Area | null, next: Area, slop = 8): boolean {
  return !before || Math.abs(before.width - next.width) > slop || Math.abs(before.height - next.height) > slop;
}
