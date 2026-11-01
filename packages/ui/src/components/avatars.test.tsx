import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { STOCK_AVATARS, autoAvatar } from '@harness/core';
import { LobMascot } from './avatars.js';
import { BotSigil, monogram } from './Sigil.js';

const css = (f: string): string => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');

describe('Lob, in a colour per agent', () => {
  it('has a style and a token, in every theme, for every colour core lists', () => {
    const sigil = css('./sigil.css');
    const tokens = css('../styles/tokens.css');
    for (const a of STOCK_AVATARS) {
      expect(sigil, a.id).toContain(`.lob--${a.id} { --lob: var(--lob-${a.id}); }`);
      expect(tokens.match(new RegExp(`--lob-${a.id}:`, 'g'))?.length, a.id).toBe(4);
    }
  });

  it('gives an agent with no picture the colour its id lands on', () => {
    const html = renderToStaticMarkup(<BotSigil id="bot_triage" name="Inbox triage" />);
    expect(html).toContain('sigil--lob');
    expect(html).toContain(`lob--${autoAvatar('bot_triage')}`);
    expect(html).not.toContain('>I<');
  });

  it('draws a picked colour, and maps keys from every earlier set to a colour', () => {
    expect(renderToStaticMarkup(<BotSigil id="bot_a" avatar="stock:mint" />)).toContain('data-colour="mint"');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" avatar="stock:robot" />)).toContain('data-colour="slate"');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" avatar="stock:round-1" />)).toContain('data-colour="teal"');
  });

  it('is one character: one body, two eyes, no mouth, no colour inline', () => {
    for (const a of STOCK_AVATARS) {
      const html = renderToStaticMarkup(<BotSigil id="x" avatar={`stock:${a.id}`} size={48} />);
      expect(html.match(/class="lob-body"/g)?.length, a.id).toBe(1);
      expect(html.match(/class="lob-eye"/g)?.length, a.id).toBe(2);
      expect(html).not.toMatch(/#[0-9a-f]{3,6}/i);
    }
  });

  it('draws no ring: status is the dot beside the name, not a border', () => {
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" />)).not.toContain('data-state');
  });

  it('drops the glints and highlight at small sizes', () => {
    expect(renderToStaticMarkup(<BotSigil id="bot_a" size={14} />)).toContain('is-small');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" size={48} />)).not.toContain('is-small');
  });

  it('draws the mascot alone in three expressions, all by the eyes', () => {
    const def = renderToStaticMarkup(<LobMascot />);
    const working = renderToStaticMarkup(<LobMascot expression="working" />);
    const happy = renderToStaticMarkup(<LobMascot expression="happy" />);
    expect(def).toContain('aria-label="Lob, the Lobstack mascot"');
    expect(new Set([def, working, happy]).size).toBe(3);
    expect(happy).toContain('lob-eyeline');
    expect(renderToStaticMarkup(<LobMascot label="" />)).toContain('aria-hidden="true"');
  });

  it('shows an uploaded image, and the default colour for anything it cannot read', () => {
    const png = `data:image/png;base64,${btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))}`;
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar={png} />)).toContain('<img');
    const junk = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar="AB" />);
    expect(junk).not.toContain('<img');
    expect(junk).toContain(`data-colour="${autoAvatar('bot_a')}"`);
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
