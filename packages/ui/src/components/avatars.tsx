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
 * turns them into upturned arcs, `stuck` into two flat lines.
 *
 * STATE (2026-11-01, Lob replaced the orb). What an agent is doing is said by
 * the same eyes, never by a colour, a ring or a second character beside it:
 *
 *   working   the eyes glance aside and back; from 40px the body bobs a little
 *   waiting   the eyes look up, at you, and blink now and then
 *   stuck     the eyes go flat (also a reply that failed); no red, no motion
 *   (none)    still: idle, done
 *
 * The state is a `data-lob` attribute on whatever wraps the figure; the
 * motion is CSS (sigil.css, "Lob's states"), on two `--loop-*` tokens, and
 * under prefers-reduced-motion it stops on a pose that still reads: eyes
 * aside, eyes up, eyes flat. Gold is a person's yes and is never on Lob.
 */

import './sigil.css';

export type Expression = 'default' | 'working' | 'happy' | 'stuck';

/** What an agent is doing, said by Lob's eyes. No state is idle, or done. */
export type LobState = 'working' | 'waiting' | 'stuck';

/** The words for each state, for assistive tech and tooltips. */
export const LOB_STATE_WORDS: Record<LobState, string> = {
  working: 'working',
  waiting: 'waiting on you',
  stuck: 'stuck',
};

/** The body, on a 48x48 grid: a rounded form, a touch wider at the top right. */
const BODY = 'M25 3.2c11.4.2 19.3 8.7 19.3 20.6 0 12.5-7.8 21.6-20.2 21.6C11.8 45.4 3.7 36.5 3.7 24.3 3.7 12.1 12.8 3 25 3.2z';

export function LobFigure({ size, expression = 'default' }: { size: number; expression?: Expression }): JSX.Element {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false">
      <g className="lob-form">
        <path className="lob-body" d={BODY} />
        <path className="lob-hi lob-fine" d="M34.5 7.4c3.6 2.2 6 5.4 7.1 9.2" strokeWidth="2.2" strokeLinecap="round" />
        {expression === 'happy' ? (
          <path className="lob-eyeline" d="M14.6 25.6q3.6-6 7.2 0M26.2 25.6q3.6-6 7.2 0" strokeWidth="3.2" strokeLinecap="round" />
        ) : expression === 'stuck' ? (
          <path className="lob-eyeline" d="M14.6 24.6h7.2M26.2 24.6h7.2" strokeWidth="3.6" strokeLinecap="round" />
        ) : expression === 'working' ? (
          <g className="lob-eyes">
            <ellipse className="lob-eye" cx="19.8" cy="24" rx="3.6" ry="3" />
            <ellipse className="lob-eye" cx="31.4" cy="24" rx="3.6" ry="3" />
            <circle className="lob-glint lob-fine" cx="21.2" cy="23" r="1.05" />
            <circle className="lob-glint lob-fine" cx="32.8" cy="23" r="1.05" />
          </g>
        ) : (
          <g className="lob-eyes">
            <ellipse className="lob-eye" cx="18.2" cy="23.4" rx="3.6" ry="5.1" />
            <ellipse className="lob-eye" cx="29.8" cy="23.4" rx="3.6" ry="5.1" />
            <circle className="lob-glint lob-fine" cx="19.4" cy="21.2" r="1.25" />
            <circle className="lob-glint lob-fine" cx="31" cy="21.2" r="1.25" />
          </g>
        )}
      </g>
    </svg>
  );
}

/** Below this the glints and highlight go (`is-small`); from LARGE the working body bobs (`is-large`). */
export const SMALL = 22;
const LARGE = 40;

/** The size classes every Lob wrapper carries. */
export function lobSizeClass(size: number): string {
  return size < SMALL ? ' is-small' : size >= LARGE ? ' is-large' : '';
}

/**
 * From this size an idle Lob has a little life: now and then its eyes glance
 * aside and it blinks (sigil.css, `[data-lively]`). Below it -- the rail, a
 * row in a list -- it stays still, so a column of agents reads calm.
 */
export const LIVELY = 28;

/** `data-lively` for a wrapper of `size`, or nothing. */
export function livelyAttr(size: number): { 'data-lively'?: '' } {
  return size >= LIVELY ? { 'data-lively': '' } : {};
}

/**
 * Lob on its own: a welcome screen, an empty state, or -- small, in
 * `neutral` -- the app's own Lob where a state belongs to no one agent ("2
 * agents working", an approval waiting). An empty `label` hides it from
 * assistive tech, for when text beside it already says what it is.
 */
export function LobMascot({
  size = 256,
  expression = 'default',
  colour = 'blue',
  state = null,
  label = 'Lob, the Lobstack mascot',
  className = '',
}: {
  size?: number;
  expression?: Expression;
  /** An agent colour, or `neutral` for the app's own. */
  colour?: StockAvatarId | 'neutral';
  state?: LobState | null;
  label?: string;
  className?: string;
}): JSX.Element {
  return (
    <span
      className={`mascot lob--${colour}${lobSizeClass(size)}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      data-lob={state ?? undefined}
      {...livelyAttr(size)}
      {...(label ? { role: 'img', 'aria-label': label, title: state ? label : undefined } : { 'aria-hidden': true })}
    >
      <LobFigure size={size} expression={state === 'stuck' ? 'stuck' : expression} />
    </span>
  );
}

/**
 * Just the eyes, on a dark band: the state for an agent whose face is an
 * uploaded picture, which has no eyes of Lob's to move. Drawn inside the
 * picture's own frame (Sigil.tsx), so it never reads as a second avatar.
 */
export function LobEyes({ state }: { state: LobState }): JSX.Element {
  return (
    <span className="lob-eyesband" data-lob={state} aria-hidden="true">
      <svg viewBox="0 0 24 12" focusable="false">
        {state === 'stuck' ? (
          <path className="lob-eyeline lob-eyeline--band" d="M6.4 6.4h3.6M14 6.4h3.6" strokeWidth="1.8" strokeLinecap="round" />
        ) : (
          <g className="lob-eyes">
            <ellipse className="lob-eye lob-eye--band" cx="8.2" cy="6" rx="1.8" ry="2.6" />
            <ellipse className="lob-eye lob-eye--band" cx="15.8" cy="6" rx="1.8" ry="2.6" />
          </g>
        )}
      </svg>
    </span>
  );
}
