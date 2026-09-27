import type { ReactNode } from 'react';
import { STOCK_AVATARS, type StockAvatarId } from '@harness/core';

/**
 * The stock avatars: 24 original characters, drawn here.
 *
 * Each is on a 64x64 grid, in three paints that come from the tile's own hue
 * (see `.av-*` in sigil.css): `w` the near-white body, `i` a dark ink of the
 * hue for eyes and edges, `m` a light tint of it for the second surface. No
 * colour is written in this file, so every character re-tunes with the theme
 * the way the generated sigils do -- and a character is recognisably the same
 * one at 20px in the rail and at 96px in the picker, because it is two or
 * three flat shapes and not a drawing.
 */

type Paint = 'w' | 'i' | 'm';
const c = (p: Paint): string => `av-${p}`;
/** The same paints as a stroke, for a line rather than a shape. */
const s = (p: Paint): string => `av-s${p}`;

const DRAW: Record<StockAvatarId, () => ReactNode> = {
  robot: () => (
    <>
      <path className={c('w')} d="M30.5 12h3v9h-3z" />
      <circle className={c('w')} cx="32" cy="11" r="4" />
      <rect className={c('w')} x="14" y="21" width="36" height="30" rx="10" />
      <rect className={c('i')} x="20" y="28" width="24" height="12" rx="6" />
      <circle className={c('m')} cx="27" cy="34" r="3" />
      <circle className={c('m')} cx="37" cy="34" r="3" />
      <rect className={c('i')} x="26" y="44" width="12" height="3" rx="1.5" />
    </>
  ),
  bolt: () => (
    <>
      <rect className={c('w')} x="10" y="30" width="6" height="12" rx="3" />
      <rect className={c('w')} x="48" y="30" width="6" height="12" rx="3" />
      <circle className={c('w')} cx="32" cy="36" r="18" />
      <rect className={c('i')} x="19" y="29" width="26" height="12" rx="6" />
      <rect className={c('m')} x="24" y="33" width="6" height="4" rx="2" />
      <rect className={c('m')} x="34" y="33" width="6" height="4" rx="2" />
      <path className={c('w')} d="M30 8h4l-1 8h-2z" />
    </>
  ),
  cat: () => (
    <>
      <path className={c('w')} d="M14 14l12 10h12l12-10v26a18 16 0 0 1-36 0z" />
      <path className={c('m')} d="M18 20l6 5h-6zM46 20l-6 5h6z" />
      <ellipse className={c('i')} cx="25" cy="36" rx="3" ry="4" />
      <ellipse className={c('i')} cx="39" cy="36" rx="3" ry="4" />
      <path className={c('i')} d="M29.5 43h5L32 46z" />
    </>
  ),
  fox: () => (
    <>
      <path className={c('w')} d="M12 14l14 12h12l14-12-4 22-16 16-16-16z" />
      <path className={c('m')} d="M20 38l12 14 12-14-12 4z" />
      <circle className={c('i')} cx="24" cy="33" r="3" />
      <circle className={c('i')} cx="40" cy="33" r="3" />
      <circle className={c('i')} cx="32" cy="48" r="2.6" />
    </>
  ),
  owl: () => (
    <>
      <path className={c('w')} d="M14 18l8 4h20l8-4v22a18 16 0 0 1-36 0z" />
      <circle className={c('m')} cx="24" cy="32" r="8" />
      <circle className={c('m')} cx="40" cy="32" r="8" />
      <circle className={c('i')} cx="24" cy="32" r="3.6" />
      <circle className={c('i')} cx="40" cy="32" r="3.6" />
      <path className={c('i')} d="M29 40h6l-3 5z" />
    </>
  ),
  bear: () => (
    <>
      <circle className={c('w')} cx="18" cy="18" r="7" />
      <circle className={c('w')} cx="46" cy="18" r="7" />
      <circle className={c('m')} cx="18" cy="18" r="3.5" />
      <circle className={c('m')} cx="46" cy="18" r="3.5" />
      <circle className={c('w')} cx="32" cy="35" r="19" />
      <ellipse className={c('m')} cx="32" cy="42" rx="9" ry="7" />
      <circle className={c('i')} cx="25" cy="32" r="2.8" />
      <circle className={c('i')} cx="39" cy="32" r="2.8" />
      <ellipse className={c('i')} cx="32" cy="39.5" rx="3.4" ry="2.4" />
    </>
  ),
  rabbit: () => (
    <>
      <rect className={c('w')} x="19" y="6" width="9" height="24" rx="4.5" />
      <rect className={c('w')} x="36" y="6" width="9" height="24" rx="4.5" />
      <rect className={c('m')} x="21.5" y="10" width="4" height="16" rx="2" />
      <rect className={c('m')} x="38.5" y="10" width="4" height="16" rx="2" />
      <ellipse className={c('w')} cx="32" cy="40" rx="17" ry="15" />
      <circle className={c('i')} cx="25.5" cy="38" r="2.6" />
      <circle className={c('i')} cx="38.5" cy="38" r="2.6" />
      <path className={c('i')} d="M29.5 44h5L32 47z" />
    </>
  ),
  penguin: () => (
    <>
      <path className={c('i')} d="M32 10c11 0 17 9 17 20v12c0 7-7 12-17 12s-17-5-17-12V30c0-11 6-20 17-20z" />
      <path className={c('w')} d="M32 20c7 0 11 6 11 12v9c0 5-4 8-11 8s-11-3-11-8v-9c0-6 4-12 11-12z" />
      <circle className={c('i')} cx="27" cy="30" r="2.4" />
      <circle className={c('i')} cx="37" cy="30" r="2.4" />
      <path className={c('m')} d="M28 35h8l-4 4z" />
    </>
  ),
  octopus: () => (
    <>
      <path className={c('w')} d="M14 34a18 18 0 0 1 36 0v6H14z" />
      <path
        className={c('w')}
        d="M15 38h6v10a3 3 0 0 1-6 0zM24.5 38h6v14a3 3 0 0 1-6 0zM33.5 38h6v14a3 3 0 0 1-6 0zM43 38h6v10a3 3 0 0 1-6 0z"
      />
      <circle className={c('i')} cx="25.5" cy="30" r="3.2" />
      <circle className={c('i')} cx="38.5" cy="30" r="3.2" />
      <circle className={c('m')} cx="20" cy="22" r="2" />
      <circle className={c('m')} cx="44" cy="24" r="1.6" />
    </>
  ),
  frog: () => (
    <>
      <circle className={c('w')} cx="21" cy="21" r="8" />
      <circle className={c('w')} cx="43" cy="21" r="8" />
      <circle className={c('i')} cx="21" cy="21" r="3.6" />
      <circle className={c('i')} cx="43" cy="21" r="3.6" />
      <ellipse className={c('w')} cx="32" cy="38" rx="21" ry="15" />
      <path className={s('i')} d="M21 40q11 8 22 0" strokeWidth="3" strokeLinecap="round" />
      <circle className={c('m')} cx="18" cy="37" r="3" />
      <circle className={c('m')} cx="46" cy="37" r="3" />
    </>
  ),
  bird: () => (
    <>
      <circle className={c('w')} cx="30" cy="35" r="17" />
      <path className={c('m')} d="M22 36c6 0 12 4 12 10-8 0-14-4-12-10z" />
      <path className={c('i')} d="M46 30l10 4-10 4z" />
      <circle className={c('i')} cx="37" cy="29" r="3" />
      <path className={c('w')} d="M26 18c2-6 8-8 12-6-4 1-6 4-6 7z" />
    </>
  ),
  whale: () => (
    <>
      <path className={c('w')} d="M8 36c0-9 9-14 22-14 12 0 20 6 22 12l6-6v14l-6-4c-3 7-12 12-24 12-13 0-20-6-20-14z" />
      <path className={c('m')} d="M12 42c6 4 12 6 20 6s14-2 18-6c-4 7-11 10-19 10-9 0-16-4-19-10z" />
      <circle className={c('i')} cx="20" cy="34" r="2.6" />
      <path className={s('w')} d="M28 18q2-6 0-10M28 18q-5-4-9-3M28 18q5-4 9-3" strokeWidth="2.4" strokeLinecap="round" />
    </>
  ),
  dog: () => (
    <>
      <circle className={c('w')} cx="32" cy="34" r="17" />
      <path className={c('m')} d="M14 20c4-4 8-2 9 2l-2 16c-5 2-10-4-7-18zM50 20c-4-4-8-2-9 2l2 16c5 2 10-4 7-18z" />
      <circle className={c('i')} cx="26" cy="32" r="2.6" />
      <circle className={c('i')} cx="38" cy="32" r="2.6" />
      <ellipse className={c('i')} cx="32" cy="40" rx="4" ry="3" />
      <path className={c('m')} d="M30 44h4v4a2 2 0 0 1-4 0z" />
    </>
  ),
  panda: () => (
    <>
      <circle className={c('i')} cx="17" cy="19" r="7" />
      <circle className={c('i')} cx="47" cy="19" r="7" />
      <circle className={c('w')} cx="32" cy="35" r="19" />
      <ellipse className={c('i')} cx="24" cy="33" rx="5" ry="6.5" transform="rotate(-20 24 33)" />
      <ellipse className={c('i')} cx="40" cy="33" rx="5" ry="6.5" transform="rotate(20 40 33)" />
      <circle className={c('w')} cx="24.5" cy="32" r="1.8" />
      <circle className={c('w')} cx="39.5" cy="32" r="1.8" />
      <ellipse className={c('i')} cx="32" cy="42" rx="3.4" ry="2.4" />
    </>
  ),
  lion: () => (
    <>
      <circle className={c('m')} cx="32" cy="33" r="23" />
      <circle className={c('w')} cx="32" cy="34" r="15" />
      <circle className={c('i')} cx="26.5" cy="32" r="2.4" />
      <circle className={c('i')} cx="37.5" cy="32" r="2.4" />
      <path className={c('i')} d="M28.5 38h7L32 42z" />
      <path className={s('i')} d="M28 44q4 3 8 0" strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  alien: () => (
    <>
      <path className={c('w')} d="M32 10c12 0 20 8 20 19 0 13-11 25-20 25S12 42 12 29c0-11 8-19 20-19z" />
      <ellipse className={c('i')} cx="23" cy="31" rx="6" ry="4" transform="rotate(25 23 31)" />
      <ellipse className={c('i')} cx="41" cy="31" rx="6" ry="4" transform="rotate(-25 41 31)" />
      <rect className={c('m')} x="29" y="44" width="6" height="2.6" rx="1.3" />
    </>
  ),
  ghost: () => (
    <>
      <path className={c('w')} d="M14 30a18 18 0 0 1 36 0v22l-6-4-6 4-6-4-6 4-6-4-6 4z" />
      <ellipse className={c('i')} cx="25.5" cy="30" rx="3" ry="4.2" />
      <ellipse className={c('i')} cx="38.5" cy="30" rx="3" ry="4.2" />
      <ellipse className={c('m')} cx="32" cy="40" rx="3.4" ry="2.6" />
    </>
  ),
  astronaut: () => (
    <>
      <circle className={c('w')} cx="32" cy="32" r="20" />
      <rect className={c('i')} x="18" y="22" width="28" height="18" rx="9" />
      <path className={s('m')} d="M24 27c3-2 7-2 9 0" strokeWidth="2.6" strokeLinecap="round" />
      <rect className={c('m')} x="27" y="48" width="10" height="4" rx="2" />
    </>
  ),
  mushroom: () => (
    <>
      <path className={c('w')} d="M10 32a22 18 0 0 1 44 0z" />
      <circle className={c('m')} cx="22" cy="24" r="3.5" />
      <circle className={c('m')} cx="36" cy="19" r="3" />
      <circle className={c('m')} cx="44" cy="28" r="2.5" />
      <path className={c('m')} d="M24 32h16v14a8 8 0 0 1-16 0z" />
      <circle className={c('i')} cx="28.5" cy="40" r="1.8" />
      <circle className={c('i')} cx="35.5" cy="40" r="1.8" />
    </>
  ),
  cactus: () => (
    <>
      <rect className={c('w')} x="25" y="10" width="14" height="44" rx="7" />
      <path className={c('w')} d="M13 22a4 4 0 0 1 8 0v10h4v7h-6a6 6 0 0 1-6-6zM51 18a4 4 0 0 0-8 0v10h-4v7h6a6 6 0 0 0 6-6z" />
      <circle className={c('i')} cx="29" cy="26" r="2" />
      <circle className={c('i')} cx="35" cy="26" r="2" />
      <path className={s('i')} d="M29.5 31q2.5 2 5 0" strokeWidth="1.8" strokeLinecap="round" />
      <circle className={c('m')} cx="32" cy="13" r="3" />
    </>
  ),
  rocket: () => (
    <>
      <path className={c('w')} d="M32 6c9 7 12 17 10 30H22C20 23 23 13 32 6z" />
      <circle className={c('i')} cx="32" cy="23" r="5" />
      <circle className={c('m')} cx="32" cy="23" r="2.4" />
      <path className={c('m')} d="M22 30l-8 10 9 1zM42 30l8 10-9 1z" />
      <path className={c('m')} d="M27 40h10l-2 12h-6z" />
    </>
  ),
  planet: () => (
    <>
      <circle className={c('w')} cx="32" cy="32" r="15" />
      <path className={c('m')} d="M19 28h26a15 15 0 0 1 0 5H19a15 15 0 0 1 0-5z" />
      <ellipse className={s('i')} cx="32" cy="34" rx="27" ry="7" strokeWidth="3" transform="rotate(-18 32 34)" />
      <circle className={c('w')} cx="52" cy="14" r="2.4" />
      <circle className={c('w')} cx="12" cy="50" r="1.8" />
    </>
  ),
  bulb: () => (
    <>
      <path className={c('w')} d="M32 8a16 16 0 0 1 9 29c-2 2-3 4-3 7H26c0-3-1-5-3-7a16 16 0 0 1 9-29z" />
      <rect className={c('m')} x="25" y="46" width="14" height="4" rx="2" />
      <rect className={c('m')} x="27" y="52" width="10" height="4" rx="2" />
      <circle className={c('i')} cx="27" cy="25" r="2.4" />
      <circle className={c('i')} cx="37" cy="25" r="2.4" />
      <path className={s('i')} d="M27 31q5 4 10 0" strokeWidth="2.2" strokeLinecap="round" />
    </>
  ),
  spark: () => (
    <>
      <path className={c('w')} d="M32 8c2 12 8 18 20 20v8c-12 2-18 8-20 20-2-12-8-18-20-20v-8c12-2 18-8 20-20z" />
      <circle className={c('i')} cx="28" cy="31" r="2.4" />
      <circle className={c('i')} cx="36" cy="31" r="2.4" />
      <path className={c('m')} d="M52 8l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" />
    </>
  ),
};

/** A stock character, drawn on the tile. Unknown ids draw nothing, never throw. */
export function StockFigure({ id, size }: { id: string; size: number }): JSX.Element | null {
  const draw = DRAW[id as StockAvatarId];
  if (!draw) return null;
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false">
      {draw()}
    </svg>
  );
}

/** The hue a stock character is designed on, as a `--hue` style. */
export function stockHueStyle(id: string): React.CSSProperties {
  const entry = STOCK_AVATARS.find((a) => a.id === id);
  return { ['--hue' as string]: `var(--bot-${entry?.hue ?? 1})` };
}

/** For tests: every id in core's list has a drawing here, and nothing else does. */
export const DRAWN_IDS = Object.keys(DRAW);
