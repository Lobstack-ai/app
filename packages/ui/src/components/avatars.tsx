import type { ReactNode } from 'react';
import type { StockAvatarId } from '@harness/core';

/**
 * Lobstack's characters: sixteen originals, drawn here.
 *
 * Each is a rounded body, two eyes and ONE feature of its own (claws, an
 * antenna, a visor, ears, a crest...), on a 64x64 grid that is the whole
 * tile. That one feature is the point: at 14px in a dense list the eyes are
 * two dots and the feature is the silhouette, so Lob and Antenna still read
 * as different agents when the drawing is ten pixels wide.
 *
 * Five paints, all from the character's hue slot (`.av-h*` in sigil.css, the
 * `--av-N-*` tokens): `b` the body, `d` a deeper tone for the feature, `t` the
 * tile itself (for cut-outs), `k` ink for pupils and mouths, `e` white for a
 * glint or a lit visor. No colour is written in this file, so every character
 * re-tunes per theme.
 *
 * `fine` marks the details -- glints, mouths -- that only help from about
 * 22px up. Below that they are dropped (`.sigil.is-small .av-fine`), because a
 * one-pixel highlight at 14px is not a highlight, it is noise in the eye.
 */

type Paint = 'b' | 'd' | 't' | 'k' | 'e';
const c = (p: Paint, fine = false): string => `av-${p}${fine ? ' av-fine' : ''}`;
/** The same paints as a stroke. */
const s = (p: Paint, fine = false): string => `av-s${p}${fine ? ' av-fine' : ''}`;

/** Two ink eyes with a glint. The default face; most characters vary it. */
function Eyes({ y, dx = 7, rx = 3.6, ry = 4.6, cx = 32 }: { y: number; dx?: number; rx?: number; ry?: number; cx?: number }): JSX.Element {
  return (
    <>
      <ellipse className={c('k')} cx={cx - dx} cy={y} rx={rx} ry={ry} />
      <ellipse className={c('k')} cx={cx + dx} cy={y} rx={rx} ry={ry} />
      <circle className={c('e', true)} cx={cx - dx + rx * 0.35} cy={y - ry * 0.4} r={rx * 0.38} />
      <circle className={c('e', true)} cx={cx + dx + rx * 0.35} cy={y - ry * 0.4} r={rx * 0.38} />
    </>
  );
}

/** A small smile, as a stroke. */
function Smile({ y, w = 5, cx = 32 }: { y: number; w?: number; cx?: number }): JSX.Element {
  return <path className={s('k', true)} d={`M${cx - w} ${y}q${w} ${w * 0.7} ${w * 2} 0`} strokeWidth="2.4" strokeLinecap="round" />;
}

const DRAW: Record<StockAvatarId, () => ReactNode> = {
  /* Lobstack's own: a round body holding up two claws. */
  lob: () => (
    <>
      <path className={s('b')} d="M20.5 23.5l5 5M43.5 23.5l-5 5" strokeWidth="4.5" strokeLinecap="round" />
      <circle className={c('d')} cx="16" cy="17" r="8.5" />
      <circle className={c('d')} cx="48" cy="17" r="8.5" />
      <path className={c('t')} d="M16.5 17.5 7.5 8.5 21 6zM47.5 17.5l9-9-13.5-2.5z" />
      <circle className={c('b')} cx="32" cy="40" r="17" />
      <Eyes y={39} dx={6.5} />
      <Smile y={47} w={3.5} />
    </>
  ),
  /* A soft box with an antenna. */
  antenna: () => (
    <>
      <path className={s('b')} d="M32 24V13" strokeWidth="3.6" strokeLinecap="round" />
      <circle className={c('d')} cx="32" cy="10" r="5" />
      <rect className={c('b')} x="12" y="22" width="40" height="33" rx="14" />
      <ellipse className={c('k')} cx="24.5" cy="37" rx="4" ry="4" />
      <ellipse className={c('k')} cx="39.5" cy="37" rx="4" ry="4" />
      <circle className={c('e', true)} cx="26" cy="35.5" r="1.5" />
      <circle className={c('e', true)} cx="41" cy="35.5" r="1.5" />
      <Smile y={45} w={4} />
    </>
  ),
  /* A visor across the face, the eyes lit inside it. */
  visor: () => (
    <>
      <rect className={c('d')} x="7" y="31" width="6" height="11" rx="3" />
      <rect className={c('d')} x="51" y="31" width="6" height="11" rx="3" />
      <rect className={c('b')} x="11" y="15" width="42" height="40" rx="15" />
      <rect className={c('k')} x="16" y="28" width="32" height="15" rx="7.5" />
      <rect className={c('e')} x="21" y="32.5" width="7.5" height="6" rx="3" />
      <rect className={c('e')} x="35.5" y="32.5" width="7.5" height="6" rx="3" />
    </>
  ),
  /* Two round ears. */
  bun: () => (
    <>
      <circle className={c('b')} cx="17" cy="19" r="8" />
      <circle className={c('b')} cx="47" cy="19" r="8" />
      <circle className={c('d')} cx="17" cy="19" r="4" />
      <circle className={c('d')} cx="47" cy="19" r="4" />
      <circle className={c('b')} cx="32" cy="38" r="18" />
      <Eyes y={37} dx={7} rx={3.4} ry={4.2} />
      <ellipse className={c('d', true)} cx="32" cy="45" rx="3" ry="2" />
    </>
  ),
  /* Pointed ears, and eyes smiling shut. */
  tufts: () => (
    <>
      <path className={c('b')} d="M11 50V27l4-17 11 10h12l11-10 4 17v23a6 6 0 0 1-6 6H17a6 6 0 0 1-6-6z" />
      <path className={c('d')} d="M16.5 17l1.5 7h5zM47.5 17l-1.5 7h-5z" />
      <path className={s('k')} d="M20 39q5-6.5 10 0M34 39q5-6.5 10 0" strokeWidth="3.4" strokeLinecap="round" fill="none" />
      <Smile y={46} w={3} />
    </>
  ),
  /* A three-point crest. */
  crest: () => (
    <>
      <path className={c('d')} d="M21 24l3-13 6 11zM28 21l4-15 4 15zM34 22l6-11 3 13z" strokeLinejoin="round" />
      <circle className={c('b')} cx="32" cy="39" r="18" />
      <Eyes y={38} dx={7} rx={3.8} ry={4.8} />
      <Smile y={47} w={3} />
    </>
  ),
  /* A bean with a sprout, a little sleepy. */
  sprout: () => (
    <>
      <path className={s('d')} d="M32 25v-9" strokeWidth="3" strokeLinecap="round" />
      <ellipse className={c('d')} cx="25.5" cy="13" rx="7" ry="4" transform="rotate(20 25.5 13)" />
      <ellipse className={c('d')} cx="38.5" cy="12" rx="7" ry="4" transform="rotate(-20 38.5 12)" />
      <rect className={c('b')} x="11" y="23" width="42" height="32" rx="16" />
      <path className={c('k')} d="M20.5 37a4.5 4.5 0 0 0 9 0zM34.5 37a4.5 4.5 0 0 0 9 0z" />
      <Smile y={45} w={3} />
    </>
  ),
  /* A drop, pointed at the top. */
  drop: () => (
    <>
      <path className={c('b')} d="M32 7c7 10 19 19 19 32a19 17 0 0 1-38 0c0-13 12-22 19-32z" />
      <path className={c('d', true)} d="M23 25c2-4 4-7 6-9-1 4-2 7-6 9z" />
      <Eyes y={40} dx={7} rx={3.6} ry={4.4} />
      <Smile y={48} w={3} />
    </>
  ),
  /* A cog. */
  gear: () => (
    <>
      <g className={c('d')}>
        {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
          <rect key={a} x="28" y="10" width="8" height="10" rx="2.5" transform={`rotate(${a} 32 35)`} />
        ))}
      </g>
      <circle className={c('b')} cx="32" cy="35" r="17" />
      <Eyes y={34} dx={6.5} rx={3.4} ry={4.2} />
      <Smile y={42} w={3} />
    </>
  ),
  /* A wisp with a wavy hem. */
  wisp: () => (
    <>
      <path
        className={c('b')}
        d="M13 31a19 19 0 0 1 38 0v20c0 3-2.5 4-4.5 2.5L42 50l-5 4.5a3 3 0 0 1-4 0L32 53.5l-1 1a3 3 0 0 1-4 0L22 50l-4.5 3.5C15.5 55 13 54 13 51z"
      />
      <Eyes y={31} dx={7} rx={3.4} ry={5.2} />
      <ellipse className={c('d', true)} cx="32" cy="41" rx="2.6" ry="3" />
    </>
  ),
  /* A small planet with a ring. */
  orbit: () => (
    <>
      <ellipse className={s('d')} cx="32" cy="38" rx="27" ry="7" strokeWidth="3.6" transform="rotate(-14 32 38)" />
      <circle className={c('b')} cx="32" cy="33" r="17" />
      <path className={s('d')} d="M5 38a27 7 0 0 0 54 0" strokeWidth="3.6" strokeLinecap="round" transform="rotate(-14 32 38)" />
      <Eyes y={30} dx={6.5} rx={3.4} ry={4.2} />
    </>
  ),
  /* Two short horns. Friendly ones. */
  horns: () => (
    <>
      <path className={c('d')} d="M17 26c-4-6-3-14 3-17-1 5 1 9 6 12zM47 26c4-6 3-14-3-17 1 5-1 9-6 12z" />
      <rect className={c('b')} x="11" y="19" width="42" height="36" rx="17" />
      <Eyes y={36} dx={7.5} rx={4} ry={4.6} />
      <path className={s('k', true)} d="M27 45q5 4 10 0" strokeWidth="2.4" strokeLinecap="round" />
    </>
  ),
  /* A beanie with a bobble. */
  beanie: () => (
    <>
      <circle className={c('b')} cx="32" cy="39" r="17.5" />
      <path className={c('d')} d="M13 33a19 17 0 0 1 38 0z" />
      <rect className={c('d')} x="11.5" y="30" width="41" height="7" rx="3.5" />
      <circle className={c('d')} cx="32" cy="13" r="5" />
      <Eyes y={44} dx={7} rx={3.4} ry={3.8} />
    </>
  ),
  /* A jelly with three trailing arms. */
  jelly: () => (
    <>
      <path className={s('d')} d="M21 42q-3 5 0 11M32 42q3 6 0 13M43 42q3 5 0 11" strokeWidth="4" strokeLinecap="round" />
      <path className={c('b')} d="M11 37a21 22 0 0 1 42 0v3a5 5 0 0 1-5 5H16a5 5 0 0 1-5-5z" />
      <Eyes y={31} dx={7.5} rx={3.6} ry={4.4} />
      <Smile y={39} w={3} />
    </>
  ),
  /* A wink, and a spark beside it. */
  spark: () => (
    <>
      <circle className={c('b')} cx="30" cy="38" r="18" />
      <path className={c('d')} d="M50 5q1.6 7 8 8.5-6.4 1.5-8 8.5-1.6-7-8-8.5 6.4-1.5 8-8.5z" />
      <ellipse className={c('k')} cx="23" cy="37" rx="3.6" ry="4.6" />
      <circle className={c('e', true)} cx="24.3" cy="35.2" r="1.4" />
      <path className={s('k')} d="M33 37.5q4-4.5 8 0" strokeWidth="3.4" strokeLinecap="round" />
      <Smile y={46} w={3.5} cx={30} />
    </>
  ),
  /* Two long ears. */
  hop: () => (
    <>
      <rect className={c('b')} x="17" y="5" width="10" height="27" rx="5" transform="rotate(-8 22 18)" />
      <rect className={c('b')} x="37" y="5" width="10" height="27" rx="5" transform="rotate(8 42 18)" />
      <rect className={c('d')} x="20" y="9" width="4" height="17" rx="2" transform="rotate(-8 22 18)" />
      <rect className={c('d')} x="40" y="9" width="4" height="17" rx="2" transform="rotate(8 42 18)" />
      <ellipse className={c('b')} cx="32" cy="41" rx="19" ry="15" />
      <Eyes y={40} dx={7} rx={3.4} ry={4.2} />
      <path className={c('d', true)} d="M29.5 46h5L32 49z" />
    </>
  ),
};

/** A character, drawn as the whole tile. Unknown ids draw nothing, never throw. */
export function StockFigure({ id, size }: { id: string; size: number }): JSX.Element | null {
  const draw = DRAW[id as StockAvatarId];
  if (!draw) return null;
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false">
      {draw()}
    </svg>
  );
}

/** For tests: every id in core's list has a drawing here, and nothing else does. */
export const DRAWN_IDS = Object.keys(DRAW);
