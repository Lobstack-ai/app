import { Fragment, useId } from 'react';
import data from './brands.json';
import { p } from './p.js';

/** Company marks, taken from the approved design, and nine more in the same way (2026-12-30, from simple-icons) whose one color was hard to see on a plain tile. `vb`: a drawing that isn't 24 by 24. */
interface Drawing {
  title: string;
  bg?: string;
  fg?: string;
  path?: string;
  vb?: number[];
  wide?: boolean | number;
  defs?: string;
  paths?: Array<[path: string, fill: string]>;
}
const BRANDS = data as unknown as Record<string, Drawing | undefined>;
/** A company's colour, when it has one that says something: not white, black or grey. */
export function brandColor(k: string | null | undefined): string | null {
  const b = k ? BRANDS[k] : undefined;
  for (const c of [b?.bg, b?.fg, ...(b?.paths ?? []).map((x) => x[1])]) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c ?? '');
    if (!m) continue;
    const [r, g, bl] = m.slice(1).map((x) => parseInt(x, 16)) as [number, number, number];
    if (Math.max(r, g, bl) - Math.min(r, g, bl) > 60) return c!;
  }
  return null;
}
export const hasBrand = (k: string | null | undefined): k is string => !!k && !!BRANDS[k];

/** Just the mark. `color` replaces its own. */
export function BrandMark({ k, size, color }: { k: string; size: number; color?: string }): JSX.Element | null {
  const gradient = `bg${useId().replace(/:/g, '')}`;
  const b = BRANDS[k];
  if (!b) return null;
  if (!b.vb)
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d={b.path} fill={color ?? b.fg} />
      </svg>
    );
  const [, , w, h] = b.vb as [number, number, number, number];
  const width = Math.round(size * Math.min(1.34, Math.max(1, Math.sqrt(w / h) * 1.02)));
  return (
    <svg width={width} height={Math.min(Math.round(size * 1.1), Math.round((width * h) / w))} viewBox={b.vb.join(' ')} style={b.wide ? { overflow: 'visible' } : undefined} aria-hidden="true">
      {b.defs ? <defs dangerouslySetInnerHTML={{ __html: b.defs.replace('@', gradient) }} /> : null}
      {(b.paths ?? [[b.path ?? '', b.fg ?? 'currentColor'] as [string, string]]).map(([d, fill], i) => (
        <Fragment key={i}>
          <path d={d} fill={color ?? (b.defs ? fill.replace('@', gradient) : fill)} />
        </Fragment>
      ))}
    </svg>
  );
}

/** The mark on the company's own colour: square for an app or a plan, round for someone. */
export function BrandTile({ k, size = 32, round = false }: { k: string; size?: number; round?: boolean }): JSX.Element | null {
  const b = BRANDS[k];
  if (!b) return null;
  return (
    <span className={p('av brand')} style={{ width: size, height: size, borderRadius: round ? size / 2 : Math.round(size * 0.24), background: b.bg }} aria-hidden="true">
      <BrandMark k={k} size={Math.round(size * 0.54)} />
    </span>
  );
}
