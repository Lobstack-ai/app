import type { ReactNode } from 'react';
import { Orb } from './Orb.js';

/**
 * One empty state for every screen that can have nothing on it.
 *
 * There were six families of these -- a lead and a note here, a bare hint
 * there, a lead with a button, a lead with a list -- each with its own air
 * around it. This is the one shape: a glyph that says which screen you are on,
 * a sentence that says what is missing, what it is for, and the one thing to do
 * about it. The classes are the old `.empty` ones, so the spacing a screen
 * already had is the spacing it keeps.
 *
 * `orb` puts the brand mark, resting, where the glyph would be. It is for the
 * screens where "nothing" is the news -- nothing needs you, that page is not
 * here -- not for every first-run list, whose glyph says which screen it is.
 */
export function EmptyState({
  glyph,
  orb = false,
  title,
  note,
  extra,
  action,
  tight = false,
}: {
  /** An icon from Icon.tsx, drawn in a quiet tile. */
  glyph?: ReactNode;
  /** The idle orb instead of a glyph. */
  orb?: boolean;
  title: ReactNode;
  /** The line under the title. Wrapped in a paragraph. */
  note?: ReactNode;
  /** Anything longer -- a second paragraph, a list of ways in. Rendered as given. */
  extra?: ReactNode;
  /** The way out: a button or two. */
  action?: ReactNode;
  /** Followed by real content, rather than being the whole screen. */
  tight?: boolean;
}): JSX.Element {
  return (
    <div className={`empty${tight ? ' empty--tight' : ''}`}>
      {orb ? (
        <Orb size={40} className="empty__orb" />
      ) : glyph ? (
        <span className="empty__glyph" aria-hidden="true">
          {glyph}
        </span>
      ) : null}
      <p className="empty__lead">{title}</p>
      {note ? <p className="empty__note">{note}</p> : null}
      {extra}
      {action ? <div className="empty__action">{action}</div> : null}
    </div>
  );
}
