import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { STOCK_AVATARS } from '@harness/core';
import { DRAWN_IDS } from './avatars.js';
import { BotSigil } from './Sigil.js';

describe('stock avatars', () => {
  it('draws every character core lists, and nothing it does not', () => {
    expect([...DRAWN_IDS].sort()).toEqual(STOCK_AVATARS.map((a) => a.id).sort());
  });

  it('draws a stock character in place of the generated mark', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="stock:fox" />);
    expect(html).toContain('sigil--stock');
    expect(html).toContain('av-w');
    // Its designed hue, not the one derived from the id.
    expect(html).toContain('--hue:var(--bot-9)');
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
