import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Two rules the stylesheets state about themselves, held by a test.
 *
 * 1. Every `var(--x)` names something that exists. `--surface-wash` was used
 *    by two stylesheets for months and defined by none, so two hovers painted
 *    nothing -- and nothing anywhere could say so, because an undefined custom
 *    property is not an error in CSS, it is just the initial value.
 * 2. No colour literal outside tokens.css (tokens.css rule 1). A hex in a
 *    component stylesheet is a colour that does not change with the theme.
 *    A skin's own token block (skins/<id>/tokens.css) is the one other place.
 * 3. Token-only shape (the skins work, 2026-12-13): no px font size, no px
 *    radius and no blurred shadow written into a component stylesheet. A
 *    skin moves those by changing a token; a literal would stay behind.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, ext, out);
    else if (ext.test(name)) out.push(path);
  }
  return out;
}

/*
 * `desktop/prototype.css` and `mobile/prototype.css` are the approved
 * LobstackOS designs' own rules, taken as they are: they are where the OS's
 * values are set, as tokens.css is for the rest. Each still counts as a place a custom property is defined.
 */
const DESIGN = /(?:desktop|mobile)[\\/]prototype\.css$/;
const allCss = walk(SRC, /\.css$/);
const cssFiles = allCss.filter((f) => !DESIGN.test(f));

/** The files allowed to hold literal values: the default tokens and each skin's token block. */
const isTokenFile = (f: string): boolean => /(^|[\\/])styles[\\/]tokens\.css$|(^|[\\/])skins[\\/][^\\/]+[\\/]tokens\.css$/.test(f);
const codeFiles = walk(SRC, /\.tsx?$/).filter((f) => !/\.test\.tsx?$/.test(f));

/** A comma list split at the top level only: `a, color-mix(in srgb, b, c)` is two parts. */
function splitTop(v: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < v.length; i += 1) {
    if (v[i] === '(') depth += 1;
    else if (v[i] === ')') depth -= 1;
    else if (v[i] === ',' && depth === 0) {
      parts.push(v.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(v.slice(start).trim());
  return parts;
}

/** Comments removed, so prose that mentions `#717177` or `var(--x)` is not code. */
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '');

describe('stylesheet hygiene', () => {
  it('references no custom property that is never defined', () => {
    const defined = new Set<string>();
    for (const f of allCss) {
      for (const m of strip(readFileSync(f, 'utf8')).matchAll(/(--[a-z0-9-]+)\s*:/gi)) defined.add(m[1]!);
    }
    // Set from script: the white-label accent, a bot's hue, inline styles.
    for (const f of codeFiles) {
      for (const m of readFileSync(f, 'utf8').matchAll(/['"`](--[a-z0-9-]+)['"`]/gi)) defined.add(m[1]!);
    }

    const missing: string[] = [];
    for (const f of cssFiles) {
      const css = strip(readFileSync(f, 'utf8'));
      // Only references with no fallback: `var(--x, y)` is a deliberate seam.
      for (const m of css.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/gi)) {
        if (!defined.has(m[1]!)) missing.push(`${f.slice(SRC.length)}: ${m[1]}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it('keeps colour literals in tokens.css', () => {
    const found: string[] = [];
    for (const f of cssFiles) {
      if (isTokenFile(f)) continue;
      const lines = strip(readFileSync(f, 'utf8')).split('\n');
      lines.forEach((line, i) => {
        if (/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(line)) {
          found.push(`${f.slice(SRC.length)}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    expect(found).toEqual([]);
  });

  /*
   * Shape and depth come from tokens. A font size, a radius or a soft
   * shadow written as a number is a value no skin can reach.
   *
   * Allowed: a var(), a calc() or max() built on one, `inherit`/`0`/`none`;
   * for shadows, a hairline or a ring (no blur: `inset 0 0 0 1px var(--x)`,
   * `0 1px 0 var(--x)`) -- that is a border drawn as a shadow, and its colour
   * is still a token. A blurred shadow must be a --shadow-* (or skin) token.
   */
  it('writes no px font size, px radius or blurred shadow outside the token files', () => {
    const found: string[] = [];
    const ring = /^(inset\s+)?-?[\d.]+(px)?\s+-?[\d.]+(px)?\s+0(px)?(\s+(-?[\d.]+px|var\([^()]*\)|calc\([^()]*\)))?\s+\S.*$/;
    for (const f of cssFiles) {
      if (isTokenFile(f)) continue;
      const css = strip(readFileSync(f, 'utf8'));
      for (const m of css.matchAll(/(?:^|[;{\s])(font-size|border(?:-[a-z]+)?-radius|box-shadow|text-shadow)\s*:\s*([^;{}]+)/g)) {
        const [prop, raw] = [m[1]!, m[2]!.replace(/\s+/g, ' ').trim()];
        const where = `${f.slice(SRC.length)}: ${prop}: ${raw}`;
        if (prop === 'font-size' || prop.endsWith('radius')) {
          // Built on a token (var(--r-sm), calc(var(--r-sm) - 2px), max(var(--t-input), ...)) is fine.
          if (!raw.includes('var(') && /\b\d*\.?\d+px\b/.test(raw)) found.push(where);
          continue;
        }
        for (const part of splitTop(raw)) {
          if (part === 'none' || /^var\(--[\w-]+\)$/.test(part)) continue;
          if (ring.test(part)) continue;
          found.push(where);
          break;
        }
      }
    }
    expect(found).toEqual([]);
  });

  it('the shape check can fail', () => {
    const ring = /^(inset\s+)?-?[\d.]+(px)?\s+-?[\d.]+(px)?\s+0(px)?(\s+(-?[\d.]+px|var\([^()]*\)|calc\([^()]*\)))?\s+\S.*$/;
    expect(ring.test('inset 0 0 0 1px var(--border)')).toBe(true);
    expect(ring.test('0 1px 0 var(--border-quiet)')).toBe(true);
    expect(ring.test('0 4px 16px -4px var(--x)')).toBe(false);
    expect(ring.test('0 0 6px 1px var(--led-live-glow)')).toBe(false);
    expect(splitTop('0 0 0 1px var(--a), 0 0 0 4px color-mix(in srgb, var(--b) 6%, transparent)')).toHaveLength(2);
  });
});
