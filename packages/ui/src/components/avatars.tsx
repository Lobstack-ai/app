import type { ReactNode } from 'react';
import type { StockAvatarId } from '@harness/core';

/**
 * Lob, Lobstack's mascot, and the twelve heads it comes in.
 *
 * Every agent is Lob: the same two tall eyes, the same small smile, and one
 * signature -- an antenna that ends in a claw, the lobster in Lobstack. What
 * changes between agents is only the head's silhouette and its colour slot.
 * So a list of agents reads as a team of one kind of thing, and the claw-tip
 * on top is what makes it ours at any size: at 14px the face is two dots, the
 * head is a shape, and the antenna is a stalk with a knob on it.
 *
 * The face is laid out from two numbers per head -- where its top is (the
 * antenna stands on it) and where the eyes sit -- so the proportions are the
 * same in every shape: the eyes are always 15 units apart, the claw always
 * ten units above the crown
 * (less on the tallest head, so the claw is never clipped).
 *
 * Paints come from the hue slot (`.av-h*` in sigil.css, `--av-N-*` tokens):
 * `b` body, `d` a deeper tone for the antenna and cheeks, `k` ink, `e` white.
 * No colour is written here. `fine` marks the glints, mouth and cheeks, which
 * are dropped below 22px (`.sigil.is-small .av-fine`): a one-pixel glint at
 * 14px is noise in the eye, not a highlight.
 */

type Paint = 'b' | 'd' | 'k' | 'e';
const c = (p: Paint, fine = false): string => `av-${p}${fine ? ' av-fine' : ''}`;
const s = (p: Paint, fine = false): string => `av-s${p}${fine ? ' av-fine' : ''}`;

interface Head {
  /** The silhouette, drawn in the body paint. */
  draw: () => ReactNode;
  /** The crown, where the antenna stands. */
  top: number;
  /** The eyes' centre line. */
  eyes: number;
}

/** A polygon softened by a stroke of its own colour, for the faceted heads. */
function Soft({ points, r }: { points: string; r: number }): JSX.Element {
  return <polygon className={`${c('b')} ${s('b')}`} points={points} strokeWidth={r * 2} strokeLinejoin="round" />;
}

const HEADS: Record<StockAvatarId, Head> = {
  round: { top: 19, eyes: 37, draw: () => <circle className={c('b')} cx="32" cy="38" r="19" /> },
  squircle: { top: 19, eyes: 36, draw: () => <rect className={c('b')} x="12" y="19" width="40" height="37" rx="14" /> },
  tall: { top: 15, eyes: 33, draw: () => <rect className={c('b')} x="16" y="15" width="32" height="42" rx="16" /> },
  wide: { top: 24, eyes: 38, draw: () => <ellipse className={c('b')} cx="32" cy="40" rx="23" ry="16" /> },
  egg: {
    top: 17,
    eyes: 38,
    draw: () => <path className={c('b')} d="M32 17c12 0 19 13 19 23s-8 17-19 17-19-7-19-17 7-23 19-23z" />,
  },
  dome: {
    top: 19,
    eyes: 37,
    draw: () => <path className={c('b')} d="M12 39a20 20 0 0 1 40 0v11a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6z" />,
  },
  hex: { top: 18.5, eyes: 37, draw: () => <Soft points="32,21.5 46.3,29.75 46.3,46.25 32,54.5 17.7,46.25 17.7,29.75" r={3} /> },
  cloud: {
    top: 20,
    eyes: 39,
    draw: () => (
      <>
        <circle className={c('b')} cx="21" cy="37" r="10" />
        <circle className={c('b')} cx="43" cy="37" r="10" />
        <circle className={c('b')} cx="32" cy="32" r="12" />
        <rect className={c('b')} x="11" y="36" width="42" height="20" rx="10" />
      </>
    ),
  },
  shield: {
    top: 18,
    eyes: 35,
    draw: () => <path className={c('b')} d="M14 25c0-3 2-5 5-5.5 9-2 17-2 26 0 3 .5 5 2.5 5 5.5v11c0 11-8 18-18 21-10-3-18-10-18-21z" />,
  },
  peak: { top: 17, eyes: 42, draw: () => <Soft points="32,21 50,52 14,52" r={4.5} /> },
  screen: { top: 21, eyes: 37, draw: () => <rect className={c('b')} x="10" y="21" width="44" height="33" rx="8" /> },
  octo: {
    top: 19,
    eyes: 37,
    draw: () => <Soft points="25.4,22 38.6,22 48,31.4 48,44.6 38.6,54 25.4,54 16,44.6 16,31.4" r={3} />,
  },
};

export type Expression = 'default' | 'working' | 'happy';

/**
 * The claw: a disc with a notch out of its top, so it reads as a pincer
 * opening upward. Drawn as one path (not a disc with a cut-out painted over
 * it) so it works on any ground, with or without a tile behind it.
 */
function claw(cx: number, cy: number, r: number): string {
  const a = (22 * Math.PI) / 180;
  const x = r * Math.sin(a);
  const y = cy - r * Math.cos(a);
  const f = (n: number): string => n.toFixed(2);
  return `M${f(cx + x)} ${f(y)}A${r} ${r} 0 1 1 ${f(cx - x)} ${f(y)}L${cx} ${f(cy + 0.4)}z`;
}

/** The face, laid on a head. */
function Face({ head, expression }: { head: Head; expression: Expression }): JSX.Element {
  const y = head.eyes;
  const look = expression === 'working' ? 1.6 : 0;
  /* Ten above the crown, but never closer than its radius plus a little to the tile's edge. */
  const tip = Math.max(head.top - 10, 7.5);
  return (
    <>
      <path className={s('d')} d={`M32 ${head.top + 2}V${tip + 3}`} strokeWidth="3.2" strokeLinecap="round" />
      <path className={c('d')} d={claw(32, tip, 5.2)} />
      {expression === 'happy' ? (
        <path
          className={s('k')}
          d={`M21 ${y + 1.5}q3.5-5.5 7 0M36 ${y + 1.5}q3.5-5.5 7 0`}
          strokeWidth="3.2"
          strokeLinecap="round"
        />
      ) : (
        <>
          <ellipse className={c('k')} cx={24.5 + look} cy={y} rx="3.4" ry={expression === 'working' ? 3.9 : 4.6} />
          <ellipse className={c('k')} cx={39.5 + look} cy={y} rx="3.4" ry={expression === 'working' ? 3.9 : 4.6} />
          <circle className={c('e', true)} cx={25.8 + look} cy={y - 1.8} r="1.3" />
          <circle className={c('e', true)} cx={40.8 + look} cy={y - 1.8} r="1.3" />
        </>
      )}
      <ellipse className={c('d', true)} cx="18.5" cy={y + 6} rx="2.6" ry="1.6" opacity="0.7" />
      <ellipse className={c('d', true)} cx="45.5" cy={y + 6} rx="2.6" ry="1.6" opacity="0.7" />
      {expression === 'happy' ? (
        <path className={c('k', true)} d={`M28 ${y + 6.5}h8a4 4 0 0 1-8 0z`} />
      ) : expression === 'working' ? (
        <path className={s('k', true)} d={`M30 ${y + 8}h4.5`} strokeWidth="2.4" strokeLinecap="round" />
      ) : (
        <path className={s('k', true)} d={`M28.5 ${y + 7}q3.5 3 7 0`} strokeWidth="2.4" strokeLinecap="round" />
      )}
    </>
  );
}

/** Lob in one head shape, on a 64x64 grid. Unknown shapes draw nothing, never throw. */
export function StockFigure({
  id,
  size,
  expression = 'default',
}: {
  id: string;
  size: number;
  expression?: Expression;
}): JSX.Element | null {
  const head = HEADS[id as StockAvatarId];
  if (!head) return null;
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false">
      {head.draw()}
      <Face head={head} expression={expression} />
    </svg>
  );
}

/**
 * Lob on its own, for a welcome screen or an empty state: no tile, any size,
 * three expressions. `hue` is a palette slot (1..11); Lob's own is Blue.
 * An empty `label` hides it from assistive tech, for when text beside it
 * already says what it is.
 */
export function LobMascot({
  size = 256,
  expression = 'default',
  shape = 'round',
  hue = 4,
  label = 'Lob, the Lobstack mascot',
}: {
  size?: number;
  expression?: Expression;
  shape?: StockAvatarId;
  hue?: number;
  label?: string;
}): JSX.Element {
  return (
    <span
      className={`mascot av-h${hue}${size < 22 ? ' is-small' : ''}`}
      style={{ width: size, height: size }}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <StockFigure id={shape} size={size} expression={expression} />
    </span>
  );
}

/** For tests: every shape in core's list has a drawing here, and nothing else does. */
export const DRAWN_IDS = Object.keys(HEADS);
