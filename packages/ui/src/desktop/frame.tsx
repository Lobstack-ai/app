import type { ReactNode } from 'react';
import { CONTENT_ID } from '../lib/keyboardNav.js';
import { FilledIcons } from '../components/Icon.js';

/**
 * How every LobstackOS window is laid out: a sidebar on the window's own
 * ground, starting with the window's buttons, and one sheet beside it. A
 * window with no sidebar has its buttons in the sheet's bar.
 */

export function Side({ label, children, foot }: { label: string; children: ReactNode; foot?: ReactNode }): JSX.Element {
  return (
    <nav className="os-side" aria-label={label}>
      <div className="win__bar os-side__top" />
      <div className="os-side__scroll">{children}</div>
      {foot ? <div className="os-side__foot">{foot}</div> : null}
    </nav>
  );
}

export function SideGroup({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="os-side__group" aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function SideRow({
  icon,
  label,
  note,
  end,
  on = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  /** A second line: what an agent is doing. */
  note?: string | undefined;
  end?: ReactNode;
  on?: boolean;
  onClick: () => void;
}): JSX.Element {
  return (
    <button type="button" className={`os-row${on ? ' is-on' : ''}${note ? ' os-row--two' : ''}`} aria-current={on ? 'page' : undefined} title={label} onClick={onClick}>
      <span className="os-row__icon">
        <FilledIcons on={on}>{icon}</FilledIcons>
      </span>
      <span className="os-row__text">
        <span>{label}</span>
        {note ? <small>{note}</small> : null}
      </span>
      {end}
    </button>
  );
}

export function Pane({
  title,
  sub,
  lead,
  actions,
  bare = false,
  fill = false,
  front,
  children,
}: {
  title?: ReactNode;
  sub?: ReactNode;
  /** In front of the title: back and forward, tabs. */
  lead?: ReactNode;
  actions?: ReactNode;
  /** The window has no sidebar, so the bar leaves room for its buttons. */
  bare?: boolean;
  /** What is inside is as tall as the window and scrolls itself. */
  fill?: boolean;
  /** In the window in front: where Skip to Content lands. */
  front: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <main className={`os-pane${bare ? ' os-pane--bare' : ''}`}>
      <header className="win__bar os-pane__bar">
        {lead}
        {title ? <h1 className="os-pane__title">{title}</h1> : null}
        {sub ? <p className="os-pane__sub">{sub}</p> : null}
        <div className="os-pane__acts">{actions}</div>
      </header>
      <div className={`os-pane__body${fill ? ' is-fill' : ''}`} {...(front ? { id: CONTENT_ID } : {})} tabIndex={-1}>
        {children}
      </div>
    </main>
  );
}

/** Two or three views of one thing, in a pane's bar. */
export function Tabs<T extends string>({ label, tabs, value, onPick }: { label: string; tabs: ReadonlyArray<readonly [T, string]>; value: T; onPick: (id: T) => void }): JSX.Element {
  return (
    <div className="os-tabs" role="group" aria-label={label}>
      {tabs.map(([id, name]) => (
        <button key={id} type="button" className={id === value ? 'is-on' : ''} aria-pressed={id === value} onClick={() => onPick(id)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** Four squares: every window at once, and a shelf in the Store. */
export function Squares({ size = 16 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <rect x="2.2" y="2.2" width="4.6" height="4.6" rx="1.2" />
      <rect x="9.2" y="2.2" width="4.6" height="4.6" rx="1.2" />
      <rect x="2.2" y="9.2" width="4.6" height="4.6" rx="1.2" />
      <rect x="9.2" y="9.2" width="4.6" height="4.6" rx="1.2" />
    </svg>
  );
}

/** A window with nothing in it yet: what goes here, and the one thing to press. */
export function Nothing({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }): JSX.Element {
  return (
    <div className="os-nothing">
      <h2>{title}</h2>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}
