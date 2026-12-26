import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The motion system (tokens.css, "motion"), held by a test so it stays one
 * system: a menu, a toast and a drawer moving at three different paces is how
 * an app starts to feel assembled rather than designed.
 *
 * What it holds:
 *   - no `transition: all` (it animates whatever changes next, layout included);
 *   - every animation and transition takes its time from a token, so the pace
 *     is changed in one place, and the tokens stay inside the cap;
 *   - every loop runs on a --loop-* token (slow by construction), and nothing
 *     pops on hover;
 *   - an exit accelerates away (--ease-exit) and is never slower than a panel's
 *     entrance;
 *   - reduced motion: the tokens go to zero and the blanket rule in base.css is
 *     there.
 *
 * What it does not see: motion driven from script, and inline styles.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (name.endsWith('.css')) out.push(path);
  }
  return out;
}

/* The approved LobstackOS design's own rules, taken as they are, keep the design's own clock. */
const DESIGN = /(?:desktop|mobile)[\\/]prototype\.css$/;
const files = walk(SRC).filter((path) => !DESIGN.test(path)).map((path) => ({ name: path.slice(SRC.length), css: strip(readFileSync(path, 'utf8')) }));
const tokens = files.find((f) => f.name.replace(/\\/g, '/') === 'styles/tokens.css')!.css;

/** Innermost `selector { body }` rules: what a nested @media holds, keyframe stops included. */
function rules(css: string): { selector: string; body: string }[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
}

/** `animation` / `transition` declarations (shorthand and longhand durations) in a rule body. */
function motionDecls(body: string): string[] {
  return [...body.matchAll(/(?:^|;)\s*((?:animation|transition)(?:-duration|-delay)?\s*:[^;]*)/g)].map((m) => m[1]!.trim());
}

/**
 * The live browser view's marks (what an agent just clicked, outlined, loaded)
 * keep their own clocks: they are information that must stay on screen long
 * enough to be read, not transitions between states.
 */
const OWN_CLOCK = new Set(['components/canvas/browser.css']);

const ms = (v: string): number => (v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000);

function token(name: string): string {
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(tokens);
  expect(m, name).not.toBeNull();
  return m![1]!.trim();
}

describe('motion', () => {
  it('never transitions `all`', () => {
    const found = files.flatMap((f) =>
      rules(f.css).flatMap((r) =>
        motionDecls(r.body)
          .filter((d) => /^transition(-property)?\s*:.*\ball\b/.test(d))
          .map((d) => `${f.name} ${r.selector}: ${d}`),
      ),
    );
    expect(found).toEqual([]);
  });

  it('takes every duration from a token', () => {
    const found = files
      .filter((f) => !OWN_CLOCK.has(f.name.replace(/\\/g, '/')))
      .flatMap((f) =>
        rules(f.css).flatMap((r) =>
          motionDecls(r.body)
            // A literal time is a magic number -- except zero, which the
            // reduced-motion rule in base.css uses to mean "none".
            .filter((d) => /(?<![\w-.])(?!0?\.?0*1?ms\b)\d*\.?\d+m?s\b/.test(d.replace(/var\([^)]*\)/g, '')))
            .map((d) => `${f.name} ${r.selector}: ${d}`),
        ),
      );
    expect(found).toEqual([]);
  });

  it('keeps the duration tokens in order and under the cap', () => {
    const fast = ms(token('--dur-fast'));
    const base = ms(token('--dur'));
    const slow = ms(token('--dur-slow'));
    expect(fast).toBeLessThan(base);
    expect(base).toBeLessThan(slow);
    expect(slow).toBeLessThanOrEqual(350);
  });

  it('runs every loop on a --loop-* token', () => {
    const found = files.flatMap((f) =>
      rules(f.css).flatMap((r) =>
        motionDecls(r.body)
          .filter((d) => /\binfinite\b/.test(d) && !/var\(--loop-/.test(d))
          .map((d) => `${f.name} ${r.selector}: ${d}`),
      ),
    );
    expect(found).toEqual([]);
    for (const name of ['--loop-pulse', '--loop-breathe', '--loop-sweep', '--loop-dots']) {
      // Calm: nothing that is meant to be noticed while it waits cycles faster than a second.
      expect(ms(token(name)), name).toBeGreaterThanOrEqual(1000);
    }
  });

  it('does not grow or shrink a thing because the pointer is over it', () => {
    const found = files.flatMap((f) =>
      rules(f.css)
        .filter((r) => /:hover/.test(r.selector) && /transform\s*:[^;]*scale/.test(r.body))
        .map((r) => `${f.name} ${r.selector}`),
    );
    expect(found).toEqual([]);
  });

  it('lets an exit accelerate away, and never slower than a panel arrives', () => {
    const found = files.flatMap((f) =>
      rules(f.css)
        .filter((r) => /data-state='closed'/.test(r.selector) && /(?:^|;)\s*animation\s*:(?!\s*none)/.test(r.body))
        .filter((r) => !/--ease-exit/.test(r.body) || /--dur-slow/.test(r.body))
        .map((r) => `${f.name} ${r.selector}`),
    );
    expect(found).toEqual([]);
  });

  it('gives every keyframe one owner', () => {
    // Keyframes are global: two stylesheets defining one name means whichever
    // loads last moves the other's element (a canvas popover once borrowed the
    // command palette's `palette-in` and shoved it sideways).
    const owner = new Map<string, string>();
    const clashes: string[] = [];
    for (const f of files) {
      for (const m of f.css.matchAll(/@keyframes\s+([\w-]+)/g)) {
        const was = owner.get(m[1]!);
        if (was && was !== f.name) clashes.push(`${m[1]}: ${was} and ${f.name}`);
        owner.set(m[1]!, f.name);
      }
    }
    expect(clashes).toEqual([]);
  });

  it('removes motion for someone who asked for less', () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(tokens);
    expect(reduced).not.toBeNull();
    for (const name of ['--dur-fast', '--dur', '--dur-slow']) {
      expect(reduced![1], name).toMatch(new RegExp(`${name}:\\s*0ms`));
    }
    const base = files.find((f) => f.name.endsWith('base.css'))!.css;
    expect(base).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\*,\s*\*::before,\s*\*::after\s*\{[^}]*animation-duration:[^}]*transition-duration:/);
  });
});
