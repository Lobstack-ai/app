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
    // Brace-count to the rule's own close: a block nested inside a media
    // query is indented, so scanning for "\n}" runs past it and swallows the
    // next rule.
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
  // One block per theme (the skins work, 2026-12-13): the bare :root is dark
  // and :root[data-theme="light"] is light. The system-preference copy is
  // made by the build (skins/systemThemeFallback.ts), not written here.
  expect(picked.length, `${theme} blocks found`).toBe(1);
  return picked.map((b) => b.body);
}

/** The site's values. Source: lobstack/src/app/globals.css. */
const LOBSTACK = {
  dark: {
    '--bg': '#151517',
    '--surface': '#1c1c1f',
    '--surface-raised': '#242428',
    '--border': '#2b2b2f',
    '--border-strong': '#3f3f46',
    '--text': '#ededef',
    '--text-muted': '#b2b2b6',
    /*
     * No green. Waiting is ink in a breathing outline (--wait), and gold is a
     * person's yes. One restrained red since 2026-11-19, for true errors
     * only; amber since 2026-11-20 for warnings only, as on the Console.
     * calm.test.ts holds the rest.
     */
    '--danger': '#e5675e',
    '--warn': '#f0943c',
    '--wait': '#ededef',
    '--yes': '#d9b779',
  },
  light: {
    '--bg': '#ffffff',
    '--surface': '#ffffff',
    '--surface-raised': '#f3f3f5',
    '--border': '#e4e4e7',
    '--border-strong': '#c8c8cc',
    '--text': '#18181b',
    '--text-muted': '#55555b',
    '--danger': '#b42e27',
    '--warn': '#9a4a00',
    '--wait': '#18181b',
    '--yes': '#d9b779',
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

  it('the accent is the logo’s blue, per theme', () => {
    // Brandon, 2026-12-25: "Implement the blue into the UI as a part of theme
    // and branding." It marks the main button, what is picked and focus.
    for (const [theme, hex] of [
      ['dark', '#b4c3fa'],
      ['light', '#3d53b8'],
    ] as const) {
      const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
      expect(b!, `${theme} accent is blue`).toBeGreaterThan(Math.max(r!, g!));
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
    expect(ratio('#b4c3fa', '#0f1738')).toBeGreaterThan(4.5); // dark: the blue button
    expect(ratio('#3d53b8', '#ffffff')).toBeGreaterThan(4.5); // light: the blue button
    // Every level of text, on every ground it is written on, picked rows included.
    for (const theme of ['dark', 'light'] as const) {
      const body = bodiesFor(theme).at(-1)!;
      const hex = (name: string): string => new RegExp(`${name}:\\s*(#[0-9a-f]{6});`).exec(body)?.[1] ?? '';
      for (const ink of ['--text', '--text-muted', '--text-faint']) {
        for (const ground of ['--bg', '--bg-rail', '--surface', '--surface-raised', '--surface-active']) {
          expect(ratio(hex(ink), hex(ground)), `${theme}: ${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});
