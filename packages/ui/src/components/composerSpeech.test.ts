import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The one line that says the microphone is open must always be legible.
 *
 * THE BUG THIS PINS, WHICH ONLY A PHONE-WIDTH SCREENSHOT FOUND
 *
 * The speech status first borrowed `.composer__hint` for its styling, which
 * looked harmless and was not. That class is `opacity: 0` until the composer
 * has focus, and `display: none` below 760px. So the sentence telling somebody
 * their microphone was live showed only when the text box happened to be
 * focused, and never at all on a phone — while the recording ran regardless.
 *
 * Asserted against the stylesheet rather than a rendered page because the
 * failure is a cascade question, and because the screenshot run that caught it
 * is not part of the test suite.
 */

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'composer.css'),
  'utf8',
);

/** The body of a rule, by exact selector. */
function rule(selector: string): string {
  const at = css.indexOf(`${selector} {`);
  if (at === -1) return '';
  return css.slice(at, css.indexOf('}', at));
}

describe('the speech status line', () => {
  it('has its own rule rather than borrowing the keyboard hint', () => {
    expect(rule('.composer__speech')).toMatch(/font-size/);
    expect(rule('.composer__speech')).toMatch(/margin/);
  });

  /* The hint is deliberately invisible until focused. The status must not be. */
  it('is not hidden until the composer has focus', () => {
    expect(rule('.composer__hint')).toMatch(/opacity:\s*0/);
    expect(rule('.composer__speech')).not.toMatch(/opacity:\s*0/);
  });

  /* And the hint is gone entirely on a phone, where this matters most. */
  it('is not removed on a phone, where the hint is', () => {
    const phone = css.slice(css.indexOf('@media (max-width: 760px)'));
    expect(phone).toMatch(/\.composer__hint\s*\{[^}]*display:\s*none/);
    expect(phone).not.toMatch(/\.composer__speech[^{]*\{[^}]*display:\s*none/);
  });

  /* Listening comes from the palette so it cannot drift from the button it
     describes -- and it is ink, not the red: red means an error or
     something that can't be undone (2026-11-19), and listening is neither. */
  it('takes its colour from the ink token, not the red or a literal', () => {
    expect(rule('.composer__speech.is-listening')).toContain('var(--text)');
    expect(rule('.composer__mic.is-listening')).toContain('var(--text)');
    expect(rule('.composer__mic.is-listening')).not.toContain('var(--danger)');
    expect(css).not.toMatch(/#da3633/i);
  });
});
