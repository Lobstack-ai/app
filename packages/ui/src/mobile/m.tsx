import type { Id } from '@harness/core';
import { BotSigil } from '../components/Sigil.js';
import { GLYPHS, type Glyph } from './glyphs.js';

/**
 * The phone design's own class names. The approved phone prototype is taken
 * over rule for rule in prototype.css, where every class starts with `m-` so
 * nothing older in the app can touch it. `m('card wait')` is `m-card m-wait`;
 * anything false is left out.
 */
export function m(...names: Array<string | false | null | undefined>): string {
  return names
    .filter(Boolean)
    .join(' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((n) => `m-${n}`)
    .join(' ');
}

/** One of the design's line icons. */
export function Ic({ i, d, s = 20, w = 1.7 }: { i?: Glyph; /** A one-off path, where the design draws its own. */ d?: string; s?: number; w?: number }): JSX.Element {
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={i ? GLYPHS[i] : (d ?? '')} />
    </svg>
  );
}

/** An agent, as the design draws one: its glyph (or its company's mark) on a round tile. */
export const Av = ({ id, name, s = 40 }: { id: Id | null; name: string | undefined; s?: number }): JSX.Element => <BotSigil id={id} name={name} size={s} className={m('av')} />;

/** The Drift mark beside an agent that is working, one feather at a time. */
export const Feathers = (): JSX.Element => (
  <svg className={m('th-m')} viewBox="0 0 22 20" width="22" height="20" aria-hidden="true">
    {[0, 1, 2].map((i) => (
      <path
        key={i}
        transform={`translate(0 ${(i * 5.4 - 0.6).toFixed(1)})`}
        d={`M${1 + i * 0.6} 8.6C${4 + i} 5.4 ${9 + i} 4.2 ${20 - i * 2.6} 1.4C${18 - i * 2.4} 5 ${13 - i} 6 ${8 - i * 0.4} 6.7C5 7.2 3 7.8 ${1 + i * 0.6} 8.6Z`}
      />
    ))}
  </svg>
);
