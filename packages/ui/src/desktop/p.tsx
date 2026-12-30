import type { CSSProperties } from 'react';
import { GLYPHS, type Glyph } from './glyphs.js';

/**
 * The design's own class names. The approved design is taken over rule for
 * rule in prototype.css, where every class starts with `p-` so nothing older
 * in the app can touch it. `p('win focus')` is `p-win p-focus`; anything
 * false is left out.
 */
export function p(...names: Array<string | false | null | undefined>): string {
  return names
    .filter(Boolean)
    .join(' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((n) => `p-${n}`)
    .join(' ');
}

/** One of the design's line icons. */
export function G({ i, d, s = 16, w = 1.6, c }: { i?: Glyph; /** A one-off path, where the design draws its own. */ d?: string; s?: number; w?: number; /** Its own colour, when it isn't the words'. */ c?: string }): JSX.Element {
  return (
    <svg width={s} height={s} {...(c ? { style: { color: c } } : {})} viewBox="0 0 24 24" fill="none" stroke={i === 'folder' ? 'var(--folder, currentColor)' : 'currentColor'} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={i ? GLYPHS[i] : (d ?? '')} />
    </svg>
  );
}

/** An app's picture, on the design's own rounded tile. */
export function AppIcon({ src, size, radius = Math.round(size / 4) }: { src: string; size: number; radius?: number }): JSX.Element {
  if (src === CALENDAR) return <CalendarIcon size={size} radius={radius} />;
  const style: CSSProperties = { width: size, height: size, borderRadius: radius, backgroundImage: `url("${src}")` };
  return <span className={p('aic')} style={style} aria-hidden="true" />;
}

/** The Drift mark, in the colour of the words around it. */
export const Mark = ({ size }: { size: number }): JSX.Element => <span className={p('lmark')} style={{ width: size, height: size }} aria-hidden="true" />;

/** Calendar's icon is today's date, drawn as the design draws it. */
const CALENDAR = '/desktop/calendar.webp';
function CalendarIcon({ size, radius }: { size: number; radius: number }): JSX.Element {
  const now = new Date();
  return (
    <span className={`${p('aic')} os-today`} style={{ width: size, height: size, borderRadius: radius, '--s': `${size}px` } as CSSProperties} aria-hidden="true">
      <span>{now.toLocaleDateString(undefined, { weekday: 'short' })}</span>
      <b>{now.getDate()}</b>
    </span>
  );
}
