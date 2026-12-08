import type { ReactNode } from 'react';
import { ChevronLeft, Cross } from '../components/Icon.js';
import { back, href, type Route } from './router.js';

/**
 * The pieces every phone screen is built from: a header, a section heading,
 * a grouped list, a row. Classes live in phone.css; colours come from
 * tokens.css only.
 */

/** A tab screen's header: a large title, a line under it, and room for one control. */
export function TitleHeader({ title, lede, trailing }: { title: string; lede?: ReactNode; trailing?: ReactNode }): JSX.Element {
  return (
    <header className="ph-head">
      <div className="ph-head__row">
        <h1 className="ph-title">{title}</h1>
        {trailing}
      </div>
      {lede ? <p className="ph-lede">{lede}</p> : null}
    </header>
  );
}

/** A pushed screen's header: Back (or Close) and whatever names the screen. */
export function BarHeader({
  from,
  close = false,
  children,
  label,
}: {
  /** Where Back goes when there is no history to go back through. */
  from: Route;
  close?: boolean;
  children?: ReactNode;
  label?: string;
}): JSX.Element {
  return (
    <header className="ph-bar">
      <a
        className="ph-icon-btn ph-bar__back"
        href={href(from)}
        aria-label={label ?? (close ? 'Close' : 'Back')}
        onClick={(e) => {
          e.preventDefault();
          back(from);
        }}
      >
        {close ? <Cross size={20} /> : <ChevronLeft size={22} />}
      </a>
      {children}
    </header>
  );
}

export function SectionHeading({ children, count }: { children: ReactNode; count?: number }): JSX.Element {
  return (
    <h2 className="ph-section">
      {children}
      {count !== undefined ? <span className="ph-count">{count}</span> : null}
    </h2>
  );
}

/** Rows that belong together, on one surface with hairlines between them. */
export function Group({ children, label }: { children: ReactNode; label?: string }): JSX.Element {
  return (
    <ul className="ph-group" aria-label={label}>
      {children}
    </ul>
  );
}

/**
 * One row: something on the left, two lines, something on the right. A row
 * with `to` is a link, and the whole row is the target (at least 44pt tall).
 */
export function Row({
  lead,
  title,
  sub,
  trail,
  to,
  onPress,
}: {
  lead?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  trail?: ReactNode;
  to?: Route;
  onPress?: () => void;
}): JSX.Element {
  const body = (
    <>
      {lead ? <span className="ph-row__lead">{lead}</span> : null}
      <span className="ph-row__text">
        <span className="ph-row__title">{title}</span>
        {sub ? <span className="ph-row__sub">{sub}</span> : null}
      </span>
      {trail ? <span className="ph-row__trail">{trail}</span> : null}
    </>
  );
  return (
    <li className="ph-group__item">
      {to ? (
        <a className="ph-row ph-row--link" href={href(to)}>
          {body}
        </a>
      ) : onPress ? (
        <button type="button" className="ph-row ph-row--link" onClick={onPress}>
          {body}
        </button>
      ) : (
        <div className="ph-row">{body}</div>
      )}
    </li>
  );
}

/** Face ID's mark, drawn as the system draws it: corners, eyes, nose and a smile. */
export function FaceIdGlyph({ size = 20 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M3 8V6a3 3 0 0 1 3-3h2M16 3h2a3 3 0 0 1 3 3v2M21 16v2a3 3 0 0 1-3 3h-2M8 21H6a3 3 0 0 1-3-3v-2" />
      <path d="M8.5 9v1.5M15.5 9v1.5M12 9v4.5h-1M9 16.5c1.8 1.4 4.2 1.4 6 0" />
    </svg>
  );
}
