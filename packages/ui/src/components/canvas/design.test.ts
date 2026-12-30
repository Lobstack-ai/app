import { describe, expect, it } from 'vitest';
import { deviceWidth, isPaintable, pageLabel, paletteTaste, presetName, sizeLabel } from './design.js';

describe('the size bar', () => {
  it('names every preset the way a person says it, and anything else Custom', () => {
    expect(sizeLabel({ preset: 'story', width: 1080, height: 1920 })).toBe('Story · 1080 × 1920');
    expect(sizeLabel({ preset: 'og', width: 1200, height: 630 })).toBe('Link preview · 1200 × 630');
    expect(sizeLabel({ preset: 'a4-landscape', width: 1123, height: 794 })).toBe('A4 landscape · 1123 × 794');
    expect(sizeLabel({ preset: null, width: 640.4, height: 480 })).toBe('Custom · 640 × 480');
    expect(['square', 'a4', 'letter', 'slide', 'nonsense'].map(presetName)).toEqual(['Square', 'A4', 'Letter', 'Slide', 'Custom']);
  });

  it('counts pages only when there is more than one', () => {
    expect(pageLabel(0, 6)).toBe('Page 1 of 6');
    expect(pageLabel(0, 1)).toBeNull();
  });

  it('knows the device widths', () => {
    expect(deviceWidth('phone')).toBe(390);
    expect(deviceWidth('tablet')).toBe(820);
    expect(deviceWidth('desktop')).toBe(1280);
    expect(deviceWidth('fill')).toBeNull();
  });
});

describe('keeping a palette', () => {
  it('is one plain sentence with every value exactly as declared', () => {
    expect(
      paletteTaste({
        palette: [
          { name: '--bg', value: '#0b0b0c' },
          { name: '--ink', value: '#f5f5f2' },
        ],
        fonts: ['Geist', 'JetBrains Mono'],
        paletteName: null,
      }),
    ).toBe('Use this palette for designs: --bg #0b0b0c, --ink #f5f5f2. Type: Geist and JetBrains Mono.');
    expect(paletteTaste({ palette: [{ name: '--bg', value: '#fff' }], fonts: [], paletteName: 'paper' })).toBe(
      'Use this palette for designs (started from the paper palette): --bg #fff.',
    );
  });

  it('paints a chip only for a colour', () => {
    expect(isPaintable('#0b0b0c')).toBe(true);
    expect(isPaintable('oklch(70% 0.1 200)')).toBe(true);
    expect(isPaintable('linear-gradient(red, blue)')).toBe(false);
    expect(isPaintable('12px')).toBe(false);
  });
});
