import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { STOCK_AVATARS, autoAvatar } from '@harness/core';
import { DRAWN_IDS, LobMascot } from './avatars.js';
import { BotSigil, monogram } from './Sigil.js';

describe('Lob, in head shapes', () => {
  it('draws every head shape core lists, and nothing it does not', () => {
    expect([...DRAWN_IDS].sort()).toEqual(STOCK_AVATARS.map((a) => a.id).sort());
  });

  it('gives an agent with no picture the character its id lands on', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_triage" name="Inbox triage" />);
    expect(html).toContain('sigil--char');
    const auto = autoAvatar('bot_triage');
    expect(html).toContain(`data-character="${auto.id}"`);
    expect(html).toContain(`av-h${auto.hue}`);
    // No letter: the letter is only for an image that cannot render.
    expect(html).not.toContain('>I<');
  });

  it('draws a picked shape and colour, and maps keys from earlier sets to a shape', () => {
    const picked = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="stock:egg-3" />);
    expect(picked).toContain('data-character="egg"');
    expect(picked).toContain('av-h3');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="stock:robot" />)).toContain('data-character="screen"');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="stock:lob" />)).toContain('data-character="round"');
  });

  it('is the same face on every head: one claw antenna and two eyes', () => {
    for (const a of STOCK_AVATARS) {
      const html = renderToStaticMarkup(<BotSigil id="x" avatar={`stock:${a.id}`} size={48} />);
      expect(html.match(/<ellipse class="av-k"/g)?.length, a.id).toBe(2);
      expect(html, a.id).toContain('A5.2 5.2 0 1 1');
    }
  });

  it('draws the mascot alone in three expressions', () => {
    for (const e of ['default', 'working', 'happy'] as const) {
      const html = renderToStaticMarkup(<LobMascot expression={e} />);
      expect(html).toContain('class="mascot av-h4"');
      expect(html).toContain('aria-label="Lob, the Lobstack mascot"');
    }
    expect(renderToStaticMarkup(<LobMascot label="" />)).toContain('aria-hidden="true"');
  });

  it('paints from the hue slot, with no colour inline', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_a" avatar="stock:round" />);
    expect(html).toMatch(/av-h\d+/);
    expect(html).not.toMatch(/#[0-9a-f]{3,6}/i);
  });

  it('draws no state ring: status is the dot beside the name, not a border', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" />);
    expect(html).not.toContain('data-state');
  });

  it('drops glints, mouth and cheeks at small sizes', () => {
    expect(renderToStaticMarkup(<BotSigil id="bot_a" size={14} />)).toContain('is-small');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" size={48} />)).not.toContain('is-small');
  });

  it('shows an uploaded image, and the default character for anything it cannot read', () => {
    const png = `data:image/png;base64,${btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))}`;
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar={png} />)).toContain('<img');
    const junk = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="AB" />);
    expect(junk).not.toContain('<img');
    expect(junk).toContain(`data-character="${autoAvatar('bot_a').id}"`);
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
