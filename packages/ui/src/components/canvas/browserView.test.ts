import { describe, expect, it } from 'vitest';
import { toPage } from './browserInput.js';
import { STAGE_PAD, STEPS_BESIDE_W, chooseLayout, pageWidthIn, viewChanged, viewFor } from './browserView.js';

const RATIO = 1280 / 800;

describe('where the step strip goes', () => {
  it('under the page in a pane half a window wide, where the page is narrow and the pane tall', () => {
    // The owner's screenshot: a ~800 x 830 pane. Beside, the page was 519 px wide.
    const area = { width: 799, height: 831 };
    expect(chooseLayout(area, RATIO, true)).toBe('under');
    expect(pageWidthIn('under', area, RATIO)).toBe(799 - STAGE_PAD * 2);
    expect(pageWidthIn('beside', area, RATIO)).toBe(799 - STEPS_BESIDE_W - STAGE_PAD * 2);
  });

  it('beside the page in a wide, short pane, where the page is held by its height anyway', () => {
    expect(chooseLayout({ width: 1500, height: 620 }, RATIO, true)).toBe('beside');
  });

  it('nowhere when the person hid it: the page has the whole pane', () => {
    const area = { width: 931, height: 831 };
    expect(chooseLayout(area, RATIO, false)).toBe('alone');
    expect(pageWidthIn('alone', area, RATIO)).toBe(931 - STAGE_PAD * 2);
  });

  it('always picks the layout with the larger page', () => {
    for (const width of [420, 640, 900, 1200, 1600]) {
      for (const height of [380, 600, 900, 1200]) {
        const area = { width, height };
        const pick = chooseLayout(area, RATIO, true);
        const other = pick === 'beside' ? 'under' : 'beside';
        expect(pageWidthIn(pick, area, RATIO)).toBeGreaterThanOrEqual(pageWidthIn(other, area, RATIO) - 1);
      }
    }
  });

  it('grows with the pane: a maximised canvas shows a bigger page', () => {
    const normal = { width: 799, height: 831 };
    const max = { width: 931, height: 831 };
    const w = (a: typeof normal) => pageWidthIn(chooseLayout(a, RATIO, true), a, RATIO);
    expect(w(max)).toBeGreaterThan(w(normal));
  });

  it('never gives a negative page in a pane too small to hold one', () => {
    expect(pageWidthIn('beside', { width: 100, height: 100 }, RATIO)).toBe(0);
  });
});

describe('the pixels the tab asks for', () => {
  it('the picture as shown, times the screen’s pixel ratio', () => {
    expect(viewFor({ width: 775, height: 484.4 }, 2)).toEqual({ width: 1550, height: 969 });
    expect(viewFor({ width: 775, height: 484.4 }, 1)).toEqual({ width: 775, height: 484 });
  });

  it('nothing for a picture with no size, and ratio 1 for a nonsense ratio', () => {
    expect(viewFor({ width: 0, height: 300 }, 2)).toBeNull();
    expect(viewFor({ width: 400, height: 300 }, Number.NaN)).toEqual({ width: 400, height: 300 });
  });

  it('tells the browser again only when the size moved more than a few pixels', () => {
    expect(viewChanged(null, { width: 10, height: 10 })).toBe(true);
    expect(viewChanged({ width: 1550, height: 969 }, { width: 1554, height: 972 })).toBe(false);
    expect(viewChanged({ width: 1550, height: 969 }, { width: 1600, height: 1000 })).toBe(true);
  });
});

describe('Take over input, whatever the picture’s pixels', () => {
  /*
   * A frame's w/h are the page's CSS size however many pixels its JPEG has
   * (live.ts): the browser sizes frames to the view, so the same page may
   * arrive at 640, 1280 or 2560 pixels wide. Clicks map through the picture's
   * box on screen and the CSS size only, so a sharper frame moves nothing.
   */
  const page = { w: 1280, h: 800 };

  it('a click lands on the same page point at any shown size', () => {
    for (const shown of [519, 775, 907, 1280]) {
      const rect = { left: 30, top: 50, width: shown, height: shown / RATIO };
      // The Verify button's centre on the fixture bank page: (640, 443).
      const at = toPage(rect.left + (640 / 1280) * rect.width, rect.top + (443 / 800) * rect.height, rect, page);
      expect(at).toEqual({ x: 640, y: 443 });
    }
  });

  it('the corners stay the page’s corners, and a point off the picture is held inside it', () => {
    const rect = { left: 0, top: 0, width: 775, height: 484.375 };
    expect(toPage(0, 0, rect, page)).toEqual({ x: 0, y: 0 });
    expect(toPage(775, 484.375, rect, page)).toEqual({ x: 1280, y: 800 });
    expect(toPage(900, -20, rect, page)).toEqual({ x: 1280, y: 0 });
  });
});
