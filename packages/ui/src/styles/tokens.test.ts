import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The palette is Lobstack's, and the only way that stays true is if something
 * fails when it stops being true.
 *
 * These are not style opinions being frozen. They are the exact values
 * lobstack.ai and the Console paint with, copied out of the site's
 * `globals.css`. A shade that drifts here is a shade that makes the desktop app
 * look like a different company's product -- and it drifts silently, because
 * #131316 and #141416 are indistinguishable in a diff and obvious side by side.
 *
 * Adding a token is fine. Changing one of these means the website changed, and
 * then this file and the website are edited together.
 */

const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');

/** Every `:root...` rule tokens.css defines, in source order. */
function blocks(): { name: string; body: string }[] {
  const found: { name: string; body: string }[] = [];
  const re = /^[ \t]*(:root[^{;]*)\{/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    // Brace-count to the rule's own close: the light block nested inside the
    // prefers-color-scheme media query is indented, so scanning for "\n}" runs
    // past it and swallows the next rule.
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < css.length && depth > 0; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') depth -= 1;
    }
    found.push({ name: (m[1] ?? '').trim(), body: css.slice(start, i - 1) });
  }
  return found;
}

/** Every block that paints the dark ground, and every block that paints light. */
function bodiesFor(theme: 'dark' | 'light'): string[] {
  const all = blocks();
  const dark = all.filter((b) => b.body.includes('color-scheme: dark'));
  const light = all.filter((b) => b.body.includes('color-scheme: light'));
  const picked = theme === 'dark' ? dark : light;
  expect(picked.length, `${theme} blocks found`).toBeGreaterThanOrEqual(2);
  return picked.map((b) => b.body);
}

/** The site's values. Source: lobstack/src/app/globals.css. */
const LOBSTACK = {
  dark: {
    '--bg': '#0a0a0b',
    '--surface': '#131316',
    '--surface-raised': '#1b1b1f',
    '--border': '#26262b',
    '--border-strong': '#3a3a41',
    '--text': '#f4f4f5',
    '--text-muted': '#a1a1aa',
    /*
     * NOT the brand red, and deliberately so.
     *
     * Lobstack's red is #e84142 and the light theme below still uses its dark
     * variant. On the dark theme's approval card (#1b1b1f) #e84142 measures
     * 4.31:1 — under AA for the colour of Deny and of the deletion side of a
     * diff, which are the two places on screen where being certain what you are
     * looking at matters most. #ff6b6b is 6.19:1 there.
     *
     * This test is the brand guard, so the exception is recorded here rather
     * than the guard being loosened: an accidental drift in either theme still
     * fails, and the one intentional departure says why it exists.
     */
    '--danger': '#ff6b6b',
    '--warn': '#d9a441',
  },
  light: {
    '--bg': '#ffffff',
    '--surface': '#ffffff',
    '--surface-raised': '#f4f4f5',
    '--border': '#e8e8e8',
    '--border-strong': '#c8c8cc',
    '--text': '#0f0f10',
    '--text-muted': '#5c5c60',
    '--danger': '#c23a31',
    '--warn': '#7a570f',
  },
} as const;

describe('tokens.css is painted in Lobstack', () => {
  for (const theme of ['dark', 'light'] as const) {
    describe(theme, () => {
      const bodies = bodiesFor(theme);
      for (const [token, value] of Object.entries(LOBSTACK[theme])) {
        it(`${token} is ${value} in every ${theme} block`, () => {
          for (const body of bodies) {
            const m = new RegExp(`${token}:\\s*([^;]+);`).exec(body);
            expect(m?.[1], `${token} declared`).toBeDefined();
            expect(m?.[1]?.trim()).toBe(value);
          }
        });
      }
    });
  }

  it('the accent is ink and paper, not a hue', () => {
    // Saturation, not lightness, is the thing being asserted: the house rule is
    // that emphasis comes from contrast. A grey passes; a green does not.
    for (const [theme, hex] of [
      ['dark', '#f2f2f3'],
      ['light', '#0f0f10'],
    ] as const) {
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      expect(spread, `${theme} accent is neutral`).toBeLessThanOrEqual(4);
      expect(css).toContain(`var(--accent-${theme}, ${hex})`);
    }
  });

  it('a product hue reaches the stylesheet per theme, never as one value', () => {
    // applyProduct() writes --accent-light / --accent-dark. Writing --accent
    // itself would be an inline style on :root, which outranks every theme
    // block and freezes one colour across both grounds.
    // `[ \t]+` and not `\s*`: a `\s*` here can match the empty string, which lets
    // the lookahead run against the space instead of the value and pass every
    // line in the file.
    expect(css).not.toMatch(/^[ \t]*--accent:[ \t]+(?!var\(--accent-(?:light|dark),)/m);
  });

  it('text on a filled accent surface clears 4.5:1', () => {
    // sRGB relative luminance, WCAG 2.x.
    const channel = (hex: string, at: number): number => {
      const v = parseInt(hex.slice(at, at + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const lum = (hex: string): number =>
      0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
    const ratio = (a: string, b: string): number => {
      const [hi, lo] = lum(a) >= lum(b) ? [lum(a), lum(b)] : [lum(b), lum(a)];
      return (hi + 0.05) / (lo + 0.05);
    };
    expect(ratio('#f2f2f3', '#0a0a0b')).toBeGreaterThan(4.5); // dark: paper button
    expect(ratio('#0f0f10', '#ffffff')).toBeGreaterThan(4.5); // light: ink button
  });
});
