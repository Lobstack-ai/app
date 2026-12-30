import type { DesignInfo } from '@harness/core';

/*
 * Words for a design (D2, D4): what its size is called, its pages, and the
 * sentence that keeps its palette as taste. Pure, so design.test.ts can hold
 * the labels a person reads.
 */

/** A preset's name as a person says it. Unknown presets read as Custom. */
const PRESETS: Record<string, string> = {
  story: 'Story',
  square: 'Square',
  a4: 'A4',
  'a4-landscape': 'A4 landscape',
  letter: 'Letter',
  'letter-landscape': 'Letter landscape',
  slide: 'Slide',
  og: 'Link preview',
};

export function presetName(preset: string | null): string {
  return (preset && PRESETS[preset.toLowerCase()]) || 'Custom';
}

/** The size chip: `Story · 1080 × 1920`. */
export function sizeLabel(info: Pick<DesignInfo, 'preset' | 'width' | 'height'>): string {
  return `${presetName(info.preset)} · ${Math.round(info.width)} × ${Math.round(info.height)}`;
}

/** `Page 1 of 6`, or nothing for a single page. */
export function pageLabel(page: number, pages: number): string | null {
  return pages > 1 ? `Page ${page + 1} of ${pages}` : null;
}

/** The devices a web page can be looked at as, by width. */
export const DEVICES = [
  { id: 'fill', label: 'Fill', width: null, tip: 'As wide as the pane' },
  { id: 'phone', label: 'Phone', width: 390, tip: 'Phone · 390 wide' },
  { id: 'tablet', label: 'Tablet', width: 820, tip: 'Tablet · 820 wide' },
  { id: 'desktop', label: 'Desktop', width: 1280, tip: 'Desktop · 1280 wide' },
] as const;

export type DeviceId = (typeof DEVICES)[number]['id'];

export function deviceWidth(id: DeviceId): number | null {
  return DEVICES.find((d) => d.id === id)?.width ?? null;
}

/**
 * Keep This Palette: one plain sentence, kept as taste, that a bot reads
 * before it makes the next design. Values exactly as the design declared them.
 */
export function paletteTaste(info: Pick<DesignInfo, 'palette' | 'fonts' | 'paletteName'>): string {
  const swatches = info.palette.map((p) => `${p.name} ${p.value}`).join(', ');
  const fonts = info.fonts.length ? ` Type: ${info.fonts.join(' and ')}.` : '';
  const named = info.paletteName ? ` (started from the ${info.paletteName} palette)` : '';
  return `Use this palette for designs${named}: ${swatches}.${fonts}`;
}

/**
 * Whether a swatch value is a colour the chip can paint. A palette entry can
 * be any CSS value (a gradient, a length); only colours get a round chip.
 */
export function isPaintable(value: string): boolean {
  const v = value.trim();
  return /^#[0-9a-f]{3,8}$/i.test(v) || /^(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\(/i.test(v) || /^[a-z]+$/i.test(v);
}
