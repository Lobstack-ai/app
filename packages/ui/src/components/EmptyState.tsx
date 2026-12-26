import type { ReactNode } from 'react';
import { LobstackMark } from './LobstackMark.js';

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
 * `mark` puts Lobstack's own mark where the glyph would be, for a whole page
 * with nothing on it yet. A glyph is still right for a narrow list inside a
 * page, which says which list it is.
 */
export function EmptyState({
  glyph,
  mark = false,
  title,
  note,
  extra,
  action,
  tight = false,
}: {
  /** An icon from Icon.tsx, drawn in a quiet tile. */
  glyph?: ReactNode;
  /** Lobstack's mark instead of a glyph. */
  mark?: boolean;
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
    <div className={`empty${tight ? ' empty--tight' : ''}${mark ? ' empty--mark' : ''}`}>
      {mark ? (
        <LobstackMark size={tight ? 56 : 64} className="empty__mark" />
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
