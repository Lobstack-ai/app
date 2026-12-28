import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * LobstackOS is the approved design, not something like it: every class a
 * window asks for with `p('…')` is one the design has a rule for. A name that
 * is only a hook (nothing to draw) is listed here, with why.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const css = readFileSync(join(HERE, 'prototype.css'), 'utf8');

const HOOKS = new Set([
  'bf-top', // the design's own name for the first row on Home; laid out by its children
  'ck-t', // the words beside a check in Calendar's list
  'granted', // a receipt you approved; its color is on the words
  'told', // the notes on an agent's page, a section
  'axagcur', // on the page itself while agent cursors are made bolder; its rule is on the cursor
  'bk-pc', // how far a backup is, as a number that changes in place
  'g6', // a small gap the design never gave a rule
  'trk', // its track record, a section
  'sug', // a suggestion under the search box
  'has', // the message box with files in it; laid out by its children
  'rm', // a file that can be taken off again
  'vp-st', // what voice is doing, in the small bar
  'hd', // the box over a list in What It Changed
  'sx-done', // a page's own finished line on Home
  'wk-big', // the large line on Performance
  'vx-time', // how long voice has been on
  'stage', // the whole screen
  'wt-fold', // the first wallpaper's thumbnail: the picture as it is
]);

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const at = join(dir, n);
    return statSync(at).isDirectory() ? files(at) : /\.tsx$/.test(n) && !/\.test\./.test(n) ? [at] : [];
  });

describe('LobstackOS uses the design', () => {
  it('has a rule in the design for every class a window asks for', () => {
    const missing = new Set<string>();
    for (const f of files(HERE)) {
      for (const call of readFileSync(f, 'utf8').matchAll(/\bp\(([^()]*)\)/g)) {
        for (const lit of call[1]!.matchAll(/'([^']*)'/g)) {
          for (const name of lit[1]!.split(/\s+/)) {
            if (/^[a-z][\w-]*$/i.test(name) && !name.endsWith('-') && !HOOKS.has(name) && !css.includes(`.p-${name}`)) missing.add(name);
          }
        }
      }
    }
    expect([...missing]).toEqual([]);
  });

  it('has no robots', () => {
    for (const f of files(join(HERE, '..'))) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\/avatars\/|LobMascot/);
  });
});
