import { describe, expect, it } from 'vitest';
import { RENDER_SCALE, castSize } from './live.js';

/* How big a live frame may be: sized to the pane that shows it, never past the page's pixels. */

const PAGE = { width: 1280, height: 900 };

describe('castSize', () => {
  it('sends the page at its CSS size until a window says how big it shows it', () => {
    expect(castSize([], PAGE)).toEqual({ maxWidth: 1280, maxHeight: 900 });
  });

  it('follows the picture as shown, in device pixels, rounded up to a step', () => {
    // A 700 x 492 CSS-pixel picture on a 2x screen.
    expect(castSize([{ width: 1400, height: 984 }], PAGE)).toEqual({ maxWidth: 1440, maxHeight: 1120 });
  });

  it('a small pane gets a small frame, but never a postage stamp', () => {
    expect(castSize([{ width: 300, height: 210 }], PAGE)).toEqual({ maxWidth: 480, maxHeight: 320 });
  });

  it('never asks for more pixels than the page is drawn with', () => {
    expect(castSize([{ width: 4000, height: 2800 }], PAGE)).toEqual({ maxWidth: 1280 * RENDER_SCALE, maxHeight: 900 * RENDER_SCALE });
    expect(castSize([{ width: 4000, height: 2800 }], PAGE, 1)).toEqual({ maxWidth: 1280, maxHeight: 900 });
  });

  it('serves the biggest of several watchers', () => {
    expect(castSize([{ width: 800, height: 560 }, { width: 1900, height: 1336 }], PAGE)).toEqual({ maxWidth: 1920, maxHeight: 1440 });
  });

  it('ignores a view that is not a size', () => {
    expect(castSize([{ width: Number.NaN, height: 10 }], PAGE)).toEqual({ maxWidth: 1280, maxHeight: 900 });
  });

  it('moves in steps, so a pane dragged a few pixels keeps its screencast', () => {
    expect(castSize([{ width: 1300, height: 920 }], PAGE)).toEqual(castSize([{ width: 1430, height: 950 }], PAGE));
  });
});
