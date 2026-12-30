/*
 * Fit, zoom and pan for the canvas stage (C3), as arithmetic: no DOM here, so
 * every rule is a test (zoom.test.ts).
 *
 * The stage draws its content at (tx, ty) scaled by s, origin top-left:
 *
 *     screen = t + s * content
 *
 * so zooming around a point p keeps the content under p where it was:
 *
 *     content = (p - t) / s   =>   t' = p - (p - t) * s' / s
 *
 * "Fit" is the scale at which the whole thing is in view with a margin; a
 * picture is never blown up past its own size to fit, a design is.
 */

export interface Size {
  w: number;
  h: number;
}

export interface View {
  s: number;
  tx: number;
  ty: number;
}

export const ZOOM_MIN = 0.05;
export const ZOOM_MAX = 8;

/** The stops − and + walk, and the menu offers some of. */
export const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4, 6, 8];

export function clampScale(s: number): number {
  if (!Number.isFinite(s)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, s));
}

/** The largest scale at which `content` sits inside `view` with `pad` all round, up to `cap`. */
export function fitScale(view: Size, content: Size, pad: number, cap = Number.POSITIVE_INFINITY): number {
  if (content.w <= 0 || content.h <= 0 || view.w <= 0 || view.h <= 0) return 1;
  const s = Math.min((view.w - 2 * pad) / content.w, (view.h - 2 * pad) / content.h, cap);
  return clampScale(s);
}

/** A page at a device width: fitted across, never enlarged. */
export function fitWidth(view: Size, width: number, pad: number): number {
  if (width <= 0 || view.w <= 0) return 1;
  return clampScale(Math.min(1, (view.w - 2 * pad) / width));
}

/** The next stop from `s` in a direction, past the nearest so a click always moves. */
export function stepScale(s: number, dir: 1 | -1): number {
  const next = dir > 0 ? ZOOM_STEPS.find((z) => z > s * 1.01) : [...ZOOM_STEPS].reverse().find((z) => z < s * 0.99);
  return next ?? (dir > 0 ? ZOOM_MAX : ZOOM_MIN);
}

/**
 * A wheel's delta as a scale factor. A trackpad's pinch arrives as many small
 * deltas and should feel continuous; a mouse's notch is about 100px and
 * should be one gentle step (about 1.28x), never a leap.
 */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-Math.sign(px) * Math.min(Math.abs(px) * 0.01, 0.25));
}

/** Zoom to `s` keeping the content under `at` (stage coordinates) where it is. */
export function zoomAt(v: View, s: number, at: { x: number; y: number }): View {
  const next = clampScale(s);
  const k = next / v.s;
  return { s: next, tx: at.x - (at.x - v.tx) * k, ty: at.y - (at.y - v.ty) * k };
}

/**
 * Keep the content in reach. Along an axis where it fits, it is centred; where
 * it is bigger than the stage, its edges may not come further in than `pad`.
 */
export function clampPan(v: View, view: Size, content: Size, pad: number): View {
  const axis = (t: number, room: number, size: number): number => {
    const drawn = size * v.s;
    if (drawn + 2 * pad <= room) return (room - drawn) / 2;
    return Math.min(pad, Math.max(room - drawn - pad, t));
  };
  return { s: v.s, tx: axis(v.tx, view.w, content.w), ty: axis(v.ty, view.h, content.h) };
}

/** Centred at a scale: where a stage starts, and where Fit and 100% land. */
export function centred(s: number, view: Size, content: Size): View {
  return { s, tx: (view.w - content.w * s) / 2, ty: (view.h - content.h * s) / 2 };
}

/** What the zoom control prints. */
export function percent(s: number): string {
  return `${Math.round(s * 100)}%`;
}
