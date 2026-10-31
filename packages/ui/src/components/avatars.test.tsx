import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { STOCK_AVATARS, autoAvatar } from '@harness/core';
import { DRAWN_IDS } from './avatars.js';
import { BotSigil, monogram } from './Sigil.js';

describe('the characters', () => {
  it('draws every character core lists, and nothing it does not', () => {
    expect([...DRAWN_IDS].sort()).toEqual(STOCK_AVATARS.map((a) => a.id).sort());
  });

  it('gives an agent with no picture the character its id lands on', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_triage" name="Inbox triage" />);
    expect(html).toContain('sigil--char');
    expect(html).toContain(`data-character="${autoAvatar('bot_triage')}"`);
    // No letter: the letter is only for an image that cannot render.
    expect(html).not.toContain('>I<');
  });

  it('draws a picked character, and maps a key from the first set to its successor', () => {
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="stock:lob" />)).toContain('data-character="lob"');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="stock:robot" />)).toContain('data-character="visor"');
  });

  it('paints from the hue slot, with no colour inline', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_a" avatar="stock:lob" />);
    expect(html).toMatch(/av-h\d+/);
    expect(html).not.toMatch(/#[0-9a-f]{3,6}/i);
  });

  it('draws no state ring: status is the dot beside the name, not a border', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" />);
    expect(html).not.toContain('data-state');
  });

  it('drops glints and mouths at small sizes', () => {
    expect(renderToStaticMarkup(<BotSigil id="bot_a" size={14} />)).toContain('is-small');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" size={48} />)).not.toContain('is-small');
  });

  it('shows an uploaded image, and the default character for anything it cannot read', () => {
    const png = `data:image/png;base64,${btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))}`;
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar={png} />)).toContain('<img');
    const junk = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="AB" />);
    expect(junk).not.toContain('<img');
    expect(junk).toContain(`data-character="${autoAvatar('bot_a')}"`);
  });

  it('is a neutral placeholder with no id and no picture', () => {
    expect(renderToStaticMarkup(<BotSigil />)).toContain('sigil--blank');
  });

  it('renders outside the app without a runtime', () => {
    expect(() => renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" />)).not.toThrow();
  });

  it('keeps the letter for when a picture fails', () => {
    expect(monogram('  ✦ ')).toBeNull();
    expect(monogram('Ünder')).toBe('Ü');
  });
});
