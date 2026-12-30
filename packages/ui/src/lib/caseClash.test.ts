import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * Two modules that differ only by case in one folder.
 *
 * 0.11.1 and 0.11.2 failed to build on macOS and Windows because
 * `workflow/History.tsx` and `workflow/history.ts` sat side by side. On Linux
 * they are two files, so every check here passed; on a case-insensitive disk
 * `./History.js` found `history.ts`, and the app's build stopped with
 * "AutomationHistory is not exported". The release runners were the first
 * machines to notice.
 *
 * An import names a module by its stem (`./history.js` means history.ts or
 * history.tsx), so script files that share a stem when case is ignored are a
 * clash. A component beside its stylesheet (Canvas.tsx, canvas.css) is not:
 * the stylesheet is imported with its own extension.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const SCRIPT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

describe('file names', () => {
  it('no two modules in one folder differ only by case', () => {
    const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    const byKey = new Map<string, Set<string>>();
    for (const f of files) {
      const slash = f.lastIndexOf('/');
      const dir = f.slice(0, slash + 1);
      const base = f.slice(slash + 1);
      if (!SCRIPT.test(base)) continue;
      const stem = base.replace(/\.(test|spec)\.[^.]+$/, '.$1').replace(SCRIPT, '');
      const key = `${dir.toLowerCase()}${stem.toLowerCase()}`;
      const seen = byKey.get(key) ?? new Set<string>();
      seen.add(`${dir}${stem}`);
      byKey.set(key, seen);
    }
    const clashes = [...byKey.values()].filter((s) => s.size > 1).map((s) => [...s].join(' and '));
    expect(clashes).toEqual([]);
  });
});
