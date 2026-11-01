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

  /*
   * 2026-11-01: the orb is gone and Lob's eyes say what an agent is doing.
   * The state is an attribute the CSS moves; a stuck face is drawn flat.
   */
  it('says a state by the eyes alone, with the words for assistive tech', () => {
    const working = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" state="working" />);
    expect(working).toContain('data-lob="working"');
    expect(working).toContain('aria-label="Ada, working"');
    expect(working.match(/class="lob-eye"/g)?.length).toBe(2);
    const waiting = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" state="waiting" />);
    expect(waiting).toContain('aria-label="Ada, waiting on you"');
    const stuck = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" state="stuck" />);
    expect(stuck).toContain('lob-eyeline');
    expect(stuck).not.toContain('class="lob-eye"');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" />)).not.toContain('data-lob');
  });

  it('gives an uploaded picture a band of eyes for its state, inside its own frame', () => {
    const png = `data:image/png;base64,${btoa('\x89PNG\r\n\x1a\n')}`;
    const html = renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar={png} state="working" />);
    expect(html).toContain('<img');
    expect(html).toContain('class="lob-eyesband" data-lob="working"');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" name="Ada" avatar={png} />)).not.toContain('lob-eyesband');
  });

  it('moves calmly: transform only, on loop tokens, still under reduced motion, never gold', () => {
    const sigil = css('./sigil.css').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const kf of ['lob-glance', 'lob-blink', 'lob-bob', 'lob-idle']) {
      const body = new RegExp(`@keyframes ${kf} \\{([\\s\\S]*?)\\n\\}`).exec(sigil)?.[1] ?? '';
      expect(body, kf).toMatch(/transform/);
      expect(body, kf).not.toMatch(/opacity|fill|color/);
    }
    expect(sigil).toMatch(/animation: lob-glance var\(--loop-glance\)/);
    expect(sigil).toMatch(/animation: lob-blink var\(--loop-blink\)/);
    const reduced = sigil.slice(sigil.indexOf('@media (prefers-reduced-motion: reduce) {\n  [data-lob'));
    expect(reduced).toMatch(/\[data-lob='working'\] \.lob-eyes[\s\S]*?animation: none;\s*transform: translate/);
    expect(reduced).toMatch(/\[data-lob='waiting'\] \.lob-eyes\s*\{\s*animation: none/);
    expect(sigil).toMatch(/animation: lob-idle var\(--loop-idle\)/);
    expect(sigil).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\[data-lively\] \.lob-eyes\s*\{\s*animation: none/);
    expect(sigil).not.toMatch(/--yes|d9b779/i);
  });

  it('has a little idle life from 28px only, so lists stay calm', () => {
    expect(renderToStaticMarkup(<LobMascot size={28} label="" />)).toContain('data-lively=""');
    expect(renderToStaticMarkup(<LobMascot size={24} label="" />)).not.toContain('data-lively');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" size={40} />)).toContain('data-lively=""');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" size={20} />)).not.toContain('data-lively');
  });

  it('has a neutral Lob for the app itself, in every theme', () => {
    expect(css('./sigil.css')).toContain('.lob--neutral { --lob: var(--lob-neutral); }');
    expect(css('../styles/tokens.css').match(/--lob-neutral:/g)?.length).toBe(4);
    expect(renderToStaticMarkup(<LobMascot size={16} colour="neutral" state="waiting" label="" />)).toContain('lob--neutral is-small');
  });

  it('drops the glints and highlight at small sizes', () => {
    expect(renderToStaticMarkup(<BotSigil id="bot_a" size={14} />)).toContain('is-small');
    expect(renderToStaticMarkup(<BotSigil id="bot_a" size={48} />)).not.toContain('is-small');
  });

  it('draws the mascot alone in four expressions, all by the eyes', () => {
    const def = renderToStaticMarkup(<LobMascot />);
    const working = renderToStaticMarkup(<LobMascot expression="working" />);
    const happy = renderToStaticMarkup(<LobMascot expression="happy" />);
    const stuck = renderToStaticMarkup(<LobMascot expression="stuck" />);
    expect(def).toContain('aria-label="Lob, the Lobstack mascot"');
    expect(new Set([def, working, happy, stuck]).size).toBe(4);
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
