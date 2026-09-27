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

const cssFiles = walk(SRC, /\.css$/);
const codeFiles = walk(SRC, /\.tsx?$/).filter((f) => !/\.test\.tsx?$/.test(f));

/** Comments removed, so prose that mentions `#717177` or `var(--x)` is not code. */
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '');

describe('stylesheet hygiene', () => {
  it('references no custom property that is never defined', () => {
    const defined = new Set<string>();
    for (const f of cssFiles) {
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
      if (f.endsWith(join('styles', 'tokens.css'))) continue;
      const lines = strip(readFileSync(f, 'utf8')).split('\n');
      lines.forEach((line, i) => {
        if (/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(line)) {
          found.push(`${f.slice(SRC.length)}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    expect(found).toEqual([]);
  });
});
