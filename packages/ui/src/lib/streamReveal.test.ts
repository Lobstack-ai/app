import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown.js';
import {
  MAX_CPS,
  MIN_CPS,
  composeRevealed,
  insertTail,
  parseBoundary,
  splitRevealed,
  stepReveal,
  wordCut,
  type RevealState,
} from './streamReveal.js';

/** Reveal `chunks` arriving at the given times, sampling chars shown each 1/60 s. */
function simulate(arrivals: Array<[number, number]>, until: number, liveUntil = until): number[] {
  let s: RevealState = { pos: 0, cps: 0 };
  let have = 0;
  const per: number[] = [];
  const dt = 1 / 60;
  for (let t = 0; t < until; t += dt) {
    for (const [at, n] of arrivals) if (at <= t && at > t - dt) have += n;
    const before = s.pos;
    s = stepReveal(s, have, dt, t < liveUntil);
    per.push(s.pos - before);
  }
  return per;
}

describe('even streaming reveal (UX 4)', () => {
  it('turns bursts into a steady rate', () => {
    // 300 characters every 1.5 s: a bursty engine.
    const arrivals: Array<[number, number]> = [0, 1.5, 3, 4.5].map((t) => [t, 300]);
    const per = simulate(arrivals, 6);
    // Shown as they come, three frames in ~360 would carry everything; here
    // no single frame reveals more than a small slice of a burst.
    expect(Math.max(...per)).toBeLessThan(300 / 8);
    // And it is moving most of the time rather than in four jumps.
    const window = per.slice(30, 340);
    const moving = window.filter((d) => d > 0).length;
    expect(moving / window.length).toBeGreaterThan(0.6);
  });

  it('keeps up with a fast model and catches up once the reply is done', () => {
    let s: RevealState = { pos: 0, cps: 0 };
    for (let i = 0; i < 60; i += 1) s = stepReveal(s, 2000, 1 / 60, true);
    expect(s.cps).toBeLessThanOrEqual(MAX_CPS);
    // Finished: the rest shows within about half a second.
    for (let i = 0; i < 30; i += 1) s = stepReveal(s, 2000, 1 / 60, false);
    expect(s.pos).toBe(2000);
  });

  it('never crawls below the minimum while there is text waiting', () => {
    const s = stepReveal({ pos: 0, cps: 0 }, 5, 1, true);
    expect(s.pos).toBeGreaterThanOrEqual(Math.min(5, MIN_CPS));
  });

  it('cuts on word boundaries, never half a word', () => {
    const t = 'Revenue grew nine percent';
    expect(t.slice(0, wordCut(t, 10))).toBe('Revenue ');
    expect(t.slice(0, wordCut(t, 13))).toBe('Revenue grew ');
    expect(wordCut(t, 99)).toBe(t.length);
  });

  it('parses only up to the last finished sentence or line', () => {
    expect(parseBoundary('One. Two is half')).toBe(4);
    expect(parseBoundary('A line\nand more')).toBe(7);
    // Inside an open code fence only whole lines count.
    expect(parseBoundary('```ts\nconst a = 1. b')).toBe(6);
  });

  it('grows the paragraph in place with the sentence being revealed', () => {
    const shown = 'First sentence is **done**. Second is half';
    const { head, tail } = splitRevealed(shown);
    const html = composeRevealed(head, renderMarkdown(head), tail);
    expect(html).toContain('<strong>done</strong>');
    expect(html).toMatch(/Second is half<\/p>\s*$/);
    expect(html.match(/<p>/g)?.length).toBe(1);
  });

  it('drops half-typed markers from the words being revealed', () => {
    const html = composeRevealed('Done. ', renderMarkdown('Done. '), 'Now **bold and `co');
    expect(html).not.toContain('**');
    expect(html).not.toContain('`');
    expect(html).toContain('Now bold and co');
  });

  it('holds a list item or a fence back until its line is whole', () => {
    const head = 'Steps:\n';
    expect(composeRevealed(head, renderMarkdown(head), '- first st')).toBe(renderMarkdown(head));
    const head2 = 'Intro.\n\n';
    expect(composeRevealed(head2, renderMarkdown(head2), 'A new para')).toMatch(/<p>A new para<\/p>$/);
  });

  it('escapes the words it inserts', () => {
    expect(insertTail('<p>x</p>', ' <script>')).toBe('<p>x &lt;script&gt;</p>');
    expect(insertTail('<pre><code>a</code></pre>', ' b')).toBeNull();
  });
});
