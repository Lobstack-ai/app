import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Every stylesheet closes what it opens.
 *
 * 0.11.18 shipped with one `}` missing in views.css (a merge joined two rules).
 * The production build only warns about it, and every rule after it in the
 * bundle was swallowed into the unclosed block, so the app opened with its
 * layout gone: the menu as a column of words, the sidebar unstyled. The dev
 * server forgave it. This makes the same mistake a failing test.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : cssFiles(p);
    return name.endsWith('.css') ? [p] : [];
  });
}

/** The first line where depth goes negative, or the line of the last unclosed `{`. */
function unbalanced(css: string): number | null {
  const text = css
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (s) => s.replace(/[{}]/g, ' '));
  const open: number[] = [];
  let line = 1;
  for (const ch of text) {
    if (ch === '\n') line++;
    else if (ch === '{') open.push(line);
    else if (ch === '}' && open.pop() === undefined) return line;
  }
  return open.length ? open[open.length - 1]! : null;
}

describe('stylesheets', () => {
  const files = cssFiles(SRC);

  it('finds the stylesheets', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it.each(files.map((f) => [relative(SRC, f), f]))('%s has balanced braces', (_name, file) => {
    expect(unbalanced(readFileSync(file, 'utf8'))).toBeNull();
  });

  it('catches a rule left open', () => {
    expect(unbalanced('.a {\n  color: x;\n.b { color: y; }\n')).toBe(1);
    expect(unbalanced('.a { content: "{"; }')).toBeNull();
  });
});
