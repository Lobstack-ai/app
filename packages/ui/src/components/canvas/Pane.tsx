import type { ReactNode } from 'react';
import './pane.css';

/*
 * The parts every canvas tab is built from, so a file, a browser, an
 * automation and a run all sit in the pane the same way:
 *
 *   PaneBar   one row under the tabs: what this is on the left, its tools on
 *             the right. 44px, a hairline under it.
 *   PaneBody  what scrolls. `flush` for a stage that draws edge to edge (a
 *             page, a frame, a filmstrip); otherwise a padded column.
 *   PaneFoot  the actions row at the bottom, primary action last.
 *   PaneEmpty the quiet state: a title, a line, maybe one action.
 *
 * Tokens only (styles/hygiene.test.ts), and the tab strip itself is the
 * shell's, not a tab's.
 */

export function PaneBar({ children, label }: { children: ReactNode; label?: string }): JSX.Element {
  return (
    <div className="pane__bar" role="toolbar" aria-label={label}>
      {children}
    </div>
  );
}

/** The left side of a bar: a glyph, a name, a quiet line under it. */
export function PaneTitle({ glyph, name, meta }: { glyph?: ReactNode; name: ReactNode; meta?: ReactNode }): JSX.Element {
  return (
    <span className="pane__title">
      {glyph ? (
        <span className="pane__glyph" aria-hidden="true">
          {glyph}
        </span>
      ) : null}
      <span className="pane__id">
        <span className="pane__name">{name}</span>
        {meta ? <span className="pane__meta">{meta}</span> : null}
      </span>
    </span>
  );
}

/** Pushes what follows it to the right. */
export function PaneSpacer(): JSX.Element {
  return <span className="pane__spacer" />;
}

export function PaneBody({ children, flush = false, label }: { children: ReactNode; flush?: boolean; label?: string }): JSX.Element {
  return (
    <div className={`pane__body${flush ? ' pane__body--flush' : ''}`} aria-label={label}>
      {children}
    </div>
  );
}

export function PaneFoot({ children }: { children: ReactNode }): JSX.Element {
  return <div className="pane__foot">{children}</div>;
}

export function PaneEmpty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }): JSX.Element {
  return (
    <div className="pane__empty">
      <p className="pane__empty-title">{title}</p>
      {children ? <p className="pane__empty-line">{children}</p> : null}
      {action ? <div className="pane__empty-action">{action}</div> : null}
    </div>
  );
}
