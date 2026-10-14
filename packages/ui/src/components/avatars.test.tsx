import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { STOCK_AVATARS } from '@harness/core';
import { DRAWN_IDS } from './avatars.js';
import { BotSigil, monogram } from './Sigil.js';

describe('stock avatars', () => {
  it('draws every character core lists, and nothing it does not', () => {
    expect([...DRAWN_IDS].sort()).toEqual(STOCK_AVATARS.map((a) => a.id).sort());
  });

  it('draws a stock character in place of the generated mark', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="stock:fox" />);
    expect(html).toContain('sigil--stock');
    expect(html).toContain('av-w');
    // Monochrome: the figure is drawn in the tile's own inks, with no hue.
    expect(html).not.toContain('--hue');
  });

  it('shows an uploaded image, and falls back to the mark for anything it cannot read', () => {
    const png = `data:image/png;base64,${btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))}`;
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar={png} />)).toContain('<img');
    const junk = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="AB" />);
    expect(junk).not.toContain('<img');
    expect(junk).not.toContain('sigil--stock');
  });

  it('renders outside the app without a runtime', () => {
    expect(() => renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" />)).not.toThrow();
  });
});

describe('the agent mark is monochrome, with a state ring', () => {
  it('shows the first letter of the name, and no hue', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_a" name="repo watcher" />);
    expect(html).toContain('sigil--monogram');
    expect(html).toContain('>R<');
    expect(html).not.toContain('--hue');
    // No app state, so no presence: idle, which draws no ring.
    expect(html).toContain('data-state="idle"');
  });

  it('falls back to the figure when there is no letter to show', () => {
    expect(monogram('  ✦ ')).toBeNull();
    expect(monogram('Ünder')).toBe('Ü');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" />)).toContain('<svg');
  });
});
