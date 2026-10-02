import { describe, expect, it } from 'vitest';
import { centred, clampPan, clampScale, fitScale, fitWidth, percent, stepScale, wheelFactor, zoomAt, ZOOM_MAX, ZOOM_MIN } from './zoom.js';

describe('fit', () => {
  it('fits a story design inside the stage with its margin, by its tighter side', () => {
    // 1080 x 1920 in a 600 x 800 stage, 32px all round: height decides.
    expect(fitScale({ w: 600, h: 800 }, { w: 1080, h: 1920 }, 32)).toBeCloseTo((800 - 64) / 1920, 6);
    // A link preview in the same stage: width decides.
    expect(fitScale({ w: 600, h: 800 }, { w: 1200, h: 630 }, 32)).toBeCloseTo((600 - 64) / 1200, 6);
  });

  it('never blows a small picture up past its own size when capped', () => {
    expect(fitScale({ w: 1000, h: 800 }, { w: 200, h: 100 }, 24, 1)).toBe(1);
    expect(fitScale({ w: 1000, h: 800 }, { w: 200, h: 100 }, 24)).toBeGreaterThan(1);
  });

  it('fits a page at a device width across, and never enlarges it', () => {
    expect(fitWidth({ w: 600, h: 800 }, 1280, 24)).toBeCloseTo((600 - 48) / 1280, 6);
    expect(fitWidth({ w: 1200, h: 800 }, 390, 24)).toBe(1);
  });

  it('survives an empty stage or content', () => {
    expect(fitScale({ w: 0, h: 0 }, { w: 100, h: 100 }, 10)).toBe(1);
    expect(fitScale({ w: 100, h: 100 }, { w: 0, h: 0 }, 10)).toBe(1);
  });

  it('centres the content in the stage', () => {
    expect(centred(0.5, { w: 600, h: 800 }, { w: 1080, h: 1920 })).toEqual({ s: 0.5, tx: 30, ty: -80 });
  });
});

describe('zoom', () => {
  it('keeps the point under the pointer where it was', () => {
    const before = { s: 0.5, tx: 40, ty: 20 };
    const at = { x: 300, y: 250 };
    const after = zoomAt(before, 1, at);
    // The content point under `at`, before and after, is the same.
    const under = (v: typeof before) => ({ x: (at.x - v.tx) / v.s, y: (at.y - v.ty) / v.s });
    expect(under(after).x).toBeCloseTo(under(before).x, 6);
    expect(under(after).y).toBeCloseTo(under(before).y, 6);
    expect(after.s).toBe(1);
  });

  it('walks the stops, always moving at least one', () => {
    expect(stepScale(1, 1)).toBe(1.25);
    expect(stepScale(1, -1)).toBe(0.9);
    expect(stepScale(0.42, 1)).toBe(0.5);
    expect(stepScale(0.42, -1)).toBe(0.33);
    expect(stepScale(ZOOM_MAX, 1)).toBe(ZOOM_MAX);
    expect(stepScale(ZOOM_MIN, -1)).toBe(ZOOM_MIN);
  });

  it('clamps to its bounds, and treats nonsense as 100%', () => {
    expect(clampScale(100)).toBe(ZOOM_MAX);
    expect(clampScale(0)).toBe(ZOOM_MIN);
    expect(clampScale(Number.NaN)).toBe(1);
  });

  it('turns a wheel into a smooth factor: in for up, out for down, bounded per event', () => {
    expect(wheelFactor(-10)).toBeGreaterThan(1);
    expect(wheelFactor(10)).toBeLessThan(1);
    expect(wheelFactor(10_000)).toBe(wheelFactor(100));
    // A mouse's notch is one gentle step, not a leap; a pinch's small deltas move a little each.
    expect(wheelFactor(-100)).toBeCloseTo(1.284, 3);
    expect(wheelFactor(-5)).toBeCloseTo(1.051, 3);
    expect(wheelFactor(0)).toBe(1);
    // A line-mode notch is treated as pixels.
    expect(wheelFactor(3, 1)).toBeCloseTo(wheelFactor(48), 6);
  });

  it('prints whole percentages', () => {
    expect(percent(0.4234)).toBe('42%');
    expect(percent(2)).toBe('200%');
  });
});

describe('pan', () => {
  it('centres along an axis where the content fits', () => {
    const v = clampPan({ s: 0.25, tx: -500, ty: 999 }, { w: 600, h: 800 }, { w: 1080, h: 1920 }, 32);
    expect(v.tx).toBeCloseTo((600 - 270) / 2, 6);
    expect(v.ty).toBeCloseTo((800 - 480) / 2, 6);
  });

  it('stops an edge coming further in than the margin when zoomed past the stage', () => {
    const view = { w: 600, h: 800 };
    const content = { w: 1080, h: 1920 };
    expect(clampPan({ s: 1, tx: 200, ty: 0 }, view, content, 32).tx).toBe(32);
    expect(clampPan({ s: 1, tx: -5000, ty: 0 }, view, content, 32).tx).toBe(600 - 1080 - 32);
    expect(clampPan({ s: 1, tx: -100, ty: -300 }, view, content, 32)).toEqual({ s: 1, tx: -100, ty: -300 });
  });
});
