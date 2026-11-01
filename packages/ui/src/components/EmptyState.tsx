import type { ReactNode } from 'react';
import { LobMascot, type Expression } from './avatars.js';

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
 * `lob` puts Lob, the mascot, where the glyph would be (2026-11-01; the orb
 * before it): 64px, in the expression that fits -- `happy` for "nothing needs
 * you", `default` for a list with nothing in it yet, `stuck` for a page that
 * is not there. One plain line and one action go with it. A glyph is still
 * right for a narrow list inside a page, which says which list it is.
 */
export function EmptyState({
  glyph,
  lob,
  title,
  note,
  extra,
  action,
  tight = false,
}: {
  /** An icon from Icon.tsx, drawn in a quiet tile. */
  glyph?: ReactNode;
  /** Lob, in this expression, instead of a glyph. */
  lob?: Expression;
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
    <div className={`empty${tight ? ' empty--tight' : ''}${lob ? ' empty--lob' : ''}`}>
      {lob ? (
        <LobMascot size={tight ? 56 : 64} expression={lob} label="" className="empty__lob" />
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
