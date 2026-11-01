import type { StockAvatarId } from '@harness/core';

/**
 * Lob, Lobstack's mascot.
 *
 * One character for every agent: a soft body, leaning very slightly to the
 * right, and two tall eyes. No mouth, no ears, no antenna, no tile behind it
 * -- the silhouette and the eyes are the whole identity, which is what keeps
 * it legible at 14px in the rail and calm at 96px in a profile. Agents differ
 * only by colour (`--lob-<colour>` tokens, `.lob--*` in sigil.css).
 *
 * The eyes are drawn larger than a realistic face would have them, because at
 * 14px they are about two pixels wide and must still read as eyes rather than
 * dirt. The two details that only help when big -- a glint in each eye and a
 * highlight along the top right of the body -- are `fine`, and hidden below
 * 22px (`.is-small .lob-fine`).
 *
 * Expressions are eyes only: `working` narrows them and looks aside, `happy`
 * turns them into upturned arcs.
 */

export type Expression = 'default' | 'working' | 'happy';

/** The body, on a 48x48 grid: a rounded form, a touch wider at the top right. */
const BODY = 'M25 3.2c11.4.2 19.3 8.7 19.3 20.6 0 12.5-7.8 21.6-20.2 21.6C11.8 45.4 3.7 36.5 3.7 24.3 3.7 12.1 12.8 3 25 3.2z';

export function LobFigure({ size, expression = 'default' }: { size: number; expression?: Expression }): JSX.Element {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false">
      <path className="lob-body" d={BODY} />
      <path className="lob-hi lob-fine" d="M34.5 7.4c3.6 2.2 6 5.4 7.1 9.2" strokeWidth="2.2" strokeLinecap="round" />
      {expression === 'happy' ? (
        <path className="lob-eyeline" d="M14.6 25.6q3.6-6 7.2 0M26.2 25.6q3.6-6 7.2 0" strokeWidth="3.2" strokeLinecap="round" />
      ) : expression === 'working' ? (
        <>
          <ellipse className="lob-eye" cx="19.8" cy="24" rx="3.6" ry="3" />
          <ellipse className="lob-eye" cx="31.4" cy="24" rx="3.6" ry="3" />
          <circle className="lob-glint lob-fine" cx="21.2" cy="23" r="1.05" />
          <circle className="lob-glint lob-fine" cx="32.8" cy="23" r="1.05" />
        </>
      ) : (
        <>
          <ellipse className="lob-eye" cx="18.2" cy="23.4" rx="3.6" ry="5.1" />
          <ellipse className="lob-eye" cx="29.8" cy="23.4" rx="3.6" ry="5.1" />
          <circle className="lob-glint lob-fine" cx="19.4" cy="21.2" r="1.25" />
          <circle className="lob-glint lob-fine" cx="31" cy="21.2" r="1.25" />
        </>
      )}
    </svg>
  );
}

/**
 * Lob on its own, for a welcome screen or an empty state: any size, three
 * expressions. An empty `label` hides it from assistive tech, for when text
 * beside it already says what it is.
 */
export function LobMascot({
  size = 256,
  expression = 'default',
  colour = 'blue',
  label = 'Lob, the Lobstack mascot',
}: {
  size?: number;
  expression?: Expression;
  colour?: StockAvatarId;
  label?: string;
}): JSX.Element {
  return (
    <span
      className={`mascot lob--${colour}${size < 22 ? ' is-small' : ''}`}
      style={{ width: size, height: size }}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <LobFigure size={size} expression={expression} />
    </span>
  );
}
