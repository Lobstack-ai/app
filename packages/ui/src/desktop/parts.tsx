import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CONTENT_ID } from '../lib/keyboardNav.js';
import type { Glyph } from './glyphs.js';
import { G, p } from './p.js';
import { LAYOUTS, ZONES, type Snap } from './windows.js';

/**
 * The pieces every LobstackOS window is made of, on the approved design's own
 * markup (prototype.css). A window draws its own buttons, where the design
 * puts them: at the top of its sidebar, or in front of its title.
 */

export interface WindowDoes {
  name: string;
  front: boolean;
  filled: boolean;
  close: () => void;
  minimize: () => void;
  fill: () => void;
  snap: (to: Snap) => void;
}
export const WindowScope = createContext<WindowDoes | null>(null);

/** Where popups go: on the stage, over every window. While the screen is locked, the lock screen's own. */
export const stage = (): HTMLElement => document.querySelector<HTMLElement>('.os-locked .p-stage') ?? document.querySelector<HTMLElement>('.p-stage') ?? document.body;

/** Close, minimize, and snap or fill. */
export function WindowKeys(): JSX.Element | null {
  const win = useContext(WindowScope);
  const max = useRef<HTMLButtonElement>(null);
  const [snaps, setSnaps] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!win) return null;
  const later = (then: () => void, ms: number): void => {
    clearTimeout(timer.current);
    timer.current = setTimeout(then, ms);
  };
  return (
    <span className={p('wc')} role="group" aria-label={`${win.name} window`}>
      <button type="button" data-c="close" aria-label={`Close ${win.name}`} title="Close" onClick={win.close}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.6 3.4C6 4.6 10 11.4 12.4 12.6M12.4 3.4C10 4.6 6 11.4 3.6 12.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </button>
      <button type="button" data-c="min" aria-label={`Minimize ${win.name}`} title="Minimize" onClick={win.minimize}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M3 11C6.1 12.1 9.9 12.1 13 11" />
        </svg>
      </button>
      <button
        ref={max}
        type="button"
        data-c="max"
        aria-label={win.filled ? `Restore ${win.name}` : `Fill the screen with ${win.name}`}
        onClick={() => {
          clearTimeout(timer.current);
          setSnaps(null);
          win.fill();
        }}
        onPointerEnter={() =>
          later(() => {
            const r = max.current?.getBoundingClientRect();
            if (r) setSnaps({ x: r.left - 8, y: r.bottom + 8 });
          }, 450)
        }
        onPointerLeave={() => later(() => setSnaps(null), 260)}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <g className={p('wcn')}>
            <path d="M3.7 3.9C6.3 3.2 9.7 3.2 12.3 3.9C12.9 6.4 12.9 9.6 12.3 12.1C9.7 12.8 6.3 12.8 3.7 12.1C3.1 9.6 3.1 6.4 3.7 3.9Z" />
            <path className={p('wcl')} d="M4.4 4.7L7.9 4.3V11.7L4.4 11.3C4 9.2 4 6.8 4.4 4.7Z" fill="currentColor" stroke="none" />
            <path className={p('wcr')} d="M11.6 4.7L8.1 4.3V11.7L11.6 11.3C12 9.2 12 6.8 11.6 4.7Z" fill="currentColor" stroke="none" />
          </g>
          <g className={p('wcm')}>
            <path d="M2.9 6.5C4.9 6 7.3 6 9.3 6.5C9.8 8.4 9.8 10.8 9.3 12.7C7.3 13.2 4.9 13.2 2.9 12.7C2.4 10.8 2.4 8.4 2.9 6.5Z" />
            <path d="M6.3 3.4C8.5 2.9 10.9 2.9 13.1 3.4C13.6 5.5 13.6 7.8 13.1 9.9" />
          </g>
        </svg>
      </button>
      {snaps
        ? createPortal(
            <div id="snap" style={{ left: snaps.x, top: snaps.y }} onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={() => later(() => setSnaps(null), 200)}>
              <div className={p('cap0')}>Snap this window</div>
              <div className={p('snapgrid')}>
                {LAYOUTS.map((l) => (
                  <span key={l.join()} className={p('lay')}>
                    {l.map((z) => {
                      const [x, y, w, h] = ZONES[z];
                      return (
                        <button
                          key={z}
                          type="button"
                          className={p('zone')}
                          aria-label={`Snap: ${z}`}
                          style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `calc(${w * 100}% - 3px)`, height: `calc(${h * 100}% - 3px)` }}
                          onClick={() => {
                            setSnaps(null);
                            win.snap(z);
                          }}
                        />
                      );
                    })}
                  </span>
                ))}
              </div>
              <small>Or drag a window to an edge</small>
            </div>,
            stage(),
          )
        : null}
    </span>
  );
}

/** A window's sidebar. Its buttons come first. */
export function Side({ label, className, children, style, open }: { label: string; className?: string; style?: CSSProperties; /** Slid in over a small window. */ open?: boolean; children: ReactNode }): JSX.Element {
  return (
    <nav className={p('side', className)} aria-label={label} style={style} data-open={open || undefined}>
      <div className={p('wcrow')}>
        <WindowKeys />
      </div>
      {children}
    </nav>
  );
}

export const Cap = ({ children }: { children: ReactNode }): JSX.Element => <div className={p('cap')}>{children}</div>;

/** A row in a sidebar. */
export function Nav({ i, d, icon, on = false, end, className, children, ...rest }: { i?: Glyph; d?: string; icon?: ReactNode; on?: boolean; end?: ReactNode; className?: string; children: ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'>): JSX.Element {
  return (
    <button type="button" className={p('nav', className, on && 'on')} aria-current={on ? 'page' : undefined} {...(typeof children === 'string' ? { title: children } : {})} {...rest}>
      {icon ?? <G {...(i ? { i } : {})} {...(d ? { d } : {})} s={16} />}
      {typeof children === 'string' ? <span>{children}</span> : children}
      {end}
    </button>
  );
}

/** The bar at the top of a window's page. */
export function Head({ title, sub, bare = false, children }: { title?: ReactNode; sub?: ReactNode; /** No sidebar, so the window's buttons are here. */ bare?: boolean; children?: ReactNode }): JSX.Element {
  return (
    <header className={p('mh')}>
      {bare ? <WindowKeys /> : null}
      {title ? <b style={bare ? { marginLeft: 8 } : undefined}>{title}</b> : null}
      {sub ? <span className={p('muted')}>{sub}</span> : null}
      {children}
    </header>
  );
}
export const Grow = (): JSX.Element => <span className={p('grow')} />;

/** What scrolls under the bar. In the window in front, it is where Skip to Content lands. */
export function Body({ front, className = 'scroll', children, ...rest }: { front: boolean; className?: string; children: ReactNode } & Omit<React.HTMLAttributes<HTMLDivElement>, 'className'>): JSX.Element {
  return (
    <div className={p(className)} {...(front ? { id: CONTENT_ID } : {})} tabIndex={-1} {...rest}>
      {children}
    </div>
  );
}

/** One of the app's older pages, inside a new window. The design's rules for plain tags stop here. */
export const Older = ({ children, className = '' }: { children: ReactNode; className?: string }): JSX.Element => <div className={`os-old ${className}`.trim()}>{children}</div>;

export function Btn({ kind = '', className, children, ...rest }: { /** white, gold, ghost, subtle, icon, sm */ kind?: string; className?: string; children: ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'>): JSX.Element {
  return (
    <button type="button" className={p('btn', kind, className)} {...rest}>
      {children}
    </button>
  );
}

export const Link = ({ children, ...rest }: { children: ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'>): JSX.Element => (
  <button type="button" className={p('link')} {...rest}>
    {children}
  </button>
);

export function Toggle({ on, label, onChange, disabled = false }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }): JSX.Element {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={p('toggle', on && 'on')} disabled={disabled} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

/** A name over a quieter line. */
export const Two = ({ children, note, grow = false }: { children: ReactNode; note?: ReactNode; grow?: boolean }): JSX.Element => (
  <span className={p('two', grow && 'grow')}>
    <span className={p('clip')}>{children}</span>
    {note ? <small className={p('muted clip')}>{note}</small> : null}
  </span>
);

/** A menu under something: rows, a line for each null. */
export type MenuRow = { label: string; note?: string | undefined; on?: boolean; disabled?: boolean; run: () => void } | null;

export function Pop({ at, rows, onClose, id = 'tbmenu', quiet = false, onSide }: { at: { x: number; y: number }; rows: readonly MenuRow[]; onClose: () => void; id?: string; /** Opened with the pointer: the keys work, but nothing is lit until one is pressed. */ quiet?: boolean; /** Left or right goes to the menu beside this one. */ onSide?: (by: 1 | -1) => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!;
    // Kept on the screen: moved in from the edge it would cross.
    let r = el.getBoundingClientRect();
    const s = stage().getBoundingClientRect();
    // A long list (the times of a day) scrolls, and opens at what is chosen.
    const most = Math.min(rows.includes(null) ? Infinity : 360, s.height - 44);
    if (r.height > most) {
      el.style.maxHeight = `${most}px`;
      el.style.overflowY = 'auto';
      r = el.getBoundingClientRect();
    }
    if (r.right > s.right - 8) el.style.left = `${Math.max(8, s.width - r.width - 8)}px`;
    if (r.bottom > s.bottom - 8) el.style.top = `${Math.max(36, id === 'ctxmenu' ? s.height - r.height - 8 : at.y - r.height)}px`;
    const first = el.querySelector<HTMLButtonElement>('button[data-on]:not(:disabled)') ?? el.querySelector<HTMLButtonElement>('button:not(:disabled)');
    if (quiet) el.focus({ preventScroll: true });
    else {
      first?.focus();
      first?.scrollIntoView({ block: 'nearest' });
    }
    const away = (e: PointerEvent): void => {
      if (!el.contains(e.target as Node)) onClose();
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, []);
  return createPortal(
    <div
      id={id}
      ref={box}
      role="menu"
      tabIndex={-1}
      style={{ left: at.x, top: at.y, outline: 'none' }}
      onKeyDown={(e) => {
        const all = [...box.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const k = all.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          all[k < 0 ? (e.key === 'ArrowDown' ? 0 : all.length - 1) : (k + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
        } else if (onSide && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          e.stopPropagation();
          onSide(e.key === 'ArrowRight' ? 1 : -1);
        } else if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {rows.map((r, i) =>
        r === null ? (
          <div key={i} className={p('msep')} />
        ) : (
          <button
            key={i}
            type="button"
            role="menuitem"
            className={p('mitem2')}
            data-on={r.on || undefined}
            disabled={r.disabled}
            onClick={() => {
              onClose();
              r.run();
            }}
          >
            <span>{r.label}</span>
            <span className={p('mk')}>{r.on ? '✓' : (r.note ?? '')}</span>
          </button>
        ),
      )}
    </div>,
    stage(),
  );
}

/** The choices of a dropdown: as wide as what was pressed, under it or over it, open at the one chosen. */
function Choices<T extends string>({ by, label, value, options, onPick, onClose }: { by: HTMLElement; label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onPick: (v: T) => void; onClose: (back?: boolean) => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const r = by.getBoundingClientRect();
    const s = stage().getBoundingClientRect();
    const w = Math.max(r.width, 180);
    el.style.minWidth = `${w}px`;
    el.style.left = `${Math.max(8, Math.min(r.left - s.left, s.width - el.offsetWidth - 8))}px`;
    const up = r.bottom + 6 + el.offsetHeight > s.bottom - 8;
    el.style.top = `${up ? Math.max(36, r.top - s.top - el.offsetHeight - 6) : r.bottom - s.top + 6}px`;
    el.classList.toggle(p('up'), up);
    (el.querySelector<HTMLElement>('[aria-selected="true"]') ?? el.querySelector<HTMLElement>('button'))?.focus();
    const away = (e: PointerEvent): void => {
      if (!el.contains(e.target as Node) && !by.contains(e.target as Node)) onClose(false);
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, []);
  return createPortal(
    <div
      id="ddmenu"
      ref={box}
      role="listbox"
      aria-label={label}
      onKeyDown={(e) => {
        e.stopPropagation();
        const all = [...box.current!.querySelectorAll('button')];
        const k = all.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === 'ArrowDown') all[Math.min(all.length - 1, k + 1)]?.focus();
        else if (e.key === 'ArrowUp') all[Math.max(0, k - 1)]?.focus();
        else if (e.key === 'Escape') onClose();
        else if (e.key === 'Tab') onClose(false);
        else return;
        if (e.key !== 'Tab') e.preventDefault();
      }}
    >
      {options.map(([v, name]) => (
        <button
          key={v}
          type="button"
          role="option"
          aria-selected={v === value}
          className={p('dd-o', v === value && 'on')}
          onClick={() => {
            onClose();
            onPick(v);
          }}
        >
          <span>{name}</span>
          {v === value ? <G i="check" s={14} /> : null}
        </button>
      ))}
    </div>,
    stage(),
  );
}

/** The design's dropdown. */
export function Pick<T extends string>({ label, value, options, onPick, disabled = false, kind = 'chipsel' }: { /** The design's class for it, where it isn't a chip. */ kind?: string; label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onPick: (v: T) => void; disabled?: boolean }): JSX.Element {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={p('dd', kind, open && 'open')}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        <span className={p('dd-v')}>{options.find(([v]) => v === value)?.[1] ?? value}</span>
        <G i="chevd2" s={12} />
      </button>
      {open ? (
        <Choices
          by={button.current!}
          label={label}
          value={value}
          options={options}
          onPick={onPick}
          onClose={(back = true) => {
            setOpen(false);
            if (back) button.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}

/** A window with nothing in it yet: what goes here, and the one thing to press. */
export function Nothing({ i, title, children, action }: { i?: Glyph; title: string; children?: ReactNode; action?: ReactNode }): JSX.Element {
  return (
    <div className="os-empty">
      {i ? <G i={i} s={28} w={1.3} /> : null}
      <b>{title}</b>
      {children ? <span className={p('muted')}>{children}</span> : null}
      {action}
    </div>
  );
}

/** One question before something that can't be put back, inside its window. */
export function Sure({ title, yes, onYes, onClose, children }: { title: string; yes: string; onYes: () => void; onClose: () => void; children?: ReactNode }): JSX.Element {
  return (
    <div className={p('mr-w')}>
      <div className={p('st-scrim')} onClick={onClose} />
      <div
        className={p('st-sheet')}
        role="alertdialog"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      >
        <b className={p('cx-t')}>{title}</b>
        {children ? <p className={p('muted')}>{children}</p> : null}
        <div className={p('row g8')}>
          <span className={p('grow')} />
          <Btn onClick={onClose} autoFocus>
            Cancel
          </Btn>
          <Btn kind="white" onClick={onYes}>
            {yes}
          </Btn>
        </div>
      </div>
    </div>
  );
}
