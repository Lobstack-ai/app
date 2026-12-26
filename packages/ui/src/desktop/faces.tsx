import type { CSSProperties } from 'react';
import { p } from './p.js';

/** People in Mail and Calendar: a letter on the design's five quiet colours. */

const COLORS = ['#6B5A4A', '#4A5A6B', '#5A4A6B', '#4A6B5A', '#6B4A55'] as const;

export function Face({ name, size = 32 }: { name: string; size?: number }): JSX.Element {
  const said = name.trim();
  const style: CSSProperties = { width: size, height: size, background: COLORS[said.length % COLORS.length], ...(size < 28 ? { fontSize: size / 2 } : {}) };
  return (
    <span className={p('minit')} style={style} aria-hidden="true">
      {([...said.replace(/^["'(]+/, '')][0] ?? '?').toUpperCase()}
    </span>
  );
}

/** The person themself: two letters. */
export function Me({ name, address }: { name: string; address: string }): JSX.Element {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? `${[...words[0]!][0]}${[...words.at(-1)!][0]}` : [...(words[0] ?? address)].slice(0, 2).join('');
  return (
    <span className={p('minit me')} aria-hidden="true">
      {letters.toUpperCase()}
    </span>
  );
}
