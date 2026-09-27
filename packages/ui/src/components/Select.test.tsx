import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Select } from './Select.js';

const SRC = fileURLToPath(new URL('..', import.meta.url));

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) tsxFiles(path, out);
    else if (name.endsWith('.tsx') && !name.endsWith('.test.tsx')) out.push(path);
  }
  return out;
}

describe('dropdowns', () => {
  /*
   * A native <select> draws its list with the operating system: on Windows, a
   * square white box in the middle of a dark app. Two of them shipped in the
   * Triggers screen after Select existed. This keeps it at zero.
   */
  it('has no native <select> left in any screen or component', () => {
    const found = tsxFiles(SRC)
      .filter((f) => /<select[\s>]/.test(readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')))
      .map((f) => f.slice(SRC.length));
    expect(found).toEqual([]);
  });

  it('shows the chosen label, or the placeholder when nothing matches', () => {
    const opts = [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta' },
    ];
    expect(renderToStaticMarkup(<Select value="b" options={opts} onChange={() => undefined} />)).toContain('Beta');
    expect(
      renderToStaticMarkup(<Select value="" options={opts} placeholder="Choose…" onChange={() => undefined} />),
    ).toContain('Choose…');
  });
});
